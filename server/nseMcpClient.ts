import type { GoldenGooseRange } from '../src/lib/goldenGooseTypes';

export const NSE_BHAVCOPY_MCP_URL = 'https://mcp.nseindia.in/bhavcopy/cm/mcp';
export const NSE_CMMKT_MCP_URL = 'https://mcp.nseindia.in/cmmkt/mcp';

const REQUEST_TIMEOUT_MS = 6_000;
const ERROR_BACKOFF_MS = 60_000;
const OVERVIEW_CACHE_TTL_MS = 60_000;
const CORP_ACTIONS_CACHE_TTL_MS = 30 * 60_000;

const NSE_MCP_INDEX_MAP: Record<string, string> = {
  NIFTY: 'Nifty 50',
  '^NSEI': 'Nifty 50',
  BANKNIFTY: 'Nifty Bank',
  '^NSEBANK': 'Nifty Bank',
  FINNIFTY: 'Nifty Fin Service',
  NIFTY_FIN_SERVICE: 'Nifty Fin Service',
  'NIFTY_FIN_SERVICE.NS': 'Nifty Fin Service',
  INDIAVIX: 'India VIX',
  '^INDIAVIX': 'India VIX',
};

const VALID_SYMBOL_RE = /^[A-Z0-9&-]{1,20}$/;
const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface EndpointHealth {
  url: string;
  available: boolean;
  latencyMs: number | null;
  checkedAt: string | null;
  backoffUntilMs: number;
  lastError: string | null;
}

export interface NseMcpStatus {
  enabled: boolean;
  active: boolean;
  bhavcopy: Omit<EndpointHealth, 'backoffUntilMs'>;
  live: Omit<EndpointHealth, 'backoffUntilMs'>;
  checkedAt: string | null;
}

export interface NseDailyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface NseIndexQuoteResult {
  indexName: string;
  last: number;
  previousClose: number;
  change: number;
  percChange: number;
  open: number;
  high: number;
  low: number;
  timeVal: string;
  updatedAt: string;
  source: 'NSE India CM MCP';
}

const health: Record<'bhavcopy' | 'live', EndpointHealth> = {
  bhavcopy: {
    url: NSE_BHAVCOPY_MCP_URL,
    available: false,
    latencyMs: null,
    checkedAt: null,
    backoffUntilMs: 0,
    lastError: null,
  },
  live: {
    url: NSE_CMMKT_MCP_URL,
    available: false,
    latencyMs: null,
    checkedAt: null,
    backoffUntilMs: 0,
    lastError: null,
  },
};

let overviewCache: { expiresAt: number; payload: Record<string, unknown> } | null = null;
const corpActionsCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

export function resolveNseMcpIndexName(symbol: string): string | null {
  const raw = String(symbol || '').trim();
  return NSE_MCP_INDEX_MAP[raw] || NSE_MCP_INDEX_MAP[raw.toUpperCase()] || null;
}

export function getNseMcpStatus(): NseMcpStatus {
  const enabled = process.env.NSE_MCP_ENABLED !== '0';
  const toPublic = (h: EndpointHealth) => ({
    url: h.url,
    available: h.available,
    latencyMs: h.latencyMs,
    checkedAt: h.checkedAt,
    lastError: h.lastError,
  });
  const checkedAt = health.bhavcopy.checkedAt || health.live.checkedAt || null;
  return {
    enabled,
    active: enabled && (health.bhavcopy.available || health.live.available),
    bhavcopy: toPublic(health.bhavcopy),
    live: toPublic(health.live),
    checkedAt,
  };
}

/**
 * Parses a Streamable HTTP MCP response supporting either plain JSON or SSE (`data: {...}`).
 */
export function parseMcpRpcResponse(rawText: string): { result?: Record<string, unknown>; error?: { message?: string } } | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as { result?: Record<string, unknown>; error?: { message?: string } };
    } catch {
      return null;
    }
  }
  // Streamable HTTP SSE format: pick last valid `data:` JSON line
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith('data:')) continue;
    const jsonPart = line.slice(5).trim();
    if (!jsonPart || jsonPart === '[DONE]') continue;
    try {
      return JSON.parse(jsonPart) as { result?: Record<string, unknown>; error?: { message?: string } };
    } catch {
      // keep scanning upward
    }
  }
  return null;
}

