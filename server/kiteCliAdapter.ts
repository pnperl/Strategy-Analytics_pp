import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CandleBar } from './alternateFeeds';
import type { GoldenGooseRange } from '../src/lib/goldenGooseTypes';

const execFileAsync = promisify(execFile);

const PROBE_TTL_MS = 60_000;
const CMD_TIMEOUT_MS = 5_000;
const PROBE_TIMEOUT_MS = 2_500;
const MAX_BUFFER_BYTES = 4 * 1024 * 1024;

// Strict allowlist mapping to Zerodha Kite exchange:tradingsymbol notation
const KITE_INSTRUMENT_MAP: Record<string, string> = {
  NIFTY: 'NSE:NIFTY 50',
  '^NSEI': 'NSE:NIFTY 50',
  BANKNIFTY: 'NSE:NIFTY BANK',
  '^NSEBANK': 'NSE:NIFTY BANK',
  FINNIFTY: 'NSE:NIFTY FIN SERVICE',
  'NIFTY_FIN_SERVICE.NS': 'NSE:NIFTY FIN SERVICE',
  SENSEX: 'BSE:SENSEX',
  '^BSESN': 'BSE:SENSEX',
  INDIAVIX: 'NSE:INDIA VIX',
  '^INDIAVIX': 'NSE:INDIA VIX',
};

// Official numeric instrument tokens required by `kite historical <token>`
const KITE_TOKEN_MAP: Record<string, string> = {
  'NSE:NIFTY 50': '256265',
  'NSE:NIFTY BANK': '260105',
  'NSE:NIFTY FIN SERVICE': '257801',
  'BSE:SENSEX': '265',
  'NSE:INDIA VIX': '264969',
};

export interface KiteCliStatus {
  enabled: boolean;
  available: boolean;
  authenticated: boolean;
  active: boolean;
  bin: string;
  reason: string;
  checkedAt: string | null;
}

let cachedStatus: KiteCliStatus = {
  enabled: process.env.KITE_CLI_ENABLED !== '0',
  available: false,
  authenticated: false,
  active: false,
  bin: 'kite',
  reason: 'Not probed yet',
  checkedAt: null,
};
let cachedUntilMs = 0;

function resolveKiteBin(): string {
  const raw = String(process.env.KITE_CLI_BIN || 'kite').trim();
  // Restrict to safe binary names or absolute paths without shell metacharacters
  if (/^[a-zA-Z0-9._/-]+$/.test(raw)) return raw;
  return 'kite';
}

export function resolveKiteInstrument(symbol: string): string | null {
  const key = String(symbol || '').trim();
  return KITE_INSTRUMENT_MAP[key] || KITE_INSTRUMENT_MAP[key.toUpperCase()] || null;
}

export function resolveKiteToken(symbol: string): string | null {
  const inst = resolveKiteInstrument(symbol);
  return inst ? KITE_TOKEN_MAP[inst] || null : null;
}

export function getKiteCliStatus(): KiteCliStatus {
  return { ...cachedStatus };
}

/**
 * Normalizes flexible Kite CLI JSON candle responses (array-of-arrays or array-of-objects).
 */
export function parseKiteCandlesJson(parsed: unknown): CandleBar[] {
  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  const dataObj = obj?.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : null;
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(obj?.candles)
      ? (obj.candles as unknown[])
      : Array.isArray(dataObj?.candles)
        ? (dataObj.candles as unknown[])
        : Array.isArray(obj?.data)
          ? (obj.data as unknown[])
          : [];

  const bars: CandleBar[] = [];
  for (const row of rawList) {
    if (Array.isArray(row) && row.length >= 5) {
      const tVal = typeof row[0] === 'string' ? Date.parse(row[0]) : Number(row[0]);
      const t = tVal > 1e12 ? tVal : tVal * 1000;
      const o = Number(row[1]);
      const h = Number(row[2]);
      const l = Number(row[3]);
      const c = Number(row[4]);
      const v = Number(row[5] || 0);
      if (!Number.isFinite(t) || !Number.isFinite(c) || c <= 0) continue;
      bars.push({
        t,
        o: Number(o.toFixed(2)),
        h: Number(h.toFixed(2)),
        l: Number(l.toFixed(2)),
        c: Number(c.toFixed(2)),
        v: Number.isFinite(v) ? v : 0,
      });
    } else if (row && typeof row === 'object') {
      const r = row as Record<string, unknown>;
      const rawT = r.date ?? r.timestamp ?? r.time ?? r.t;
      const tVal = typeof rawT === 'string' ? Date.parse(rawT) : Number(rawT);
      const t = tVal > 1e12 ? tVal : tVal * 1000;
      const o = Number(r.open ?? r.o);
      const h = Number(r.high ?? r.h);
      const l = Number(r.low ?? r.l);
      const c = Number(r.close ?? r.c);
      const v = Number(r.volume ?? r.v ?? 0);
      if (!Number.isFinite(t) || !Number.isFinite(c) || c <= 0) continue;
      bars.push({
        t,
        o: Number(o.toFixed(2)),
        h: Number(h.toFixed(2)),
        l: Number(l.toFixed(2)),
        c: Number(c.toFixed(2)),
        v: Number.isFinite(v) ? v : 0,
      });
    }
  }
  return bars.sort((a, b) => a.t - b.t);
}

/**
 * Probes whether local `kite` CLI is installed and authenticated.
 * Cached for 60s so absent/logged-out environments have zero runtime overhead.
 */
