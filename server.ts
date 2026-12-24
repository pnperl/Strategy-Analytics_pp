import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import dnsCb from 'node:dns';
import dns from 'node:dns/promises';
import {
  createRateLimiter,
  handleAuthStatus,
  handleIssueSession,
  requireAdminToken,
  requireAuth,
} from './server/auth.ts';
import {
  clearMarketRulesOverride,
  initMarketRulesStorage,
  loadDefaultMarketRules,
  loadEffectiveMarketRules,
  rulesAsOf,
  saveMarketRulesOverride,
} from './server/marketRules.ts';
import {
  addEmergencyOverride,
  getRulesFreshnessStatus,
  ingestRulesCsv,
  initRulesSyncStorage,
  startAutomatedRulesSyncLoop,
  removeEmergencyOverride,
} from './server/rulesSync.ts';
import {
  getConfigAuditStatus,
  runConfigAudit,
  startConfigAuditLoop,
} from './server/configAudit.ts';
import { getStorageStatus } from './server/storage.ts';
import {
  loadCalendarBlackoutSeeds,
  loadGoldenGooseConfig,
  saveGoldenGooseConfig,
} from './server/goldenGooseConfig.ts';
import { fetchGoldenGooseMarketData } from './server/goldenGooseMarketData.ts';
import { getKiteCliStatus, probeKiteCli } from './server/kiteCliAdapter.ts';
import {
  fetchNseMcpCorporateActions,
  fetchNseMcpOverview,
  getNseMcpStatus,
  probeNseMcp,
} from './server/nseMcpClient.ts';
import {
  generateMarketScan,
  generateTradePlan,
  getAiTelemetry,
  type MarketScanItemInput,
  type TradePlanRequest,
} from './server/aiAdvisor.ts';
import {
  evaluateAlgoSymbol,
  getAlgoEngineTelemetry,
  type AlgoEvaluateRequest,
} from './server/algoEngine.ts';
import {
  getSafetyNetStatus,
  initBracketSafetyStorage,
  startBracketSafetyLoop,
  syncTrackedPositions,
  type TrackedPosition,
} from './server/bracketSafetyNet.ts';
import {
  type FeedMode,
  getAll14GrowwQuotes,
  getCandles,
  getExpiries,
  getIstMarketState,
  getLatestTicks,
  getOptionChain,
  getTickPollerStatus,
  refreshContractLiveQuote,
  resolveAllowedSymbol,
  startAlternateTickPoller,
  subscribeTicks,
  trackPollerSymbol,
} from './server/alternateFeeds.ts';
import {
  getLiveCalendar,
  getLiveNews,
  getNewsCalendarStatus,
  startNewsCalendarPoller,
} from './server/newsCalendar.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();
const DATA_GZ_PATH = path.resolve(ROOT_DIR, 'server/data/td-data.json.gz');

interface YahooMapEntry {
  id: string;
  yahoo: string;
  name: string;
  kind: string;
}

interface NormalizedTick {
  ltp: number;
  prev?: number;
  chg?: number;
  pct?: number;
  o?: number;
  h?: number;
  l?: number;
  v?: number;
  t?: number;
}

let cachedGzBuffer: Buffer | null = null;
let yahooSymbolMap: Record<string, YahooMapEntry> = {};
let datasetMeta: { asof?: string; built?: string; symbolCount: number } = { symbolCount: 0 };

function loadDatasetIndex() {
  if (!fs.existsSync(DATA_GZ_PATH)) {
    console.warn('[TradeDesk] Missing dataset:', DATA_GZ_PATH);
    return;
  }
  cachedGzBuffer = fs.readFileSync(DATA_GZ_PATH);
  const parsed = JSON.parse(zlib.gunzipSync(cachedGzBuffer).toString('utf8')) as {
    meta?: { asof?: string; built?: string };
    s?: Record<string, { n?: string; y?: string; k?: string }>;
  };
  const symbols = parsed.s || {};
  const map: Record<string, YahooMapEntry> = {};
  for (const [id, info] of Object.entries(symbols)) {
    if (info && info.y) {
      map[id.toUpperCase()] = {
        id,
        yahoo: info.y,
        name: info.n || id,
        kind: info.k || 'eq',
      };
    }
  }
  yahooSymbolMap = map;
  datasetMeta = {
    asof: parsed.meta?.asof,
    built: parsed.meta?.built,
    symbolCount: Object.keys(symbols).length,
  };
  console.log(
    `[TradeDesk] Indexed ${datasetMeta.symbolCount} symbols (as of ${datasetMeta.asof || 'unknown'})`
  );
}

loadDatasetIndex();

// --- In-memory live quote cache & full-universe background sweep ---
const QUOTE_CACHE_TTL_MS = 30_000;
const UNIVERSE_STALE_MS = 90_000;
const UNIVERSE_POLL_MS = 2 * 60_000;
const quoteCache = new Map<string, { tick: NormalizedTick; fetchedAt: number }>();

const PRIORITY_SYMBOLS = [
  'NIFTY50',
  'NIFTYBANK',
  'SENSEX',
  'INDIAVIX',
  'NIFTYIT',
  'USDINR',
  'GOLD',
  'UST10Y',
  'SP500',
  'BRENT',
  'NIFTYNXT50',
  'NIFTYMID50',
  'NIFTY100',
  'NIFTY500',
  'NIFTYPHARMA',
  'NIFTYAUTO',
  'NIFTYPSUBANK',
  'NIFTYFMCG',
  'NIFTYMETAL',
  'NIFTYREALTY',
  'NIFTYENERGY',
  'NASDAQ',
  'DJI',
  'NIKKEI225',
  'HANGSENG',
  'FTSE100',
  'DAX',
  'SILVER',
  'WTI',
  'EURINR',
  'GBPINR',
  'DXY',
];

let universeMeta: {
  sweeping: boolean;
  lastSweepAt: number;
  updatedAt: string | null;
  asof: string | null;
  liveCount: number;
  failedCount: number;
} = {
  sweeping: false,
  lastSweepAt: 0,
  updatedAt: null,
  asof: datasetMeta.asof || null,
  liveCount: 0,
  failedCount: 0,
};

let activeSweepPromise: Promise<void> | null = null;

function computeAsofFromTicks(ticks: Iterable<NormalizedTick>): string | undefined {
  let latestTs = 0;
  for (const tk of ticks) {
    if (tk.t && tk.t > latestTs) latestTs = tk.t;
  }
  if (!latestTs) return datasetMeta.asof;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(latestTs));
}

