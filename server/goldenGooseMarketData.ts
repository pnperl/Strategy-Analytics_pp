import type { DailySpotBar, GoldenGooseRange } from '../src/lib/goldenGooseTypes';
import { fetchKiteCliDailyBars } from './kiteCliAdapter';
import { fetchNseMcpDailyBars } from './nseMcpClient';

const ALLOWED_SPOT_SYMBOLS = new Set(['^NSEI', '^NSEBANK', '^BSESN', 'NIFTY_FIN_SERVICE.NS']);
const ALLOWED_RANGES = new Set<GoldenGooseRange>(['1y', '2y', '5y', '10y']);
const CACHE_TTL_MS = 15 * 60_000;

interface CacheEntry {
  expiresAt: number;
  payload: GoldenGooseMarketDataResponse;
}

export interface GoldenGooseMarketDataResponse {
  ok: boolean;
  symbol: string;
  vixSymbol: string;
  range: GoldenGooseRange;
  bars: DailySpotBar[];
  spotSource: string;
  vixSource: string;
  vixMissingCount: number;
  updatedAt: string;
  error?: string;
}

const cache = new Map<string, CacheEntry>();

function toIstDateIso(unixSec: number): string {
  const dt = new Date(unixSec * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value || '1970';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

async function fetchYahooDaily(ticker: string, range: GoldenGooseRange): Promise<Array<{ date: string; open: number; high: number; low: number; close: number }>> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=${range}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TradeDesk/1.0)',
        Accept: 'application/json',
      },
    });
    if (!resp.ok) throw new Error(`Yahoo HTTP ${resp.status} for ${ticker}`);
    const data = (await resp.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    const res = data.chart?.result?.[0];
    const ts = res?.timestamp || [];
    const q = res?.indicators?.quote?.[0];
    const byDate = new Map<string, { date: string; open: number; high: number; low: number; close: number }>();
    for (let i = 0; i < ts.length; i++) {
      const c = q?.close?.[i];
      if (c == null || !Number.isFinite(c) || c <= 0) continue;
      const date = toIstDateIso(ts[i]);
      const o = q?.open?.[i];
      const h = q?.high?.[i];
      const l = q?.low?.[i];
      byDate.set(date, {
        date,
        open: o != null && Number.isFinite(o) ? Number(o.toFixed(2)) : Number(c.toFixed(2)),
        high: h != null && Number.isFinite(h) ? Number(h.toFixed(2)) : Number(c.toFixed(2)),
        low: l != null && Number.isFinite(l) ? Number(l.toFixed(2)) : Number(c.toFixed(2)),
        close: Number(c.toFixed(2)),
      });
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchGoldenGooseMarketData(params: {
  symbol?: string;
  range?: string;
  forceFresh?: boolean;
}): Promise<GoldenGooseMarketDataResponse> {
  const symbol = ALLOWED_SPOT_SYMBOLS.has(String(params.symbol || '').trim())
    ? String(params.symbol).trim()
    : '^NSEI';
  const range: GoldenGooseRange = ALLOWED_RANGES.has(params.range as GoldenGooseRange)
    ? (params.range as GoldenGooseRange)
    : '5y';
  const vixSymbol = '^INDIAVIX';
  const cacheKey = `${symbol}|${range}`;

  if (!params.forceFresh) {
    const hit = cache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.payload;
    }
  }

  try {
    // Tier 1: Zerodha Kite CLI (only when installed & logged in locally)
    const [kiteSpot, kiteVix] = await Promise.all([
      fetchKiteCliDailyBars(symbol, range),
      fetchKiteCliDailyBars(vixSymbol, range),
    ]);

    let spotRows = kiteSpot;
    let spotSource = kiteSpot?.length ? `Zerodha Kite CLI (${symbol}, ${kiteSpot.length}d)` : '';
    let vixRows = kiteVix;
    let vixSource = kiteVix?.length ? `Zerodha Kite CLI (${vixSymbol}, ${kiteVix.length}d)` : '';

    // Tier 2: Official NSE Bhavcopy MCP (zero-auth, up to 5y for NSE indices & India VIX)
    if (!spotRows?.length || !vixRows?.length) {
      const [mcpSpotSettled, mcpVixSettled] = await Promise.allSettled([
        spotRows?.length ? Promise.resolve(spotRows) : fetchNseMcpDailyBars(symbol, range),
        vixRows?.length ? Promise.resolve(vixRows) : fetchNseMcpDailyBars(vixSymbol, range),
      ]);
      if (!spotRows?.length && mcpSpotSettled.status === 'fulfilled' && mcpSpotSettled.value?.length) {
        spotRows = mcpSpotSettled.value;
        spotSource = `NSE Bhavcopy MCP (${symbol}, ${spotRows.length}d)`;
      }
      if (!vixRows?.length && mcpVixSettled.status === 'fulfilled' && mcpVixSettled.value?.length) {
        vixRows = mcpVixSettled.value;
        vixSource = `NSE Bhavcopy MCP (${vixSymbol}, ${vixRows.length}d)`;
      }
    }

    // Tier 3: Yahoo Finance fallback (handles ^BSESN, 10y, or any temporary NSE MCP failure)
    if (!spotRows?.length || !vixRows?.length) {
      const [spotSettled, vixSettled] = await Promise.allSettled([
        spotRows?.length ? Promise.resolve(spotRows) : fetchYahooDaily(symbol, range),
        vixRows?.length ? Promise.resolve(vixRows) : fetchYahooDaily(vixSymbol, range),
      ]);
      if (!spotRows?.length) {
        if (spotSettled.status !== 'fulfilled' || !spotSettled.value.length) {
          throw new Error(
            spotSettled.status === 'rejected'
              ? String(spotSettled.reason?.message || spotSettled.reason)
              : `No daily bars returned for ${symbol}`
          );
        }
        spotRows = spotSettled.value;
        spotSource = `Yahoo (${symbol}, ${spotRows.length}d)`;
      }
      if (!vixRows?.length && vixSettled.status === 'fulfilled' && vixSettled.value.length) {
        vixRows = vixSettled.value;
        vixSource = `Yahoo (${vixSymbol}, ${vixRows.length}d)`;
      }
    }

    const vixMap = new Map<string, number>();
    if (!vixSource) vixSource = 'Unavailable';
    if (vixRows?.length) {
      for (const vb of vixRows) {
        vixMap.set(vb.date, vb.close);
      }
    }

    let lastVix: number | null = null;
    let vixMissingCount = 0;
    const bars: DailySpotBar[] = spotRows!.map((sb) => {
      const exactVix = vixMap.get(sb.date);
      if (exactVix != null && Number.isFinite(exactVix)) {
        lastVix = exactVix;
        return { ...sb, vix: exactVix };
      }
      vixMissingCount++;
      return { ...sb, vix: lastVix };
    });

    const payload: GoldenGooseMarketDataResponse = {
      ok: true,
      symbol,
      vixSymbol,
      range,
      bars,
      spotSource,
      vixSource,
      vixMissingCount,
      updatedAt: new Date().toISOString(),
    };
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, payload });
    return payload;
  } catch (err) {
    return {
      ok: false,
      symbol,
      vixSymbol,
      range,
      bars: [],
      spotSource: 'Unavailable',
      vixSource: 'Unavailable',
      vixMissingCount: 0,
      updatedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Failed to load Yahoo daily data.',
    };
  }
}
