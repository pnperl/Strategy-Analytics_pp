import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getStorageAdapter } from './storage';
import {
  evaluateRulesFreshness,
  getIstDateStr,
  isValidIsoDateStr,
  type RulesFreshnessResult,
  type RulesSyncSourceReport,
  type RulesSyncStatusFile,
} from '../src/lib/rulesFreshness';
import {
  loadEffectiveMarketRules,
  saveMarketRulesOverride,
  type ContractExpiryEntry,
  type CorporateActionEntry,
  type FoBanEntry,
  type MarketRulesConfig,
} from './marketRules';
import type { ExchangeHolidayEntry, McxHolidayEntry, RuleExchange } from '../src/lib/rulesResolver';
import { runDailyRulesSync } from '../scripts/update-market-rules.mjs';

const DEFAULT_SYNC_STATUS_PATH = path.resolve(process.cwd(), 'config/rules-sync-status.json');
const EMERGENCY_OVERRIDES_KEY = 'emergency_overrides';
const CSV_SYNC_LOG_KEY = 'csv_sync_overrides';
const AUTO_SYNC_STATUS_KEY = 'auto_sync_status';
const DEFAULT_AUTO_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_CSV_BYTES = 512 * 1024;
const MAX_CSV_ROWS = 2000;
const SAFE_ID_RE = /^[a-zA-Z0-9_.-]{1,80}$/;

export type CsvDatasetType = 'holidays' | 'contracts' | 'corporateActions' | 'foBan';

export interface EmergencyClosureOverride {
  id: string;
  date: string; // YYYY-MM-DD
  exchange: 'NSE' | 'BSE' | 'MCX' | 'ALL';
  name: string;
  sourceUrl: string;
  reason: string;
  morningClosed?: boolean;
  eveningClosed?: boolean;
  createdAt: string; // ISO timestamp
}

interface CsvSyncOverrideRecord {
  lastUploadedAt: string;
  lastUploadedDate: string; // YYYY-MM-DD (IST)
  exchangesCovered: Array<'NSE' | 'BSE' | 'MCX'>;
  datasetCounts: Partial<Record<CsvDatasetType, number>>;
}

let cachedEmergencyOverrides: EmergencyClosureOverride[] = [];
let cachedCsvSyncRecord: CsvSyncOverrideRecord | null = null;
let cachedAutoSyncStatus: RulesSyncStatusFile | null = null;
let testSyncStatusOverride: RulesSyncStatusFile | null = null;
let inFlightAutoSync: Promise<{ ok: boolean; status: RulesSyncStatusFile; summary: string }> | null = null;
let autoSyncTimer: ReturnType<typeof setInterval> | null = null;

export function validateHttpSourceUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Official sourceUrl (http/https) is required.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length > 1000) {
    return { ok: false, error: 'sourceUrl is too long.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'sourceUrl must be a valid URL starting with https:// or http://.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'sourceUrl must use http:// or https://.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return { ok: false, error: 'sourceUrl must point to a public official source, not a local address.' };
  }
  return { ok: true, url: parsed.toString() };
}

function normalizeExchangeStrict(raw: unknown): 'NSE' | 'BSE' | 'MCX' | 'ALL' {
  const u = String(raw || 'ALL').trim().toUpperCase();
  if (u === 'NSE' || u === 'BSE' || u === 'MCX' || u === 'ALL') return u;
  return 'ALL';
}

export async function initRulesSyncStorage(): Promise<void> {
  try {
    const adapter = getStorageAdapter();
    const rawOverrides = await adapter.get<unknown>(EMERGENCY_OVERRIDES_KEY);
    if (Array.isArray(rawOverrides)) {
      cachedEmergencyOverrides = rawOverrides.filter(
        (o): o is EmergencyClosureOverride =>
          Boolean(o) &&
          typeof o.id === 'string' &&
          SAFE_ID_RE.test(o.id) &&
          isValidIsoDateStr(o.date) &&
          typeof o.name === 'string' &&
          typeof o.sourceUrl === 'string' &&
          typeof o.reason === 'string'
      );
    }
    const rawCsv = await adapter.get<unknown>(CSV_SYNC_LOG_KEY);
    if (rawCsv && typeof rawCsv === 'object') {
      const rec = rawCsv as CsvSyncOverrideRecord;
      if (isValidIsoDateStr(rec.lastUploadedDate) && Array.isArray(rec.exchangesCovered)) {
        cachedCsvSyncRecord = rec;
      }
    }
    const rawAuto = await adapter.get<unknown>(AUTO_SYNC_STATUS_KEY);
    if (rawAuto && typeof rawAuto === 'object') {
      const rec = rawAuto as RulesSyncStatusFile;
      if (rec.sources && typeof rec.sources === 'object') {
        cachedAutoSyncStatus = rec;
      }
    }
  } catch {
    // non-fatal during isolated unit tests
  }
}

