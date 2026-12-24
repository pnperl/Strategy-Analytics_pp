// Server-side Zerodha Kite CLI (when installed & logged in) -> Groww Live -> Yahoo Finance fallback
// with strict SSRF-safe symbol allowlisting.
import { fetchKiteCliCandles } from './kiteCliAdapter';
import { formatMinutesIst, getContractCloseMinutesIst } from '../src/lib/fnoCore';

export type FeedMode = 'groww' | 'yahoo' | 'sample';
export type AllowedSymbolId =
  | 'NIFTY'
  | 'BANKNIFTY'
  | 'FINNIFTY'
  | 'SENSEX'
  | 'MCX_CRUDEOIL'
  | 'MCX_CRUDEOILM'
  | 'MCX_NATURALGAS'
  | 'MCX_NATGASMINI'
  | 'MCX_GOLD'
  | 'MCX_GOLDM'
  | 'MCX_SILVER'
  | 'MCX_SILVERM'
  | 'MCX_COPPER'
  | 'MCX_ZINC';

export interface AllowlistedSymbol {
  id: AllowedSymbolId;
  displayName: string;
  exchange: 'NSE' | 'BSE' | 'MCX';
  marketGroup: 'INDEX' | 'MCX';
  segment: 'INDEX' | 'MCX_ENERGY' | 'MCX_BULLION' | 'MCX_METAL';
  growwSlug: string;
  chartSymbol: string; // only used for indices
  yahooTicker: string;
  defaultLotSize: number;
  strikeStep: number;
  defaultIv: number;
  // Yahoo futures -> MCX INR conversion parity
  usdToInr?: boolean;
  unitFactor?: number;
  dutyFactor?: number;
}

export const SYMBOL_ALLOWLIST: Record<AllowedSymbolId, AllowlistedSymbol> = {
  // Index F&O
  NIFTY: {
    id: 'NIFTY',
    displayName: 'NIFTY 50',
    exchange: 'NSE',
    marketGroup: 'INDEX',
    segment: 'INDEX',
    growwSlug: 'nifty',
    chartSymbol: 'NIFTY',
    yahooTicker: '^NSEI',
    defaultLotSize: 65,
    strikeStep: 50,
    defaultIv: 0.135,
  },
  BANKNIFTY: {
    id: 'BANKNIFTY',
    displayName: 'BANK NIFTY',
    exchange: 'NSE',
    marketGroup: 'INDEX',
    segment: 'INDEX',
    growwSlug: 'nifty-bank',
    chartSymbol: 'BANKNIFTY',
    yahooTicker: '^NSEBANK',
    defaultLotSize: 30,
    strikeStep: 100,
    defaultIv: 0.155,
  },
  FINNIFTY: {
    id: 'FINNIFTY',
    displayName: 'FIN NIFTY',
    exchange: 'NSE',
    marketGroup: 'INDEX',
    segment: 'INDEX',
    growwSlug: 'nifty-financial-services',
    chartSymbol: 'FINNIFTY',
    yahooTicker: 'NIFTY_FIN_SERVICE.NS',
    defaultLotSize: 60,
    strikeStep: 50,
    defaultIv: 0.145,
  },
  SENSEX: {
    id: 'SENSEX',
    displayName: 'BSE SENSEX',
    exchange: 'BSE',
    marketGroup: 'INDEX',
    segment: 'INDEX',
    growwSlug: 'sp-bse-sensex',
    chartSymbol: '1',
    yahooTicker: '^BSESN',
    defaultLotSize: 20,
    strikeStep: 100,
    defaultIv: 0.135,
  },
  // MCX Energy (namespaced MCX_* so they never collide with global USD series)
  MCX_CRUDEOIL: {
    id: 'MCX_CRUDEOIL',
    displayName: 'MCX Crude Oil',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_ENERGY',
    growwSlug: 'mcx_crudeoil',
    chartSymbol: 'MCX_CRUDEOIL',
    yahooTicker: 'CL=F',
    defaultLotSize: 100,
    strikeStep: 50,
    defaultIv: 0.36,
    usdToInr: true,
    unitFactor: 1,
    dutyFactor: 1,
  },
  MCX_CRUDEOILM: {
    id: 'MCX_CRUDEOILM',
    displayName: 'MCX Crude Oil Mini',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_ENERGY',
    growwSlug: 'mcx_crudeoilm',
    chartSymbol: 'MCX_CRUDEOILM',
    yahooTicker: 'CL=F',
    defaultLotSize: 10,
    strikeStep: 50,
    defaultIv: 0.36,
    usdToInr: true,
    unitFactor: 1,
    dutyFactor: 1,
  },
  MCX_NATURALGAS: {
    id: 'MCX_NATURALGAS',
    displayName: 'MCX Natural Gas',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_ENERGY',
    growwSlug: 'mcx_naturalgas',
    chartSymbol: 'MCX_NATURALGAS',
    yahooTicker: 'NG=F',
    defaultLotSize: 1250,
    strikeStep: 5,
    defaultIv: 0.56,
    usdToInr: true,
    unitFactor: 1,
    dutyFactor: 1,
  },
  MCX_NATGASMINI: {
    id: 'MCX_NATGASMINI',
    displayName: 'MCX NatGas Mini',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_ENERGY',
    growwSlug: 'mcx_natgasmini',
    chartSymbol: 'MCX_NATGASMINI',
    yahooTicker: 'NG=F',
    defaultLotSize: 250,
    strikeStep: 5,
    defaultIv: 0.56,
    usdToInr: true,
    unitFactor: 1,
    dutyFactor: 1,
  },
  // MCX Bullion
  MCX_GOLD: {
    id: 'MCX_GOLD',
    displayName: 'MCX Gold (10g)',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_BULLION',
    growwSlug: 'mcx_gold',
    chartSymbol: 'MCX_GOLD',
    yahooTicker: 'GC=F',
    defaultLotSize: 100,
    strikeStep: 500,
    defaultIv: 0.17,
    usdToInr: true,
    unitFactor: 10 / 31.1034768,
    dutyFactor: 1.06,
  },
  MCX_GOLDM: {
    id: 'MCX_GOLDM',
    displayName: 'MCX Gold Mini',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_BULLION',
    growwSlug: 'mcx_goldm',
    chartSymbol: 'MCX_GOLDM',
    yahooTicker: 'GC=F',
    defaultLotSize: 10,
    strikeStep: 500,
    defaultIv: 0.17,
    usdToInr: true,
    unitFactor: 10 / 31.1034768,
    dutyFactor: 1.06,
  },
  MCX_SILVER: {
    id: 'MCX_SILVER',
    displayName: 'MCX Silver (1kg)',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_BULLION',
    growwSlug: 'mcx_silver',
    chartSymbol: 'MCX_SILVER',
    yahooTicker: 'SI=F',
    defaultLotSize: 30,
    strikeStep: 1000,
    defaultIv: 0.25,
    usdToInr: true,
    unitFactor: 1000 / 31.1034768,
    dutyFactor: 1.06,
  },
  MCX_SILVERM: {
    id: 'MCX_SILVERM',
    displayName: 'MCX Silver Mini',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_BULLION',
    growwSlug: 'mcx_silverm',
    chartSymbol: 'MCX_SILVERM',
    yahooTicker: 'SI=F',
    defaultLotSize: 5,
    strikeStep: 1000,
    defaultIv: 0.25,
    usdToInr: true,
    unitFactor: 1000 / 31.1034768,
    dutyFactor: 1.06,
  },
  // MCX Base Metals
  MCX_COPPER: {
    id: 'MCX_COPPER',
    displayName: 'MCX Copper',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_METAL',
    growwSlug: 'mcx_copper',
    chartSymbol: 'MCX_COPPER',
    yahooTicker: 'HG=F',
    defaultLotSize: 2500,
    strikeStep: 5,
    defaultIv: 0.22,
    usdToInr: true,
    unitFactor: 2.20462262,
    dutyFactor: 1.025,
  },
  MCX_ZINC: {
    id: 'MCX_ZINC',
    displayName: 'MCX Zinc',
    exchange: 'MCX',
    marketGroup: 'MCX',
    segment: 'MCX_METAL',
    growwSlug: 'mcx_zinc',
    chartSymbol: 'MCX_ZINC',
    yahooTicker: '', // Groww mcx_zinc serves live real option chain; do not fall back to copper HG=F
    defaultLotSize: 5000,
    strikeStep: 2.5,
    defaultIv: 0.21,
  },
};

export const ALLOWED_SYMBOL_IDS = Object.keys(SYMBOL_ALLOWLIST) as AllowedSymbolId[];

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const JSON_TIMEOUT_MS = 8_000;
const HTML_TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 3_000;
const IST_OFFSET_MS = 19_800_000; // +19800s (+05:30)
const RISK_FREE_RATE = 0.068;

const EXPIRY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_INTERVALS = new Set([1, 5, 15, 60]);