function extractToolJson(rpc: { result?: Record<string, unknown>; error?: { message?: string } } | null): Record<string, unknown> | null {
  if (!rpc || rpc.error || !rpc.result) return null;
  if (rpc.result.isError) return null;
  const content = rpc.result.content;
  if (!Array.isArray(content)) return null;
  const textEntry = content.find(
    (c): c is { type: string; text: string } =>
      Boolean(c && typeof c === 'object' && (c as { type?: string }).type === 'text' && typeof (c as { text?: string }).text === 'string')
  );
  if (!textEntry) return null;
  try {
    return JSON.parse(textEntry.text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function callMcp(
  endpoint: 'bhavcopy' | 'live',
  method: 'initialize' | 'tools/call',
  params: Record<string, unknown>,
  options?: { bypassBackoff?: boolean; timeoutMs?: number }
): Promise<{ result?: Record<string, unknown>; error?: { message?: string } } | null> {
  if (process.env.NSE_MCP_ENABLED === '0') return null;
  const h = health[endpoint];
  const now = Date.now();
  if (!options?.bypassBackoff && h.backoffUntilMs > now) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const start = Date.now();
  try {
    const resp = await fetch(h.url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'User-Agent': 'TradeDesk/1.0',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Math.floor(Math.random() * 1_000_000),
        method,
        params,
      }),
    });
    const text = await resp.text();
    const latencyMs = Date.now() - start;
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const rpc = parseMcpRpcResponse(text);
    if (!rpc || rpc.error) {
      throw new Error(rpc?.error?.message || 'Invalid MCP response');
    }
    h.available = true;
    h.latencyMs = latencyMs;
    h.checkedAt = new Date().toISOString();
    h.backoffUntilMs = 0;
    h.lastError = null;
    return rpc;
  } catch (err) {
    h.available = false;
    h.latencyMs = Date.now() - start;
    h.checkedAt = new Date().toISOString();
    h.backoffUntilMs = Date.now() + ERROR_BACKOFF_MS;
    h.lastError = err instanceof Error ? err.message.slice(0, 120) : 'Connection failed';
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function probeNseMcp(forceFresh = false): Promise<NseMcpStatus> {
  if (process.env.NSE_MCP_ENABLED === '0') {
    return getNseMcpStatus();
  }
  const initParams = {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'tradedesk', version: '1.0' },
  };
  const now = Date.now();
  const needBhav = forceFresh || !health.bhavcopy.checkedAt || health.bhavcopy.backoffUntilMs <= now;
  const needLive = forceFresh || !health.live.checkedAt || health.live.backoffUntilMs <= now;

  await Promise.all([
    needBhav ? callMcp('bhavcopy', 'initialize', initParams, { bypassBackoff: forceFresh, timeoutMs: 4_500 }) : Promise.resolve(null),
    needLive ? callMcp('live', 'initialize', initParams, { bypassBackoff: forceFresh, timeoutMs: 4_500 }) : Promise.resolve(null),
  ]);
  return getNseMcpStatus();
}

/**
 * Normalizes NSE Bhavcopy MCP `get_index_history` payload rows into sorted daily OHLC bars.
 */
export function parseNseIndexHistoryPayload(payload: Record<string, unknown> | null): {
  bars: NseDailyBar[];
  nextEndDate: string | null;
} {
  if (!payload || !Array.isArray(payload.data)) {
    return { bars: [], nextEndDate: null };
  }
  const byDate = new Map<string, NseDailyBar>();
  for (const row of payload.data) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const date = String(r.date || '').slice(0, 10);
    const close = Number(r.close);
    if (!VALID_DATE_RE.test(date) || !Number.isFinite(close) || close <= 0) continue;
    const open = Number(r.open);
    const high = Number(r.high);
    const low = Number(r.low);
    byDate.set(date, {
      date,
      open: Number.isFinite(open) && open > 0 ? Number(open.toFixed(2)) : Number(close.toFixed(2)),
      high: Number.isFinite(high) && high > 0 ? Number(high.toFixed(2)) : Number(close.toFixed(2)),
      low: Number.isFinite(low) && low > 0 ? Number(low.toFixed(2)) : Number(close.toFixed(2)),
      close: Number(close.toFixed(2)),
    });
  }
  const nextRaw = typeof payload.next_end_date === 'string' ? payload.next_end_date.slice(0, 10) : null;
  return {
    bars: Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date)),
    nextEndDate: nextRaw && VALID_DATE_RE.test(nextRaw) ? nextRaw : null,
  };
}

/**
 * Fetches official NSE daily OHLC bars (up to 5y) from NSE Bhavcopy MCP via paginated 12-month chunks.
 * Returns null for unsupported tickers (e.g. SENSEX), 10y range (exceeds MCP 5y archive), or errors,
 * so the caller falls back seamlessly to Yahoo Finance.
 */
