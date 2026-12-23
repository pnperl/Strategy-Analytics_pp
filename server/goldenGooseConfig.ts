import fs from 'node:fs';
import path from 'node:path';
import type { DriveParquetRef, GoldenGooseConfig, GoldenGooseRange } from '../src/lib/goldenGooseTypes';

const CONFIG_PATH = path.resolve(process.cwd(), 'config', 'golden-goose.json');
const CALENDAR_PATH = path.resolve(process.cwd(), 'config', 'calendar-events.json');
const ALLOWED_RANGES = new Set<GoldenGooseRange>(['1y', '2y', '5y', '10y']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_CONFIG: GoldenGooseConfig = {
  schemaVersion: 1,
  updatedAt: null,
  driveParquet: null,
  localVaultPath: '',
  defaults: {
    symbol: '^NSEI',
    vixSymbol: '^INDIAVIX',
    range: '5y',
    lotSize: 65,
    lots: 1,
    premiumMin: 200,
    premiumMax: 400,
    hedgeOtmPct: 2,
    rollDayOfMonth: 18,
    brokeragePerLegRs: 20,
    slippagePtsPerLeg: 1,
    useBlackoutDates: true,
    customBlackoutDates: [],
  },
};

function clampStr(v: unknown, maxLen: number): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function sanitizeDriveRef(raw: unknown): DriveParquetRef | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const fileId = clampStr(r.fileId, 200);
  const fileName = clampStr(r.fileName, 260);
  if (!fileId || !fileName || !/^[a-zA-Z0-9_-]+$/.test(fileId)) return null;
  return {
    fileId,
    fileName,
    drivePath: clampStr(r.drivePath || `My Drive/${fileName}`, 600),
    mimeType: clampStr(r.mimeType || 'application/octet-stream', 140),
    sizeBytes: Number.isFinite(Number(r.sizeBytes)) ? Math.max(0, Math.round(Number(r.sizeBytes))) : null,
    modifiedTime: r.modifiedTime ? clampStr(r.modifiedTime, 64) : null,
    savedAt: clampStr(r.savedAt || new Date().toISOString(), 64),
  };
}