async function fetchYahooChartQuote(yahooSym: string): Promise<NormalizedTick | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      yahooSym
    )}?interval=1d&range=2d`;
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TradeDesk/1.0)',
        Accept: 'application/json',
      },
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            previousClose?: number;
            regularMarketDayHigh?: number;
            regularMarketDayLow?: number;
            regularMarketVolume?: number;
            regularMarketTime?: number;
          };
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    const res = json.chart?.result?.[0];
    const meta = res?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number' || !Number.isFinite(meta.regularMarketPrice)) {
      return null;
    }
    const ltp = meta.regularMarketPrice;
    const prev = meta.previousClose ?? meta.chartPreviousClose ?? ltp;
    const chg = prev ? ltp - prev : 0;
    const pct = prev ? (chg / prev) * 100 : 0;
    const q = res?.indicators?.quote?.[0];
    const opens = (q?.open || []).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    const highs = (q?.high || []).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    const lows = (q?.low || []).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    const lastOpen = opens.length ? opens[opens.length - 1] : undefined;
    const lastHigh = meta.regularMarketDayHigh ?? (highs.length ? highs[highs.length - 1] : undefined);
    const lastLow = meta.regularMarketDayLow ?? (lows.length ? lows[lows.length - 1] : undefined);
    return {
      ltp,
      prev,
      chg,
      pct,
      o: lastOpen,
      h: lastHigh,
      l: lastLow,
      v: meta.regularMarketVolume,
      t: meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBatchIntoCache(
  entries: YahooMapEntry[],
  batchSize = 24,
  pauseMs = 0
): Promise<{ okCount: number; failedIds: string[] }> {
  let okCount = 0;
  const failedIds: string[] = [];
  const now = Date.now();
  for (let i = 0; i < entries.length; i += batchSize) {
    const batch = entries.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      batch.map(async (entry) => {
        const tick = await fetchYahooChartQuote(entry.yahoo);
        return { id: entry.id.toUpperCase(), tick };
      })
    );
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value.tick) {
        quoteCache.set(item.value.id, { tick: item.value.tick, fetchedAt: now });
        okCount++;
      } else if (item.status === 'fulfilled') {
        failedIds.push(item.value.id);
      }
    }
    if (pauseMs > 0 && i + batchSize < entries.length) {
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  return { okCount, failedIds };
}

function getAllUniverseEntriesOrdered(): YahooMapEntry[] {
  const seen = new Set<string>();
  const ordered: YahooMapEntry[] = [];
  for (const id of PRIORITY_SYMBOLS) {
    const key = id.toUpperCase();
    if (yahooSymbolMap[key] && !seen.has(key)) {
      seen.add(key);
      ordered.push(yahooSymbolMap[key]);
    }
  }
  for (const [key, entry] of Object.entries(yahooSymbolMap)) {
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(entry);
    }
  }
  return ordered;
}

function getUniverseLiveCount(): number {
  let count = 0;
  for (const key of Object.keys(yahooSymbolMap)) {
    if (quoteCache.has(key)) count++;
  }
  return count;
}

function refreshUniverseQuotes(force = false): Promise<void> {
  if (activeSweepPromise) return activeSweepPromise;
  const now = Date.now();
  if (!force && universeMeta.liveCount > 0 && now - universeMeta.lastSweepAt < UNIVERSE_STALE_MS) {
    return Promise.resolve();
  }

  activeSweepPromise = (async () => {
    universeMeta.sweeping = true;
    try {
      const allEntries = getAllUniverseEntriesOrdered();
      const targetEntries = force
        ? allEntries
        : allEntries.filter((e) => {
            const cached = quoteCache.get(e.id.toUpperCase());
            return !cached || Date.now() - cached.fetchedAt >= UNIVERSE_STALE_MS;
          });
      const { failedIds } = await fetchBatchIntoCache(targetEntries, 24, 25);
      // Retry any transient failures once with smaller concurrency
      let finalFailed = failedIds;
      if (failedIds.length > 0 && failedIds.length <= 120) {
        const retryEntries = failedIds
          .map((id) => yahooSymbolMap[id])
          .filter((e): e is YahooMapEntry => Boolean(e));
        const retry = await fetchBatchIntoCache(retryEntries, 8, 50);
        finalFailed = retry.failedIds;
      }
      const tickValues = Array.from(quoteCache.values()).map((c) => c.tick);
      const universeLiveCount = getUniverseLiveCount();
      universeMeta = {
        sweeping: false,
        lastSweepAt: Date.now(),
        updatedAt: new Date().toISOString(),
        asof: computeAsofFromTicks(tickValues) || datasetMeta.asof || null,
        liveCount: universeLiveCount,
        failedCount: finalFailed.length,
      };
      console.log(
        `[TradeDesk] Live universe sync complete: ${universeMeta.liveCount}/${allEntries.length} symbols (as of ${universeMeta.asof}${finalFailed.length ? `, skipped: ${finalFailed.length}` : ''})`
      );
    } catch (err) {
      universeMeta.sweeping = false;
      console.error('[TradeDesk] Live universe sync error:', err);
    } finally {
      activeSweepPromise = null;
    }
  })();

  return activeSweepPromise;
}

// Kick off non-blocking warmup sweep on boot & keep the full 561-symbol universe fresh
setTimeout(() => {
  refreshUniverseQuotes(true).catch(() => {});
}, 1000);
setInterval(() => {
  refreshUniverseQuotes(true).catch(() => {});
}, UNIVERSE_POLL_MS).unref();

const DEFAULT_TICKER_SYMBOLS = [
  'NIFTY50',
  'NIFTYBANK',
  'SENSEX',
  'INDIAVIX',
  'USDINR',
  'GOLD',
  'UST10Y',
  'NIFTYIT',
  'SP500',
  'BRENT',
];

// --- Flattrade Oracle Cloud Live Feed URL validation (SSRF guard) ---
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80')) {
      return true;
    }
    if (low.startsWith('::ffff:')) {
      return isPrivateIp(low.slice(7));
    }
    return false;
  }
  return true;
}

async function validateExternalFeedUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Enter a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// feed URLs are allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: 'Local/internal hostnames are not permitted.' };
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      return { ok: false, reason: 'Private or loopback IP addresses are not permitted.' };
    }
    return { ok: true, url: parsed };
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved.length || resolved.some((r) => isPrivateIp(r.address))) {
      return { ok: false, reason: 'Host resolves to a restricted network address.' };
    }
  } catch {
    return { ok: false, reason: 'Could not resolve feed hostname.' };
  }
  return { ok: true, url: parsed };
}

function normalizeFlattradePayload(payload: unknown): {
  source: string;
  updated_at: string;
  ticks: Record<string, NormalizedTick>;
} {
  const out: Record<string, NormalizedTick> = {};
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const rawTicks = (
    obj.ticks && typeof obj.ticks === 'object'
      ? obj.ticks
      : obj.data && typeof obj.data === 'object'
      ? obj.data
      : obj
  ) as Record<string, unknown>;

  const aliasMap: Record<string, string> = {
    NIFTY: 'NIFTY50',
    'NIFTY 50': 'NIFTY50',
    BANKNIFTY: 'NIFTYBANK',
    'BANK NIFTY': 'NIFTYBANK',
    FINNIFTY: 'NIFTYBANK',
    SENSEX: 'SENSEX',
    INDIAVIX: 'INDIAVIX',
    'INDIA VIX': 'INDIAVIX',
    USDINR: 'USDINR',
    'USD/INR': 'USDINR',
  };

  for (const [rawKey, val] of Object.entries(rawTicks)) {
    if (['source_ip', 'updated_at', 'source', 'timestamp'].includes(rawKey)) continue;
    const upper = rawKey.toUpperCase().replace(/-EQ$/i, '').trim();
    const mapped = aliasMap[upper] || upper;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      out[mapped] = { ltp: val };
    } else if (val && typeof val === 'object') {
      const t = val as Record<string, unknown>;
      const ltp = Number(t.ltp ?? t.lp ?? t.price ?? t.last ?? t.c);
      if (!Number.isFinite(ltp) || ltp <= 0) continue;
      const prev = Number(t.prev ?? t.c_prev ?? t.previousClose ?? t.pc);
      const o = Number(t.o ?? t.open);
      const h = Number(t.h ?? t.high);
      const l = Number(t.l ?? t.low);
      const v = Number(t.v ?? t.volume ?? t.vol);
      const pct = Number(t.pct ?? t.pc_chg ?? t.changePct);
      out[mapped] = {
        ltp,
        prev: Number.isFinite(prev) && prev > 0 ? prev : undefined,
        o: Number.isFinite(o) && o > 0 ? o : undefined,
        h: Number.isFinite(h) && h > 0 ? h : undefined,
        l: Number.isFinite(l) && l > 0 ? l : undefined,
        v: Number.isFinite(v) && v >= 0 ? v : undefined,
        pct: Number.isFinite(pct) ? pct : undefined,
        t: Date.now(),
      };
    }
  }

  const sourceIp = typeof obj.source_ip === 'string' ? `Flattrade (${obj.source_ip})` : 'Flattrade Oracle';
  const updatedAt = typeof obj.updated_at === 'string' ? obj.updated_at : new Date().toISOString();
  return { source: sourceIp, updated_at: updatedAt, ticks: out };
}

let flattradeFeedUrl = (process.env.FLATTRADE_FEED_URL || '').trim();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

const authRateLimit = createRateLimiter({ windowMs: 60_000, max: 30, name: 'auth session' });
const aiRateLimit = createRateLimiter({ windowMs: 60_000, max: 20, name: 'AI advisor' });
const paperRateLimit = createRateLimiter({ windowMs: 60_000, max: 60, name: 'paper trading' });
const goldenGooseRateLimit = createRateLimiter({ windowMs: 60_000, max: 30, name: 'Golden Goose market data' });
const adminRateLimit = createRateLimiter({ windowMs: 60_000, max: 15, name: 'admin config' });

app.get('/api/auth/status', authRateLimit, handleAuthStatus);
app.post('/api/auth/session', authRateLimit, handleIssueSession);

// Connection-time IP-pinned HTTP(S) GET with redirect rejection (no DNS rebinding / no 3xx follow).
function safeHttpGetJson(targetUrl: URL, timeoutMs = 6000): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:';
    const lib = isHttps ? https : http;
    const rawHost = targetUrl.hostname.replace(/^\[|\]$/g, '');

    const pinnedLookup = (
      hostname: string,
      _opts: dnsCb.LookupOptions,
      cb: (err: NodeJS.ErrnoException | null, address: string | dnsCb.LookupAddress[], family?: number) => void
    ) => {
      if (net.isIP(hostname)) {
        if (isPrivateIp(hostname)) {
          cb(new Error('Blocked private or loopback IP at connection time.'), '', undefined);
          return;
        }
        cb(null, hostname, net.isIP(hostname));
        return;
      }
      dnsCb.lookup(hostname, { all: true }, (err, addresses) => {
        if (err || !addresses || addresses.length === 0) {
          cb(err || new Error('DNS resolution returned no addresses.'), '', undefined);
          return;
        }
        if (addresses.some((a) => isPrivateIp(a.address))) {
          cb(new Error('Blocked restricted IP address at connection time.'), '', undefined);
          return;
        }
        const chosen = addresses[0];
        cb(null, chosen.address, chosen.family);
      });
    };

    const req = lib.request(
      {
        protocol: targetUrl.protocol,
        hostname: rawHost,
        port: targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'TradeDesk-Server/1.0',
        },
        lookup: pinnedLookup as unknown as typeof dnsCb.lookup,
        timeout: timeoutMs,
      },
      (resp) => {
        const status = resp.statusCode || 0;
        // Equivalent to fetch redirect: 'error'
        if (status >= 300 && status < 400) {
          resp.resume();
          reject(new Error(`Upstream redirect rejected (HTTP ${status}).`));
          return;
        }
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        const MAX_BYTES = 2 * 1024 * 1024;
        resp.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_BYTES) {
            req.destroy(new Error('Upstream response exceeded size limit.'));
            return;
          }
          chunks.push(chunk);
        });
        resp.on('end', () => {
          resolve({ status, body: Buffer.concat(chunks).toString('utf8') });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Upstream feed request timed out.'));
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    asof: datasetMeta.asof,
    built: datasetMeta.built,
    symbols: datasetMeta.symbolCount,
    liveCount: getUniverseLiveCount(),
    liveAsof: universeMeta.asof,
    sweeping: universeMeta.sweeping,
    flattradeConfigured: Boolean(flattradeFeedUrl),
  });
});

// Serve the real compressed TradeDesk market dataset (6.26 MB gzip -> 16.8 MB JSON)
app.get('/api/td-data', (req: Request, res: Response) => {
  if (!cachedGzBuffer) {
    res.status(503).json({ error: 'Market dataset not available.' });
    return;
  }
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  if (acceptEncoding.includes('gzip')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.send(cachedGzBuffer);
  } else {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.send(cachedGzBuffer);
  }
});

// Live Yahoo Finance quote bridge (supports ?scope=all for full 561-symbol universe, or ?symbols=... up to 600)
app.get('/api/live/quotes', async (req: Request, res: Response) => {
  const scope = String(req.query.scope || '').trim().toLowerCase();
  const rawList = String(req.query.symbols || '').trim();
  const force = req.query.force === '1' || req.query.force === 'true';
  const totalSymbols = Object.keys(yahooSymbolMap).length;

  if (scope === 'all' || rawList.toLowerCase() === 'all') {
    if (force) {
      await refreshUniverseQuotes(true);
    } else if (getUniverseLiveCount() < Math.min(200, totalSymbols)) {
      // Initial cold boot: wait for sweep to populate cache so first full-universe fetch gets real prices
      await refreshUniverseQuotes(false);
    } else if (Date.now() - universeMeta.lastSweepAt >= UNIVERSE_STALE_MS) {
      // Warm cache: serve immediately, refresh in background
      refreshUniverseQuotes(false).catch(() => {});
    }

    const ticks: Record<string, NormalizedTick> = {};
    for (const [id, entry] of quoteCache.entries()) {
      ticks[id] = entry.tick;
    }
    const universeLiveCount = getUniverseLiveCount();
    const asof = computeAsofFromTicks(Object.values(ticks)) || universeMeta.asof || datasetMeta.asof;
    res.json({
      ok: universeLiveCount > 0,
      source: 'Yahoo Finance',
      updated_at: universeMeta.updatedAt || new Date().toISOString(),
      asof,
      count: universeLiveCount,
      totalSymbols,
      requested: totalSymbols,
      failedCount: Math.max(0, totalSymbols - universeLiveCount),
      sweeping: universeMeta.sweeping,
      ticks,
    });
    return;
  }

  const requested = rawList
    ? Array.from(
        new Set(
          rawList
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        )
      ).slice(0, 600)
    : DEFAULT_TICKER_SYMBOLS;

  const now = Date.now();
  const ticks: Record<string, NormalizedTick> = {};
  const toFetch: YahooMapEntry[] = [];

  for (const id of requested) {
    const cached = quoteCache.get(id);
    if (!force && cached && now - cached.fetchedAt < QUOTE_CACHE_TTL_MS) {
      ticks[id] = cached.tick;
    } else if (yahooSymbolMap[id]) {
      toFetch.push(yahooSymbolMap[id]);
    }
  }

  let failedCount = 0;
  if (toFetch.length > 0) {
    const result = await fetchBatchIntoCache(toFetch, 20, 0);
    failedCount = result.failedIds.length;
    for (const entry of toFetch) {
      const c = quoteCache.get(entry.id.toUpperCase());
      if (c) ticks[entry.id.toUpperCase()] = c.tick;
    }
  }

  const asof = computeAsofFromTicks(Object.values(ticks)) || datasetMeta.asof;

  res.json({
    ok: Object.keys(ticks).length > 0,
    source: 'Yahoo Finance',
    updated_at: new Date().toISOString(),
    asof,
    count: Object.keys(ticks).length,
    totalSymbols,
    requested: requested.length,
    failedCount,
    sweeping: universeMeta.sweeping,
    ticks,
  });
});

// Server-side ECB FX rates proxy (avoids browser CORS / iframe network failures)
let fxCache: { data: unknown; fetchedAt: number } | null = null;
app.get('/api/live/fx', async (_req: Request, res: Response) => {
  const now = Date.now();
  if (fxCache && now - fxCache.fetchedAt < 5 * 60_000) {
    res.json(fxCache.data);
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(
      'https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR,EUR,GBP,JPY,CNY,CHF,AUD,CAD',
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    if (!resp.ok) {
      res.status(502).json({ error: `ECB FX service returned HTTP ${resp.status}` });
      return;
    }
    const data = await resp.json();
    fxCache = { data, fetchedAt: now };
    res.json(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch FX rates';
    res.status(502).json({ error: msg });
  } finally {
    clearTimeout(timer);
  }
});

// Flattrade Oracle Cloud Feed proxy (no ?url= override; IP pinned at connection time; redirects rejected)
app.get('/api/live/flattrade', async (req: Request, res: Response) => {
  if (req.query.url !== undefined) {
    res.status(400).json({
      ok: false,
      error: 'Query parameter ?url= override is disabled. Configure FLATTRADE_FEED_URL via authenticated admin endpoint.',
    });
    return;
  }
  const targetUrl = flattradeFeedUrl;
  if (!targetUrl) {
    res.status(400).json({ ok: false, error: 'No Flattrade feed URL configured yet.' });
    return;
  }
  const check = await validateExternalFeedUrl(targetUrl);
  if (!check.ok) {
    res.status(400).json({ ok: false, error: check.reason });
    return;
  }

  try {
    const upstream = await safeHttpGetJson(check.url, 6000);
    if (upstream.status < 200 || upstream.status >= 300) {
      res.status(502).json({ ok: false, error: `Feed returned HTTP ${upstream.status}` });
      return;
    }
    const payload = JSON.parse(upstream.body);
    const normalized = normalizeFlattradePayload(payload);
    if (!Object.keys(normalized.ticks).length) {
      res.status(422).json({ ok: false, error: 'Feed connected, but no valid numeric ticks were found.' });
      return;
    }
    res.json({
      ok: true,
      ...normalized,
      count: Object.keys(normalized.ticks).length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach feed URL';
    res.status(502).json({ ok: false, error: `Could not connect to Flattrade feed: ${message}` });
  }
});

app.post(
  '/api/live/flattrade/config',
  adminRateLimit,
  requireAdminToken,
  async (req: Request, res: Response) => {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!url) {
      flattradeFeedUrl = '';
      res.json({ ok: true, configured: false });
      return;
    }
    const check = await validateExternalFeedUrl(url);
    if (!check.ok) {
      res.status(400).json({ ok: false, error: check.reason });
      return;
    }
    flattradeFeedUrl = check.url.toString();
    res.json({ ok: true, configured: true, host: check.url.host });
  }
);

// --- 14 F&O / MCX Symbols Live Quote & Intraday Bridge (namespaced MCX_*; no fallback spots) ---
const FNO_YAHOO_DEFS: Array<{
  id: string;
  yahoo: string;
  tdId: string; // empty for MCX so they NEVER touch global USD series (GOLD, SILVER, COPPER, etc.)
  marketGroup: 'INDEX' | 'MCX';
  scaleUsdInr?: boolean;
  unitFactor?: number;
}> = [
  { id: 'NIFTY', yahoo: '^NSEI', tdId: 'NIFTY50', marketGroup: 'INDEX' },
  { id: 'BANKNIFTY', yahoo: '^NSEBANK', tdId: 'NIFTYBANK', marketGroup: 'INDEX' },
  { id: 'FINNIFTY', yahoo: 'NIFTY_FIN_SERVICE.NS', tdId: '', marketGroup: 'INDEX' },
  { id: 'SENSEX', yahoo: '^BSESN', tdId: 'SENSEX', marketGroup: 'INDEX' },
  { id: 'MCX_CRUDEOIL', yahoo: 'CL=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 1 },
  { id: 'MCX_CRUDEOILM', yahoo: 'CL=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 1 },
  { id: 'MCX_NATURALGAS', yahoo: 'NG=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 1 },
  { id: 'MCX_NATGASMINI', yahoo: 'NG=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 1 },
  { id: 'MCX_GOLD', yahoo: 'GC=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 0.321507 },
  { id: 'MCX_GOLDM', yahoo: 'GC=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 0.321507 },
  { id: 'MCX_SILVER', yahoo: 'SI=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 32.1507 },
  { id: 'MCX_SILVERM', yahoo: 'SI=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 32.1507 },
  { id: 'MCX_COPPER', yahoo: 'HG=F', tdId: '', marketGroup: 'MCX', scaleUsdInr: true, unitFactor: 2.20462 },
  { id: 'MCX_ZINC', yahoo: '', tdId: '', marketGroup: 'MCX' },
];

const fnoQuoteCache = new Map<string, { tick: NormalizedTick; fetchedAt: number }>();

function getUsdInrRate(): number | null {
  const cached = quoteCache.get('USDINR')?.tick?.ltp;
  if (cached && cached > 60 && cached < 120) return cached;
  return null;
}

app.get('/api/live/fno-quotes', async (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.forceFresh === '1';
  const mode = String(req.query.mode || 'groww').trim().toLowerCase();
  const now = Date.now();
  const usdInr = getUsdInrRate();

  if (mode === 'sample') {
    res.json({
      ok: false,
      synthetic: true,
      source: 'SAMPLE Mode',
      reason: 'Sample simulation mode does not return live market quotes.',
      usdInr,
      liveCount: 0,
      updatedAt: new Date().toISOString(),
      quotes: {},
    });
    return;
  }

  // Default to live Groww 14-symbol feed (never fabricates fallback prices)
  if (mode === 'groww') {
    try {
      const groww = await getAll14GrowwQuotes(force);
      if (groww.ok && groww.liveCount > 0) {
        for (const [id, q] of Object.entries(groww.quotes)) {
          // Only store under namespaced ID (e.g. MCX_GOLD), never global GOLD/SILVER/COPPER
          quoteCache.set(id, {
            tick: { ltp: q.ltp, prev: q.prev, chg: q.chg, pct: q.pct, t: q.t },
            fetchedAt: now,
          });
        }
        res.json({
          ok: true,
          synthetic: false,
          source: groww.source,
          usdInr,
          liveCount: groww.liveCount,
          updatedAt: new Date().toISOString(),
          quotes: groww.quotes,
        });
        return;
      }
    } catch {
      // fall through to Yahoo bridge below
    }
  }

  const out: Record<string, NormalizedTick> = {};
  let liveHits = 0;

  // Deduplicate Yahoo upstream requests across mini/standard pairs
  const uniqueTickers = Array.from(new Set(FNO_YAHOO_DEFS.map((d) => d.yahoo)));
  const rawByTicker = new Map<string, NormalizedTick>();

  await Promise.allSettled(
    uniqueTickers.map(async (ticker) => {
      const cacheKey = `RAW_${ticker}`;
      const hit = fnoQuoteCache.get(cacheKey);
      if (!force && hit && now - hit.fetchedAt < 25_000) {
        rawByTicker.set(ticker, hit.tick);
        return;
      }
      const tk = await fetchYahooChartQuote(ticker);
      if (tk) {
        fnoQuoteCache.set(cacheKey, { tick: tk, fetchedAt: now });
        rawByTicker.set(ticker, tk);
      }
    })
  );

  for (const def of FNO_YAHOO_DEFS) {
    // Only use tdId cache for INDEX symbols; MCX has tdId: '' so it never reads global USD series
    const raw =
      rawByTicker.get(def.yahoo) ||
      (def.marketGroup === 'INDEX' && def.tdId ? quoteCache.get(def.tdId)?.tick : undefined);
    if (def.scaleUsdInr && usdInr === null) continue;
    if (raw && Number.isFinite(raw.ltp) && raw.ltp > 0) {
      const mult = def.scaleUsdInr ? (usdInr as number) * (def.unitFactor || 1) : 1;
      const ltp = Number((raw.ltp * mult).toFixed(2));
      const prev = raw.prev ? Number((raw.prev * mult).toFixed(2)) : ltp;
      out[def.id] = {
        ltp,
        prev,
        chg: Number((ltp - prev).toFixed(2)),
        pct: prev > 0 ? Number((((ltp - prev) / prev) * 100).toFixed(2)) : 0,
        o: raw.o ? Number((raw.o * mult).toFixed(2)) : undefined,
        h: raw.h ? Number((raw.h * mult).toFixed(2)) : undefined,
        l: raw.l ? Number((raw.l * mult).toFixed(2)) : undefined,
        v: raw.v,
        t: raw.t || now,
      };
      quoteCache.set(def.id, { tick: out[def.id], fetchedAt: now });
      liveHits++;
    }
  }

  if (liveHits === 0) {
    res.json({
      ok: false,
      synthetic: false,
      source: 'Unavailable',
      reason: 'All external feeds unavailable; no live quotes returned.',
      usdInr,
      liveCount: 0,
      updatedAt: new Date().toISOString(),
      quotes: {},
    });
    return;
  }

  res.json({
    ok: true,
    synthetic: false,
    source: 'Yahoo Alternate',
    usdInr,
    liveCount: liveHits,
    updatedAt: new Date().toISOString(),
    quotes: out,
  });
});

// --- New Groww-First SSRF-Safe F&O Endpoints (default mode="groww") ---
function parseMode(raw: unknown): FeedMode {
  const m = String(raw || 'groww').trim().toLowerCase();
  if (m === 'yahoo' || m === 'sample') return m;
  return 'groww';
}

app.get('/api/expiries', async (req: Request, res: Response) => {
  const symbol = String(req.query.symbol || 'NIFTY').trim().toUpperCase();
  if (!resolveAllowedSymbol(symbol)) {
    res.status(400).json({ ok: false, error: `Unsupported symbol: ${symbol}` });
    return;
  }
  const mode = parseMode(req.query.mode);
  const forceFresh = req.query.forceFresh === '1' || req.query.forceFresh === 'true';
  try {
    const data = await getExpiries(symbol, mode, forceFresh);
    res.json({ ok: true, ...data });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Failed to load expiries';
    res.status(502).json({ ok: false, reason, error: reason });
  }
});

app.get('/api/option-chain', async (req: Request, res: Response) => {
  const symbol = String(req.query.symbol || 'NIFTY').trim().toUpperCase();
  if (!resolveAllowedSymbol(symbol)) {
    const reason = `Unsupported symbol: ${symbol}`;
    res.status(400).json({ ok: false, reason, error: reason });
    return;
  }
  const mode = parseMode(req.query.mode);
  if (mode !== 'sample') trackPollerSymbol(symbol);
  const expiry = typeof req.query.expiry === 'string' ? req.query.expiry : undefined;
  const count = req.query.count ? Number(req.query.count) : 10;
  const forceFresh = req.query.forceFresh === '1' || req.query.forceFresh === 'true';
  try {
    const chain = await getOptionChain(symbol, { expiry, count, mode, forceFresh });
    if (!chain.synthetic && chain.spot > 0) {
      const ts = Date.now();
      quoteCache.set(chain.symbol, {
        tick: { ltp: chain.spot, prev: chain.spotPrevClose, chg: chain.dayChg, pct: chain.dayChgPct, t: ts },
        fetchedAt: ts,
      });
    }
    res.json({ ok: true, ...chain });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Failed to load option chain';
    res.status(502).json({ ok: false, reason, error: reason });
  }
});

app.get('/api/candles', async (req: Request, res: Response) => {
  const symbol = String(req.query.symbol || 'NIFTY').trim().toUpperCase();
  if (!resolveAllowedSymbol(symbol)) {
    const reason = `Unsupported symbol: ${symbol}`;
    res.status(400).json({ ok: false, reason, error: reason });
    return;
  }
  const mode = parseMode(req.query.mode);
  const interval = String(req.query.interval || req.query.tf || '5m');
  const contractSymbol = typeof req.query.contract === 'string' ? req.query.contract : undefined;
  const token = typeof req.query.token === 'string' ? req.query.token : undefined;
  const exchange = typeof req.query.exchange === 'string' ? req.query.exchange : undefined;
  const expiry = typeof req.query.expiry === 'string' ? req.query.expiry : undefined;
  const strike = req.query.strike ? Number(req.query.strike) : undefined;
  const typeRaw = String(req.query.type || '').toUpperCase();
  const type = typeRaw === 'CE' || typeRaw === 'PE' ? typeRaw : undefined;
  const forceFresh = req.query.forceFresh === '1' || req.query.forceFresh === 'true';
  try {
    const out = await getCandles(symbol, {
      interval,
      mode,
      contractSymbol,
      token,
      exchange,
      expiry,
      strike: Number.isFinite(strike) ? strike : undefined,
      type,
      forceFresh,
    });
    const ok = out.candles.length > 0 && !out.synthetic;
    res.json({
      ok,
      ...out,
      ...(out.synthetic
        ? { reason: 'Sample mode does not return live candle data.' }
        : out.candles.length === 0
        ? { reason: 'No live candle bars returned.' }
        : {}),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Failed to load candles';
    res.status(502).json({ ok: false, reason, error: reason, candles: [] });
  }
});

// Fill missing real daily candles between the bundled snapshot asof date and today (cached 5m per symbol)
const dailyGapCache = new Map<string, { fetchedAt: number; bars: Array<{ date: string; t: number; o: number; h: number; l: number; c: number; v: number }> }>();
const DAILY_GAP_TTL_MS = 5 * 60_000;

app.get('/api/live/daily-gap', async (req: Request, res: Response) => {
  const sym = String(req.query.symbol || '').trim().toUpperCase();
  const fromDate = String(req.query.from || '').trim().slice(0, 10);
  if (!sym || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
    res.status(400).json({ ok: false, bars: [], reason: 'Valid symbol and from=YYYY-MM-DD required' });
    return;
  }
  const entry = yahooSymbolMap[sym];
  if (!entry || !entry.yahoo) {
    res.status(404).json({ ok: false, bars: [], reason: `No Yahoo ticker mapped for ${sym}` });
    return;
  }
  try {
    let cached = dailyGapCache.get(sym);
    if (!cached || Date.now() - cached.fetchedAt >= DAILY_GAP_TTL_MS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(entry.yahoo)}?interval=1d&range=1mo`;
        const resp = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeDesk/1.0)', Accept: 'application/json' },
        });
        if (!resp.ok) {
          res.status(502).json({ ok: false, bars: [], reason: `Yahoo HTTP ${resp.status}` });
          return;
        }
        const json = (await resp.json()) as {
          chart?: {
            result?: Array<{
              timestamp?: number[];
              indicators?: {
                quote?: Array<{
                  open?: Array<number | null>;
                  high?: Array<number | null>;
                  low?: Array<number | null>;
                  close?: Array<number | null>;
                  volume?: Array<number | null>;
                }>;
              };
            }>;
          };
        };
        const r = json.chart?.result?.[0];
        const ts = r?.timestamp || [];
        const q = r?.indicators?.quote?.[0];
        const barsByDay = new Map<string, { date: string; t: number; o: number; h: number; l: number; c: number; v: number }>();
        if (q && ts.length) {
          for (let i = 0; i < ts.length; i++) {
            const o = q.open?.[i];
            const h = q.high?.[i];
            const l = q.low?.[i];
            const c = q.close?.[i];
            if (o == null || h == null || l == null || c == null) continue;
            if (!Number.isFinite(c) || c <= 0) continue;
            const dateStr = new Intl.DateTimeFormat('en-CA', {
              timeZone: 'Asia/Kolkata',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(new Date(ts[i] * 1000));
            const dayMs = Date.parse(`${dateStr}T00:00:00Z`);
            barsByDay.set(dateStr, {
              date: dateStr,
              t: dayMs,
              o: Number(o.toFixed(4)),
              h: Number(Math.max(h, o, c).toFixed(4)),
              l: Number(Math.min(l, o, c).toFixed(4)),
              c: Number(c.toFixed(4)),
              v: Number(q.volume?.[i] || 0),
            });
          }
        }
        const sortedBars = Array.from(barsByDay.values()).sort((a, b) => a.t - b.t);
        cached = { fetchedAt: Date.now(), bars: sortedBars };
        dailyGapCache.set(sym, cached);
      } finally {
        clearTimeout(timer);
      }
    }
    const filtered = cached.bars.filter((b) => b.date >= fromDate);
    res.json({ ok: true, symbol: sym, ticker: entry.yahoo, source: 'Yahoo Finance 1D', bars: filtered });
  } catch (err) {
    res.status(502).json({ ok: false, bars: [], reason: err instanceof Error ? err.message : 'Daily gap fetch failed' });
  }
});