export function setRulesSyncStatusForTest(status: RulesSyncStatusFile | null): void {
  testSyncStatusOverride = status;
}

export function loadRulesSyncStatus(filePath = DEFAULT_SYNC_STATUS_PATH): RulesSyncStatusFile {
  if (testSyncStatusOverride) return testSyncStatusOverride;
  let base: RulesSyncStatusFile;
  try {
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
    base = JSON.parse(fs.readFileSync(resolved, 'utf8')) as RulesSyncStatusFile;
  } catch {
    return {
      schemaVersion: 1,
      lastUpdated: null,
      lastRunAt: null,
      maxTradingDays: 2,
      sources: {
        NSE: {
          exchange: 'NSE',
          status: 'failed',
          lastUpdated: null,
          lastAttemptAt: null,
          httpStatus: null,
          message: 'config/rules-sync-status.json missing or unreadable.',
          csvFallbackHint: 'Upload official NSE CSV in Market Rules.',
        },
        BSE: {
          exchange: 'BSE',
          status: 'failed',
          lastUpdated: null,
          lastAttemptAt: null,
          httpStatus: null,
          message: 'config/rules-sync-status.json missing or unreadable.',
          csvFallbackHint: 'Upload official BSE CSV in Market Rules.',
        },
        MCX: {
          exchange: 'MCX',
          status: 'failed',
          lastUpdated: null,
          lastAttemptAt: null,
          httpStatus: null,
          message: 'config/rules-sync-status.json missing or unreadable.',
          csvFallbackHint: 'Upload official MCX CSV in Market Rules.',
        },
      },
    };
  }

  // Merge latest automated background sync status (by freshest lastUpdated date per exchange)
  let merged: RulesSyncStatusFile = base;
  if (cachedAutoSyncStatus?.sources) {
    const sources = { ...merged.sources };
    for (const ex of ['NSE', 'BSE', 'MCX'] as const) {
      const autoSrc = cachedAutoSyncStatus.sources[ex];
      const curSrc = sources[ex];
      if (!autoSrc) continue;
      if (
        !curSrc ||
        (autoSrc.lastUpdated && (!curSrc.lastUpdated || autoSrc.lastUpdated >= curSrc.lastUpdated)) ||
        (autoSrc.lastAttemptAt && (!curSrc.lastAttemptAt || autoSrc.lastAttemptAt > curSrc.lastAttemptAt))
      ) {
        sources[ex] = autoSrc;
      }
    }
    const dates = (['NSE', 'BSE', 'MCX'] as const)
      .map((k) => sources[k]?.lastUpdated)
      .filter((d): d is string => Boolean(d && isValidIsoDateStr(d)))
      .sort();
    merged = {
      ...merged,
      lastRunAt:
        cachedAutoSyncStatus.lastRunAt && (!merged.lastRunAt || cachedAutoSyncStatus.lastRunAt > merged.lastRunAt)
          ? cachedAutoSyncStatus.lastRunAt
          : merged.lastRunAt,
      lastUpdated: dates.length === 3 ? dates[0] : merged.lastUpdated,
      sources,
      notes: cachedAutoSyncStatus.notes || merged.notes,
    };
  }

  // Merge manual CSV upload confirmations without hiding automated block notices
  if (!cachedCsvSyncRecord) return merged;

  const sources = { ...merged.sources };
  for (const ex of cachedCsvSyncRecord.exchangesCovered) {
    const cur = sources[ex];
    if (!cur) continue;
    if (!cur.lastUpdated || cachedCsvSyncRecord.lastUploadedDate > cur.lastUpdated) {
      sources[ex] = {
        ...cur,
        status: 'ok',
        lastUpdated: cachedCsvSyncRecord.lastUploadedDate,
        lastAttemptAt: cachedCsvSyncRecord.lastUploadedAt,
        message: `Updated via admin CSV upload on ${cachedCsvSyncRecord.lastUploadedDate}.`,
      } satisfies RulesSyncSourceReport;
    }
  }
  const dates = (['NSE', 'BSE', 'MCX'] as const)
    .map((k) => sources[k]?.lastUpdated)
    .filter((d): d is string => Boolean(d && isValidIsoDateStr(d)))
    .sort();
  return {
    ...merged,
    lastUpdated: dates.length === 3 ? dates[0] : merged.lastUpdated,
    sources,
  };
}

/**
 * Runs the compliant automated market-rules sync in the background and persists
 * fresh holidays, daily F&O ban list, and BSE/MCX contract expiries.
 */