export function resolveAllowedSymbol(raw: unknown): AllowlistedSymbol | null {
  if (typeof raw !== 'string') return null;
  const up = raw.trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(SYMBOL_ALLOWLIST, up)) {
    return SYMBOL_ALLOWLIST[up as AllowedSymbolId];
  }
  return null;
}

export function sanitizeExpiry(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  return EXPIRY_RE.test(s) ? s : undefined;
}

export function parseIntervalMinutes(raw: unknown): 1 | 5 | 15 | 60 {
  const s = String(raw || '5').trim().toLowerCase().replace(/m$/, '');
  const n = s === '1h' || s === '60' ? 60 : Number(s);
  if (ALLOWED_INTERVALS.has(n)) return n as 1 | 5 | 15 | 60;
  return 5;
}

// --- Fetch helpers with AbortController timeouts ---
async function fetchJsonWithTimeout<T>(url: string, timeoutMs = JSON_TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        Referer: 'https://groww.in/',
      },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} from ${new URL(url).hostname}`);
    }
    return (await resp.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHtmlWithTimeout(url: string, timeoutMs = HTML_TIMEOUT_MS): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} from ${new URL(url).hostname}`);
    }
    return await resp.text();
  } finally {
    clearTimeout(timer);
  }
}

// --- In-memory ~3s cache with forceFresh bypass ---
interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}
const chainCache = new Map<string, CacheEntry<NormalizedOptionChain>>();
const candleCache = new Map<string, CacheEntry<CandleBar[]>>();
let usdInrCache: CacheEntry<number> | null = null;

// --- Contract Metadata Cache keyed by EXCH|token ---
export interface CachedContractMeta {
  key: string; // EXCH|token
  symbol: AllowedSymbolId;
  exchange: 'NSE' | 'BSE' | 'MCX';
  token: string;
  contractSymbol: string;
  strike: number;
  type: 'CE' | 'PE';
  expiry: string;
  dteYears: number;
  iv: number; // decimal e.g. 0.14
  ltp: number;
  vol: number;
  oi: number;
  lotSize: number;
  updatedAt: number;
}

const contractMetaCache = new Map<string, CachedContractMeta>();

export function getCachedContractMeta(exch: string, token: string): CachedContractMeta | null {
  return contractMetaCache.get(`${exch.toUpperCase()}|${token}`) || null;
}

export function findCachedContractBySymbol(contractSymbol: string): CachedContractMeta | null {
  const up = contractSymbol.trim().toUpperCase();
  for (const meta of contractMetaCache.values()) {
    if (meta.contractSymbol.toUpperCase() === up) return meta;
  }
  return null;
}

// --- Normalized Types ---
export interface OptionLegQuote {
  token: string;
  exchange: 'NSE' | 'BSE' | 'MCX';
  contractSymbol: string;
  strike: number;
  type: 'CE' | 'PE';
  ltp: number;
  close: number;
  chg: number;
  chgPct: number;
  bid: number;
  ask: number;
  bidAskEstimated?: boolean;
  oi: number;
  prevOi: number;
  oiChg: number;
  volume: number;
  iv: number; // percentage e.g. 14.2
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  buildup: 'Long Buildup' | 'Short Covering' | 'Call Writing' | 'Put Writing' | 'Long Unwinding';
}

export interface NormalizedChainRow {
  strike: number;
  isAtm: boolean;
  ce: OptionLegQuote;
  pe: OptionLegQuote;
}

export interface NormalizedOptionChain {
  symbol: AllowedSymbolId;
  displayName: string;
  exchange: 'NSE' | 'BSE' | 'MCX';
  marketGroup: 'INDEX' | 'MCX';
  spot: number;
  spotPrevClose: number;
  dayChg: number;
  dayChgPct: number;
  atm: number;
  expiry: string;
  expiryLabel: string;
  expiryDates: string[];
  dteDays: number;
  lotSize: number;
  sourceLabel: string;
  maxPainStrike: number;
  callWallStrike: number;
  putWallStrike: number;
  maxCeOi: number;
  maxPeOi: number;
  totalCeOi: number;
  totalPeOi: number;
  netPeMinusCeOiChg: number;
  pcr: number;
  updatedAt: string;
  synthetic?: boolean;
  reason?: string;
  rows: NormalizedChainRow[];
}

export interface CandleBar {
  t: number; // epoch ms
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface NormalizedTickUpdate {
  key: string; // EXCH|token or EXCH|SYMBOL
  sym: string;
  exch: 'NSE' | 'BSE' | 'MCX';
  tk: string;
  lp: number;
  oi: number;
  v: number;
  pc: number;
  bp1: number;
  sp1: number;
  ts: number;
  isOption: boolean;
  optionType?: 'CE' | 'PE';
  strike?: number;
  underlying?: AllowedSymbolId;
  oiDelta?: number;
}

// --- Black-Scholes Pricing, Greeks & IV Solver ---
function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p =
    d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

export function bsPrice(
  spot: number,
  strike: number,
  tYears: number,
  sigma: number,
  type: 'CE' | 'PE',
  r = RISK_FREE_RATE
): number {
  const S = Math.max(spot, 0.01);
  const K = Math.max(strike, 0.01);
  const T = Math.max(tYears, 1 / 3650);
  const vol = Math.max(sigma, 0.01);
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * vol * vol) * T) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  if (type === 'CE') {
    return Math.max(0.05, S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2));
  }
  return Math.max(0.05, K * Math.exp(-r * T) * normCdf(-d2) - S * normCdf(-d1));
}

export function bsGreeks(
  spot: number,
  strike: number,
  tYears: number,
  sigma: number,
  type: 'CE' | 'PE',
  r = RISK_FREE_RATE
): { delta: number; gamma: number; theta: number; vega: number } {
  const S = Math.max(spot, 0.01);
  const K = Math.max(strike, 0.01);
  const T = Math.max(tYears, 1 / 3650);
  const vol = Math.max(sigma, 0.02);
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * vol * vol) * T) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const pdf = normPdf(d1);
  const delta = type === 'CE' ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdf / (S * vol * sqrtT);
  const vega = (S * pdf * sqrtT) / 100; // per 1% IV change
  const thetaAnnual =
    type === 'CE'
      ? -(S * pdf * vol) / (2 * sqrtT) - r * K * Math.exp(-r * T) * normCdf(d2)
      : -(S * pdf * vol) / (2 * sqrtT) + r * K * Math.exp(-r * T) * normCdf(-d2);
  return {
    delta: Number(delta.toFixed(4)),
    gamma: Number(gamma.toFixed(6)),
    theta: Number((thetaAnnual / 365).toFixed(2)),
    vega: Number(vega.toFixed(2)),
  };
}

export function black76Price(
  futuresPrice: number,
  strike: number,
  tYears: number,
  sigma: number,
  type: 'CE' | 'PE',
  r = RISK_FREE_RATE
): number {
  const F = Math.max(futuresPrice, 0.01);
  const K = Math.max(strike, 0.01);
  const T = Math.max(tYears, 1 / 3650);
  const vol = Math.max(sigma, 0.01);
  const sqrtT = Math.sqrt(T);
  const disc = Math.exp(-r * T);
  const d1 = (Math.log(F / K) + 0.5 * vol * vol * T) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  if (type === 'CE') {
    return Math.max(0.05, disc * (F * normCdf(d1) - K * normCdf(d2)));
  }
  return Math.max(0.05, disc * (K * normCdf(-d2) - F * normCdf(-d1)));
}

export function black76Greeks(
  futuresPrice: number,
  strike: number,
  tYears: number,
  sigma: number,
  type: 'CE' | 'PE',
  r = RISK_FREE_RATE
): { delta: number; gamma: number; theta: number; vega: number } {
  const F = Math.max(futuresPrice, 0.01);
  const K = Math.max(strike, 0.01);
  const T = Math.max(tYears, 1 / 3650);
  const vol = Math.max(sigma, 0.02);
  const sqrtT = Math.sqrt(T);
  const disc = Math.exp(-r * T);
  const d1 = (Math.log(F / K) + 0.5 * vol * vol * T) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const pdf = normPdf(d1);
  const delta = type === 'CE' ? disc * normCdf(d1) : disc * (normCdf(d1) - 1);
  const gamma = (disc * pdf) / (F * vol * sqrtT);
  const vega = (disc * F * pdf * sqrtT) / 100;
  const thetaAnnual =
    type === 'CE'
      ? -(F * disc * pdf * vol) / (2 * sqrtT) + r * F * disc * normCdf(d1) - r * K * disc * normCdf(d2)
      : -(F * disc * pdf * vol) / (2 * sqrtT) - r * F * disc * normCdf(-d1) + r * K * disc * normCdf(-d2);
  return {
    delta: Number(delta.toFixed(4)),
    gamma: Number(gamma.toFixed(6)),
    theta: Number((thetaAnnual / 365).toFixed(2)),
    vega: Number(vega.toFixed(2)),
  };
}

