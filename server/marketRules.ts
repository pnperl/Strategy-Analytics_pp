import fs from 'node:fs';
import path from 'node:path';
import { getStorageAdapter, getStorageStatus } from './storage';
import {
  setRuntimeHolidays,
  setRuntimeMarketRules,
  type ExchangeHoliday,
  type McxHoliday,
} from '../src/lib/fnoCore';
import {
  checkBacktestRuleCompleteness,
  computeLastWeekdayWithHolidayShift,
  computeRulesVersionHash,
  getActiveRulesStore,
  inferExchangeForInstrument,
  normalizeIsoDate,
  rulesAsOf,
  setActiveRulesStore,
  type ContractExpiryEntry,
  type CorporateActionEntry,
  type ExchangeHolidayEntry,
  type FoBanEntry,
  type MarketRuleRow,
  type MarketRulesStore,
  type McxHolidayEntry,
  type ResolvedRulesAsOf,
  type RuleCompletenessEntry,
  type RuleExchange,
} from '../src/lib/rulesResolver';

export {
  checkBacktestRuleCompleteness,
  computeLastWeekdayWithHolidayShift,
  computeRulesVersionHash,
  getActiveRulesStore,
  rulesAsOf,
  setActiveRulesStore,
  type ContractExpiryEntry,
  type CorporateActionEntry,
  type FoBanEntry,
  type MarketRuleRow,
  type ResolvedRulesAsOf,
  type RuleCompletenessEntry,
};

export type MarketRulesConfig = MarketRulesStore;

export interface RuleStatusAnnotation {
  badge: 'ok' | 'amber' | 'red';
  reason: string | null;
}

const DEFAULT_RULES_PATH = path.resolve(process.cwd(), 'config/market-rules.json');
const DEFAULT_CALENDAR_PATH = path.resolve(process.cwd(), 'config/calendar-events.json');
const RULES_OVERRIDE_KEY = 'rules_override';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NUMERIC_POSITIVE_GROUPS = new Set(['indexLots', 'indexStrikeSteps', 'mcxContracts', 'riskDefaults']);
const ALLOW_OBJECT_OR_NULL_GROUPS = new Set(['sessionsAndAuctions', 'priceBandsAndFreeze']);

function isValidIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !ISO_DATE_RE.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

export function loadCalendarHolidays(calendarFile = DEFAULT_CALENDAR_PATH): {
  exchangeHolidays: ExchangeHoliday[];
  mcxHolidays: McxHoliday[];
} {
  try {
    const resolved = path.isAbsolute(calendarFile)
      ? calendarFile
      : path.resolve(process.cwd(), calendarFile);
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Record<string, unknown>;
    const exchangeHolidays = Array.isArray(raw.exchangeHolidays)
      ? (raw.exchangeHolidays as ExchangeHoliday[]).filter(
          (h) => h && isValidIsoDate(h.date) && typeof h.name === 'string'
        )
      : [];
    const mcxHolidays = Array.isArray(raw.mcxHolidays)
      ? (raw.mcxHolidays as McxHoliday[]).filter(
          (h) =>
            h &&
            isValidIsoDate(h.date) &&
            typeof h.name === 'string' &&
            typeof h.morningClosed === 'boolean' &&
            typeof h.eveningClosed === 'boolean'
        )
      : [];
    return { exchangeHolidays, mcxHolidays };
  } catch {
    return { exchangeHolidays: [], mcxHolidays: [] };
  }
}

export function syncRuntimeHolidaysFromCalendar(calendarFile = DEFAULT_CALENDAR_PATH): {
  exchangeHolidays: ExchangeHoliday[];
  mcxHolidays: McxHoliday[];
} {
  const cal = loadCalendarHolidays(calendarFile);
  setRuntimeHolidays(cal);
  return cal;
}

// Immediately populate server-side runtime holidays & rules store on module import (server + tests).
syncRuntimeHolidaysFromCalendar();

let cachedOverride: MarketRulesConfig | null = null;
let hasCachedOverride = false;