export async function runAutomatedRulesSyncInBackground(reason = 'scheduled'): Promise<{
  ok: boolean;
  status: RulesSyncStatusFile;
  summary: string;
}> {
  if (inFlightAutoSync) return inFlightAutoSync;
  inFlightAutoSync = (async () => {
    const previousStatus = loadRulesSyncStatus();
    const effective = loadEffectiveMarketRules().rules;
    const runSyncTyped = runDailyRulesSync as unknown as (opts: {
      previousStatus?: RulesSyncStatusFile | null;
      existingRules?: MarketRulesConfig;
      nowIso?: string;
      usePublicFallbacks?: boolean;
    }) => Promise<{
      nextStatus: RulesSyncStatusFile;
      anyBlockedOrFailed: boolean;
      parsedData: {
        exchangeHolidays: ExchangeHolidayEntry[];
        mcxHolidays: McxHolidayEntry[];
        foBan: FoBanEntry | null;
        contracts: ContractExpiryEntry[];
      };
    }>;
    const result = await runSyncTyped({
      previousStatus,
      existingRules: effective,
      nowIso: new Date().toISOString(),
      usePublicFallbacks: true,
    });

    const nextExchangeHolidays = [...(effective.exchangeHolidays || [])];
    const nextMcxHolidays = [...(effective.mcxHolidays || [])];
    const nextContracts = [...(effective.contractCalendar || [])];
    const nextBans = [...(effective.foBanList || [])];

    let holAdded = 0;
    let contractAdded = 0;
    let banUpdated = 0;

    for (const h of result.parsedData.exchangeHolidays || []) {
      const ex = String(h.exchange || 'ALL').toUpperCase();
      if (!nextExchangeHolidays.some((x) => x.date === h.date && String(x.exchange || 'ALL').toUpperCase() === ex)) {
        nextExchangeHolidays.push(h);
        holAdded++;
      }
    }
    for (const mh of result.parsedData.mcxHolidays || []) {
      if (!nextMcxHolidays.some((x) => x.date === mh.date)) {
        nextMcxHolidays.push(mh);
        holAdded++;
      }
    }
    for (const c of result.parsedData.contracts || []) {
      if (
        !nextContracts.some(
          (x) => x.instrument === c.instrument && x.expiry === c.expiry && x.contractType === c.contractType
        )
      ) {
        nextContracts.push(c);
        contractAdded++;
      }
    }
    if (result.parsedData.foBan && isValidIsoDateStr(result.parsedData.foBan.date)) {
      const ban = result.parsedData.foBan;
      const idx = nextBans.findIndex((b) => b.date === ban.date);
      if (idx >= 0) {
        nextBans[idx] = ban;
      } else {
        nextBans.push(ban);
      }
      banUpdated = ban.symbols.length;
    }

    if (holAdded > 0 || contractAdded > 0 || result.parsedData.foBan) {
      nextExchangeHolidays.sort((a, b) => a.date.localeCompare(b.date));
      nextMcxHolidays.sort((a, b) => a.date.localeCompare(b.date));
      nextContracts.sort((a, b) => a.expiry.localeCompare(b.expiry) || a.instrument.localeCompare(b.instrument));
      nextBans.sort((a, b) => a.date.localeCompare(b.date));
      const nextStore: MarketRulesConfig = {
        ...effective,
        exchangeHolidays: nextExchangeHolidays,
        mcxHolidays: nextMcxHolidays,
        contractCalendar: nextContracts,
        foBanList: nextBans,
      };
      await saveMarketRulesOverride(nextStore);
    }

    cachedAutoSyncStatus = result.nextStatus;
    try {
      await getStorageAdapter().set(AUTO_SYNC_STATUS_KEY, cachedAutoSyncStatus);
    } catch {
      // non-fatal
    }
    // Keep config/rules-sync-status.json updated on normal server runs (skip during temp-dir test runs)
    if (!process.env.APP_STORAGE_DIR) {
      try {
        fs.writeFileSync(DEFAULT_SYNC_STATUS_PATH, JSON.stringify(result.nextStatus, null, 2) + '\n', 'utf8');
      } catch {
        // read-only filesystem fallback is handled by cachedAutoSyncStatus in storage
      }
    }

    const ok = !result.anyBlockedOrFailed;
    const summary = ok
      ? `Automated sync OK (${reason}) — +${holAdded} holiday(s), ${banUpdated} F&O ban symbol(s), +${contractAdded} contract(s).`
      : `Automated sync partial (${reason}) — ${result.nextStatus.notes || 'some sources unavailable'}`;
    if (ok) {
      console.log(`[TradeDesk Rules Sync] ${summary}`);
    } else {
      console.warn(`[TradeDesk Rules Sync] ${summary}`);
    }
    return { ok, status: result.nextStatus, summary };
  })().finally(() => {
    inFlightAutoSync = null;
  });
  return inFlightAutoSync;
}