export function solveImpliedVolatility(
  marketPrice: number,
  spot: number,
  strike: number,
  tYears: number,
  type: 'CE' | 'PE',
  fallbackIv: number,
  useBlack76 = false
): number {
  const disc = useBlack76 ? Math.exp(-RISK_FREE_RATE * Math.max(tYears, 1 / 3650)) : 1;
  const intrinsic = Math.max(0, (type === 'CE' ? spot - strike : strike - spot) * disc);
  if (!Number.isFinite(marketPrice) || marketPrice <= intrinsic + 0.05) {
    return Math.max(0.05, Math.min(2.0, fallbackIv));
  }
  let lo = 0.03;
  let hi = 2.5;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) * 0.5;
    const p = useBlack76
      ? black76Price(spot, strike, tYears, mid, type)
      : bsPrice(spot, strike, tYears, mid, type);
    if (Math.abs(p - marketPrice) < 0.05) return mid;
    if (p > marketPrice) hi = mid;
    else lo = mid;
  }
  const solved = (lo + hi) * 0.5;
  return Number.isFinite(solved) && solved > 0.02 ? solved : fallbackIv;
}

// --- Date helpers ---
function computeDteDays(expiryIso: string, marketGroup: 'INDEX' | 'MCX' = 'INDEX'): number {
  const timing = getContractCloseMinutesIst(marketGroup, expiryIso, { isExpiringContract: marketGroup === 'INDEX' });
  const expMs = Date.parse(`${expiryIso}T${formatMinutesIst(timing.closeMin)}:00+05:30`);
  if (!Number.isFinite(expMs)) return 7;
  const diffDays = (expMs - Date.now()) / 86_400_000;
  return Math.max(0.25, Number(diffDays.toFixed(2)));
}

function formatExpiryLabel(expiryIso: string): string {
  const dt = new Date(`${expiryIso}T12:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return expiryIso;
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function classifyBuildup(
  type: 'CE' | 'PE',
  priceChg: number,
  oiChg: number
): OptionLegQuote['buildup'] {
  if (oiChg >= 0 && priceChg >= 0) return 'Long Buildup';
  if (oiChg < 0 && priceChg >= 0) return 'Short Covering';
  if (oiChg >= 0 && priceChg < 0) return type === 'CE' ? 'Call Writing' : 'Put Writing';
  return 'Long Unwinding';
}

function syntheticBidAsk(ltp: number): { bid: number; ask: number } {
  const px = Math.max(0.05, ltp);
  const spread = Math.max(0.05, px * 0.0025);
  return {
    bid: Number(Math.max(0.05, px - spread).toFixed(2)),
    ask: Number((px + spread).toFixed(2)),
  };
}

function computeChainAggregates(rows: NormalizedChainRow[], spot: number) {
  let maxCeOi = 0;
  let maxPeOi = 0;
  let callWallStrike = spot;
  let putWallStrike = spot;
  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeChg = 0;
  let totalPeChg = 0;

  for (const r of rows) {
    totalCeOi += r.ce.oi;
    totalPeOi += r.pe.oi;
    totalCeChg += r.ce.oiChg;
    totalPeChg += r.pe.oiChg;
    if (r.ce.oi > maxCeOi) {
      maxCeOi = r.ce.oi;
      callWallStrike = r.strike;
    }
    if (r.pe.oi > maxPeOi) {
      maxPeOi = r.pe.oi;
      putWallStrike = r.strike;
    }
  }

  let maxPainStrike = spot;
  let minPain = Infinity;
  for (const cand of rows) {
    let pain = 0;
    for (const r of rows) {
      if (cand.strike > r.strike) pain += (cand.strike - r.strike) * r.ce.oi;
      if (cand.strike < r.strike) pain += (r.strike - cand.strike) * r.pe.oi;
    }
    if (pain < minPain) {
      minPain = pain;
      maxPainStrike = cand.strike;
    }
  }

  return {
    maxPainStrike,
    callWallStrike,
    putWallStrike,
    maxCeOi,
    maxPeOi,
    totalCeOi,
    totalPeOi,
    netPeMinusCeOiChg: totalPeChg - totalCeChg,
    pcr: totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : 1,
  };
}

function findAtmAndSlice<T extends { strike: number }>(rows: T[], spot: number, count: number): { atm: number; sliced: T[] } {
  if (!rows.length) return { atm: spot, sliced: [] };
  rows.sort((a, b) => a.strike - b.strike);
  let atmIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const d = Math.abs(rows[i].strike - spot);
    if (d < bestDiff) {
      bestDiff = d;
      atmIdx = i;
    }
  }
  const safeCount = Math.max(3, Math.min(25, Math.floor(count || 10)));
  const start = Math.max(0, atmIdx - safeCount);
  const end = Math.min(rows.length, atmIdx + safeCount + 1);
  return { atm: rows[atmIdx].strike, sliced: rows.slice(start, end) };
}

function cacheContract(meta: CachedContractMeta) {
  contractMetaCache.set(meta.key, meta);
  // Keep memory bounded
  if (contractMetaCache.size > 4000) {
    const firstKey = contractMetaCache.keys().next().value;
    if (firstKey) contractMetaCache.delete(firstKey);
  }
}

// --- USD/INR & Yahoo Finance helpers ---
async function fetchYahooUsdInr(forceFresh = false): Promise<number> {
  if (!forceFresh && usdInrCache && Date.now() - usdInrCache.fetchedAt < 60_000) {
    return usdInrCache.data;
  }
  try {
    const json = await fetchJsonWithTimeout<{
      chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> };
    }>('https://query1.finance.yahoo.com/v8/finance/chart/INR=X?interval=1d&range=2d', JSON_TIMEOUT_MS);
    const rate = json?.chart?.result?.[0]?.meta?.regularMarketPrice;
    if (typeof rate === 'number' && rate > 60 && rate < 120) {
      usdInrCache = { data: rate, fetchedAt: Date.now() };
      return rate;
    }
  } catch {
    // ignore
  }
  if (usdInrCache && Date.now() - usdInrCache.fetchedAt < 5 * 60_000) {
    return usdInrCache.data;
  }
  throw new Error('Live USD/INR FX rate unavailable from Yahoo Finance');
}

async function fetchYahooQuoteAndCandles(
  yahooTicker: string,
  intervalMinutes: 1 | 5 | 15 | 60
): Promise<{ spot: number; prevClose: number; candles: CandleBar[] }> {
  const cfgMap: Record<1 | 5 | 15 | 60, { interval: string; range: string }> = {
    1: { interval: '1m', range: '1d' },
    5: { interval: '5m', range: '5d' },
    15: { interval: '15m', range: '1mo' },
    60: { interval: '60m', range: '1mo' },
  };
  const cfg = cfgMap[intervalMinutes];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooTicker
  )}?interval=${cfg.interval}&range=${cfg.range}`;
  const json = await fetchJsonWithTimeout<{
    chart?: {
      result?: Array<{
        meta?: { regularMarketPrice?: number; previousClose?: number; chartPreviousClose?: number };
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
  }>(url, JSON_TIMEOUT_MS);
  const res = json?.chart?.result?.[0];
  const meta = res?.meta;
  const ts = res?.timestamp || [];
  const q = res?.indicators?.quote?.[0];
  const candles: CandleBar[] = [];
  if (q && ts.length) {
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      if (o == null || h == null || l == null || c == null) continue;
      if (!Number.isFinite(c) || c <= 0) continue;
      candles.push({
        t: ts[i] * 1000,
        o: Number(o.toFixed(4)),
        h: Number(h.toFixed(4)),
        l: Number(l.toFixed(4)),
        c: Number(c.toFixed(4)),
        v: Number(q.volume?.[i] || 0),
      });
    }
  }
  const spot =
    typeof meta?.regularMarketPrice === 'number' && meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : candles.length
      ? candles[candles.length - 1].c
      : 0;
  const prevClose = meta?.previousClose ?? meta?.chartPreviousClose ?? spot;
  return { spot, prevClose, candles: normalizeCandles(candles, intervalMinutes) };
}

function normalizeCandles(bars: CandleBar[], intervalMinutes: 1 | 5 | 15 | 60): CandleBar[] {
  if (bars.length <= 1) return bars;
  const bucketMs = intervalMinutes * 60_000;
  const sorted = [...bars]
    .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c) && b.c > 0 && Number.isFinite(b.h) && Number.isFinite(b.l))
    .sort((a, b) => a.t - b.t);
  const out: CandleBar[] = [];
  for (const b of sorted) {
    const bucket = Math.floor(b.t / bucketMs) * bucketMs;
    const prev = out[out.length - 1];
    if (prev && Math.floor(prev.t / bucketMs) * bucketMs === bucket) {
      // Merge Yahoo's trailing intra-bar snapshot (e.g. 10:10:01 right after 10:10:00) into the same bucket
      prev.h = Math.max(prev.h, b.h, b.c);
      prev.l = Math.min(prev.l, b.l, b.c);
      prev.c = b.c;
      prev.v = Math.max(prev.v, b.v);
    } else {
      out.push({
        t: b.t,
        o: b.o,
        h: Math.max(b.h, b.o, b.c),
        l: Math.min(b.l, b.o, b.c),
        c: b.c,
        v: b.v,
      });
    }
  }
  return out;
}