export async function initMarketRulesStorage(): Promise<void> {
  try {
    const adapter = getStorageAdapter();
    const raw = await adapter.get<unknown>(RULES_OVERRIDE_KEY);
    if (raw) {
      const val = validateMarketRules(raw);
      if (val.ok) {
        cachedOverride = val.data;
        hasCachedOverride = true;
        loadEffectiveMarketRules();
        return;
      }
    }
    cachedOverride = null;
    hasCachedOverride = false;
    loadEffectiveMarketRules();
  } catch {
    cachedOverride = null;
    hasCachedOverride = false;
    try {
      loadEffectiveMarketRules();
    } catch {
      // ignore if config file missing in isolated unit tests
    }
  }
}

function normalizeExchange(raw: unknown): RuleExchange {
  const u = String(raw || 'ALL').trim().toUpperCase();
  if (u === 'NSE' || u === 'BSE' || u === 'MCX' || u === 'ALL') return u;
  return 'ALL';
}

export function validateMarketRules(cfg: unknown): { ok: true; data: MarketRulesConfig } | { ok: false; error: string } {
  if (!cfg || typeof cfg !== 'object') return { ok: false, error: 'Rules payload must be a JSON object.' };
  const obj = cfg as Record<string, unknown>;
  if (!obj.groups || typeof obj.groups !== 'object') {
    return { ok: false, error: 'Missing groups object.' };
  }
  const cleanGroups: Record<string, MarketRuleRow[]> = {};
  for (const [groupName, rows] of Object.entries(obj.groups as Record<string, unknown>)) {
    if (!Array.isArray(rows)) return { ok: false, error: `Group "${groupName}" must be an array.` };
    const seenKeyRev = new Set<string>();
    const cleanRows: MarketRuleRow[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] as Record<string, unknown>;
      const key = String(r?.key || '').trim();
      const label = String(r?.label || key).trim();
      const rawVal = r?.value;
      const effectiveFrom = String(r?.effectiveFrom || '').trim();
      const effectiveToRaw = r?.effectiveTo;
      const announcedOnRaw = r?.announcedOn;
      const source = String(r?.source || r?.sourceUrl || 'unverified').trim();
      const sourceUrl = typeof r?.sourceUrl === 'string' ? r.sourceUrl.trim() : source.startsWith('http') ? source : '';
      const lastVerified = String(r?.lastVerified || '').trim();
      const exchange = normalizeExchange(r?.exchange);
      const instrument = String(r?.instrument || 'ALL').trim().toUpperCase() || 'ALL';
      const segment = typeof r?.segment === 'string' && r.segment.trim() ? r.segment.trim().toUpperCase() : 'ALL';
      const revision = Number.isFinite(Number(r?.revision)) && Number(r?.revision) >= 1 ? Math.round(Number(r?.revision)) : 1;

      if (!key) return { ok: false, error: `${groupName}[${i}]: key is required.` };

      let value: MarketRuleRow['value'];
      if (ALLOW_OBJECT_OR_NULL_GROUPS.has(groupName)) {
        if (rawVal === null || rawVal === undefined) {
          value = null;
        } else if (typeof rawVal === 'object' && !Array.isArray(rawVal)) {
          value = rawVal as Record<string, unknown>;
        } else if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal >= 0) {
          value = rawVal;
        } else if (typeof rawVal === 'string' || typeof rawVal === 'boolean') {
          value = rawVal;
        } else {
          return { ok: false, error: `${groupName}[${i}] (${key}): invalid value type.` };
        }
      } else {
        const numVal = Number(rawVal);
        if (
          !Number.isFinite(numVal) ||
          numVal < 0 ||
          (NUMERIC_POSITIVE_GROUPS.has(groupName) && numVal <= 0)
        ) {
          return { ok: false, error: `${groupName}[${i}] (${key}): value must be a positive number.` };
        }
        value = numVal;
      }

      if (!isValidIsoDate(effectiveFrom)) {
        return { ok: false, error: `${groupName}[${i}] (${key}): effectiveFrom must be a valid YYYY-MM-DD date.` };
      }
      let effectiveTo: string | null = null;
      if (effectiveToRaw !== null && effectiveToRaw !== undefined && String(effectiveToRaw).trim() !== '') {
        if (!isValidIsoDate(String(effectiveToRaw).trim())) {
          return { ok: false, error: `${groupName}[${i}] (${key}): effectiveTo must be a valid YYYY-MM-DD date.` };
        }
        effectiveTo = String(effectiveToRaw).trim();
        if (effectiveTo < effectiveFrom) {
          return { ok: false, error: `${groupName}[${i}] (${key}): effectiveTo cannot precede effectiveFrom.` };
        }
      }
      let announcedOn: string | null = null;
      if (announcedOnRaw !== null && announcedOnRaw !== undefined && String(announcedOnRaw).trim() !== '') {
        if (!isValidIsoDate(String(announcedOnRaw).trim())) {
          return { ok: false, error: `${groupName}[${i}] (${key}): announcedOn must be a valid YYYY-MM-DD date.` };
        }
        announcedOn = String(announcedOnRaw).trim();
      }
      if (!isValidIsoDate(lastVerified)) {
        return { ok: false, error: `${groupName}[${i}] (${key}): lastVerified must be a valid YYYY-MM-DD date.` };
      }

      const dupKey = `${key}|${instrument}|${effectiveFrom}|${revision}`;
      if (seenKeyRev.has(dupKey)) {
        return {
          ok: false,
          error: `${groupName}: overlapping revision ${revision} on effectiveFrom ${effectiveFrom} for "${key}" (${instrument}). Add a higher revision instead of overwriting.`,
        };
      }
      seenKeyRev.add(dupKey);

      const verified =
        typeof r?.verified === 'boolean'
          ? r.verified
          : source.toLowerCase() !== 'unverified' && source.length > 0;
      const unverifiedReason =
        typeof r?.unverifiedReason === 'string' && r.unverifiedReason.trim()
          ? r.unverifiedReason.trim()
          : verified
            ? null
            : 'Source marked unverified — confirm against official exchange/SEBI circular.';

      cleanRows.push({
        key,
        label,
        value,
        unit: typeof r?.unit === 'string' ? r.unit : undefined,
        exchange,
        segment,
        instrument,
        effectiveFrom,
        effectiveTo,
        announcedOn,
        source: source || 'unverified',
        ...(sourceUrl ? { sourceUrl } : {}),
        lastVerified,
        verified,
        unverifiedReason,
        revision,
        reviewTrigger: Boolean(r?.reviewTrigger),
      });
    }
    cleanRows.sort(
      (a, b) =>
        a.key.localeCompare(b.key) ||
        a.effectiveFrom.localeCompare(b.effectiveFrom) ||
        (a.revision || 1) - (b.revision || 1)
    );
    cleanGroups[groupName] = cleanRows;
  }

  const contractCalendar: ContractExpiryEntry[] = Array.isArray(obj.contractCalendar)
    ? (obj.contractCalendar as Record<string, unknown>[])
        .filter((c) => c && typeof c.instrument === 'string' && isValidIsoDate(c.expiry) && isValidIsoDate(c.effectiveFrom))
        .map((c) => ({
          instrument: String(c.instrument).trim().toUpperCase(),
          exchange: normalizeExchange(c.exchange),
          expiry: String(c.expiry),
          contractType:
            c.contractType === 'WEEKLY' ||
            c.contractType === 'MONTHLY' ||
            c.contractType === 'QUARTERLY' ||
            c.contractType === 'HALF_YEARLY'
              ? c.contractType
              : 'MONTHLY',
          lotSize: typeof c.lotSize === 'number' && Number.isFinite(c.lotSize) && c.lotSize > 0 ? c.lotSize : null,
          effectiveFrom: String(c.effectiveFrom),
          effectiveTo: isValidIsoDate(c.effectiveTo) ? String(c.effectiveTo) : null,
          announcedOn: isValidIsoDate(c.announcedOn) ? String(c.announcedOn) : null,
          source:
            c.source === 'contract_file' || c.source === 'bhavcopy' || c.source === 'manual'
              ? c.source
              : 'manual',
          sourceUrl: typeof c.sourceUrl === 'string' ? c.sourceUrl : undefined,
          verified: Boolean(c.verified),
          unverifiedReason: typeof c.unverifiedReason === 'string' ? c.unverifiedReason : null,
        }))
    : [];

  const corporateActions: CorporateActionEntry[] = Array.isArray(obj.corporateActions)
    ? (obj.corporateActions as Record<string, unknown>[])
        .filter(
          (ca) =>
            ca &&
            typeof ca.id === 'string' &&
            typeof ca.symbol === 'string' &&
            isValidIsoDate(ca.exDate) &&
            (ca.type === 'SPLIT' || ca.type === 'BONUS' || ca.type === 'DIVIDEND' || ca.type === 'RIGHTS')
        )
        .map((ca) => ({
          id: String(ca.id).trim(),
          symbol: String(ca.symbol).trim().toUpperCase(),
          exchange: normalizeExchange(ca.exchange),
          type: ca.type as CorporateActionEntry['type'],
          exDate: String(ca.exDate),
          recordDate: isValidIsoDate(ca.recordDate) ? String(ca.recordDate) : null,
          announcedOn: isValidIsoDate(ca.announcedOn) ? String(ca.announcedOn) : null,
          ratioNum: typeof ca.ratioNum === 'number' && Number.isFinite(ca.ratioNum) ? ca.ratioNum : null,
          ratioDen: typeof ca.ratioDen === 'number' && Number.isFinite(ca.ratioDen) ? ca.ratioDen : null,
          dividendPerShare:
            typeof ca.dividendPerShare === 'number' && Number.isFinite(ca.dividendPerShare) ? ca.dividendPerShare : null,
          foAdjusted: Boolean(ca.foAdjusted),
          description: typeof ca.description === 'string' ? ca.description : undefined,
          sourceUrl: typeof ca.sourceUrl === 'string' ? ca.sourceUrl : '',
          verified: Boolean(ca.verified),
          unverifiedReason: typeof ca.unverifiedReason === 'string' ? ca.unverifiedReason : null,
        }))
    : [];

  const foBanList: FoBanEntry[] = Array.isArray(obj.foBanList)
    ? (obj.foBanList as Record<string, unknown>[])
        .filter((b) => b && isValidIsoDate(b.date) && Array.isArray(b.symbols))
        .map((b) => ({
          date: String(b.date),
          symbols: (b.symbols as unknown[]).map((s) => String(s).trim().toUpperCase()).filter(Boolean),
          announcedOn: isValidIsoDate(b.announcedOn) ? String(b.announcedOn) : null,
          sourceUrl: typeof b.sourceUrl === 'string' ? b.sourceUrl : '',
          verified: Boolean(b.verified),
          unverifiedReason: typeof b.unverifiedReason === 'string' ? b.unverifiedReason : null,
        }))
    : [];

  const completeness: Record<string, RuleCompletenessEntry> = {};
  if (obj.completeness && typeof obj.completeness === 'object') {
    for (const [k, v] of Object.entries(obj.completeness as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const entry = v as Record<string, unknown>;
      completeness[k] = {
        earliestCompleteDate: isValidIsoDate(entry.earliestCompleteDate) ? String(entry.earliestCompleteDate) : null,
        verified: Boolean(entry.verified),
        note: typeof entry.note === 'string' ? entry.note : '',
      };
    }
  }

  const holidays: ExchangeHolidayEntry[] = Array.isArray(obj.exchangeHolidays)
    ? (obj.exchangeHolidays as ExchangeHolidayEntry[]).filter(
        (h) => h && isValidIsoDate(h.date) && typeof h.name === 'string'
      )
    : [];

  const mcxHolidays: McxHolidayEntry[] | undefined = Array.isArray(obj.mcxHolidays)
    ? (obj.mcxHolidays as McxHolidayEntry[]).filter(
        (h) =>
          h &&
          isValidIsoDate(h.date) &&
          typeof h.name === 'string' &&
          typeof h.morningClosed === 'boolean' &&
          typeof h.eveningClosed === 'boolean'
      )
    : undefined;

  const store: MarketRulesConfig = {
    schemaVersion: Number(obj.schemaVersion) || 2,
    updatedAt: isValidIsoDate(obj.updatedAt) ? String(obj.updatedAt) : undefined,
    description: typeof obj.description === 'string' ? obj.description : undefined,
    groups: cleanGroups,
    contractCalendar,
    corporateActions,
    foBanList,
    completeness,
    exchangeHolidays: holidays,
    ...(mcxHolidays ? { mcxHolidays } : {}),
    calendarEventsFile:
      typeof obj.calendarEventsFile === 'string' ? obj.calendarEventsFile : 'config/calendar-events.json',
  };
  store.rulesVersion = computeRulesVersionHash(store);

  return { ok: true, data: store };
}