export function startAutomatedRulesSyncLoop(intervalMs = DEFAULT_AUTO_SYNC_INTERVAL_MS): void {
  if (autoSyncTimer) return;
  void runAutomatedRulesSyncInBackground('startup').catch((err) => {
    console.warn('[TradeDesk Rules Sync] Startup sync failed:', err instanceof Error ? err.message : String(err));
  });
  autoSyncTimer = setInterval(() => {
    void runAutomatedRulesSyncInBackground('interval').catch((err) => {
      console.warn('[TradeDesk Rules Sync] Scheduled sync failed:', err instanceof Error ? err.message : String(err));
    });
  }, Math.max(15 * 60 * 1000, intervalMs));
  autoSyncTimer.unref?.();
}

export function getEmergencyOverrides(): EmergencyClosureOverride[] {
  return [...cachedEmergencyOverrides];
}

export function getRulesFreshnessStatus(nowDateIso?: string): {
  syncStatus: RulesSyncStatusFile;
  freshness: RulesFreshnessResult;
  emergencyOverrides: EmergencyClosureOverride[];
  blockedSources: RulesSyncSourceReport[];
} {
  const syncStatus = loadRulesSyncStatus();
  let holidays: ExchangeHolidayEntry[] = [];
  let mcxHolidays: McxHolidayEntry[] = [];
  try {
    const effective = loadEffectiveMarketRules().rules;
    holidays = effective.exchangeHolidays || [];
    mcxHolidays = effective.mcxHolidays || [];
  } catch {
    // ignore if rules file missing in unit test
  }
  const freshness = evaluateRulesFreshness(syncStatus, {
    nowDateIso: nowDateIso || getIstDateStr(),
    maxTradingDays: syncStatus.maxTradingDays || 2,
    holidays,
    mcxHolidays,
  });
  return {
    syncStatus,
    freshness,
    emergencyOverrides: getEmergencyOverrides(),
    blockedSources: freshness.blockedSources,
  };
}

export async function addEmergencyOverride(input: {
  date: unknown;
  exchange: unknown;
  name: unknown;
  sourceUrl: unknown;
  reason: unknown;
  morningClosed?: unknown;
  eveningClosed?: unknown;
}): Promise<{ ok: true; override: EmergencyClosureOverride } | { ok: false; error: string }> {
  const date = String(input.date || '').trim();
  if (!isValidIsoDateStr(date)) {
    return { ok: false, error: 'Valid YYYY-MM-DD date is required.' };
  }
  const urlCheck = validateHttpSourceUrl(input.sourceUrl);
  if (!urlCheck.ok) return urlCheck;

  const reason = String(input.reason || '').trim();
  if (reason.length < 5 || reason.length > 500) {
    return { ok: false, error: 'Reason must be between 5 and 500 characters.' };
  }
  const name = String(input.name || '').trim().slice(0, 120) || 'Emergency Closure';
  const exchange = normalizeExchangeStrict(input.exchange);
  const morningClosed = typeof input.morningClosed === 'boolean' ? input.morningClosed : true;
  const eveningClosed = typeof input.eveningClosed === 'boolean' ? input.eveningClosed : true;

  const override: EmergencyClosureOverride = {
    id: `ovr_${date}_${exchange}_${crypto.randomBytes(4).toString('hex')}`,
    date,
    exchange,
    name,
    sourceUrl: urlCheck.url,
    reason,
    morningClosed: exchange === 'MCX' || exchange === 'ALL' ? morningClosed : undefined,
    eveningClosed: exchange === 'MCX' || exchange === 'ALL' ? eveningClosed : undefined,
    createdAt: new Date().toISOString(),
  };

  // Apply to effective rules override (append-only, preserves existing holidays)
  const effective = loadEffectiveMarketRules().rules;
  const nextExchangeHolidays = [...(effective.exchangeHolidays || [])];
  const nextMcxHolidays = [...(effective.mcxHolidays || [])];

  if (exchange === 'NSE' || exchange === 'BSE' || exchange === 'ALL') {
    const exists = nextExchangeHolidays.some(
      (h) => h.date === date && String(h.exchange || 'ALL').toUpperCase() === exchange
    );
    if (!exists) {
      nextExchangeHolidays.push({
        date,
        name: `${name} (Emergency Override)`,
        exchange,
        source: `Manual override: ${reason}`,
        sourceUrl: urlCheck.url,
        verified: true,
      });
      nextExchangeHolidays.sort((a, b) => a.date.localeCompare(b.date));
    }
  }
  if (exchange === 'MCX' || exchange === 'ALL') {
    const exists = nextMcxHolidays.some((h) => h.date === date);
    if (!exists) {
      nextMcxHolidays.push({
        date,
        name: `${name} (Emergency Override)`,
        morningClosed,
        eveningClosed,
        source: `Manual override: ${reason}`,
        sourceUrl: urlCheck.url,
        verified: true,
      });
      nextMcxHolidays.sort((a, b) => a.date.localeCompare(b.date));
    }
  }

  const nextStore: MarketRulesConfig = {
    ...effective,
    exchangeHolidays: nextExchangeHolidays,
    mcxHolidays: nextMcxHolidays,
  };
  const saved = await saveMarketRulesOverride(nextStore);
  if (!saved.ok) return saved;

  cachedEmergencyOverrides = [override, ...cachedEmergencyOverrides];
  await getStorageAdapter().set(EMERGENCY_OVERRIDES_KEY, cachedEmergencyOverrides);
  return { ok: true, override };
}