// --- Groww Index Option Chain ---
interface GrowwIndexOptionItem {
  strikePrice?: number;
  growwContractId?: string;
  token?: string;
  marketLot?: number;
  exchange?: string;
  ltp?: number;
  close?: number;
  dayChange?: number;
  dayChangePerc?: number;
  openInterest?: number;
  prevOpenInterest?: number;
  volume?: number;
}

interface GrowwIndexResponse {
  livePrice?: { value?: number; close?: number; dayChange?: number; dayChangePerc?: number };
  optionChain?: {
    expiryDetailsDto?: { expiryDates?: string[]; currentExpiry?: string; expiryLotSize?: number };
    optionChains?: Array<{
      strikePrice?: number;
      callOption?: GrowwIndexOptionItem;
      putOption?: GrowwIndexOptionItem;
    }>;
  };
}

function buildIndexLeg(
  spec: AllowlistedSymbol,
  item: GrowwIndexOptionItem | undefined,
  strike: number,
  type: 'CE' | 'PE',
  spot: number,
  tYears: number,
  lotSize: number,
  expiry: string
): OptionLegQuote {
  const rawLtp = Number(item?.ltp ?? 0);
  const ltp = Number.isFinite(rawLtp) && rawLtp > 0 ? rawLtp : 0;
  const close = Number(item?.close ?? ltp) || ltp;
  const chg = Number(item?.dayChange ?? (ltp > 0 ? ltp - close : 0));
  const chgPct = Number(item?.dayChangePerc ?? (close > 0 && ltp > 0 ? ((ltp - close) / close) * 100 : 0));
  const { bid, ask } = ltp > 0 ? syntheticBidAsk(ltp) : { bid: 0, ask: 0 };
  const itemLot = Number(item?.marketLot || lotSize) || lotSize;
  const oi = Math.round(Number(item?.openInterest || 0) * itemLot);
  const prevOi = Math.round(Number(item?.prevOpenInterest || 0) * itemLot);
  const oiChg = oi - prevOi;
  const volume = Math.round(Number(item?.volume || 0)); // volume is already share qty
  const ivDec = ltp > 0 ? solveImpliedVolatility(ltp, spot, strike, tYears, type, spec.defaultIv) : 0;
  const greeks = ltp > 0 ? bsGreeks(spot, strike, tYears, ivDec, type) : { delta: 0, gamma: 0, theta: 0, vega: 0 };
  const token = String(item?.token || `${strike}${type}`);
  const contractSymbol = String(item?.growwContractId || `${spec.id}${expiry.replace(/-/g, '')}${strike}${type}`);

  if (ltp > 0) {
    cacheContract({
    key: `${spec.exchange}|${token}`,
    symbol: spec.id,
    exchange: spec.exchange,
    token,
    contractSymbol,
    strike,
    type,
    expiry,
    dteYears: tYears,
    iv: ivDec,
    ltp: Number(ltp.toFixed(2)),
    vol: volume,
    oi,
    lotSize: itemLot,
      updatedAt: Date.now(),
    });
  }

  return {
    token,
    exchange: spec.exchange,
    contractSymbol,
    strike,
    type,
    ltp: Number(ltp.toFixed(2)),
    close: Number(close.toFixed(2)),
    chg: Number(chg.toFixed(2)),
    chgPct: Number(chgPct.toFixed(2)),
    bid,
    ask,
    bidAskEstimated: ltp > 0,
    oi,
    prevOi,
    oiChg,
    volume,
    iv: Number((ivDec * 100).toFixed(2)),
    delta: greeks.delta,
    gamma: greeks.gamma,
    theta: greeks.theta,
    vega: greeks.vega,
    buildup: classifyBuildup(type, chg, oiChg),
  };
}

async function fetchGrowwIndexChain(
  spec: AllowlistedSymbol,
  expiry: string | undefined,
  count: number
): Promise<NormalizedOptionChain> {
  const qs = new URLSearchParams();
  if (expiry) qs.set('expiry', expiry);
  qs.set('_t', String(Date.now()));
  const url = `https://groww.in/v1/api/option_chain_service/v1/option_chain/derivatives/${spec.growwSlug}?${qs.toString()}`;
  const data = await fetchJsonWithTimeout<GrowwIndexResponse>(url, JSON_TIMEOUT_MS);
  const dto = data?.optionChain?.expiryDetailsDto;
  const expiryDates = Array.isArray(dto?.expiryDates) ? dto.expiryDates.filter((d) => EXPIRY_RE.test(d)) : [];
  const activeExpiry = expiry || dto?.currentExpiry || expiryDates[0] || '';
  if (!activeExpiry) throw new Error(`Groww index expiry missing for ${spec.id}`);
  const spot = Number(data?.livePrice?.value || 0);
  if (!spot || !Number.isFinite(spot)) throw new Error(`Groww index spot missing for ${spec.id}`);
  const spotPrevClose = Number(data?.livePrice?.close || spot) || spot;
  const dayChg = Number(data?.livePrice?.dayChange ?? spot - spotPrevClose);
  const dayChgPct = Number(data?.livePrice?.dayChangePerc ?? (spotPrevClose > 0 ? (dayChg / spotPrevClose) * 100 : 0));
  const rawChains = data?.optionChain?.optionChains || [];
  const lotSize =
    Number(dto?.expiryLotSize || rawChains[0]?.callOption?.marketLot || spec.defaultLotSize) || spec.defaultLotSize;
  const dteDays = computeDteDays(activeExpiry);
  const tYears = Math.max(dteDays / 365, 1 / 3650);

  const normalizedAll: Array<{ strike: number; raw: (typeof rawChains)[number] }> = [];
  for (const row of rawChains) {
    const rawStrike = Number(row.strikePrice || row.callOption?.strikePrice || row.putOption?.strikePrice || 0);
    if (!rawStrike || !Number.isFinite(rawStrike)) continue;
    // Convert paise -> rupees when > 500000
    const strike = rawStrike > 500000 ? rawStrike / 100 : rawStrike;
    normalizedAll.push({ strike, raw: row });
  }

  const { atm, sliced } = findAtmAndSlice(normalizedAll, spot, count);
  const rows: NormalizedChainRow[] = sliced.map((item) => ({
    strike: item.strike,
    isAtm: item.strike === atm,
    ce: buildIndexLeg(spec, item.raw.callOption, item.strike, 'CE', spot, tYears, lotSize, activeExpiry),
    pe: buildIndexLeg(spec, item.raw.putOption, item.strike, 'PE', spot, tYears, lotSize, activeExpiry),
  }));

  const agg = computeChainAggregates(rows, spot);
  return {
    symbol: spec.id,
    displayName: spec.displayName,
    exchange: spec.exchange,
    marketGroup: 'INDEX',
    spot: Number(spot.toFixed(2)),
    spotPrevClose: Number(spotPrevClose.toFixed(2)),
    dayChg: Number(dayChg.toFixed(2)),
    dayChgPct: Number(dayChgPct.toFixed(2)),
    atm,
    expiry: activeExpiry,
    expiryLabel: formatExpiryLabel(activeExpiry),
    expiryDates,
    dteDays,
    lotSize,
    sourceLabel: 'Groww Live',
    synthetic: false,
    ...agg,
    updatedAt: new Date().toISOString(),
    rows,
  };
}

// --- Groww MCX Option Chain (HTML __NEXT_DATA__) ---
interface GrowwMcxLeg {
  growwContractId?: string;
  token?: string;
  marketLot?: number;
  liveData?: {
    ltp?: number;
    close?: number;
    dayChange?: number;
    dayChangePerc?: number;
    oi?: number;
    prevOI?: number;
    volume?: number;
  };
  greeks?: {
    delta?: number;
    gamma?: number;
    theta?: number;
    vega?: number;
    iv?: number;
  };
}

interface GrowwMcxNextData {
  props?: {
    pageProps?: {
      data?: {
        company?: {
          liveData?: {
            ltp?: number;
            close?: number;
            dayChange?: number;
            dayChangePerc?: number;
          };
        };
        optionChain?: {
          aggregatedDetails?: {
            currentExpiry?: string;
            expiryDates?: string[];
            lotSize?: number;
          };
          optionContracts?: Array<{
            strikePrice?: number;
            ce?: GrowwMcxLeg;
            pe?: GrowwMcxLeg;
          }>;
        };
      };
    };
  };
}

