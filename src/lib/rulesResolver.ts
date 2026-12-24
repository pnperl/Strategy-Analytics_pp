/**
 * Pure, isomorphic single dated market-rules resolver shared by both server and browser.
 * `rulesAsOf(date, instrument, decisionDate?, rulesOverride?)` is the single entry point
 * for reading any dated market rule in live trading and backtests.
 *
 * Rules:
 * - Never overwrites history; selects the latest revision whose effectiveFrom <= date
 *   and (effectiveTo == null || effectiveTo >= date).
 * - When `decisionDate` is supplied (backtests), ignores any row whose `announcedOn`
 *   is strictly after `decisionDate` (no look-ahead bias).
 * - Never invents missing values; records every unverified or estimated rule relied on.
 */

export type RuleExchange = 'NSE' | 'BSE' | 'MCX' | 'ALL';

export interface MarketRuleRow {
  key: string;
  label: string;
  value: number | string | boolean | Record<string, unknown> | null;
  unit?: string;
  exchange?: RuleExchange;
  segment?: string;
  instrument?: string;
  effectiveFrom: string; // YYYY-MM-DD
  effectiveTo?: string | null; // YYYY-MM-DD inclusive
  announcedOn?: string | null; // YYYY-MM-DD
  source: string;
  sourceUrl?: string;
  lastVerified: string; // YYYY-MM-DD
  verified?: boolean;
  unverifiedReason?: string | null;
  revision?: number;
  reviewTrigger?: boolean;
}

export interface ContractExpiryEntry {
  instrument: string; // e.g. 'NIFTY', 'BANKNIFTY', 'SENSEX', 'MCX_GOLD'
  exchange: RuleExchange;
  expiry: string; // YYYY-MM-DD
  contractType: 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY';
  lotSize?: number | null;
  effectiveFrom: string;
  effectiveTo?: string | null;
  announcedOn?: string | null;
  source: 'contract_file' | 'bhavcopy' | 'manual';
  sourceUrl?: string;
  verified: boolean;
  unverifiedReason?: string | null;
}

export interface CorporateActionEntry {
  id: string;
  symbol: string; // e.g. 'RELIANCE', 'INFY', 'TCS'
  exchange: RuleExchange;
  type: 'SPLIT' | 'BONUS' | 'DIVIDEND' | 'RIGHTS';
  exDate: string; // YYYY-MM-DD
  recordDate?: string | null;
  announcedOn?: string | null;
  ratioNum?: number | null; // SPLIT 1->5: 5; BONUS 1:2: 1
  ratioDen?: number | null; // SPLIT 1->5: 1; BONUS 1:2: 2
  dividendPerShare?: number | null;
  foAdjusted?: boolean;
  description?: string;
  sourceUrl: string;
  verified: boolean;
  unverifiedReason?: string | null;
}

export interface FoBanEntry {
  date: string; // YYYY-MM-DD
  symbols: string[];
  announcedOn?: string | null;
  sourceUrl: string;
  verified: boolean;
  unverifiedReason?: string | null;
}

export interface RuleCompletenessEntry {
  earliestCompleteDate: string | null; // YYYY-MM-DD or null when not yet populated
  verified: boolean;
  note: string;
}

export interface ExchangeHolidayEntry {
  date: string;
  name: string;
  exchange?: string;
  source?: string;
  sourceUrl?: string;
  verified?: boolean;
  specialSession?: boolean;
  sessionWindow?: string | null;
}

export interface McxHolidayEntry {
  date: string;
  name: string;
  morningClosed: boolean;
  eveningClosed: boolean;
  source?: string;
  sourceUrl?: string;
  verified?: boolean;
}

export interface MarketRulesStore {
  schemaVersion: number;
  description?: string;
  updatedAt?: string;
  rulesVersion?: string;
  groups: Record<string, MarketRuleRow[]>;
  contractCalendar?: ContractExpiryEntry[];
  corporateActions?: CorporateActionEntry[];
  foBanList?: FoBanEntry[];
  completeness?: Record<string, RuleCompletenessEntry>;
  exchangeHolidays: ExchangeHolidayEntry[];
  mcxHolidays?: McxHolidayEntry[];
  calendarEventsFile?: string;
}

export interface ReliedOnRuleNotice {
  group: string;
  key: string;
  effectiveFrom: string;
  value: unknown;
  verified: boolean;
  estimated: boolean;
  reason: string;
  sourceUrl: string | null;
}