export async function removeEmergencyOverride(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const cleanId = String(id || '').trim();
  if (!SAFE_ID_RE.test(cleanId)) {
    return { ok: false, error: 'Invalid override ID.' };
  }
  const target = cachedEmergencyOverrides.find((o) => o.id === cleanId);
  if (!target) {
    return { ok: false, error: 'Emergency override not found.' };
  }
  cachedEmergencyOverrides = cachedEmergencyOverrides.filter((o) => o.id !== cleanId);
  await getStorageAdapter().set(EMERGENCY_OVERRIDES_KEY, cachedEmergencyOverrides);

  // Rebuild rules override without the removed emergency holiday entry
  const effective = loadEffectiveMarketRules().rules;
  const nextExchangeHolidays = (effective.exchangeHolidays || []).filter(
    (h) => !(h.date === target.date && h.sourceUrl === target.sourceUrl && String(h.name || '').includes('(Emergency Override)'))
  );
  const nextMcxHolidays = (effective.mcxHolidays || []).filter(
    (h) => !(h.date === target.date && h.sourceUrl === target.sourceUrl && String(h.name || '').includes('(Emergency Override)'))
  );
  const saved = await saveMarketRulesOverride({
    ...effective,
    exchangeHolidays: nextExchangeHolidays,
    mcxHolidays: nextMcxHolidays,
  });
  if (!saved.ok) return saved;
  return { ok: true };
}

/**
 * RFC-4180 aware CSV line parser (handles quoted fields and escaped quotes "").
 */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function toBool(raw: string | undefined, fallback = false): boolean {
  if (!raw) return fallback;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes' || v === 'y') return true;
  if (v === 'false' || v === '0' || v === 'no' || v === 'n') return false;
  return fallback;
}

export interface CsvParseResult<T = Record<string, unknown>> {
  ok: true;
  datasetType: CsvDatasetType;
  rows: T[];
  exchangesCovered: Array<'NSE' | 'BSE' | 'MCX'>;
}

