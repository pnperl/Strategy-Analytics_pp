/**
 * Pure, isomorphic freshness evaluator for daily exchange market-rules sync.
 * Shared by both Express server (algo entry gate) and React UI ("Rules last updated").
 *
 * Policy:
 * - A trading day excludes Saturdays, Sundays, and listed exchange holidays.
 * - New algo entries are blocked (exits keep working) if:
 *   1. Any required source has status 'failed', 'blocked', or 'not_run', OR
 *   2. The oldest successful `lastUpdated` across required sources is missing, OR
 *   3. Data is strictly older than `maxTradingDays` (default: 2) trading days.
 */

export type SourceSyncStatus = 'ok' | 'failed' | 'blocked' | 'not_run';

export interface RulesSyncSourceReport {
  exchange: 'NSE' | 'BSE' | 'MCX';
  status: SourceSyncStatus;
  lastUpdated: string | null; // YYYY-MM-DD (IST) when last successfully fetched/verified
  lastAttemptAt: string | null; // ISO timestamp of most recent sync attempt
  httpStatus?: number | null;
  sourceUrl?: string | null;
  message: string;
  csvFallbackHint?: string | null;
}

export interface RulesSyncStatusFile {
  schemaVersion: number;
  lastUpdated: string | null; // Overall oldest-verified YYYY-MM-DD across sources (or null)
  lastRunAt: string | null; // ISO timestamp of last sync run
  maxTradingDays: number;
  sources: {
    NSE: RulesSyncSourceReport;
    BSE: RulesSyncSourceReport;
    MCX: RulesSyncSourceReport;
  };
  notes?: string;
}

export interface HolidayDateLike {
  date: string;
  exchange?: string;
}

export interface RulesFreshnessResult {
  ok: boolean;
  entriesBlocked: boolean;
  lastUpdated: string | null;
  tradingDaysOld: number | null;
  maxTradingDays: number;
  failedSources: RulesSyncSourceReport[];
  blockedSources: RulesSyncSourceReport[];
  staleSources: RulesSyncSourceReport[];
  reason: string | null;
  summary: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDateStr(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value.trim())) return false;
  const s = value.trim();
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

export function getIstDateStr(date: Date = new Date()): string {
  return new Date(date.getTime() + 19_800_000).toISOString().slice(0, 10);
}

/**
 * Counts trading days elapsed strictly after `fromDateIso` up to and including `toDateIso`,
 * skipping Saturdays, Sundays, and listed exchange holidays.
 *
 * Examples (no holidays):
 * - Fri -> Fri = 0
 * - Fri -> Sat = 0
 * - Fri -> Sun = 0
 * - Fri -> Mon = 1
 * - Wed -> Fri = 2 (fresh when maxTradingDays = 2)
 * - Tue -> Fri = 3 (stale when maxTradingDays = 2)
 */
export function countTradingDaysBetween(
  fromDateIso: string,
  toDateIso: string,
  holidays: HolidayDateLike[] = [],
  exchange?: 'NSE' | 'BSE' | 'MCX'
): number {
  if (!isValidIsoDateStr(fromDateIso) || !isValidIsoDateStr(toDateIso)) return Number.POSITIVE_INFINITY;
  if (toDateIso <= fromDateIso) return 0;

  const holidaySet = new Set<string>();
  for (const h of holidays) {
    if (!h || !isValidIsoDateStr(h.date)) continue;
    const hEx = String(h.exchange || 'ALL').trim().toUpperCase();
    if (!exchange || hEx === 'ALL' || hEx === exchange || (exchange !== 'MCX' && hEx === 'NSE/BSE')) {
      holidaySet.add(h.date);
    }
  }

  let count = 0;
  let cursorMs = Date.parse(`${fromDateIso}T00:00:00Z`) + 86_400_000;
  const endMs = Date.parse(`${toDateIso}T00:00:00Z`);
  const MAX_DAYS = 3650;
  let safety = 0;

  while (cursorMs <= endMs && safety < MAX_DAYS) {
    const dt = new Date(cursorMs);
    const dow = dt.getUTCDay(); // 0=Sun, 6=Sat
    const iso = dt.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6 && !holidaySet.has(iso)) {
      count++;
    }
    cursorMs += 86_400_000;
    safety++;
  }

  return count;
}