// Uncached fresh quote helper exposed for pre-trade execution & bracket checks
app.get('/api/live/contract-quote', async (req: Request, res: Response) => {
  const symbol = String(req.query.symbol || 'NIFTY').trim().toUpperCase();
  if (!resolveAllowedSymbol(symbol)) {
    const reason = `Unsupported symbol: ${symbol}`;
    res.status(400).json({ ok: false, reason, error: reason });
    return;
  }
  const typeRaw = String(req.query.type || '').toUpperCase();
  try {
    const q = await refreshContractLiveQuote({
      symbol,
      expiry: typeof req.query.expiry === 'string' ? req.query.expiry : undefined,
      strike: req.query.strike ? Number(req.query.strike) : undefined,
      type: typeRaw === 'CE' || typeRaw === 'PE' ? typeRaw : undefined,
      contractSymbol: typeof req.query.contract === 'string' ? req.query.contract : undefined,
      mode: parseMode(req.query.mode),
    });
    res.json(q);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Quote refresh failed';
    res.status(502).json({ ok: false, reason, error: reason });
  }
});

// Real-time normalized tick broadcast stream (SSE, zero external dependencies)
app.get('/api/live/ticks/latest', (_req: Request, res: Response) => {
  res.json({ ok: true, count: getLatestTicks().length, ticks: getLatestTicks() });
});