export function loadDefaultMarketRules(): MarketRulesConfig {
  const raw = JSON.parse(fs.readFileSync(DEFAULT_RULES_PATH, 'utf8'));
  const validated = validateMarketRules(raw);
  if (!validated.ok) throw new Error(`Invalid config/market-rules.json: ${validated.error}`);
  return validated.data;
}

export function mergeMarketRules(base: MarketRulesConfig, override: MarketRulesConfig | null): MarketRulesConfig {
  if (!override) return base;
  const mergedGroups: Record<string, MarketRuleRow[]> = {};
  const allGroupNames = new Set([...Object.keys(base.groups), ...Object.keys(override.groups)]);
  for (const name of allGroupNames) {
    const byKeyRev = new Map<string, MarketRuleRow>();
    for (const r of base.groups[name] || []) {
      byKeyRev.set(`${r.key}|${r.instrument || 'ALL'}|${r.effectiveFrom}|${r.revision || 1}`, r);
    }
    for (const r of override.groups[name] || []) {
      byKeyRev.set(`${r.key}|${r.instrument || 'ALL'}|${r.effectiveFrom}|${r.revision || 1}`, r);
    }
    mergedGroups[name] = Array.from(byKeyRev.values()).sort(
      (a, b) =>
        a.key.localeCompare(b.key) ||
        a.effectiveFrom.localeCompare(b.effectiveFrom) ||
        (a.revision || 1) - (b.revision || 1)
    );
  }
  const merged: MarketRulesConfig = {
    ...base,
    groups: mergedGroups,
    contractCalendar: [
      ...(base.contractCalendar || []),
      ...(override.contractCalendar || []),
    ],
    corporateActions: [
      ...(base.corporateActions || []),
      ...(override.corporateActions || []).filter(
        (ca) => !(base.corporateActions || []).some((b) => b.id === ca.id)
      ),
    ],
    foBanList: override.foBanList?.length ? override.foBanList : base.foBanList,
    completeness: { ...(base.completeness || {}), ...(override.completeness || {}) },
    exchangeHolidays: override.exchangeHolidays?.length ? override.exchangeHolidays : base.exchangeHolidays,
  };
  merged.rulesVersion = computeRulesVersionHash(merged);
  return merged;
}