export function evaluateRulesFreshness(
  syncStatus: RulesSyncStatusFile | null | undefined,
  options?: {
    nowDateIso?: string;
    maxTradingDays?: number;
    holidays?: HolidayDateLike[];
    mcxHolidays?: Array<{ date: string; morningClosed?: boolean; eveningClosed?: boolean }>;
  }
): RulesFreshnessResult {
  const maxTradingDays = Math.max(1, Math.round(options?.maxTradingDays ?? syncStatus?.maxTradingDays ?? 2));
  const nowDateIso = isValidIsoDateStr(options?.nowDateIso) ? options!.nowDateIso! : getIstDateStr();

  if (!syncStatus || !syncStatus.sources) {
    const reason = 'Market rules sync status missing — new algo entries blocked (exits keep working). Run daily sync or upload exchange CSV.';
    return {
      ok: false,
      entriesBlocked: true,
      lastUpdated: null,
      tradingDaysOld: null,
      maxTradingDays,
      failedSources: [],
      blockedSources: [],
      staleSources: [],
      reason,
      summary: 'Rules last updated: never (sync status missing)',
    };
  }

  const allSources: RulesSyncSourceReport[] = [
    syncStatus.sources.NSE,
    syncStatus.sources.BSE,
    syncStatus.sources.MCX,
  ].filter(Boolean);

  const failedSources: RulesSyncSourceReport[] = [];
  const blockedSources: RulesSyncSourceReport[] = [];
  const staleSources: RulesSyncSourceReport[] = [];

  const eqHolidays = options?.holidays || [];
  const mcxFullHolidays: HolidayDateLike[] = (options?.mcxHolidays || [])
    .filter((h) => h && isValidIsoDateStr(h.date) && h.morningClosed && h.eveningClosed)
    .map((h) => ({ date: h.date, exchange: 'MCX' }));

  let oldestValidDate: string | null = null;
  let maxAgeTradingDays: number | null = null;

  for (const src of allSources) {
    if (src.status === 'blocked') {
      blockedSources.push(src);
    } else if (src.status === 'failed' || src.status === 'not_run') {
      failedSources.push(src);
    }

    if (src.lastUpdated && isValidIsoDateStr(src.lastUpdated)) {
      if (!oldestValidDate || src.lastUpdated < oldestValidDate) {
        oldestValidDate = src.lastUpdated;
      }
      const hols = src.exchange === 'MCX' ? mcxFullHolidays : eqHolidays;
      const age = countTradingDaysBetween(src.lastUpdated, nowDateIso, hols, src.exchange);
      if (maxAgeTradingDays === null || age > maxAgeTradingDays) {
        maxAgeTradingDays = age;
      }
      if (age > maxTradingDays) {
        staleSources.push(src);
      }
    } else if (src.status === 'ok') {
      // Marked ok without a valid date counts as stale/missing
      staleSources.push(src);
    }
  }

  const overallLastUpdated = oldestValidDate || (isValidIsoDateStr(syncStatus.lastUpdated) ? syncStatus.lastUpdated : null);

  const reasons: string[] = [];
  if (blockedSources.length > 0) {
    const names = blockedSources.map((s) => `${s.exchange}${s.httpStatus ? ` (HTTP ${s.httpStatus})` : ''}`).join(', ');
    reasons.push(`Exchange site blocked automated access: ${names} — upload official CSV instead`);
  }
  if (failedSources.length > 0) {
    const notRunOnly = failedSources.every((s) => s.status === 'not_run');
    const names = failedSources.map((s) => s.exchange).join(', ');
    if (notRunOnly) {
      reasons.push(`Daily rules sync has not run yet for ${names} — run workflow or upload official CSV`);
    } else {
      reasons.push(`Rules sync failed for ${names}`);
    }
  }
  if (overallLastUpdated === null && reasons.length === 0) {
    reasons.push('Rules last updated date is missing');
  } else if (maxAgeTradingDays !== null && maxAgeTradingDays > maxTradingDays) {
    const names = staleSources.map((s) => s.exchange).join(', ') || 'rules';
    reasons.push(`Rules data stale: ${maxAgeTradingDays} trading day(s) old (> ${maxTradingDays}) for ${names}`);
  }

  const entriesBlocked = reasons.length > 0;
  const reason = entriesBlocked
    ? `${reasons.join('; ')} — new algo entries blocked (exits keep working).`
    : null;

  const summary = overallLastUpdated
    ? `Rules last updated: ${overallLastUpdated}${maxAgeTradingDays !== null ? ` (${maxAgeTradingDays} trading day${maxAgeTradingDays === 1 ? '' : 's'} old)` : ''}`
    : 'Rules last updated: not yet synced';

  return {
    ok: !entriesBlocked,
    entriesBlocked,
    lastUpdated: overallLastUpdated,
    tradingDaysOld: maxAgeTradingDays,
    maxTradingDays,
    failedSources,
    blockedSources,
    staleSources,
    reason,
    summary,
  };
}