export function loadGoldenGooseConfig(): GoldenGooseConfig {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return DEFAULT_CONFIG;
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) as Partial<GoldenGooseConfig>;
    const defs = (parsed.defaults || {}) as Partial<GoldenGooseConfig['defaults']>;
    return {
      schemaVersion: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      driveParquet: sanitizeDriveRef(parsed.driveParquet),
      localVaultPath: clampStr(parsed.localVaultPath || '', 500),
      defaults: {
        symbol: clampStr(defs.symbol || '^NSEI', 32) || '^NSEI',
        vixSymbol: clampStr(defs.vixSymbol || '^INDIAVIX', 32) || '^INDIAVIX',
        range: ALLOWED_RANGES.has(defs.range as GoldenGooseRange) ? (defs.range as GoldenGooseRange) : '5y',
        lotSize: Math.max(1, Math.min(10000, Math.round(Number(defs.lotSize) || 65))),
        lots: Math.max(1, Math.min(500, Math.round(Number(defs.lots) || 1))),
        premiumMin: Math.max(10, Math.min(5000, Number(defs.premiumMin) || 200)),
        premiumMax: Math.max(20, Math.min(10000, Number(defs.premiumMax) || 400)),
        hedgeOtmPct: Math.max(0.5, Math.min(10, Number(defs.hedgeOtmPct) || 2)),
        rollDayOfMonth: Math.max(1, Math.min(28, Math.round(Number(defs.rollDayOfMonth) || 18))),
        brokeragePerLegRs: Math.max(0, Math.min(500, Number(defs.brokeragePerLegRs) ?? 20)),
        slippagePtsPerLeg: Math.max(0, Math.min(50, Number(defs.slippagePtsPerLeg) ?? 1)),
        useBlackoutDates: defs.useBlackoutDates !== false,
        customBlackoutDates: Array.isArray(defs.customBlackoutDates)
          ? defs.customBlackoutDates.map((d) => clampStr(d, 10)).filter((d) => ISO_DATE_RE.test(d)).slice(0, 200)
          : [],
      },
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveGoldenGooseConfig(patch: unknown): { ok: true; config: GoldenGooseConfig } | { ok: false; error: string } {
  if (!patch || typeof patch !== 'object') {
    return { ok: false, error: 'Invalid config payload.' };
  }
  const current = loadGoldenGooseConfig();
  const body = patch as Record<string, unknown>;
  const defsPatch = (body.defaults && typeof body.defaults === 'object'
    ? body.defaults
    : {}) as Record<string, unknown>;

  let nextDrive = current.driveParquet;
  if ('driveParquet' in body) {
    if (body.driveParquet === null) {
      nextDrive = null;
    } else {
      const sanitized = sanitizeDriveRef(body.driveParquet);
      if (!sanitized) return { ok: false, error: 'Invalid Google Drive file reference.' };
      nextDrive = sanitized;
    }
  }

  const nextConfig: GoldenGooseConfig = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    driveParquet: nextDrive,
    localVaultPath: 'localVaultPath' in body ? clampStr(body.localVaultPath, 500) : current.localVaultPath,
    defaults: {
      symbol: 'symbol' in defsPatch ? clampStr(defsPatch.symbol, 32) || '^NSEI' : current.defaults.symbol,
      vixSymbol: 'vixSymbol' in defsPatch ? clampStr(defsPatch.vixSymbol, 32) || '^INDIAVIX' : current.defaults.vixSymbol,
      range: ALLOWED_RANGES.has(defsPatch.range as GoldenGooseRange)
        ? (defsPatch.range as GoldenGooseRange)
        : current.defaults.range,
      lotSize: 'lotSize' in defsPatch
        ? Math.max(1, Math.min(10000, Math.round(Number(defsPatch.lotSize) || 65)))
        : current.defaults.lotSize,
      lots: 'lots' in defsPatch
        ? Math.max(1, Math.min(500, Math.round(Number(defsPatch.lots) || 1)))
        : current.defaults.lots,
      premiumMin: 'premiumMin' in defsPatch
        ? Math.max(10, Math.min(5000, Number(defsPatch.premiumMin) || 200))
        : current.defaults.premiumMin,
      premiumMax: 'premiumMax' in defsPatch
        ? Math.max(20, Math.min(10000, Number(defsPatch.premiumMax) || 400))
        : current.defaults.premiumMax,
      hedgeOtmPct: 'hedgeOtmPct' in defsPatch
        ? Math.max(0.5, Math.min(10, Number(defsPatch.hedgeOtmPct) || 2))
        : current.defaults.hedgeOtmPct,
      rollDayOfMonth: 'rollDayOfMonth' in defsPatch
        ? Math.max(1, Math.min(28, Math.round(Number(defsPatch.rollDayOfMonth) || 18)))
        : current.defaults.rollDayOfMonth,
      brokeragePerLegRs: 'brokeragePerLegRs' in defsPatch
        ? Math.max(0, Math.min(500, Number(defsPatch.brokeragePerLegRs) ?? 20))
        : current.defaults.brokeragePerLegRs,
      slippagePtsPerLeg: 'slippagePtsPerLeg' in defsPatch
        ? Math.max(0, Math.min(50, Number(defsPatch.slippagePtsPerLeg) ?? 1))
        : current.defaults.slippagePtsPerLeg,
      useBlackoutDates: 'useBlackoutDates' in defsPatch
        ? Boolean(defsPatch.useBlackoutDates)
        : current.defaults.useBlackoutDates,
      customBlackoutDates: Array.isArray(defsPatch.customBlackoutDates)
        ? defsPatch.customBlackoutDates.map((d) => clampStr(d, 10)).filter((d) => ISO_DATE_RE.test(d)).slice(0, 200)
        : current.defaults.customBlackoutDates,
    },
  };

  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf-8');
    return { ok: true, config: nextConfig };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to save golden-goose.json' };
  }
}

/**
 * Loads HIGH-impact macro/central-bank event dates from config/calendar-events.json
 * to seed toggleable blackout dates.
 */
export function loadCalendarBlackoutSeeds(): Array<{ date: string; title: string; region: string }> {
  try {
    if (!fs.existsSync(CALENDAR_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(CALENDAR_PATH, 'utf-8')) as {
      events?: Array<{ date?: string; endDate?: string; title?: string; impact?: string; region?: string }>;
    };
    const out: Array<{ date: string; title: string; region: string }> = [];
    for (const ev of parsed.events || []) {
      if (ev.impact !== 'HIGH') continue;
      const d = clampStr(ev.endDate || ev.date, 10);
      if (!ISO_DATE_RE.test(d)) continue;
      out.push({
        date: d,
        title: clampStr(ev.title || 'Macro Event', 100),
        region: clampStr(ev.region || 'MACRO', 16),
      });
    }
    return out;
  } catch {
    return [];
  }
}