export function loadEffectiveMarketRules(): {
  rules: MarketRulesConfig;
  hasOverride: boolean;
  overridePath: string;
  staleness: Record<string, RuleStatusAnnotation>;
} {
  const base = loadDefaultMarketRules();
  const calHolidays = syncRuntimeHolidaysFromCalendar(base.calendarEventsFile || DEFAULT_CALENDAR_PATH);
  const baseWithCal: MarketRulesConfig = {
    ...base,
    exchangeHolidays: calHolidays.exchangeHolidays.length ? calHolidays.exchangeHolidays : base.exchangeHolidays,
    mcxHolidays: calHolidays.mcxHolidays,
  };
  const rules = mergeMarketRules(baseWithCal, cachedOverride);
  rules.rulesVersion = computeRulesVersionHash(rules);

  // Sync both shared runtime resolvers so server & fnoCore use the single source of truth
  setActiveRulesStore(rules);
  setRuntimeMarketRules(rules as Parameters<typeof setRuntimeMarketRules>[0]);
  setRuntimeHolidays({
    exchangeHolidays: rules.exchangeHolidays,
    mcxHolidays: rules.mcxHolidays || calHolidays.mcxHolidays,
  });

  const storage = getStorageStatus();
  const today = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
  const todayMs = Date.parse(`${today}T00:00:00Z`);

  const staleness: Record<string, RuleStatusAnnotation> = {};
  for (const [groupName, rows] of Object.entries(rules.groups)) {
    const latestDateByKey = new Map<string, string>();
    for (const r of rows) {
      const prev = latestDateByKey.get(r.key);
      if (!prev || r.effectiveFrom > prev) latestDateByKey.set(r.key, r.effectiveFrom);
    }
    for (const r of rows) {
      const id = `${groupName}:${r.key}:${r.effectiveFrom}`;
      const ageDays = Math.floor((todayMs - Date.parse(`${r.lastVerified}T00:00:00Z`)) / 86_400_000);
      const isLatestForKey = latestDateByKey.get(r.key) === r.effectiveFrom;
      if (r.reviewTrigger && isLatestForKey && r.effectiveFrom <= today && ageDays > 90) {
        staleness[id] = {
          badge: 'red',
          reason: `Review trigger: effective ${r.effectiveFrom} passed with no newer row and last verified ${ageDays}d ago.`,
        };
      } else if (ageDays > 90 || r.verified === false || r.source.toLowerCase() === 'unverified') {
        staleness[id] = {
          badge: 'amber',
          reason:
            r.unverifiedReason ||
            (r.verified === false || r.source.toLowerCase() === 'unverified'
              ? 'Source marked "unverified" — confirm against official circular.'
              : `Last verified ${ageDays} days ago (> 90d).`),
        };
      } else {
        staleness[id] = { badge: 'ok', reason: null };
      }
    }
  }

  return {
    rules,
    hasOverride: hasCachedOverride,
    overridePath:
      storage.mode === 'database'
        ? 'DATABASE_URL (tradedesk_kv:rules_override)'
        : `${storage.description} (rules_override)`,
    staleness,
  };
}