function buildMcxLeg(
  spec: AllowlistedSymbol,
  item: GrowwMcxLeg | undefined,
  strike: number,
  type: 'CE' | 'PE',
  spot: number,
  tYears: number,
  lotSize: number,
  expiry: string
): OptionLegQuote {
  const rawLtp = Number(item?.liveData?.ltp ?? 0);
  const ltp = Number.isFinite(rawLtp) && rawLtp > 0 ? rawLtp : 0;
  const close = Number(item?.liveData?.close ?? ltp) || ltp;
  const chg = Number(item?.liveData?.dayChange ?? (ltp > 0 ? ltp - close : 0));
  const chgPct = Number(item?.liveData?.dayChangePerc ?? (close > 0 && ltp > 0 ? ((ltp - close) / close) * 100 : 0));
  const { bid, ask } = ltp > 0 ? syntheticBidAsk(ltp) : { bid: 0, ask: 0 };
  const legLot = Number(item?.marketLot || lotSize) || lotSize;
  const oi = Math.round(Number(item?.liveData?.oi || 0) * legLot);
  const prevOi = Math.round(Number(item?.liveData?.prevOI || 0) * legLot);
  const oiChg = oi - prevOi;
  const volume = Math.round(Number(item?.liveData?.volume || 0));

  const g = item?.greeks;
  const hasNativeGreeks = g && typeof g.delta === 'number' && Number.isFinite(g.delta);
  const nativeIvPct = hasNativeGreeks && typeof g.iv === 'number' && g.iv > 0 ? g.iv : null;
  const ivDec = ltp <= 0
    ? 0
    : nativeIvPct
      ? nativeIvPct > 3
        ? nativeIvPct / 100
        : nativeIvPct
      : solveImpliedVolatility(ltp, spot, strike, tYears, type, spec.defaultIv, true);
  const fallbackG = ltp > 0 ? black76Greeks(spot, strike, tYears, ivDec, type) : { delta: 0, gamma: 0, theta: 0, vega: 0 };

  const token = String(item?.token || `${strike}${type}`);
  const contractSymbol = String(item?.growwContractId || `${spec.id}${expiry.replace(/-/g, '')}${strike}${type}`);

  if (ltp > 0) {
    cacheContract({
    key: `MCX|${token}`,
    symbol: spec.id,
    exchange: 'MCX',
    token,
    contractSymbol,
    strike,
    type,
    expiry,
    dteYears: tYears,
    iv: ivDec,
    ltp: Number(ltp.toFixed(2)),
    vol: volume,
    oi,
    lotSize: legLot,
      updatedAt: Date.now(),
    });
  }

  return {
    token,
    exchange: 'MCX',
    contractSymbol,
    strike,
    type,
    ltp: Number(ltp.toFixed(2)),
    close: Number(close.toFixed(2)),
    chg: Number(chg.toFixed(2)),
    chgPct: Number(chgPct.toFixed(2)),
    bid,
    ask,
    bidAskEstimated: ltp > 0,
    oi,
    prevOi,
    oiChg,
    volume,
    iv: Number((ivDec * 100).toFixed(2)),
    delta: hasNativeGreeks ? Number(g.delta!.toFixed(4)) : fallbackG.delta,
    gamma: hasNativeGreeks && typeof g.gamma === 'number' ? Number(g.gamma.toFixed(6)) : fallbackG.gamma,
    theta: hasNativeGreeks && typeof g.theta === 'number' ? Number(g.theta.toFixed(2)) : fallbackG.theta,
    vega: hasNativeGreeks && typeof g.vega === 'number' ? Number(g.vega.toFixed(2)) : fallbackG.vega,
    buildup: classifyBuildup(type, chg, oiChg),
  };
}

async function fetchGrowwMcxChain(
  spec: AllowlistedSymbol,
  expiry: string | undefined,
  count: number
): Promise<NormalizedOptionChain> {
  const qs = new URLSearchParams();
  if (expiry) qs.set('expiry', expiry);
  qs.set('_t', String(Date.now()));
  const url = `https://groww.in/commodities/options/${spec.growwSlug}?${qs.toString()}`;
  const html = await fetchHtmlWithTimeout(url, HTML_TIMEOUT_MS);
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new Error(`Groww MCX __NEXT_DATA__ not found for ${spec.id}`);
  const parsed = JSON.parse(match[1]) as GrowwMcxNextData;
  const data = parsed?.props?.pageProps?.data;
  const liveData = data?.company?.liveData;
  const aggDetails = data?.optionChain?.aggregatedDetails;
  const contracts = data?.optionChain?.optionContracts || [];

  const spot = Number(liveData?.ltp || 0);
  if (!spot || !Number.isFinite(spot)) throw new Error(`Groww MCX spot missing for ${spec.id}`);
  const spotPrevClose = Number(liveData?.close || spot) || spot;
  const dayChg = Number(liveData?.dayChange ?? spot - spotPrevClose);
  const dayChgPct = Number(liveData?.dayChangePerc ?? (spotPrevClose > 0 ? (dayChg / spotPrevClose) * 100 : 0));
  const expiryDates = Array.isArray(aggDetails?.expiryDates)
    ? aggDetails.expiryDates.filter((d) => EXPIRY_RE.test(d))
    : [];
  const activeExpiry = expiry || aggDetails?.currentExpiry || expiryDates[0] || '';
  if (!activeExpiry) throw new Error(`Groww MCX expiry missing for ${spec.id}`);
  const lotSize = Number(aggDetails?.lotSize || spec.defaultLotSize) || spec.defaultLotSize;
  const dteDays = computeDteDays(activeExpiry);
  const tYears = Math.max(dteDays / 365, 1 / 3650);

  const normalizedAll: Array<{ strike: number; raw: (typeof contracts)[number] }> = [];
  for (const c of contracts) {
    const rawStrike = Number(c.strikePrice || 0);
    if (!rawStrike || !Number.isFinite(rawStrike)) continue;
    // MCX strikePrice is always in paise
    const strike = rawStrike / 100;
    normalizedAll.push({ strike, raw: c });
  }

  const { atm, sliced } = findAtmAndSlice(normalizedAll, spot, count);
  const rows: NormalizedChainRow[] = sliced.map((item) => ({
    strike: item.strike,
    isAtm: item.strike === atm,
    ce: buildMcxLeg(spec, item.raw.ce, item.strike, 'CE', spot, tYears, lotSize, activeExpiry),
    pe: buildMcxLeg(spec, item.raw.pe, item.strike, 'PE', spot, tYears, lotSize, activeExpiry),
  }));

  const agg = computeChainAggregates(rows, spot);
  return {
    symbol: spec.id,
    displayName: spec.displayName,
    exchange: 'MCX',
    marketGroup: 'MCX',
    spot: Number(spot.toFixed(2)),
    spotPrevClose: Number(spotPrevClose.toFixed(2)),
    dayChg: Number(dayChg.toFixed(2)),
    dayChgPct: Number(dayChgPct.toFixed(2)),
    atm,
    expiry: activeExpiry,
    expiryLabel: formatExpiryLabel(activeExpiry),
    expiryDates,
    dteDays,
    lotSize,
    sourceLabel: 'Groww MCX Live',
    synthetic: false,
    ...agg,
    updatedAt: new Date().toISOString(),
    rows,
  };
}

// --- Sample-only simulation (STRICTLY mode=sample, flagged synthetic:true) ---
const SAMPLE_ONLY_SPOTS: Record<AllowedSymbolId, number> = {
  NIFTY: 25000,
  BANKNIFTY: 54000,
  FINNIFTY: 25000,
  SENSEX: 82000,
  MCX_CRUDEOIL: 6500,
  MCX_CRUDEOILM: 6500,
  MCX_NATURALGAS: 280,
  MCX_NATGASMINI: 280,
  MCX_GOLD: 95000,
  MCX_GOLDM: 95000,
  MCX_SILVER: 105000,
  MCX_SILVERM: 105000,
  MCX_COPPER: 900,
  MCX_ZINC: 290,
};

function generateSampleExpiries(marketGroup: 'INDEX' | 'MCX'): string[] {
  const out: string[] = [];
  const d = new Date();
  for (let i = 1; i <= 4; i++) {
    const next = new Date(d.getTime() + (marketGroup === 'INDEX' ? i * 7 : i * 28) * 86_400_000);
    out.push(next.toISOString().slice(0, 10));
  }
  return out;
}