export async function probeKiteCli(forceFresh = false): Promise<KiteCliStatus> {
  const now = Date.now();
  const enabled = process.env.KITE_CLI_ENABLED !== '0';
  const bin = resolveKiteBin();

  if (!enabled) {
    cachedStatus = {
      enabled: false,
      available: false,
      authenticated: false,
      active: false,
      bin,
      reason: 'Disabled via KITE_CLI_ENABLED=0',
      checkedAt: new Date(now).toISOString(),
    };
    cachedUntilMs = now + PROBE_TTL_MS;
    return getKiteCliStatus();
  }

  if (!forceFresh && cachedUntilMs > now) {
    return getKiteCliStatus();
  }

  try {
    const { stdout, stderr } = await execFileAsync(bin, ['--json', '--no-color', 'doctor'], {
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    const text = `${stdout}\n${stderr}`.trim();
    let authed = true;
    let reason = 'Authenticated local Kite CLI ready';
    try {
      const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
      if (parsed.authenticated === false || parsed.session_valid === false || parsed.ok === false) {
        authed = false;
        reason = String(parsed.error || parsed.message || 'Kite CLI not logged in (run `kite auth login`)');
      }
    } catch {
      if (/not logged|login|expired|unauth|no session|missing.*token/i.test(text)) {
        authed = false;
        reason = 'Kite CLI not logged in or session expired (run `kite auth login`)';
      }
    }
    cachedStatus = {
      enabled: true,
      available: true,
      authenticated: authed,
      active: authed,
      bin,
      reason,
      checkedAt: new Date(now).toISOString(),
    };
  } catch (err) {
    const e = err as { code?: string; stdout?: string; stderr?: string; message?: string };
    const code = e?.code;
    const combined = `${e?.stdout || ''} ${e?.stderr || ''} ${e?.message || ''}`;
    const msg =
      code === 'ENOENT'
        ? 'kite binary not installed in this environment — using Groww/Yahoo fallback'
        : /not logged|login|expired|unauth|no session|missing.*token|403/i.test(combined)
          ? 'Kite CLI installed, not logged in — run `kite auth login` in terminal'
          : err instanceof Error
            ? err.message.slice(0, 120)
            : 'Kite CLI probe failed';
    cachedStatus = {
      enabled: true,
      available: code !== 'ENOENT',
      authenticated: false,
      active: false,
      bin,
      reason: msg,
      checkedAt: new Date(now).toISOString(),
    };
  }

  cachedUntilMs = now + PROBE_TTL_MS;
  return getKiteCliStatus();
}

function toIstDateIso(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const y = parts.find((p) => p.type === 'year')?.value || '1970';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

/**
 * Fetches intraday OHLCV candles from local Kite CLI when active.
 * Returns null on any error so caller falls back seamlessly to Groww/Yahoo.
 */
export async function fetchKiteCliCandles(
  symbol: string,
  intervalMinutes: 1 | 5 | 15 | 60
): Promise<CandleBar[] | null> {
  const status = await probeKiteCli();
  if (!status.active) return null;
  const token = resolveKiteToken(symbol);
  if (!token) return null;

  const intervalArg =
    intervalMinutes === 1 ? 'minute' : intervalMinutes === 60 ? '60minute' : `${intervalMinutes}minute`;
  const lookbackDays = intervalMinutes === 1 ? 2 : intervalMinutes === 5 ? 5 : intervalMinutes === 15 ? 12 : 30;
  const toIso = toIstDateIso(Date.now());
  const fromIso = toIstDateIso(Date.now() - lookbackDays * 86_400_000);

  try {
    const { stdout } = await execFileAsync(
      status.bin,
      ['historical', token, '--interval', intervalArg, '--from', fromIso, '--to', toIso, '--json', '--no-color'],
      {
        timeout: CMD_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
      }
    );
    const parsed = JSON.parse(stdout);
    const bars = parseKiteCandlesJson(parsed);
    return bars.length >= 2 ? bars.slice(-240) : null;
  } catch {
    return null;
  }
}

/**
 * Fetches daily OHLC candles for Golden Goose spot / India VIX from local Kite CLI when active.
 * Returns null on any failure so caller falls back to Yahoo Finance.
 */
export async function fetchKiteCliDailyBars(
  symbol: string,
  range: GoldenGooseRange
): Promise<Array<{ date: string; open: number; high: number; low: number; close: number }> | null> {
  const status = await probeKiteCli();
  if (!status.active) return null;
  const token = resolveKiteToken(symbol);
  if (!token) return null;

  const years = range === '10y' ? 10 : range === '5y' ? 5 : range === '2y' ? 2 : 1;
  const toIso = toIstDateIso(Date.now());
  const fromIso = toIstDateIso(Date.now() - years * 365 * 86_400_000);

  try {
    const { stdout } = await execFileAsync(
      status.bin,
      ['historical', token, '--interval', 'day', '--from', fromIso, '--to', toIso, '--json', '--no-color'],
      {
        timeout: CMD_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
      }
    );
    const parsed = JSON.parse(stdout);
    const rawBars = parseKiteCandlesJson(parsed);
    if (!rawBars.length) return null;
    const byDate = new Map<string, { date: string; open: number; high: number; low: number; close: number }>();
    for (const b of rawBars) {
      const date = toIstDateIso(b.t);
      byDate.set(date, { date, open: b.o, high: b.h, low: b.l, close: b.c });
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return null;
  }
}