export async function saveMarketRulesOverride(
  raw: unknown
): Promise<{ ok: true; rules: MarketRulesConfig } | { ok: false; error: string }> {
  const val = validateMarketRules(raw);
  if (!val.ok) return val;
  await getStorageAdapter().set(RULES_OVERRIDE_KEY, val.data);
  cachedOverride = val.data;
  hasCachedOverride = true;
  const merged = mergeMarketRules(loadDefaultMarketRules(), val.data);
  setActiveRulesStore(merged);
  setRuntimeMarketRules(merged as Parameters<typeof setRuntimeMarketRules>[0]);
  return { ok: true, rules: merged };
}

export async function clearMarketRulesOverride(): Promise<void> {
  await getStorageAdapter().delete(RULES_OVERRIDE_KEY);
  cachedOverride = null;
  hasCachedOverride = false;
  loadEffectiveMarketRules();
}

export function getRuleValue(
  rules: MarketRulesConfig,
  group: string,
  key: string,
  asOfDate?: string
): number | null {
  const rows = rules.groups[group] || [];
  const d = normalizeIsoDate(asOfDate);
  let chosen: MarketRuleRow | null = null;
  for (const r of rows) {
    if (r.key !== key) continue;
    if (r.effectiveTo && r.effectiveTo < d) continue;
    if (r.effectiveFrom <= d && (!chosen || r.effectiveFrom > chosen.effectiveFrom || (r.effectiveFrom === chosen.effectiveFrom && (r.revision || 1) >= (chosen.revision || 1)))) {
      chosen = r;
    }
  }
  return chosen && typeof chosen.value === 'number' ? chosen.value : null;
}