function buildSampleChain(
  spec: AllowlistedSymbol,
  expiry: string | undefined,
  count: number
): NormalizedOptionChain {
  const spot = SAMPLE_ONLY_SPOTS[spec.id];
  const prevClose = spot;
  const expiryDates = generateSampleExpiries(spec.marketGroup);
  const activeExpiry = expiry || expiryDates[0];
  const dteDays = computeDteDays(activeExpiry);
  const tYears = Math.max(dteDays / 365, 1 / 3650);
  const atm = Math.round(spot / spec.strikeStep) * spec.strikeStep;
  const safeCount = Math.max(3, Math.min(25, Math.floor(count || 10)));

  const rows: NormalizedChainRow[] = [];
  for (let i = -safeCount; i <= safeCount; i++) {
    const strike = Number((atm + i * spec.strikeStep).toFixed(2));
    const smile = spec.defaultIv * (1 + Math.abs(i) * 0.025);
    const makeLeg = (type: 'CE' | 'PE'): OptionLegQuote => {
      const isMcx = spec.marketGroup === 'MCX';
      const ltp = Number((isMcx ? black76Price(spot, strike, tYears, smile, type) : bsPrice(spot, strike, tYears, smile, type)).toFixed(2));
      const { bid, ask } = syntheticBidAsk(ltp);
      const greeks = isMcx ? black76Greeks(spot, strike, tYears, smile, type) : bsGreeks(spot, strike, tYears, smile, type);
      const dist = Math.abs(i);
      const oi = Math.round(Math.max(500, 12000 / (1 + dist * 0.45)) * spec.defaultLotSize);
      const token = `SAMPLE_${spec.id}_${strike}_${type}`;
      const contractSymbol = `SAMPLE ${spec.id} ${activeExpiry.replace(/-/g, '')} ${strike} ${type}`;
      return {
        token,
        exchange: spec.exchange,
        contractSymbol,
        strike,
        type,
        ltp,
        close: ltp,
        chg: 0,
        chgPct: 0,
        bid,
        ask,
        bidAskEstimated: true,
        oi,
        prevOi: oi,
        oiChg: 0,
        volume: Math.round(oi * 0.35),
        iv: Number((smile * 100).toFixed(2)),
        delta: greeks.delta,
        gamma: greeks.gamma,
        theta: greeks.theta,
        vega: greeks.vega,
        buildup: 'Long Buildup',
      };
    };
    rows.push({ strike, isAtm: strike === atm, ce: makeLeg('CE'), pe: makeLeg('PE') });
  }

  const agg = computeChainAggregates(rows, spot);
  return {
    symbol: spec.id,
    displayName: spec.displayName,
    exchange: spec.exchange,
    marketGroup: spec.marketGroup,
    spot,
    spotPrevClose: prevClose,
    dayChg: 0,
    dayChgPct: 0,
    atm,
    expiry: activeExpiry,
    expiryLabel: formatExpiryLabel(activeExpiry),
    expiryDates,
    dteDays,
    lotSize: spec.defaultLotSize,
    sourceLabel: 'SAMPLE Simulation (Synthetic)',
    synthetic: true,
    ...agg,
    updatedAt: new Date().toISOString(),
    rows,
  };
}

// Yahoo spot-only response (NO invented OI, volume, or expiry dates!)
async function fetchYahooSpotOnlyChain(spec: AllowlistedSymbol): Promise<NormalizedOptionChain> {
  const [yq, fx] = await Promise.all([
    fetchYahooQuoteAndCandles(spec.yahooTicker, 15),
    spec.usdToInr ? fetchYahooUsdInr() : Promise.resolve(1),
  ]);
  if (!yq.spot || !Number.isFinite(yq.spot) || yq.spot <= 0) {
    throw new Error(`Yahoo feed returned no valid spot price for ${spec.id}`);
  }
  const mult = spec.usdToInr ? fx * (spec.unitFactor || 1) * (spec.dutyFactor || 1) : 1;
  const spot = Number((yq.spot * mult).toFixed(2));
  const prevClose = Number(((yq.prevClose || yq.spot) * mult).toFixed(2));
  const dayChg = Number((spot - prevClose).toFixed(2));
  const dayChgPct = prevClose > 0 ? Number(((dayChg / prevClose) * 100).toFixed(2)) : 0;
  const atm = Math.round(spot / spec.strikeStep) * spec.strikeStep;

  return {
    symbol: spec.id,
    displayName: spec.displayName,
    exchange: spec.exchange,
    marketGroup: spec.marketGroup,
    spot,
    spotPrevClose: prevClose,
    dayChg,
    dayChgPct,
    atm,
    expiry: '',
    expiryLabel: 'Unavailable',
    expiryDates: [],
    dteDays: 0,
    lotSize: spec.defaultLotSize,
    sourceLabel: spec.marketGroup === 'MCX' ? 'Yahoo Futures Parity (Spot Only)' : 'Yahoo Spot Only',
    synthetic: false,
    reason: 'Live option chain OI, volume, and expiries require Groww feed.',
    maxPainStrike: 0,
    callWallStrike: 0,
    putWallStrike: 0,
    maxCeOi: 0,
    maxPeOi: 0,
    totalCeOi: 0,
    totalPeOi: 0,
    netPeMinusCeOiChg: 0,
    pcr: 0,
    updatedAt: new Date().toISOString(),
    rows: [],
  };
}

// --- Public API Functions ---
export async function getOptionChain(
  symbolRaw: string,
  opts: { expiry?: string; count?: number; mode?: FeedMode; forceFresh?: boolean } = {}
): Promise<NormalizedOptionChain> {
  const spec = resolveAllowedSymbol(symbolRaw);
  if (!spec) {
    throw new Error(`Symbol not in allowlist: ${symbolRaw}`);
  }
  const expiry = sanitizeExpiry(opts.expiry);
  const count = Math.max(3, Math.min(25, Number(opts.count) || 10));
  const mode: FeedMode = opts.mode === 'yahoo' || opts.mode === 'sample' ? opts.mode : 'groww';
  const forceFresh = Boolean(opts.forceFresh);

  const cacheKey = `${spec.id}|${expiry || 'cur'}|${count}|${mode}`;
  const hit = chainCache.get(cacheKey);
  if (!forceFresh && hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    return hit.data;
  }

  let chain: NormalizedOptionChain;
  if (mode === 'sample') {
    chain = buildSampleChain(spec, expiry, count);
  } else if (mode === 'yahoo') {
    chain = await fetchYahooSpotOnlyChain(spec);
  } else {
    try {
      chain =
        spec.marketGroup === 'INDEX'
          ? await fetchGrowwIndexChain(spec, expiry, count)
          : await fetchGrowwMcxChain(spec, expiry, count);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Groww feed unavailable';
      throw new Error(`Live Groww option chain unavailable for ${spec.id}: ${reason}`);
    }
  }

  chainCache.set(cacheKey, { data: chain, fetchedAt: Date.now() });
  if (!chain.synthetic && chain.rows.length > 0) {
    emitTicksFromChain(chain);
  }
  return chain;
}

export async function getExpiries(
  symbolRaw: string,
  mode: FeedMode = 'groww',
  forceFresh = false
): Promise<{ symbol: AllowedSymbolId; exchange: string; lotSize: number; currentExpiry: string; expiries: string[]; sourceLabel: string; synthetic: boolean }> {
  const chain = await getOptionChain(symbolRaw, { count: 4, mode, forceFresh });
  if (!chain.expiryDates.length) {
    throw new Error(`No live expiry dates available for ${chain.symbol} (${chain.reason || 'feed unavailable'})`);
  }
  return {
    symbol: chain.symbol,
    exchange: chain.exchange,
    lotSize: chain.lotSize,
    currentExpiry: chain.expiry,
    expiries: chain.expiryDates,
    sourceLabel: chain.sourceLabel,
    synthetic: Boolean(chain.synthetic),
  };
}