app.get('/api/live/ticks/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const initial = getLatestTicks();
  if (initial.length) {
    res.write(`data: ${JSON.stringify({ type: 'snapshot', ticks: initial.slice(0, 120) })}\n\n`);
  }

  const unsubscribe = subscribeTicks((batch) => {
    try {
      res.write(`data: ${JSON.stringify({ type: 'ticks', ticks: batch.slice(0, 60) })}\n\n`);
    } catch {
      unsubscribe();
    }
  });

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      unsubscribe();
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

// Upgrade /api/live/intraday to reuse Groww-first /api/candles logic
app.get('/api/live/intraday', async (req: Request, res: Response) => {
  const sym = String(req.query.symbol || 'NIFTY').trim().toUpperCase();
  const tf = String(req.query.tf || '5m').trim();
  const mode = parseMode(req.query.mode);
  if (resolveAllowedSymbol(sym)) {
    try {
      const out = await getCandles(sym, { interval: tf, mode });
      res.json({
        ok: out.candles.length > 0,
        symbol: out.symbol,
        tf: out.interval,
        source: out.sourceLabel,
        candles: out.candles,
      });
      return;
    } catch {
      // fall through to Yahoo chart fallback below
    }
  }
  if (mode === 'sample') {
    res.json({
      ok: false,
      synthetic: true,
      candles: [],
      source: 'SAMPLE Mode',
      reason: 'Sample simulation mode does not return live intraday candles.',
    });
    return;
  }
  const def = FNO_YAHOO_DEFS.find((d) => d.id === sym);
  if (!def) {
    res.status(400).json({ ok: false, candles: [], source: 'Unavailable', reason: `Unsupported symbol: ${sym}` });
    return;
  }
  const usdInr = def.scaleUsdInr ? getUsdInrRate() : 1;
  if (def.scaleUsdInr && usdInr === null) {
    res.json({
      ok: false,
      candles: [],
      source: 'Unavailable',
      reason: 'Live USD/INR rate unavailable for MCX parity conversion.',
    });
    return;
  }
  const intervalMap: Record<string, { interval: string; range: string }> = {
    '1m': { interval: '1m', range: '1d' },
    '5m': { interval: '5m', range: '5d' },
    '15m': { interval: '15m', range: '1mo' },
    '60m': { interval: '60m', range: '1mo' },
  };
  const cfg = intervalMap[tf] || intervalMap['5m'];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      def.yahoo
    )}?interval=${cfg.interval}&range=${cfg.range}`;
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradeDesk/1.0)', Accept: 'application/json' },
    });
    if (!resp.ok) {
      res.json({ ok: false, candles: [], source: 'Unavailable', reason: `Yahoo HTTP ${resp.status}` });
      return;
    }
    const json = (await resp.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    const r = json.chart?.result?.[0];
    const ts = r?.timestamp || [];
    const q = r?.indicators?.quote?.[0];
    if (!ts.length || !q) {
      res.json({ ok: false, candles: [], source: 'Unavailable', reason: 'Empty intraday candle payload.' });
      return;
    }
    const mult = def.scaleUsdInr ? (usdInr as number) * (def.unitFactor || 1) : 1;
    const candles: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }> = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      if (o == null || h == null || l == null || c == null) continue;
      if (!Number.isFinite(c) || c <= 0) continue;
      candles.push({
        t: ts[i] * 1000,
        o: Number((o * mult).toFixed(2)),
        h: Number((h * mult).toFixed(2)),
        l: Number((l * mult).toFixed(2)),
        c: Number((c * mult).toFixed(2)),
        v: Number(q.volume?.[i] || 0),
      });
    }
    res.json({
      ok: candles.length > 0,
      symbol: def.id,
      tf,
      source: 'Yahoo Live',
      candles: candles.slice(-120),
      ...(candles.length === 0 ? { reason: 'No valid candle bars returned.' } : {}),
    });
  } catch {
    res.json({ ok: false, candles: [], source: 'Unavailable', reason: 'Failed to fetch live intraday candles.' });
  } finally {
    clearTimeout(timer);
  }
});

// Groww Live Feed proxy (never returns fallback or unnamespaced MCX ticks as Groww Live)
app.get('/api/live/groww', async (_req: Request, res: Response) => {
  try {
    const groww = await getAll14GrowwQuotes(false);
    const ticks: Record<string, NormalizedTick> = {};
    for (const [id, q] of Object.entries(groww.quotes)) {
      ticks[id] = { ltp: q.ltp, prev: q.prev, chg: q.chg, pct: q.pct, t: q.t };
      quoteCache.set(id, { tick: ticks[id], fetchedAt: Date.now() });
    }
    if (!groww.ok || Object.keys(ticks).length === 0) {
      res.json({
        ok: false,
        source: 'Unavailable',
        reason: groww.reason || 'Groww live feed unavailable.',
        updated_at: new Date().toISOString(),
        count: 0,
        ticks: {},
      });
      return;
    }
    res.json({
      ok: true,
      source: groww.source,
      updated_at: new Date().toISOString(),
      count: Object.keys(ticks).length,
      ticks,
    });
  } catch (err) {
    res.json({
      ok: false,
      source: 'Unavailable',
      reason: err instanceof Error ? err.message : 'Groww live feed failed.',
      updated_at: new Date().toISOString(),
      count: 0,
      ticks: {},
    });
  }
});

// --- Server-Side AI Trade Advisor Routes (@google/genai Interactions API) ---
const AI_QUOTE_MAX_AGE_MS = 60_000;

app.get('/api/ai/telemetry', aiRateLimit, requireAuth, (_req: Request, res: Response) => {
  res.json(getAiTelemetry());
});

app.post('/api/ai/trade-plan', aiRateLimit, requireAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body as Partial<TradePlanRequest> & {
      synthetic?: boolean;
      quoteTs?: number | string;
    };
    if (!body?.symbol || !Number.isFinite(Number(body.spot)) || Number(body.spot) <= 0) {
      res.status(400).json({ ok: false, error: 'symbol and valid live spot price are required.' });
      return;
    }
    if (body.synthetic) {
      res.status(422).json({
        ok: false,
        error: 'AI Trade Advisor is disabled on synthetic/sample data.',
      });
      return;
    }
    const symUp = String(body.symbol).toUpperCase();
    const spec = resolveAllowedSymbol(symUp);
    const mkt = getIstMarketState();
    const isMarketOpen = spec?.marketGroup === 'MCX' ? mkt.mcxOpen : mkt.indexOpen;
    if (isMarketOpen) {
      const tsMs =
        typeof body.quoteTs === 'number'
          ? body.quoteTs
          : typeof body.quoteTs === 'string'
          ? Date.parse(body.quoteTs)
          : NaN;
      if (!Number.isFinite(tsMs) || Date.now() - tsMs > AI_QUOTE_MAX_AGE_MS) {
        res.status(422).json({
          ok: false,
          error: 'AI Trade Advisor disabled: quote is stale (>60s old) during market hours.',
        });
        return;
      }
    }
    const plan = await generateTradePlan({
      symbol: symUp,
      spot: Number(body.spot),
      dayChgPct: Number(body.dayChgPct || 0),
      pcr: Number(body.pcr || 1),
      maxPain: Number(body.maxPain || body.spot),
      expiry: String(body.expiry || 'NEXT'),
      dte: Number(body.dte ?? 5),
      bias: String(body.bias || 'NEUTRAL'),
      score: Number(body.score || 0),
      confidence: Number(body.confidence || 50),
      rsi14: body.rsi14 == null ? null : Number(body.rsi14),
      ema9: body.ema9 == null ? null : Number(body.ema9),
      ema21: body.ema21 == null ? null : Number(body.ema21),
      oiFlow: String(body.oiFlow || 'Balanced'),
      nearestS1: body.nearestS1 == null ? null : Number(body.nearestS1),
      nearestR1: body.nearestR1 == null ? null : Number(body.nearestR1),
      suggestedContract: body.suggestedContract ? String(body.suggestedContract) : null,
      suggestedLtp: body.suggestedLtp == null ? null : Number(body.suggestedLtp),
      suggestedDelta: body.suggestedDelta == null ? null : Number(body.suggestedDelta),
      slPct: Number(body.slPct || 18),
      targetPct: Number(body.targetPct || 32),
      fastPathReason: body.fastPathReason ? String(body.fastPathReason) : null,
    });
    res.json({ ok: true, plan, telemetry: getAiTelemetry() });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI trade plan failed';
    res.status(502).json({ ok: false, error: msg, telemetry: getAiTelemetry() });
  }
});

app.post('/api/ai/market-scan', aiRateLimit, requireAuth, async (req: Request, res: Response) => {
  try {
    if (req.body?.synthetic) {
      res.status(422).json({
        ok: false,
        error: 'AI Market Scan is disabled on synthetic/sample data.',
      });
      return;
    }
    const rawItems = Array.isArray(req.body?.items)
      ? (req.body.items as Array<MarketScanItemInput & { synthetic?: boolean; quoteTs?: number | string }>).slice(0, 16)
      : [];
    const mkt = getIstMarketState();
    const now = Date.now();
    const items = rawItems.filter((it) => {
      if (it.synthetic || !Number.isFinite(Number(it.spot)) || Number(it.spot) <= 0) return false;
      const spec = resolveAllowedSymbol(String(it.symbol || '').toUpperCase());
      const isMarketOpen = spec?.marketGroup === 'MCX' ? mkt.mcxOpen : mkt.indexOpen;
      if (!isMarketOpen) return true;
      const tsMs =
        typeof it.quoteTs === 'number'
          ? it.quoteTs
          : typeof it.quoteTs === 'string'
          ? Date.parse(it.quoteTs)
          : NaN;
      return Number.isFinite(tsMs) && now - tsMs <= AI_QUOTE_MAX_AGE_MS;
    });
    if (!items.length) {
      res.status(422).json({
        ok: false,
        error: 'No fresh live quotes (<=60s in market hours) available for AI market scan.',
      });
      return;
    }
    const result = await generateMarketScan(items);
    res.json({ ok: true, result, telemetry: getAiTelemetry() });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI market scan failed';
    res.status(502).json({ ok: false, error: msg, telemetry: getAiTelemetry() });
  }
});

// --- Autonomous AI Algo-F&O Trader Evaluation Endpoint (auth + rate limited) ---
app.post('/api/algo/evaluate', aiRateLimit, requireAuth, async (req: Request, res: Response) => {
  try {
    const body = req.body as Partial<AlgoEvaluateRequest>;
    if (!body?.symbol || !body.config) {
      res.status(400).json({ ok: false, error: 'symbol and config are required.' });
      return;
    }
    const result = await evaluateAlgoSymbol({
      symbol: String(body.symbol),
      mode: body.mode === 'sample' ? 'sample' : body.mode === 'yahoo' ? 'yahoo' : 'groww',
      config: body.config,
      openPositions: Array.isArray(body.openPositions) ? body.openPositions : [],
      recentLosses: Array.isArray(body.recentLosses) ? body.recentLosses : [],
      accountEquity: typeof body.accountEquity === 'number' ? body.accountEquity : undefined,
      realizedPnlTodayRs: typeof body.realizedPnlTodayRs === 'number' ? body.realizedPnlTodayRs : undefined,
      lossesTodayCount: typeof body.lossesTodayCount === 'number' ? body.lossesTodayCount : undefined,
      rulesLoaded: body.rulesLoaded,
    });
    const status = result.httpStatus || 200;
    res.status(status).json({ ...result, telemetry: getAlgoEngineTelemetry() });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Algo evaluation error',
    });
  }
});

// --- Server-Side Bracket Safety Net (scoped per authenticated user) ---
app.post('/api/paper/sync', paperRateLimit, requireAuth, async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const positions = Array.isArray(req.body?.positions)
    ? (req.body.positions as TrackedPosition[])
    : [];
  const closedAckIds = Array.isArray(req.body?.closedAckIds)
    ? (req.body.closedAckIds as string[])
    : undefined;
  const synced = await syncTrackedPositions(userId, positions, closedAckIds);
  res.json(synced);
});

app.get('/api/paper/status', paperRateLimit, requireAuth, (req: Request, res: Response) => {
  res.json(getSafetyNetStatus(req.auth!.userId));
});

// --- Editable Dated Market Rules Config (Prompt 7) ---
app.get('/api/config/audit', (_req: Request, res: Response) => {
  res.json({ ok: true, audit: getConfigAuditStatus(), storage: getStorageStatus() });
});

app.get('/api/config/rules', (_req: Request, res: Response) => {
  try {
    const loaded = loadEffectiveMarketRules();
    const storage = getStorageStatus();
    const audit = getConfigAuditStatus();
    const syncInfo = getRulesFreshnessStatus();
    res.json({
      ok: true,
      rules: loaded.rules,
      defaults: loadDefaultMarketRules(),
      hasOverride: loaded.hasOverride,
      overridePath: loaded.overridePath,
      staleness: loaded.staleness,
      storage,
      audit,
      syncStatus: syncInfo.syncStatus,
      freshness: syncInfo.freshness,
      rulesLastUpdated: syncInfo.freshness.lastUpdated,
      emergencyOverrides: syncInfo.emergencyOverrides,
      persistenceNotice:
        storage.warning || 'Hosted database configured; overrides persist across restarts.',
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Unable to load market rules.' });
  }
});

app.get('/api/config/sync-status', (_req: Request, res: Response) => {
  try {
    const syncInfo = getRulesFreshnessStatus();
    res.json({ ok: true, ...syncInfo });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Unable to load rules sync status.' });
  }
});

app.post('/api/config/emergency-override', adminRateLimit, requireAdminToken, async (req: Request, res: Response) => {
  const result = await addEmergencyOverride({
    date: req.body?.date,
    exchange: req.body?.exchange,
    name: req.body?.name,
    sourceUrl: req.body?.sourceUrl,
    reason: req.body?.reason,
    morningClosed: req.body?.morningClosed,
    eveningClosed: req.body?.eveningClosed,
  });
  if (!result.ok) {
    res.status(400).json({ ok: false, error: result.error });
    return;
  }
  const loaded = loadEffectiveMarketRules();
  const syncInfo = getRulesFreshnessStatus();
  res.json({
    ok: true,
    override: result.override,
    rules: loaded.rules,
    ...syncInfo,
  });
});

app.delete('/api/config/emergency-override/:id', adminRateLimit, requireAdminToken, async (req: Request, res: Response) => {
  const result = await removeEmergencyOverride(req.params.id);
  if (!result.ok) {
    res.status(400).json({ ok: false, error: result.error });
    return;
  }
  const loaded = loadEffectiveMarketRules();
  const syncInfo = getRulesFreshnessStatus();
  res.json({
    ok: true,
    rules: loaded.rules,
    ...syncInfo,
  });
});

app.post('/api/config/upload-csv', adminRateLimit, requireAdminToken, async (req: Request, res: Response) => {
  const result = await ingestRulesCsv(req.body?.datasetType, req.body?.csvText);
  if (!result.ok) {
    res.status(400).json({ ok: false, error: result.error });
    return;
  }
  const loaded = loadEffectiveMarketRules();
  const syncInfo = getRulesFreshnessStatus();
  res.json({
    ...result,
    rules: loaded.rules,
    ...syncInfo,
  });
});

app.get('/api/config/rules-as-of', (req: Request, res: Response) => {
  try {
    const date = String(req.query.date || new Date(Date.now() + 19_800_000).toISOString().slice(0, 10));
    const instrument = String(req.query.instrument || 'ALL');
    const decisionDate = req.query.decisionDate ? String(req.query.decisionDate) : undefined;
    const loaded = loadEffectiveMarketRules();
    const resolved = rulesAsOf(date, instrument, { decisionDate, rules: loaded.rules });
    res.json({ ok: true, resolved });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid rulesAsOf query.' });
  }
});

app.post('/api/config/rules', adminRateLimit, requireAdminToken, async (req: Request, res: Response) => {
  const saved = await saveMarketRulesOverride(req.body);
  if (!saved.ok) {
    res.status(400).json({ ok: false, error: saved.error });
    return;
  }
  const loaded = loadEffectiveMarketRules();
  const storage = getStorageStatus();
  const audit = runConfigAudit();
  const syncInfo = getRulesFreshnessStatus();
  res.json({
    ok: true,
    rules: loaded.rules,
    defaults: loadDefaultMarketRules(),
    hasOverride: loaded.hasOverride,
    overridePath: loaded.overridePath,
    staleness: loaded.staleness,
    storage,
    audit,
    syncStatus: syncInfo.syncStatus,
    freshness: syncInfo.freshness,
    rulesLastUpdated: syncInfo.freshness.lastUpdated,
    emergencyOverrides: syncInfo.emergencyOverrides,
    persistenceNotice:
      storage.warning || 'Hosted database configured; overrides persist across restarts.',
  });
});

app.delete('/api/config/rules/override', adminRateLimit, requireAdminToken, async (_req: Request, res: Response) => {
  await clearMarketRulesOverride();
  const loaded = loadEffectiveMarketRules();
  const storage = getStorageStatus();
  const audit = runConfigAudit();
  const syncInfo = getRulesFreshnessStatus();
  res.json({
    ok: true,
    rules: loaded.rules,
    defaults: loadDefaultMarketRules(),
    hasOverride: loaded.hasOverride,
    overridePath: loaded.overridePath,
    staleness: loaded.staleness,
    storage,
    audit,
    syncStatus: syncInfo.syncStatus,
    freshness: syncInfo.freshness,
    rulesLastUpdated: syncInfo.freshness.lastUpdated,
    emergencyOverrides: syncInfo.emergencyOverrides,
  });
});

// --- Golden Goose Historical Config (Drive Parquet Path) & Daily Spot/VIX ---
app.get('/api/golden-goose/config', paperRateLimit, (_req: Request, res: Response) => {
  res.json({
    ok: true,
    config: loadGoldenGooseConfig(),
    calendarBlackouts: loadCalendarBlackoutSeeds(),
  });
});

app.post('/api/golden-goose/config', paperRateLimit, requireAuth, (req: Request, res: Response) => {
  const saved = saveGoldenGooseConfig(req.body);
  if (!saved.ok) {
    res.status(400).json({ ok: false, error: saved.error });
    return;
  }
  res.json({
    ok: true,
    config: saved.config,
    calendarBlackouts: loadCalendarBlackoutSeeds(),
  });
});

app.get('/api/golden-goose/market-data', goldenGooseRateLimit, async (req: Request, res: Response) => {
  const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : '^NSEI';
  const range = typeof req.query.range === 'string' ? req.query.range : '5y';
  const forceFresh = req.query.force === '1' || req.query.force === 'true';
  const data = await fetchGoldenGooseMarketData({ symbol, range, forceFresh });
  res.status(data.ok ? 200 : 502).json(data);
});

app.get('/api/live/kite-status', paperRateLimit, async (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  const status = await probeKiteCli(force);
  res.json({ ok: true, ...status });
});

app.get('/api/nse-mcp/status', paperRateLimit, async (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  const status = await probeNseMcp(force);
  res.json({ ok: true, ...status });
});

app.get('/api/nse-mcp/overview', paperRateLimit, async (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  const data = await fetchNseMcpOverview(force);
  res.status(data.ok ? 200 : 502).json(data);
});

app.get('/api/nse-mcp/corporate-actions', paperRateLimit, async (req: Request, res: Response) => {
  const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;
  const data = await fetchNseMcpCorporateActions(symbol, from, to);
  if (!data.ok) {
    const isValidation = data.error === 'Invalid NSE symbol';
    res.status(isValidation ? 400 : 502).json(data);
    return;
  }
  res.json(data);
});

// --- Live Rate-Limited News & Economic Calendar ---
app.get('/api/news', async (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  try {
    const payload = await getLiveNews(force);
    res.json(payload);
  } catch {
    res.status(502).json({ ok: false, items: [], sourceLabel: 'Unavailable' });
  }
});

app.get('/api/calendar', async (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  try {
    const payload = await getLiveCalendar(force);
    res.json({ ...payload, audit: getConfigAuditStatus() });
  } catch {
    res.status(502).json({ ok: false, events: [], policyUpdates: [], sourceLabel: 'Unavailable' });
  }
});

// --- Unified Background Running Services Status (for compact LED indicators) ---
app.get('/api/services/status', (_req: Request, res: Response) => {
  const totalSymbols = Object.keys(yahooSymbolMap).length;
  const liveSymbols = getUniverseLiveCount();
  const groww = getTickPollerStatus();
  const news = getNewsCalendarStatus();
  const brackets = getSafetyNetStatus();
  const ai = getAiTelemetry();
  const kite = getKiteCliStatus();
  const nseMcp = getNseMcpStatus();
  const market = getIstMarketState();
  const totalAiRpm = ai.models.reduce((acc, m) => acc + (m.rpm || 0), 0);
  const maxCooldown = ai.models.reduce((acc, m) => Math.max(acc, m.cooldownSec || 0), 0);

  res.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    market,
    services: {
      quotes: {
        label: 'Quotes (561)',
        status: universeMeta.sweeping ? 'syncing' : liveSymbols >= totalSymbols * 0.9 ? 'live' : liveSymbols > 0 ? 'degraded' : 'idle',
        detail: `${liveSymbols}/${totalSymbols} live · ${universeMeta.asof || datasetMeta.asof || 'EOD'}`,
        lastAt: universeMeta.updatedAt || null,
        intervalSec: Math.round(UNIVERSE_POLL_MS / 1000),
      },
      groww: {
        label: 'Groww F&O / MCX',
        status: groww.polling ? 'syncing' : !market.anyOpen ? 'standby' : groww.tickCount > 0 ? 'live' : 'idle',
        detail: `${groww.tickCount} ticks · ${groww.trackedSymbols.length} tracked${!market.anyOpen ? ' (eco backoff)' : ''}`,
        lastAt: groww.lastTickAt,
        intervalSec: groww.intervalSec,
      },
      news: {
        label: 'News & Calendar',
        status: news.refreshing ? 'syncing' : news.newsCount > 0 ? 'live' : 'idle',
        detail: `${news.newsCount} headlines · ${news.eventCount} events`,
        lastAt: news.lastNewsAt || news.lastCalAt,
        intervalSec: news.newsTtlSec,
        cacheAgeSec: news.newsCacheAgeSec,
      },
      brackets: {
        label: 'Bracket Safety Net',
        status: brackets.pendingTriggersCount > 0 ? 'syncing' : brackets.trackedCount > 0 ? 'live' : 'standby',
        detail: `${brackets.trackedCount} open tracked · ${brackets.totalChecks} checks`,
        lastAt: brackets.lastCheckAt,
        intervalSec: 7,
      },
      ai: {
        label: 'AI Token Guard',
        status: maxCooldown > 0 ? 'cooldown' : ai.configured ? 'live' : 'standby',
        detail: ai.configured
          ? `${totalAiRpm} RPM · ${ai.cacheHits + ai.dedupeHits + ai.fastPathSkips + getAlgoEngineTelemetry().fastPathSkips} saved`
          : 'Deterministic mode (0 tokens)',
        lastAt: null,
        intervalSec: 60,
        cacheHits: ai.cacheHits,
        dedupeHits: ai.dedupeHits,
        fastPathSkips: ai.fastPathSkips,
        cooldownSec: maxCooldown,
      },
      kite: {
        label: 'Zerodha Kite CLI',
        status: kite.active ? 'live' : kite.available ? 'degraded' : 'standby',
        detail: kite.active
          ? 'Connected (primary index & VIX candles)'
          : kite.available
            ? 'Installed — run kite auth login'
            : 'Not installed (Groww/Yahoo active)',
        lastAt: kite.checkedAt,
        intervalSec: 60,
      },
      nseMcp: {
        label: 'NSE India MCP',
        status: !nseMcp.enabled
          ? 'standby'
          : nseMcp.active
            ? 'live'
            : nseMcp.checkedAt
              ? 'degraded'
              : 'standby',
        detail: !nseMcp.enabled
          ? 'Disabled (NSE_MCP_ENABLED=0)'
          : `Bhavcopy ${nseMcp.bhavcopy.available ? `OK ${nseMcp.bhavcopy.latencyMs ?? 0}ms` : 'fallback'} · CM Live ${nseMcp.live.available ? `OK ${nseMcp.live.latencyMs ?? 0}ms` : 'fallback'}`,
        lastAt: nseMcp.checkedAt,
        intervalSec: 60,
      },
    },
  });
});

// ---------- Live GIFT NIFTY feed (NSE IX) ----------
interface GiftNiftyQuote {
  ok: true;
  synthetic: false;
  symbol: string;
  name: string;
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  source: string;
  ts: number;
  updatedAt: string;
}

let giftNiftyCache: { data: GiftNiftyQuote; fetchedAt: number } | null = null;
const GIFT_NIFTY_TTL_MS = 15_000;

async function fetchGiftNiftyFromTradingView(): Promise<GiftNiftyQuote | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch('https://scanner.tradingview.com/global/scan', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        symbols: { tickers: ['NSEIX:NIFTY1!'], query: { types: [] } },
        columns: ['name', 'description', 'close', 'open', 'high', 'low', 'change', 'change_abs', 'volume'],
      }),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: Array<{ s?: string; d?: Array<number | string | null> }> };
    const row = json?.data?.[0]?.d;
    if (!row) return null;
    const ltp = Number(row[2]);
    if (!Number.isFinite(ltp) || ltp <= 0) return null;
    const open = Number.isFinite(Number(row[3])) ? Number(row[3]) : null;
    const high = Number.isFinite(Number(row[4])) ? Number(row[4]) : null;
    const low = Number.isFinite(Number(row[5])) ? Number(row[5]) : null;
    const changePct = Number.isFinite(Number(row[6])) ? Number(row[6]) : null;
    const change = Number.isFinite(Number(row[7])) ? Number(row[7]) : null;
    const volume = Number.isFinite(Number(row[8])) ? Number(row[8]) : null;
    const prevClose = change !== null ? Number((ltp - change).toFixed(2)) : null;
    const now = Date.now();
    return {
      ok: true,
      synthetic: false,
      symbol: 'GIFTNIFTY',
      name: 'GIFT NIFTY',
      ltp,
      open,
      high,
      low,
      prevClose,
      change,
      changePct,
      volume,
      source: 'TradingView (NSEIX:NIFTY1!)',
      ts: now,
      updatedAt: new Date(now).toISOString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGiftNiftyFromGroww(): Promise<GiftNiftyQuote | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch('https://groww.in/indices/global-indices', {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Cache-Control': 'no-cache',
      },
    });
    if (!resp.ok) return null;
    const html = await resp.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return null;
    const parsed = JSON.parse(m[1]);
    const list: Array<Record<string, unknown>> = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      const obj = node as Record<string, unknown>;
      if (typeof obj.name === 'string' && /GIFT\s*NIFTY/i.test(obj.name) && (obj.value !== undefined || obj.ltp !== undefined)) {
        list.push(obj);
      }
      for (const v of Object.values(obj)) walk(v);
    };
    walk(parsed);
    const hit = list[0];
    if (!hit) return null;
    const ltp = Number(hit.value ?? hit.ltp);
    if (!Number.isFinite(ltp) || ltp <= 0) return null;
    const open = Number.isFinite(Number(hit.open)) ? Number(hit.open) : null;
    const high = Number.isFinite(Number(hit.high)) ? Number(hit.high) : null;
    const low = Number.isFinite(Number(hit.low)) ? Number(hit.low) : null;
    const prevClose = Number.isFinite(Number(hit.close)) ? Number(hit.close) : null;
    const change = Number.isFinite(Number(hit.dayChange)) ? Number(hit.dayChange) : (prevClose !== null ? Number((ltp - prevClose).toFixed(2)) : null);
    const changePct = Number.isFinite(Number(hit.dayChangePerc)) ? Number(hit.dayChangePerc) : null;
    const now = Date.now();
    return {
      ok: true,
      synthetic: false,
      symbol: 'GIFTNIFTY',
      name: 'GIFT NIFTY',
      ltp,
      open,
      high,
      low,
      prevClose,
      change,
      changePct,
      volume: null,
      source: 'Groww Global Indices',
      ts: now,
      updatedAt: new Date(now).toISOString(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/gift-nifty', async (req: Request, res: Response) => {
  const force = req.query.force === '1' || req.query.forceFresh === '1';
  const now = Date.now();
  if (!force && giftNiftyCache && now - giftNiftyCache.fetchedAt < GIFT_NIFTY_TTL_MS) {
    res.json(giftNiftyCache.data);
    return;
  }
  const tv = await fetchGiftNiftyFromTradingView();
  if (tv) {
    giftNiftyCache = { data: tv, fetchedAt: now };
    res.json(tv);
    return;
  }
  const gw = await fetchGiftNiftyFromGroww();
  if (gw) {
    giftNiftyCache = { data: gw, fetchedAt: now };
    res.json(gw);
    return;
  }
  res.status(503).json({
    ok: false,
    synthetic: false,
    symbol: 'GIFTNIFTY',
    reason: 'Live GIFT NIFTY feed unavailable from TradingView and Groww.',
    updatedAt: new Date(now).toISOString(),
  });
});

startBracketSafetyLoop(
  (symbol: string) => {
    const key = symbol.trim().toUpperCase();
    const cached = quoteCache.get(key);
    if (cached && Number.isFinite(cached.tick.ltp) && cached.tick.ltp > 0) {
      return { ltp: cached.tick.ltp, ts: cached.fetchedAt };
    }
    const optTick = getLatestTicks().find(
      (tk) => tk.sym.trim().toUpperCase() === key && tk.lp > 0
    );
    if (optTick) {
      return { ltp: optTick.lp, ts: optTick.ts };
    }
    return null;
  },
  async (pos: TrackedPosition) => {
    // Override #7: fetch a fresh uncached quote for every open option contract (never rely on cached ticks)
    if (!pos.isOption) return null;
    if (!resolveAllowedSymbol(pos.symbol)) return null;
    try {
      const fresh = await refreshContractLiveQuote({
        symbol: pos.symbol,
        expiry: pos.expiryIso,
        strike: pos.strike,
        type: pos.optionType,
        contractSymbol: pos.contractSymbol,
        mode: 'groww',
      });
      if (fresh.ok && !fresh.synthetic && Number.isFinite(fresh.ltp) && fresh.ltp > 0) {
        return { ltp: fresh.ltp, ts: Date.now() };
      }
      return null;
    } catch {
      return null;
    }
  }
);
startAlternateTickPoller(15_000);
startNewsCalendarPoller();

async function start() {
  await initMarketRulesStorage();
  await initRulesSyncStorage();
  await initBracketSafetyStorage();
  startConfigAuditLoop();
  const st = getStorageStatus();
  if (st.isTemporary) {
    console.warn(`[TradeDesk Storage] ${st.warning} (${st.description}).`);
  } else {
    console.log(`[TradeDesk Storage] ${st.description} active.`);
  }
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[TradeDesk] Server running on http://localhost:${PORT} (${IS_PROD ? 'prod' : 'dev'})`);
    void probeKiteCli(false);
    void probeNseMcp(false);
    startAutomatedRulesSyncLoop();
  });
}

start().catch((err) => {
  console.error('[TradeDesk] Fatal startup error:', err);
  process.exit(1);
});