/**
 * Resolves the monthly/quarterly expiry date for an instrument using:
 * 1. Exchange contract files / historical bhavcopy (`contractCalendar`) first (not estimated).
 * 2. Dated `expiryWeekday` fallback from `rulesAsOf` shifted backward on exchange holidays (marked `estimated: true`).
 */
export function resolveExpiryDate(
  instrument: string,
  year: number,
  month1: number,
  options?: {
    contractType?: 'MONTHLY' | 'QUARTERLY';
    decisionDate?: string;
    rules?: MarketRulesConfig | null;
  }
): {
  expiry: string;
  estimated: boolean;
  source: 'contract_file' | 'bhavcopy' | 'manual' | 'weekday_fallback';
  holidayShifted: boolean;
  reason: string | null;
} {
  const store = options?.rules || getActiveRulesStore() || loadEffectiveMarketRules().rules;
  const inst = String(instrument || 'NIFTY').trim().toUpperCase();
  const exchange = inferExchangeForInstrument(inst);
  const ym = `${year}-${String(month1).padStart(2, '0')}`;
  const decision = options?.decisionDate ? normalizeIsoDate(options.decisionDate) : null;

  // 1. Check contractCalendar (bhavcopy / exchange contract file) first
  const match = (store.contractCalendar || []).find(
    (c) =>
      c.instrument.toUpperCase() === inst &&
      c.expiry.startsWith(ym) &&
      (!options?.contractType || c.contractType === options.contractType) &&
      (!decision || !c.announcedOn || c.announcedOn <= decision)
  );
  if (match) {
    return {
      expiry: match.expiry,
      estimated: false,
      source: match.source,
      holidayShifted: false,
      reason: match.verified ? null : match.unverifiedReason || 'Unverified contract calendar entry.',
    };
  }

  // 2. Fallback to dated weekday rule (shifted backward on exchange holidays)
  const monthMid = `${ym}-15`;
  const resolved = rulesAsOf(monthMid, inst, { decisionDate: decision || monthMid, rules: store });
  const weekday = resolved.expiryWeekday ?? 2;
  const shifted = computeLastWeekdayWithHolidayShift(year, month1, weekday, resolved.holidays, exchange);
  return {
    expiry: shifted.expiry,
    estimated: true,
    source: 'weekday_fallback',
    holidayShifted: shifted.holidayShifted,
    reason: shifted.shiftReason
      ? `Estimated (weekday fallback): ${shifted.shiftReason}`
      : 'Estimated (weekday fallback — no contract file/bhavcopy entry for period)',
  };
}

/**
 * Resolves lot size via `rulesAsOf` (contractCalendar overrides static indexLots/mcxContracts).
 */
export function resolveLotSize(
  instrument: string,
  asOfDate: string,
  options?: { decisionDate?: string; rules?: MarketRulesConfig | null }
): { lotSize: number | null; estimated: boolean; verified: boolean; rulesVersion: string } {
  const store = options?.rules || getActiveRulesStore() || loadEffectiveMarketRules().rules;
  const res = rulesAsOf(asOfDate, instrument, { decisionDate: options?.decisionDate, rules: store });
  const unv = res.unverifiedOrEstimated.some((n) => n.group === 'indexLots' || n.group === 'mcxContracts' || n.group === 'contractCalendar');
  return {
    lotSize: res.lotSize,
    estimated: false,
    verified: res.lotSize !== null && !unv,
    rulesVersion: res.rulesVersion,
  };
}

// Initialize store synchronously on import so tests and server routes immediately have CAS/expiry rules
try {
  loadEffectiveMarketRules();
} catch {
  // leave null if config missing
}