// --- Candles (Groww Indices, Rescaled MCX Futures, BS Option Contract anchored to live LTP) ---
async function fetchGrowwIndexCandles(
  spec: AllowlistedSymbol,
  intervalMinutes: 1 | 5 | 15 | 60
): Promise<CandleBar[]> {
  const lookbackDays = intervalMinutes === 1 ? 2 : intervalMinutes === 5 ? 5 : intervalMinutes === 15 ? 12 : 30;
  const endMs = Date.now() + IST_OFFSET_MS;
  const startMs = endMs - lookbackDays * 86_400_000;
  const url = `https://groww.in/v1/api/charting_service/v2/chart/exchange/${spec.exchange}/segment/CASH/${spec.chartSymbol}?endTimeInMillis=${endMs}&intervalInMinutes=${intervalMinutes}&startTimeInMillis=${startMs}`;
  const data = await fetchJsonWithTimeout<{ candles?: Array<Array<number | null>> }>(url, JSON_TIMEOUT_MS);
  const raw = Array.isArray(data?.candles) ? data.candles : [];
  const bars: CandleBar[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const tSec = Number(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = Number(row[5] || 0);
    if (!Number.isFinite(tSec) || !Number.isFinite(c) || c <= 0) continue;
    bars.push({
      t: tSec > 1e12 ? tSec : tSec * 1000,
      o: Number(o.toFixed(2)),
      h: Number(h.toFixed(2)),
      l: Number(l.toFixed(2)),
      c: Number(c.toFixed(2)),
      v: Number.isFinite(v) ? v : 0,
    });
  }
  return normalizeCandles(bars, intervalMinutes).slice(-240);
}

export async function getCandles(
  symbolRaw: string,
  opts: {
    interval?: string | number;
    mode?: FeedMode;
    contractSymbol?: string;
    token?: string;
    exchange?: string;
    strike?: number;
    type?: 'CE' | 'PE';
    expiry?: string;
    forceFresh?: boolean;
  } = {}
): Promise<{ symbol: AllowedSymbolId; interval: string; sourceLabel: string; synthetic?: boolean; candles: CandleBar[]; contract?: string }> {
  const spec = resolveAllowedSymbol(symbolRaw);
  if (!spec) throw new Error(`Symbol not in allowlist: ${symbolRaw}`);

  const intervalMin = parseIntervalMinutes(opts.interval);
  const mode: FeedMode = opts.mode === 'yahoo' || opts.mode === 'sample' ? opts.mode : 'groww';
  if (mode === 'sample') {
    return {
      symbol: spec.id,
      interval: `${intervalMin}m`,
      sourceLabel: 'SAMPLE Simulation (Synthetic)',
      synthetic: true,
      candles: [],
    };
  }
  const cacheKey = `${spec.id}|${intervalMin}|${mode}`;
  let underlyingBars: CandleBar[] = [];
  let sourceLabel = 'Groww Live';

  const cachedBars = candleCache.get(cacheKey);
  if (!opts.forceFresh && cachedBars && Date.now() - cachedBars.fetchedAt < Math.max(CACHE_TTL_MS, 5_000)) {
    underlyingBars = cachedBars.data;
    sourceLabel = spec.marketGroup === 'INDEX' && mode === 'groww' ? 'Groww Live' : 'Yahoo Futures (Rescaled)';
  } else if (spec.marketGroup === 'INDEX') {
    const kiteBars = await fetchKiteCliCandles(spec.id, intervalMin);
    if (kiteBars && kiteBars.length >= 2) {
      underlyingBars = normalizeCandles(kiteBars, intervalMin).slice(-240);
      sourceLabel = 'Zerodha Kite CLI';
    } else if (mode === 'groww') {
      try {
        underlyingBars = await fetchGrowwIndexCandles(spec, intervalMin);
        sourceLabel = 'Groww Live';
      } catch {
        const y = await fetchYahooQuoteAndCandles(spec.yahooTicker, intervalMin);
        underlyingBars = y.candles.slice(-240);
        sourceLabel = 'Yahoo Finance (Groww Fallback)';
      }
    } else {
      const y = await fetchYahooQuoteAndCandles(spec.yahooTicker, intervalMin);
      underlyingBars = y.candles.slice(-240);
      sourceLabel = 'Yahoo Finance';
    }
    if (underlyingBars.length) candleCache.set(cacheKey, { data: underlyingBars, fetchedAt: Date.now() });
  } else {
    // MCX: fetch Yahoo futures candles & rescale OHLC by (liveGrowwMcxSpot / lastYahooClose)
    const [y, chain] = await Promise.all([
      fetchYahooQuoteAndCandles(spec.yahooTicker, intervalMin),
      getOptionChain(spec.id, { count: 4, mode, forceFresh: opts.forceFresh }),
    ]);
    const lastYahooClose = y.candles.length ? y.candles[y.candles.length - 1].c : 0;
    const scale = lastYahooClose > 0 && chain.spot > 0 ? chain.spot / lastYahooClose : 1;
    underlyingBars = y.candles.slice(-240).map((b) => ({
      t: b.t,
      o: Number((b.o * scale).toFixed(2)),
      h: Number((b.h * scale).toFixed(2)),
      l: Number((b.l * scale).toFixed(2)),
      c: Number((b.c * scale).toFixed(2)),
      v: b.v,
    }));
    sourceLabel = `Yahoo Futures Proxy Candles (rescaled to ${chain.sourceLabel})`;
    if (underlyingBars.length) candleCache.set(cacheKey, { data: underlyingBars, fetchedAt: Date.now() });
  }

  // Option contract chart: run Black-Scholes along real underlying candles & anchor final close to live Groww LTP
  if (opts.contractSymbol || (opts.token && opts.exchange) || (opts.strike && opts.type)) {
    let meta =
      (opts.exchange && opts.token ? getCachedContractMeta(opts.exchange, opts.token) : null) ||
      (opts.contractSymbol ? findCachedContractBySymbol(opts.contractSymbol) : null);

    if (!meta && opts.strike && opts.type) {
      const chain = await getOptionChain(spec.id, { expiry: opts.expiry, count: 15, mode, forceFresh: opts.forceFresh });
      const row = chain.rows.find((r) => Math.abs(r.strike - Number(opts.strike)) < 0.01);
      const leg = row ? (opts.type === 'CE' ? row.ce : row.pe) : null;
      if (leg) {
        meta = getCachedContractMeta(leg.exchange, leg.token);
      }
    }

    if (meta && underlyingBars.length) {
      const n = underlyingBars.length;
      const isMcxOpt = spec.marketGroup === 'MCX';
      const optPrice = (uPx: number, tVal: number) =>
        isMcxOpt
          ? black76Price(uPx, meta!.strike, tVal, meta!.iv, meta!.type)
          : bsPrice(uPx, meta!.strike, tVal, meta!.iv, meta!.type);
      const optBars: CandleBar[] = underlyingBars.map((b, i) => {
        const elapsedYears = ((n - 1 - i) * intervalMin) / (365 * 24 * 60);
        const tAtBar = Math.max(1 / 3650, meta!.dteYears + elapsedYears);
        const pO = optPrice(b.o, tAtBar);
        const pH = optPrice(meta!.type === 'CE' ? b.h : b.l, tAtBar);
        const pL = optPrice(meta!.type === 'CE' ? b.l : b.h, tAtBar);
        const pC = optPrice(b.c, tAtBar);
        return {
          t: b.t,
          o: Number(Math.max(0.05, pO).toFixed(2)),
          h: Number(Math.max(0.05, Math.max(pO, pH, pL, pC)).toFixed(2)),
          l: Number(Math.max(0.05, Math.min(pO, pH, pL, pC)).toFixed(2)),
          c: Number(Math.max(0.05, pC).toFixed(2)),
          v: Math.round(b.v * 0.15),
        };
      });
      // Anchor final close to live Groww contract LTP
      const lastBar = optBars[optBars.length - 1];
      const anchorScale = lastBar.c > 0 && meta.ltp > 0 ? meta.ltp / lastBar.c : 1;
      const anchored = optBars.map((b, idx) =>
        idx === optBars.length - 1
          ? {
              ...b,
              o: Number((b.o * anchorScale).toFixed(2)),
              h: Number(Math.max(meta!.ltp, b.h * anchorScale).toFixed(2)),
              l: Number(Math.min(meta!.ltp, Math.max(0.05, b.l * anchorScale)).toFixed(2)),
              c: Number(meta!.ltp.toFixed(2)),
            }
          : {
              ...b,
              o: Number(Math.max(0.05, b.o * anchorScale).toFixed(2)),
              h: Number(Math.max(0.05, b.h * anchorScale).toFixed(2)),
              l: Number(Math.max(0.05, b.l * anchorScale).toFixed(2)),
              c: Number(Math.max(0.05, b.c * anchorScale).toFixed(2)),
            }
      );
      return {
        symbol: spec.id,
        interval: `${intervalMin}m`,
        sourceLabel: `${meta.contractSymbol} · BS on ${sourceLabel} (anchored LTP)`,
        contract: meta.contractSymbol,
        candles: anchored,
      };
    }
  }

  return {
    symbol: spec.id,
    interval: `${intervalMin}m`,
    sourceLabel,
    candles: underlyingBars,
  };
}

// --- Normalized Tick Poller & Broadcast Hub (for SSE / WebSocket broadcast & anomaly detection) ---
type TickListener = (batch: NormalizedTickUpdate[]) => void;
const tickListeners = new Set<TickListener>();
const latestTicksByKey = new Map<string, NormalizedTickUpdate>();
const prevOiByKey = new Map<string, number>();

export function subscribeTicks(listener: TickListener): () => void {
  tickListeners.add(listener);
  return () => tickListeners.delete(listener);
}

export function getLatestTicks(): NormalizedTickUpdate[] {
  return Array.from(latestTicksByKey.values());
}

function emitTicksFromChain(chain: NormalizedOptionChain) {
  const ts = Date.now();
  const batch: NormalizedTickUpdate[] = [];
  const spotKey = `${chain.exchange}|${chain.symbol}`;
  const spotTick: NormalizedTickUpdate = {
    key: spotKey,
    sym: chain.symbol,
    exch: chain.exchange,
    tk: chain.symbol,
    lp: chain.spot,
    oi: chain.totalCeOi + chain.totalPeOi,
    v: 0,
    pc: chain.dayChgPct,
    bp1: Number((chain.spot * 0.9999).toFixed(2)),
    sp1: Number((chain.spot * 1.0001).toFixed(2)),
    ts,
    isOption: false,
    underlying: chain.symbol,
  };
  latestTicksByKey.set(spotKey, spotTick);
  batch.push(spotTick);

  for (const row of chain.rows) {
    for (const leg of [row.ce, row.pe]) {
      const key = `${leg.exchange}|${leg.token}`;
      const prevOi = prevOiByKey.get(key);
      const oiDelta = typeof prevOi === 'number' ? leg.oi - prevOi : 0;
      prevOiByKey.set(key, leg.oi);
      const tk: NormalizedTickUpdate = {
        key,
        sym: leg.contractSymbol,
        exch: leg.exchange,
        tk: leg.token,
        lp: leg.ltp,
        oi: leg.oi,
        v: leg.volume,
        pc: leg.chgPct,
        bp1: leg.bid,
        sp1: leg.ask,
        ts,
        isOption: true,
        optionType: leg.type,
        strike: leg.strike,
        underlying: chain.symbol,
        oiDelta,
      };
      latestTicksByKey.set(key, tk);
      batch.push(tk);
    }
  }

  for (const fn of tickListeners) {
    try {
      fn(batch);
    } catch {
      // ignore closed listeners
    }
  }
}

let pollerTimer: NodeJS.Timeout | null = null;
let pollerLastAt: string | null = null;
let pollerRunning = false;
let pollerIntervalSec = 15;
const pollerSymbols = new Set<AllowedSymbolId>(['NIFTY', 'BANKNIFTY', 'MCX_CRUDEOIL', 'MCX_GOLD']);

export function getIstMarketState() {
  const ist = new Date(Date.now() + 19_800_000);
  const dow = ist.getUTCDay(); // 0=Sun, 6=Sat
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const isWeekday = dow >= 1 && dow <= 5;
  const indexOpen = isWeekday && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
  const mcxOpen = isWeekday && mins >= 9 * 60 && mins <= 23 * 60 + 30;
  return {
    indexOpen,
    mcxOpen,
    anyOpen: indexOpen || mcxOpen,
    label: indexOpen
      ? 'NSE & MCX Live'
      : mcxOpen
        ? 'MCX Live · NSE Closed'
        : isWeekday
          ? 'After Hours'
          : 'Weekend (Markets Closed)',
    istTime: ist.toISOString().slice(11, 16) + ' IST',
  };
}

export function getTickPollerStatus() {
  const mkt = getIstMarketState();
  return {
    tickCount: latestTicksByKey.size,
    trackedSymbols: Array.from(pollerSymbols),
    lastTickAt: pollerLastAt,
    polling: pollerRunning,
    intervalSec: mkt.anyOpen ? pollerIntervalSec : 300,
    market: mkt,
  };
}

export function trackPollerSymbol(symbolRaw: string) {
  const spec = resolveAllowedSymbol(symbolRaw);
  if (spec) pollerSymbols.add(spec.id);
}

export function startAlternateTickPoller(intervalMs = 15_000) {
  if (pollerTimer) return;
  pollerIntervalSec = Math.round(intervalMs / 1000);
  let lastClosedPollMs = 0;
  const runTick = async (initial = false) => {
    const mkt = getIstMarketState();
    const now = Date.now();
    // Respect rate limits: when both NSE & MCX are closed, refresh once every 5 min instead of every 15s
    if (!initial && !mkt.anyOpen && now - lastClosedPollMs < 5 * 60_000) return;
    if (!mkt.anyOpen) lastClosedPollMs = now;
    pollerRunning = true;
    try {
      const syms = mkt.anyOpen
        ? Array.from(pollerSymbols).filter((s) => {
            const spec = resolveAllowedSymbol(s);
            if (!spec) return false;
            return spec.marketGroup === 'MCX' ? mkt.mcxOpen : mkt.indexOpen;
          })
        : Array.from(pollerSymbols).slice(0, 4);
      for (const sym of syms.slice(0, 8)) {
        try {
          await getOptionChain(sym, { count: 6, mode: 'groww', forceFresh: false });
        } catch {
          // silent background poll
        }
      }
      pollerLastAt = new Date().toISOString();
    } finally {
      pollerRunning = false;
    }
  };
  setTimeout(() => runTick(true), 2500).unref?.();
  pollerTimer = setInterval(() => runTick(false), intervalMs);
  pollerTimer.unref?.();
}

// --- Uncached Fresh Quote Helper (for trade execution & bracket safety checks) ---
export async function refreshContractLiveQuote(params: {
  symbol: string;
  expiry?: string;
  strike?: number;
  type?: 'CE' | 'PE';
  contractSymbol?: string;
  mode?: FeedMode;
}): Promise<{
  ok: boolean;
  symbol: AllowedSymbolId;
  ltp: number;
  bid: number;
  ask: number;
  spot: number;
  sourceLabel: string;
  synthetic?: boolean;
  updatedAt?: string;
  contractSymbol?: string;
  token?: string;
}> {
  const spec = resolveAllowedSymbol(params.symbol);
  if (!spec) throw new Error(`Symbol not in allowlist: ${params.symbol}`);
  const mode = params.mode || 'groww';
  if (mode === 'sample') {
    throw new Error('Live contract quote is disabled in sample mode.');
  }
  const chain = await getOptionChain(spec.id, {
    expiry: params.expiry,
    count: 15,
    mode,
    forceFresh: true, // bypass cache strictly before execution / bracket check
  });
  if (chain.synthetic) {
    throw new Error('Synthetic data cannot be used for live execution.');
  }

  if (params.contractSymbol || (params.strike && params.type)) {
    const upSym = params.contractSymbol?.trim().toUpperCase();
    for (const row of chain.rows) {
      for (const leg of [row.ce, row.pe]) {
        const matchSym = upSym && leg.contractSymbol.toUpperCase() === upSym;
        const matchStrike =
          params.strike != null &&
          params.type &&
          Math.abs(leg.strike - Number(params.strike)) < 0.01 &&
          leg.type === params.type;
        if (matchSym || matchStrike) {
          return {
            ok: true,
            symbol: spec.id,
            ltp: leg.ltp,
            bid: leg.bid,
            ask: leg.ask,
            spot: chain.spot,
            sourceLabel: chain.sourceLabel,
            synthetic: false,
            updatedAt: chain.updatedAt,
            contractSymbol: leg.contractSymbol,
            token: leg.token,
          };
        }
      }
    }
    throw new Error(`Contract not found in live chain for ${spec.id}`);
  }

  if (!chain.spot || chain.spot <= 0) {
    throw new Error(`No valid live spot quote for ${spec.id}`);
  }

  return {
    ok: true,
    symbol: spec.id,
    ltp: chain.spot,
    bid: Number((chain.spot * 0.9999).toFixed(2)),
    ask: Number((chain.spot * 1.0001).toFixed(2)),
    spot: chain.spot,
    sourceLabel: chain.sourceLabel,
    synthetic: false,
    updatedAt: chain.updatedAt,
  };
}

// Fetch all 14 live spots directly from Groww (never invents fallback spots)
export async function getAll14GrowwQuotes(forceFresh = false): Promise<{
  ok: boolean;
  source: string;
  reason?: string;
  liveCount: number;
  quotes: Record<string, { ltp: number; prev: number; chg: number; pct: number; lotSize: number; sourceLabel: string; t: number; synthetic: false }>;
}> {
  const quotes: Record<string, { ltp: number; prev: number; chg: number; pct: number; lotSize: number; sourceLabel: string; t: number; synthetic: false }> = {};
  let growwCount = 0;

  await Promise.allSettled(
    ALLOWED_SYMBOL_IDS.map(async (id) => {
      const chain = await getOptionChain(id, { count: 4, mode: 'groww', forceFresh });
      if (chain.synthetic || !chain.spot || chain.spot <= 0) return;
      if (chain.sourceLabel.includes('Groww Live') || chain.sourceLabel.includes('Groww MCX Live')) {
        growwCount++;
      }
      quotes[id] = {
        ltp: chain.spot,
        prev: chain.spotPrevClose,
        chg: chain.dayChg,
        pct: chain.dayChgPct,
        lotSize: chain.lotSize,
        sourceLabel: chain.sourceLabel,
        t: Date.parse(chain.updatedAt) || Date.now(),
        synthetic: false,
      };
    })
  );

  const liveCount = Object.keys(quotes).length;
  if (liveCount === 0) {
    return {
      ok: false,
      source: 'Unavailable',
      reason: 'All Groww live fetches failed; no live quotes returned.',
      liveCount: 0,
      quotes: {},
    };
  }

  return {
    ok: true,
    source: `Groww Live (${growwCount}/${ALLOWED_SYMBOL_IDS.length})`,
    liveCount,
    quotes,
  };
}