export function parseAndValidateRulesCsv(
  datasetType: unknown,
  csvText: unknown
): CsvParseResult | { ok: false; error: string } {
  if (
    datasetType !== 'holidays' &&
    datasetType !== 'contracts' &&
    datasetType !== 'corporateActions' &&
    datasetType !== 'foBan'
  ) {
    return {
      ok: false,
      error: 'datasetType must be one of: holidays, contracts, corporateActions, foBan.',
    };
  }
  if (typeof csvText !== 'string' || !csvText.trim()) {
    return { ok: false, error: 'CSV content is empty.' };
  }
  if (Buffer.byteLength(csvText, 'utf8') > MAX_CSV_BYTES) {
    return { ok: false, error: `CSV exceeds maximum size of ${MAX_CSV_BYTES / 1024} KB.` };
  }
  const matrix = parseCsvRows(csvText);
  if (matrix.length < 2) {
    return { ok: false, error: 'CSV must include a header row and at least one data row.' };
  }
  if (matrix.length - 1 > MAX_CSV_ROWS) {
    return { ok: false, error: `CSV exceeds maximum of ${MAX_CSV_ROWS} data rows.` };
  }

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const col = (r: string[], name: string): string => {
    const idx = headers.indexOf(name.toLowerCase());
    return idx >= 0 && idx < r.length ? r[idx].trim() : '';
  };

  const exchangesSet = new Set<'NSE' | 'BSE' | 'MCX'>();
  const trackExchange = (ex: RuleExchange) => {
    if (ex === 'ALL') {
      exchangesSet.add('NSE');
      exchangesSet.add('BSE');
      exchangesSet.add('MCX');
    } else if (ex === 'NSE' || ex === 'BSE' || ex === 'MCX') {
      exchangesSet.add(ex);
    }
  };

  if (datasetType === 'holidays') {
    if (!headers.includes('date') || !headers.includes('name')) {
      return { ok: false, error: 'holidays CSV requires headers: date,name[,exchange,morningClosed,eveningClosed,sourceUrl]' };
    }
    const parsed: Array<Record<string, unknown>> = [];
    for (let i = 1; i < matrix.length; i++) {
      const r = matrix[i];
      const date = col(r, 'date');
      const name = col(r, 'name');
      const exchange = normalizeExchangeStrict(col(r, 'exchange') || 'ALL');
      const rawUrl = col(r, 'sourceUrl');
      if (!isValidIsoDateStr(date)) {
        return { ok: false, error: `Row ${i + 1}: invalid date "${date}" (expected YYYY-MM-DD).` };
      }
      if (!name) {
        return { ok: false, error: `Row ${i + 1}: holiday name is required.` };
      }
      let sourceUrl = '';
      if (rawUrl) {
        const u = validateHttpSourceUrl(rawUrl);
        if (!u.ok) return { ok: false, error: `Row ${i + 1}: ${u.error}` };
        sourceUrl = u.url;
      }
      trackExchange(exchange);
      parsed.push({
        date,
        name: name.slice(0, 120),
        exchange,
        morningClosed: toBool(col(r, 'morningClosed'), true),
        eveningClosed: toBool(col(r, 'eveningClosed'), true),
        sourceUrl,
        verified: Boolean(sourceUrl),
      });
    }
    return { ok: true, datasetType, rows: parsed, exchangesCovered: Array.from(exchangesSet) };
  }

  if (datasetType === 'contracts') {
    if (!headers.includes('instrument') || !headers.includes('expiry')) {
      return {
        ok: false,
        error: 'contracts CSV requires headers: instrument,exchange,expiry,contractType,lotSize,effectiveFrom,sourceUrl',
      };
    }
    const parsed: Array<Record<string, unknown>> = [];
    for (let i = 1; i < matrix.length; i++) {
      const r = matrix[i];
      const instrument = col(r, 'instrument').toUpperCase();
      const exchange = normalizeExchangeStrict(col(r, 'exchange') || 'NSE');
      const expiry = col(r, 'expiry');
      const ctRaw = col(r, 'contractType').toUpperCase();
      const contractType =
        ctRaw === 'WEEKLY' || ctRaw === 'MONTHLY' || ctRaw === 'QUARTERLY' || ctRaw === 'HALF_YEARLY'
          ? ctRaw
          : 'MONTHLY';
      const lotStr = col(r, 'lotSize');
      const lotSize = lotStr ? Number(lotStr) : null;
      const effectiveFrom = col(r, 'effectiveFrom') || getIstDateStr();
      const rawUrl = col(r, 'sourceUrl');

      if (!instrument) return { ok: false, error: `Row ${i + 1}: instrument is required.` };
      if (!isValidIsoDateStr(expiry)) return { ok: false, error: `Row ${i + 1}: invalid expiry "${expiry}" (YYYY-MM-DD).` };
      if (!isValidIsoDateStr(effectiveFrom)) return { ok: false, error: `Row ${i + 1}: invalid effectiveFrom "${effectiveFrom}".` };
      if (lotSize !== null && (!Number.isFinite(lotSize) || lotSize <= 0)) {
        return { ok: false, error: `Row ${i + 1}: lotSize must be a positive number.` };
      }
      let sourceUrl = '';
      if (rawUrl) {
        const u = validateHttpSourceUrl(rawUrl);
        if (!u.ok) return { ok: false, error: `Row ${i + 1}: ${u.error}` };
        sourceUrl = u.url;
      }
      trackExchange(exchange);
      const entry: ContractExpiryEntry = {
        instrument,
        exchange,
        expiry,
        contractType,
        lotSize,
        effectiveFrom,
        effectiveTo: null,
        announcedOn: effectiveFrom,
        source: 'contract_file',
        ...(sourceUrl ? { sourceUrl } : {}),
        verified: Boolean(sourceUrl),
        unverifiedReason: sourceUrl ? null : 'Uploaded via CSV without sourceUrl.',
      };
      parsed.push(entry as unknown as Record<string, unknown>);
    }
    return { ok: true, datasetType, rows: parsed, exchangesCovered: Array.from(exchangesSet) };
  }

  if (datasetType === 'corporateActions') {
    if (!headers.includes('symbol') || !headers.includes('type') || !headers.includes('exdate')) {
      return {
        ok: false,
        error: 'corporateActions CSV requires headers: id,symbol,exchange,type,exDate,ratioNum,ratioDen,dividendPerShare,foAdjusted,sourceUrl',
      };
    }
    const parsed: Array<Record<string, unknown>> = [];
    for (let i = 1; i < matrix.length; i++) {
      const r = matrix[i];
      const symbol = col(r, 'symbol').toUpperCase();
      const exchange = normalizeExchangeStrict(col(r, 'exchange') || 'NSE');
      const type = col(r, 'type').toUpperCase();
      const exDate = col(r, 'exDate');
      const id = col(r, 'id') || `ca_${symbol}_${type}_${exDate}`;
      const ratioNumStr = col(r, 'ratioNum');
      const ratioDenStr = col(r, 'ratioDen');
      const divStr = col(r, 'dividendPerShare');
      const rawUrl = col(r, 'sourceUrl');

      if (!symbol) return { ok: false, error: `Row ${i + 1}: symbol is required.` };
      if (type !== 'SPLIT' && type !== 'BONUS' && type !== 'DIVIDEND' && type !== 'RIGHTS') {
        return { ok: false, error: `Row ${i + 1}: type must be SPLIT, BONUS, DIVIDEND, or RIGHTS.` };
      }
      if (!isValidIsoDateStr(exDate)) return { ok: false, error: `Row ${i + 1}: invalid exDate "${exDate}".` };
      const ratioNum = ratioNumStr ? Number(ratioNumStr) : null;
      const ratioDen = ratioDenStr ? Number(ratioDenStr) : null;
      const dividendPerShare = divStr ? Number(divStr) : null;
      if ((type === 'SPLIT' || type === 'BONUS') && (!ratioNum || ratioNum <= 0 || !ratioDen || ratioDen <= 0)) {
        return { ok: false, error: `Row ${i + 1}: ${type} requires positive ratioNum and ratioDen.` };
      }
      if (type === 'DIVIDEND' && (dividendPerShare === null || !Number.isFinite(dividendPerShare) || dividendPerShare <= 0)) {
        return { ok: false, error: `Row ${i + 1}: DIVIDEND requires positive dividendPerShare.` };
      }
      let sourceUrl = '';
      if (rawUrl) {
        const u = validateHttpSourceUrl(rawUrl);
        if (!u.ok) return { ok: false, error: `Row ${i + 1}: ${u.error}` };
        sourceUrl = u.url;
      }
      trackExchange(exchange);
      const entry: CorporateActionEntry = {
        id: id.slice(0, 80),
        symbol,
        exchange,
        type,
        exDate,
        recordDate: isValidIsoDateStr(col(r, 'recordDate')) ? col(r, 'recordDate') : null,
        announcedOn: isValidIsoDateStr(col(r, 'announcedOn')) ? col(r, 'announcedOn') : exDate,
        ratioNum,
        ratioDen,
        dividendPerShare,
        foAdjusted: toBool(col(r, 'foAdjusted'), false),
        description: col(r, 'description') || undefined,
        sourceUrl,
        verified: Boolean(sourceUrl),
        unverifiedReason: sourceUrl ? null : 'Uploaded via CSV without sourceUrl.',
      };
      parsed.push(entry as unknown as Record<string, unknown>);
    }
    return { ok: true, datasetType, rows: parsed, exchangesCovered: Array.from(exchangesSet) };
  }

  // foBan
  if (!headers.includes('date') || !headers.includes('symbols')) {
    return { ok: false, error: 'foBan CSV requires headers: date,symbols[,sourceUrl]' };
  }
  const parsed: Array<Record<string, unknown>> = [];
  for (let i = 1; i < matrix.length; i++) {
    const r = matrix[i];
    const date = col(r, 'date');
    const symbolsRaw = col(r, 'symbols');
    const rawUrl = col(r, 'sourceUrl');
    if (!isValidIsoDateStr(date)) return { ok: false, error: `Row ${i + 1}: invalid date "${date}".` };
    const symbols = symbolsRaw
      .split(/[;| ]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    let sourceUrl = '';
    if (rawUrl) {
      const u = validateHttpSourceUrl(rawUrl);
      if (!u.ok) return { ok: false, error: `Row ${i + 1}: ${u.error}` };
      sourceUrl = u.url;
    }
    trackExchange('NSE');
    const entry: FoBanEntry = {
      date,
      symbols,
      announcedOn: date,
      sourceUrl,
      verified: Boolean(sourceUrl),
      unverifiedReason: sourceUrl ? null : 'Uploaded via CSV without sourceUrl.',
    };
    parsed.push(entry as unknown as Record<string, unknown>);
  }
  return { ok: true, datasetType: 'foBan', rows: parsed, exchangesCovered: Array.from(exchangesSet) };
}

export async function ingestRulesCsv(
  datasetType: unknown,
  csvText: unknown
): Promise<
  | { ok: true; datasetType: CsvDatasetType; addedCount: number; skippedDuplicates: number; exchangesCovered: Array<'NSE' | 'BSE' | 'MCX'> }
  | { ok: false; error: string }
> {
  const parsed = parseAndValidateRulesCsv(datasetType, csvText);
  if (!parsed.ok) return parsed;

  const effective = loadEffectiveMarketRules().rules;
  let addedCount = 0;
  let skippedDuplicates = 0;

  let nextExchangeHolidays = [...(effective.exchangeHolidays || [])];
  let nextMcxHolidays = [...(effective.mcxHolidays || [])];
  let nextContracts = [...(effective.contractCalendar || [])];
  let nextActions = [...(effective.corporateActions || [])];
  let nextBans = [...(effective.foBanList || [])];

  if (parsed.datasetType === 'holidays') {
    for (const row of parsed.rows) {
      const date = String(row.date);
      const name = String(row.name);
      const ex = normalizeExchangeStrict(row.exchange);
      const sourceUrl = String(row.sourceUrl || '');
      const verified = Boolean(row.verified);
      if (ex === 'MCX' || ex === 'ALL') {
        if (nextMcxHolidays.some((h) => h.date === date)) {
          skippedDuplicates++;
        } else {
          nextMcxHolidays.push({
            date,
            name,
            morningClosed: Boolean(row.morningClosed),
            eveningClosed: Boolean(row.eveningClosed),
            source: 'Admin CSV upload',
            ...(sourceUrl ? { sourceUrl } : {}),
            verified,
          });
          addedCount++;
        }
      }
      if (ex === 'NSE' || ex === 'BSE' || ex === 'ALL') {
        if (nextExchangeHolidays.some((h) => h.date === date && String(h.exchange || 'ALL').toUpperCase() === ex)) {
          skippedDuplicates++;
        } else {
          nextExchangeHolidays.push({
            date,
            name,
            exchange: ex,
            source: 'Admin CSV upload',
            ...(sourceUrl ? { sourceUrl } : {}),
            verified,
          });
          addedCount++;
        }
      }
    }
    nextExchangeHolidays.sort((a, b) => a.date.localeCompare(b.date));
    nextMcxHolidays.sort((a, b) => a.date.localeCompare(b.date));
  } else if (parsed.datasetType === 'contracts') {
    for (const row of parsed.rows as unknown as ContractExpiryEntry[]) {
      const dup = nextContracts.some(
        (c) =>
          c.instrument === row.instrument &&
          c.expiry === row.expiry &&
          c.contractType === row.contractType
      );
      if (dup) {
        skippedDuplicates++;
      } else {
        nextContracts.push(row);
        addedCount++;
      }
    }
    nextContracts.sort((a, b) => a.expiry.localeCompare(b.expiry) || a.instrument.localeCompare(b.instrument));
  } else if (parsed.datasetType === 'corporateActions') {
    for (const row of parsed.rows as unknown as CorporateActionEntry[]) {
      if (nextActions.some((a) => a.id === row.id)) {
        skippedDuplicates++;
      } else {
        nextActions.push(row);
        addedCount++;
      }
    }
    nextActions.sort((a, b) => a.exDate.localeCompare(b.exDate) || a.symbol.localeCompare(b.symbol));
  } else if (parsed.datasetType === 'foBan') {
    for (const row of parsed.rows as unknown as FoBanEntry[]) {
      const existingIdx = nextBans.findIndex((b) => b.date === row.date);
      if (existingIdx >= 0) {
        nextBans[existingIdx] = row;
        skippedDuplicates++;
      } else {
        nextBans.push(row);
        addedCount++;
      }
    }
    nextBans.sort((a, b) => a.date.localeCompare(b.date));
  }

  const nextStore: MarketRulesConfig = {
    ...effective,
    exchangeHolidays: nextExchangeHolidays,
    mcxHolidays: nextMcxHolidays,
    contractCalendar: nextContracts,
    corporateActions: nextActions,
    foBanList: nextBans,
  };
  const saved = await saveMarketRulesOverride(nextStore);
  if (!saved.ok) return saved;

  const todayIst = getIstDateStr();
  const prevExchanges = new Set<'NSE' | 'BSE' | 'MCX'>(cachedCsvSyncRecord?.exchangesCovered || []);
  for (const ex of parsed.exchangesCovered) prevExchanges.add(ex);
  cachedCsvSyncRecord = {
    lastUploadedAt: new Date().toISOString(),
    lastUploadedDate: todayIst,
    exchangesCovered: Array.from(prevExchanges),
    datasetCounts: {
      ...(cachedCsvSyncRecord?.datasetCounts || {}),
      [parsed.datasetType]: (cachedCsvSyncRecord?.datasetCounts?.[parsed.datasetType] || 0) + addedCount,
    },
  };
  await getStorageAdapter().set(CSV_SYNC_LOG_KEY, cachedCsvSyncRecord);

  return {
    ok: true,
    datasetType: parsed.datasetType,
    addedCount,
    skippedDuplicates,
    exchangesCovered: parsed.exchangesCovered,
  };
}
