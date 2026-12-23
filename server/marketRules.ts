import fs from 'node:fs';
import path from 'node:path';
import { getStorageAdapter, getStorageStatus } from './storage';
import {
  setRuntimeHolidays,
  type ExchangeHoliday,
  type McxHoliday,
} from '../src/lib/fnoCore';

export interface MarketRuleRow {
  key: string;
  label: string;
  value: number;
  unit?: string;
  effectiveFrom: string; // YYYY-MM-DD
  source: string;
  lastVerified: string; // YYYY-MM-DD
  reviewTrigger?: boolean;
}

export interface MarketRulesConfig {
  schemaVersion: number;
  description?: string;
  groups: Record<string, MarketRuleRow[]>;
  exchangeHolidays: ExchangeHoliday[];
  mcxHolidays?: McxHoliday[];
  calendarEventsFile?: string;
}

export interface RuleStatusAnnotation {
  badge: 'ok' | 'amber' | 'red';
  reason: string | null;
}

const DEFAULT_RULES_PATH = path.resolve(process.cwd(), 'config/market-rules.json');
const DEFAULT_CALENDAR_PATH = path.resolve(process.cwd(), 'config/calendar-events.json');
const RULES_OVERRIDE_KEY = 'rules_override';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

// Immediately populate server-side runtime holidays on module import (server + tests).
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
        return;
      }
    }
    cachedOverride = null;
    hasCachedOverride = false;
  } catch {
    cachedOverride = null;
    hasCachedOverride = false;
  }
}

function isValidIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !ISO_DATE_RE.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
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
    const seenKeyDate = new Set<string>();
    const cleanRows: MarketRuleRow[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] as Record<string, unknown>;
      const key = String(r?.key || '').trim();
      const label = String(r?.label || key).trim();
      const value = Number(r?.value);
      const effectiveFrom = String(r?.effectiveFrom || '').trim();
      const source = String(r?.source || 'unverified').trim();
      const lastVerified = String(r?.lastVerified || '').trim();
      if (!key) return { ok: false, error: `${groupName}[${i}]: key is required.` };
      if (!Number.isFinite(value) || value < 0 || (groupName !== 'charges' && groupName !== 'tradingSchedule' && value <= 0)) {
        return { ok: false, error: `${groupName}[${i}] (${key}): value must be a positive number.` };
      }
      if (!isValidIsoDate(effectiveFrom)) {
        return { ok: false, error: `${groupName}[${i}] (${key}): effectiveFrom must be a valid YYYY-MM-DD date.` };
      }
      if (!isValidIsoDate(lastVerified)) {
        return { ok: false, error: `${groupName}[${i}] (${key}): lastVerified must be a valid YYYY-MM-DD date.` };
      }
      const dupKey = `${key}|${effectiveFrom}`;
      if (seenKeyDate.has(dupKey)) {
        return { ok: false, error: `${groupName}: overlapping effectiveFrom date ${effectiveFrom} for "${key}".` };
      }
      seenKeyDate.add(dupKey);
      cleanRows.push({
        key,
        label,
        value,
        unit: typeof r?.unit === 'string' ? r.unit : undefined,
        effectiveFrom,
        source: source || 'unverified',
        lastVerified,
        reviewTrigger: Boolean(r?.reviewTrigger),
      });
    }
    cleanRows.sort((a, b) => a.key.localeCompare(b.key) || a.effectiveFrom.localeCompare(b.effectiveFrom));
    cleanGroups[groupName] = cleanRows;
  }

  const holidays = Array.isArray(obj.exchangeHolidays)
    ? (obj.exchangeHolidays as Array<{ date: string; name: string; exchange?: string }>).filter(
        (h) => h && isValidIsoDate(h.date) && typeof h.name === 'string'
      )
    : [];

  const mcxHolidays = Array.isArray(obj.mcxHolidays)
    ? (obj.mcxHolidays as McxHoliday[]).filter(
        (h) =>
          h &&
          isValidIsoDate(h.date) &&
          typeof h.name === 'string' &&
          typeof h.morningClosed === 'boolean' &&
          typeof h.eveningClosed === 'boolean'
      )
    : undefined;

  return {
    ok: true,
    data: {
      schemaVersion: Number(obj.schemaVersion) || 1,
      description: typeof obj.description === 'string' ? obj.description : undefined,
      groups: cleanGroups,
      exchangeHolidays: holidays,
      ...(mcxHolidays ? { mcxHolidays } : {}),
      calendarEventsFile: typeof obj.calendarEventsFile === 'string' ? obj.calendarEventsFile : 'config/calendar-events.json',
    },
  };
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
    const byKeyDate = new Map<string, MarketRuleRow>();
    for (const r of base.groups[name] || []) byKeyDate.set(`${r.key}|${r.effectiveFrom}`, r);
    for (const r of override.groups[name] || []) byKeyDate.set(`${r.key}|${r.effectiveFrom}`, r);
    mergedGroups[name] = Array.from(byKeyDate.values()).sort(
      (a, b) => a.key.localeCompare(b.key) || a.effectiveFrom.localeCompare(b.effectiveFrom)
    );
  }
  return {
    ...base,
    groups: mergedGroups,
    exchangeHolidays: override.exchangeHolidays?.length ? override.exchangeHolidays : base.exchangeHolidays,
  };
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
      } else if (ageDays > 90 || r.source.toLowerCase() === 'unverified') {
        staleness[id] = {
          badge: 'amber',
          reason: r.source.toLowerCase() === 'unverified'
            ? 'Source marked "unverified" — confirm against official circular.'
            : `Last verified ${ageDays} days ago (> 90d).`,
        };
      } else {
        staleness[id] = { badge: 'ok', reason: null };
      }
    }
  }

  return {
    rules,
    hasOverride: hasCachedOverride,
    overridePath: storage.mode === 'database' ? 'DATABASE_URL (tradedesk_kv:rules_override)' : `${storage.description} (rules_override)`,
    staleness,
  };
}

export async function saveMarketRulesOverride(raw: unknown): Promise<{ ok: true; rules: MarketRulesConfig } | { ok: false; error: string }> {
  const val = validateMarketRules(raw);
  if (!val.ok) return val;
  await getStorageAdapter().set(RULES_OVERRIDE_KEY, val.data);
  cachedOverride = val.data;
  hasCachedOverride = true;
  return { ok: true, rules: mergeMarketRules(loadDefaultMarketRules(), val.data) };
}

export async function clearMarketRulesOverride(): Promise<void> {
  await getStorageAdapter().delete(RULES_OVERRIDE_KEY);
  cachedOverride = null;
  hasCachedOverride = false;
}

export function getRuleValue(
  rules: MarketRulesConfig,
  group: string,
  key: string,
  asOfDate?: string
): number | null {
  const rows = rules.groups[group] || [];
  const d = (asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  let chosen: MarketRuleRow | null = null;
  for (const r of rows) {
    if (r.key !== key) continue;
    if (r.effectiveFrom <= d && (!chosen || r.effectiveFrom >= chosen.effectiveFrom)) {
      chosen = r;
    }
  }
  return chosen ? chosen.value : null;
}