export interface SessionScheduleSnapshot {
  cashOpenMinIst: number;
  cashCloseMinIst: number;
  casEnabled: boolean;
  casStartMinIst: number | null;
  casEndMinIst: number | null;
  casPostCloseStartMinIst: number | null;
  casPostCloseEndMinIst: number | null;
  foNormalCloseMinIst: number;
  foExpiringIndexCloseMinIst: number;
  expirySettlementMethod: string;
  mcxOpenMinIst: number;
  mcxCloseMinIst: number;
  label: string;
  effectiveFrom: string;
  verified: boolean;
  sourceUrl: string | null;
}

export interface ResolvedRulesAsOf {
  asOfDate: string;
  decisionDate: string;
  instrument: string;
  exchange: RuleExchange;
  rulesVersion: string;
  lotSize: number | null;
  strikeStep: number | null;
  tickSize: number | null;
  expiryWeekday: number | null; // 0=Sun..6=Sat
  expiryWeekdayEstimated: boolean;
  session: SessionScheduleSnapshot;
  charges: Record<string, number | null>;
  priceBand: {
    freezeQty: number | null;
    circuitPct: number | null;
    verified: boolean;
    reason: string | null;
  };
  foBanSymbols: string[];
  corporateActions: CorporateActionEntry[];
  holidays: ExchangeHolidayEntry[];
  mcxHolidays: McxHolidayEntry[];
  completeness: Record<string, RuleCompletenessEntry>;
  unverifiedOrEstimated: ReliedOnRuleNotice[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeIsoDate(raw?: string | null): string {
  const s = String(raw || '').trim().slice(0, 10);
  if (ISO_DATE_RE.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

/** Deterministic short FNV-1a 32-bit hex digest of the store content (works in Node & browser). */
export function computeRulesVersionHash(rules: MarketRulesStore | null | undefined): string {
  if (!rules) return 'rules-missing';
  const payload = JSON.stringify({
    schemaVersion: rules.schemaVersion,
    groups: rules.groups,
    contractCalendar: rules.contractCalendar || [],
    corporateActions: rules.corporateActions || [],
    foBanList: rules.foBanList || [],
    completeness: rules.completeness || {},
    exchangeHolidays: rules.exchangeHolidays || [],
    mcxHolidays: rules.mcxHolidays || [],
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `v${rules.schemaVersion}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function inferExchangeForInstrument(instrument: string): RuleExchange {
  const upper = String(instrument || '').trim().toUpperCase();
  if (upper.startsWith('MCX_')) return 'MCX';
  if (upper === 'SENSEX' || upper === 'BANKEX') return 'BSE';
  if (upper === 'ALL') return 'ALL';
  return 'NSE';
}

function rowMatchesInstrument(row: MarketRuleRow, instrumentUpper: string, exchange: RuleExchange): boolean {
  const rowInst = String(row.instrument || 'ALL').trim().toUpperCase();
  const rowEx = String(row.exchange || 'ALL').trim().toUpperCase();
  if (rowEx !== 'ALL' && exchange !== 'ALL' && rowEx !== exchange) return false;
  if (rowInst !== 'ALL' && instrumentUpper !== 'ALL' && rowInst !== instrumentUpper) return false;
  return true;
}

export function selectRuleRow(
  rules: MarketRulesStore | null | undefined,
  group: string,
  key: string,
  asOfDate: string,
  options?: {
    instrument?: string;
    exchange?: RuleExchange;
    decisionDate?: string | null;
  }
): MarketRuleRow | null {
  if (!rules?.groups) return null;
  const rows = rules.groups[group];
  if (!Array.isArray(rows) || !rows.length) return null;

  const d = normalizeIsoDate(asOfDate);
  const decision = options?.decisionDate ? normalizeIsoDate(options.decisionDate) : null;
  const inst = String(options?.instrument || 'ALL').trim().toUpperCase();
  const ex = options?.exchange || inferExchangeForInstrument(inst);

  let best: MarketRuleRow | null = null;
  let bestSpecificity = -1;

  for (const r of rows) {
    if (r.key !== key) continue;
    if (r.effectiveFrom > d) continue;
    if (r.effectiveTo && r.effectiveTo < d) continue;
    if (decision && r.announcedOn && r.announcedOn > decision) continue;
    if (!rowMatchesInstrument(r, inst, ex)) continue;

    const rInst = String(r.instrument || 'ALL').trim().toUpperCase();
    const rEx = String(r.exchange || 'ALL').trim().toUpperCase();
    const specificity = (rInst !== 'ALL' && rInst === inst ? 2 : 0) + (rEx !== 'ALL' && rEx === ex ? 1 : 0);
    const rev = Number.isFinite(r.revision) ? Number(r.revision) : 1;
    const bestRev = best && Number.isFinite(best.revision) ? Number(best.revision) : 1;

    if (
      !best ||
      specificity > bestSpecificity ||
      (specificity === bestSpecificity && r.effectiveFrom > best.effectiveFrom) ||
      (specificity === bestSpecificity && r.effectiveFrom === best.effectiveFrom && rev >= bestRev)
    ) {
      best = r;
      bestSpecificity = specificity;
    }
  }
  return best;
}

function asNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) return Number(val);
  return null;
}

function isRowVerified(row: MarketRuleRow | null): boolean {
  if (!row) return false;
  if (typeof row.verified === 'boolean') return row.verified;
  const src = String(row.sourceUrl || row.source || '').trim().toLowerCase();
  return src.length > 0 && src !== 'unverified';
}

function recordIfUnverified(
  list: ReliedOnRuleNotice[],
  group: string,
  row: MarketRuleRow | null,
  fallbackKey?: string,
  estimated = false,
  estimatedReason?: string
): void {
  if (!row) {
    if (fallbackKey) {
      list.push({
        group,
        key: fallbackKey,
        effectiveFrom: '',
        value: null,
        verified: false,
        estimated,
        reason: estimatedReason || `No rule row found for ${group}.${fallbackKey}`,
        sourceUrl: null,
      });
    }
    return;
  }
  const ver = isRowVerified(row);
  if (!ver || estimated) {
    list.push({
      group,
      key: row.key,
      effectiveFrom: row.effectiveFrom,
      value: row.value,
      verified: ver,
      estimated,
      reason:
        estimatedReason ||
        row.unverifiedReason ||
        (String(row.source || '').toLowerCase() === 'unverified'
          ? 'Marked unverified — confirm against official exchange/SEBI circular.'
          : 'Unverified or estimated rule.'),
      sourceUrl: row.sourceUrl || (row.source.startsWith('http') ? row.source : null),
    });
  }
}

function buildDefaultSessionFallback(asOfDate: string): SessionScheduleSnapshot {
  // Pre-3 Aug 2026 standard baseline when no rules store is loaded
  return {
    cashOpenMinIst: 555,
    cashCloseMinIst: 930,
    casEnabled: false,
    casStartMinIst: null,
    casEndMinIst: null,
    casPostCloseStartMinIst: null,
    casPostCloseEndMinIst: null,
    foNormalCloseMinIst: 930,
    foExpiringIndexCloseMinIst: 930,
    expirySettlementMethod: 'LAST_30M_VWAP_1500_1530',
    mcxOpenMinIst: 540,
    mcxCloseMinIst: 1410,
    label: asOfDate >= '2026-12-07'
      ? 'Default fallback (no rules store loaded)'
      : 'Default 09:15–15:30 IST (no rules store loaded)',
    effectiveFrom: '2020-01-01',
    verified: false,
    sourceUrl: null,
  };
}

export function resolveSessionSchedule(
  rules: MarketRulesStore | null | undefined,
  asOfDate: string,
  decisionDate?: string | null,
  notices?: ReliedOnRuleNotice[]
): SessionScheduleSnapshot {
  const row = selectRuleRow(rules, 'sessionsAndAuctions', 'equityAndFoSession', asOfDate, {
    exchange: 'ALL',
    instrument: 'ALL',
    decisionDate,
  });
  const mcxOpenRow = selectRuleRow(rules, 'tradingSchedule', 'marketHours.mcxOpenMinIst', asOfDate, {
    exchange: 'MCX',
    decisionDate,
  });
  const mcxCloseRow = selectRuleRow(rules, 'tradingSchedule', 'marketHours.mcxCloseMinIst', asOfDate, {
    exchange: 'MCX',
    decisionDate,
  });

  if (!row || typeof row.value !== 'object' || row.value === null) {
    const fb = buildDefaultSessionFallback(asOfDate);
    if (notices) {
      recordIfUnverified(notices, 'sessionsAndAuctions', null, 'equityAndFoSession', true, 'Rules store missing session schedule; using fallback.');
    }
    return fb;
  }

  const v = row.value as Record<string, unknown>;
  const ver = isRowVerified(row);
  if (notices) recordIfUnverified(notices, 'sessionsAndAuctions', row);

  return {
    cashOpenMinIst: asNumber(v.cashOpenMinIst) ?? 555,
    cashCloseMinIst: asNumber(v.cashCloseMinIst) ?? 930,
    casEnabled: Boolean(v.casEnabled),
    casStartMinIst: asNumber(v.casStartMinIst),
    casEndMinIst: asNumber(v.casEndMinIst),
    casPostCloseStartMinIst: asNumber(v.casPostCloseStartMinIst),
    casPostCloseEndMinIst: asNumber(v.casPostCloseEndMinIst),
    foNormalCloseMinIst: asNumber(v.foNormalCloseMinIst) ?? 930,
    foExpiringIndexCloseMinIst: asNumber(v.foExpiringIndexCloseMinIst) ?? 930,
    expirySettlementMethod: String(v.expirySettlementMethod || 'LAST_30M_VWAP_1500_1530'),
    mcxOpenMinIst: asNumber(mcxOpenRow?.value) ?? 540,
    mcxCloseMinIst: asNumber(mcxCloseRow?.value) ?? 1410,
    label: row.label,
    effectiveFrom: row.effectiveFrom,
    verified: ver,
    sourceUrl: row.sourceUrl || (row.source.startsWith('http') ? row.source : null),
  };
}

let activeRulesStore: MarketRulesStore | null = null;

export function setActiveRulesStore(store: MarketRulesStore | null): void {
  activeRulesStore = store;
}

export function getActiveRulesStore(): MarketRulesStore | null {
  return activeRulesStore;
}

/**
 * Single authoritative function for reading any dated market rule.
 * Backtests MUST pass the trade date as `date` and the decision date as `decisionDate`
 * (defaults to `date` when omitted in point-in-time queries).
 */
export function rulesAsOf(
  date: string,
  instrument = 'ALL',
  options?: {
    decisionDate?: string | null;
    rules?: MarketRulesStore | null;
  }
): ResolvedRulesAsOf {
  const store = options?.rules !== undefined ? options.rules : activeRulesStore;
  const asOfDate = normalizeIsoDate(date);
  const decisionDate = options?.decisionDate !== undefined
    ? (options.decisionDate ? normalizeIsoDate(options.decisionDate) : asOfDate)
    : asOfDate;
  const inst = String(instrument || 'ALL').trim().toUpperCase();
  const exchange = inferExchangeForInstrument(inst);
  const notices: ReliedOnRuleNotice[] = [];

  const session = resolveSessionSchedule(store, asOfDate, decisionDate, notices);

  // Lot size: contractCalendar overrides weekday/static groups if matching effective window & lotSize present
  let lotSize: number | null = null;
  if (store?.contractCalendar?.length) {
    const cc = store.contractCalendar
      .filter(
        (c) =>
          c.instrument.toUpperCase() === inst &&
          typeof c.lotSize === 'number' &&
          c.lotSize > 0 &&
          c.effectiveFrom <= asOfDate &&
          (!c.effectiveTo || c.effectiveTo >= asOfDate) &&
          (!c.announcedOn || c.announcedOn <= decisionDate)
      )
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
    if (cc && cc.lotSize) {
      lotSize = cc.lotSize;
      if (!cc.verified) {
        notices.push({
          group: 'contractCalendar',
          key: `${inst}.lotSize`,
          effectiveFrom: cc.effectiveFrom,
          value: cc.lotSize,
          verified: false,
          estimated: false,
          reason: cc.unverifiedReason || 'Unverified contract calendar entry.',
          sourceUrl: cc.sourceUrl || null,
        });
      }
    }
  }
  if (lotSize === null && inst !== 'ALL') {
    const isMcx = inst.startsWith('MCX_');
    const lotRow = isMcx
      ? selectRuleRow(store, 'mcxContracts', `${inst}.lot`, asOfDate, { instrument: inst, exchange, decisionDate })
      : selectRuleRow(store, 'indexLots', inst, asOfDate, { instrument: inst, exchange, decisionDate });
    lotSize = asNumber(lotRow?.value);
    if (lotRow) recordIfUnverified(notices, isMcx ? 'mcxContracts' : 'indexLots', lotRow);
  }

  // Strike step
  const isMcx = inst.startsWith('MCX_');
  const stepRow =
    inst !== 'ALL'
      ? isMcx
        ? selectRuleRow(store, 'mcxContracts', `${inst}.step`, asOfDate, { instrument: inst, exchange, decisionDate })
        : selectRuleRow(store, 'indexStrikeSteps', inst, asOfDate, { instrument: inst, exchange, decisionDate })
      : null;
  const strikeStep = asNumber(stepRow?.value);
  if (stepRow) recordIfUnverified(notices, isMcx ? 'mcxContracts' : 'indexStrikeSteps', stepRow);

  // Tick size
  const tickRow =
    selectRuleRow(store, 'tickSizes', inst, asOfDate, { instrument: inst, exchange, decisionDate }) ||
    selectRuleRow(store, 'tickSizes', exchange === 'MCX' ? 'MCX_DEFAULT' : 'EQUITY_FO_DEFAULT', asOfDate, {
      exchange,
      decisionDate,
    });
  const tickSize = asNumber(tickRow?.value);
  if (tickRow) recordIfUnverified(notices, 'tickSizes', tickRow);

  // Expiry weekday fallback
  const expRow =
    inst !== 'ALL'
      ? selectRuleRow(store, 'tradingSchedule', `expiryWeekday.${inst}`, asOfDate, {
          instrument: inst,
          exchange,
          decisionDate,
        })
      : null;
  const expiryWeekday = asNumber(expRow?.value);
  const expiryWeekdayEstimated = expiryWeekday !== null;
  if (expRow) {
    recordIfUnverified(
      notices,
      'tradingSchedule',
      expRow,
      undefined,
      false,
      !isRowVerified(expRow) ? expRow.unverifiedReason || 'Unverified expiry weekday rule.' : undefined
    );
  }

  // Charges snapshot
  const chargeKeys = [
    'stt.futuresSell',
    'stt.optionsSell',
    'stt.optionsExercise',
    'ctt.mcxFuturesSell',
    'ctt.mcxOptionsSell',
    'exchange.nseEquity',
    'exchange.nseFutures',
    'exchange.nseOptions',
    'exchange.bseOptions',
    'exchange.mcxFutures',
    'exchange.mcxOptions',
    'sebi.turnoverFee',
    'gst.rate',
    'brokerage.flatPerOrder',
    'stamp.equityDeliveryBuy',
    'stamp.equityIntradayBuy',
    'stamp.futuresBuy',
    'stamp.optionsBuy',
    'slippage.defaultBps',
  ];
  const charges: Record<string, number | null> = {};
  for (const ck of chargeKeys) {
    const r = selectRuleRow(store, 'charges', ck, asOfDate, { exchange: 'ALL', instrument: 'ALL', decisionDate });
    charges[ck] = asNumber(r?.value);
    if (r && !isRowVerified(r)) recordIfUnverified(notices, 'charges', r);
  }

  // Price bands & freeze qty
  const freezeRow =
    selectRuleRow(store, 'priceBandsAndFreeze', `${inst}.freezeQty`, asOfDate, { instrument: inst, exchange, decisionDate }) ||
    selectRuleRow(store, 'priceBandsAndFreeze', 'DEFAULT.freezeQty', asOfDate, { exchange, decisionDate });
  const circuitRow =
    selectRuleRow(store, 'priceBandsAndFreeze', `${inst}.circuitPct`, asOfDate, { instrument: inst, exchange, decisionDate }) ||
    selectRuleRow(store, 'priceBandsAndFreeze', 'DEFAULT.circuitPct', asOfDate, { exchange, decisionDate });
  if (freezeRow) recordIfUnverified(notices, 'priceBandsAndFreeze', freezeRow);
  if (circuitRow) recordIfUnverified(notices, 'priceBandsAndFreeze', circuitRow);

  // F&O ban list on date (strictly announcedOn <= decisionDate)
  const banEntry = (store?.foBanList || []).find(
    (b) => b.date === asOfDate && (!b.announcedOn || b.announcedOn <= decisionDate)
  );
  const foBanSymbols = banEntry ? banEntry.symbols.map((s) => s.toUpperCase()) : [];

  // Corporate actions effective up to asOfDate (announced on/before decisionDate)
  const corporateActions = (store?.corporateActions || []).filter((ca) => {
    const symMatch = inst === 'ALL' || ca.symbol.toUpperCase() === inst;
    const announcedOk = !ca.announcedOn || ca.announcedOn <= decisionDate;
    return symMatch && ca.exDate <= asOfDate && announcedOk;
  });

  // Deduplicate notices
  const seenNotice = new Set<string>();
  const dedupedNotices: ReliedOnRuleNotice[] = [];
  for (const n of notices) {
    const k = `${n.group}|${n.key}|${n.effectiveFrom}|${n.estimated ? 'E' : 'U'}|${n.reason}`;
    if (seenNotice.has(k)) continue;
    seenNotice.add(k);
    dedupedNotices.push(n);
  }

  return {
    asOfDate,
    decisionDate,
    instrument: inst,
    exchange,
    rulesVersion: store?.rulesVersion || computeRulesVersionHash(store),
    lotSize,
    strikeStep,
    tickSize,
    expiryWeekday,
    expiryWeekdayEstimated,
    session,
    charges,
    priceBand: {
      freezeQty: asNumber(freezeRow?.value),
      circuitPct: asNumber(circuitRow?.value),
      verified: Boolean((freezeRow ? isRowVerified(freezeRow) : false) && (circuitRow ? isRowVerified(circuitRow) : false)),
      reason:
        freezeRow?.unverifiedReason ||
        circuitRow?.unverifiedReason ||
        (!freezeRow ? 'Freeze qty not populated from exchange circular.' : null),
    },
    foBanSymbols,
    corporateActions,
    holidays: store?.exchangeHolidays || [],
    mcxHolidays: store?.mcxHolidays || [],
    completeness: store?.completeness || {},
    unverifiedOrEstimated: dedupedNotices,
  };
}

/**
 * Checks whether a backtest start date precedes the earliest complete date for any required rule group.
 */
export function checkBacktestRuleCompleteness(
  store: MarketRulesStore | null | undefined,
  startDate: string,
  requiredGroups: string[] = ['equityPrices', 'chargesAndTaxes', 'indexLotSizes', 'expiryWeekdays', 'sessionsAndAuctions']
): {
  complete: boolean;
  incomplete: Array<{ ruleType: string; earliestCompleteDate: string | null; verified: boolean; note: string }>;
} {
  const s = normalizeIsoDate(startDate);
  const comp = store?.completeness || {};
  const incomplete: Array<{ ruleType: string; earliestCompleteDate: string | null; verified: boolean; note: string }> = [];
  for (const rt of requiredGroups) {
    const entry = comp[rt];
    if (!entry) {
      incomplete.push({
        ruleType: rt,
        earliestCompleteDate: null,
        verified: false,
        note: `No completeness record found for "${rt}".`,
      });
      continue;
    }
    if (!entry.earliestCompleteDate || s < entry.earliestCompleteDate || !entry.verified) {
      incomplete.push({
        ruleType: rt,
        earliestCompleteDate: entry.earliestCompleteDate,
        verified: entry.verified,
        note: entry.note,
      });
    }
  }
  return {
    complete: incomplete.length === 0,
    incomplete,
  };
}

/**
 * Computes the last weekday occurrence in a month and shifts backward past weekends & exchange holidays.
 * Used ONLY as a fallback when no contract-file or bhavcopy expiry entry exists.
 */
export function computeLastWeekdayWithHolidayShift(
  year: number,
  month1: number,
  targetWeekday: number, // 0=Sun..6=Sat
  holidays: ExchangeHolidayEntry[] = [],
  exchange: RuleExchange = 'NSE'
): { expiry: string; originalDate: string; holidayShifted: boolean; shiftReason: string | null } {
  const lastDay = new Date(Date.UTC(year, month1, 0));
  const dow = lastDay.getUTCDay();
  const offset = (dow - targetWeekday + 7) % 7;
  lastDay.setUTCDate(lastDay.getUTCDate() - offset);
  const originalDate = lastDay.toISOString().slice(0, 10);

  const isHoliday = (iso: string): string | null => {
    const h = holidays.find((item) => {
      if (item.date !== iso) return false;
      if (!item.exchange || exchange === 'ALL') return true;
      return item.exchange.toUpperCase().includes(exchange);
    });
    return h ? h.name : null;
  };

  let cur = new Date(lastDay.getTime());
  let holidayShifted = false;
  let shiftReason: string | null = null;
  for (let i = 0; i < 10; i++) {
    const iso = cur.toISOString().slice(0, 10);
    const cdow = cur.getUTCDay();
    const hName = isHoliday(iso);
    if (cdow !== 0 && cdow !== 6 && !hName) {
      return { expiry: iso, originalDate, holidayShifted, shiftReason };
    }
    if (!holidayShifted && hName) {
      holidayShifted = true;
      shiftReason = `${originalDate} holiday (${hName}) shifted to previous trading day`;
    }
    cur.setUTCDate(cur.getUTCDate() - 1);
  }
  return { expiry: originalDate, originalDate, holidayShifted: false, shiftReason: null };
}