export async function fetchNseMcpDailyBars(
  symbol: string,
  range: GoldenGooseRange
): Promise<NseDailyBar[] | null> {
  if (range === '10y') return null; // NSE Bhavcopy MCP serves up to 5 years; let Yahoo serve 10y
  const indexName = resolveNseMcpIndexName(symbol);
  if (!indexName) return null;

  const targetYears = range === '5y' ? 5 : range === '2y' ? 2 : 1;
  const maxChunks = targetYears;
  const byDate = new Map<string, NseDailyBar>();
  let endDate = 'today';

  for (let i = 0; i < maxChunks; i++) {
    const rpc = await callMcp('bhavcopy', 'tools/call', {
      name: 'get_index_history',
      arguments: { indexName, months: 12, endDate },
    });
    const payload = extractToolJson(rpc);
    const { bars, nextEndDate } = parseNseIndexHistoryPayload(payload);
    if (!bars.length) break;
    for (const b of bars) {
      byDate.set(b.date, b);
    }
    if (!nextEndDate || nextEndDate === endDate) break;
    endDate = nextEndDate;
  }

  if (!byDate.size) return null;
  // Sanity floor: if a multi-year request returned far less than expected, fall back to Yahoo
  const minExpected = targetYears >= 5 ? 900 : targetYears >= 2 ? 380 : 120;
  if (byDate.size < minExpected) return null;
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchNseMcpIndexQuote(symbol: string): Promise<NseIndexQuoteResult | null> {
  const indexName = resolveNseMcpIndexName(symbol);
  if (!indexName) return null;
  const rpc = await callMcp('live', 'tools/call', {
    name: 'cm_get_index_quote',
    arguments: { indexName: indexName.toUpperCase() },
  });
  const payload = extractToolJson(rpc);
  const idx = payload?.index as Record<string, unknown> | undefined;
  const last = Number(idx?.last);
  if (!idx || !Number.isFinite(last) || last <= 0) return null;
  return {
    indexName: String(idx.indexName || indexName),
    last,
    previousClose: Number(idx.previousClose) || last,
    change: Number(idx.change) || 0,
    percChange: Number(idx.percChange) || 0,
    open: Number(idx.open) || last,
    high: Number(idx.high) || last,
    low: Number(idx.low) || last,
    timeVal: String(idx.timeVal || payload?.nseTimestamp || ''),
    updatedAt: String(payload?.updatedAt || new Date().toISOString()),
    source: 'NSE India CM MCP',
  };
}

export async function fetchNseMcpOverview(forceFresh = false): Promise<Record<string, unknown>> {
  if (!forceFresh && overviewCache && overviewCache.expiresAt > Date.now()) {
    return overviewCache.payload;
  }

  const [indicesRpc, breadthRpc, gainersRpc, losersRpc] = await Promise.all([
    callMcp('live', 'tools/call', { name: 'cm_get_live_indices', arguments: { group: 'derivatives', nameFilter: '' } }),
    callMcp('bhavcopy', 'tools/call', { name: 'get_market_breadth', arguments: { date: 'today' } }),
    callMcp('live', 'tools/call', { name: 'cm_get_live_gainers', arguments: {} }),
    callMcp('live', 'tools/call', { name: 'cm_get_live_losers', arguments: {} }),
  ]);

  const indices = extractToolJson(indicesRpc);
  const breadth = extractToolJson(breadthRpc);
  const gainers = extractToolJson(gainersRpc);
  const losers = extractToolJson(losersRpc);
  const ok = Boolean(indices || breadth || gainers || losers);

  const payload = {
    ok,
    source: 'NSE India Official MCP',
    updatedAt: new Date().toISOString(),
    indices,
    breadth,
    gainers,
    losers,
    status: getNseMcpStatus(),
  };

  if (ok) {
    overviewCache = { expiresAt: Date.now() + OVERVIEW_CACHE_TTL_MS, payload };
  }
  return payload;
}

export async function fetchNseMcpCorporateActions(
  symbolRaw: string,
  fromDate?: string,
  toDate?: string
): Promise<Record<string, unknown>> {
  const symbol = String(symbolRaw || '').trim().toUpperCase();
  if (!VALID_SYMBOL_RE.test(symbol)) {
    return { ok: false, error: 'Invalid NSE symbol' };
  }
  const today = new Date().toISOString().slice(0, 10);
  const twoYearsAgo = new Date(Date.now() - 2 * 365 * 86_400_000).toISOString().slice(0, 10);
  const from = fromDate && VALID_DATE_RE.test(fromDate) ? fromDate : twoYearsAgo;
  const to = toDate && VALID_DATE_RE.test(toDate) ? toDate : today;
  const cacheKey = `${symbol}|${from}|${to}`;
  const hit = corpActionsCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.payload;

  const rpc = await callMcp('bhavcopy', 'tools/call', {
    name: 'get_corporate_actions',
    arguments: { symbol, fromDate: from, toDate: to },
  });
  const data = extractToolJson(rpc);
  if (!data) {
    return { ok: false, symbol, error: 'NSE Bhavcopy MCP corporate actions unavailable' };
  }
  const payload = {
    ok: true,
    symbol,
    fromDate: from,
    toDate: to,
    source: 'NSE Bhavcopy MCP',
    updatedAt: new Date().toISOString(),
    data,
  };
  corpActionsCache.set(cacheKey, { expiresAt: Date.now() + CORP_ACTIONS_CACHE_TTL_MS, payload });
  return payload;
}
