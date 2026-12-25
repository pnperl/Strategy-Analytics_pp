import type {
  DailySpotBar,
  GoldenGooseEquityPoint,
  GoldenGooseParams,
  GoldenGooseResult,
  GoldenGooseTrade,
  PeriodPnlBar,
  VaultOptionBar,
} from './goldenGooseTypes';
import {
  checkBacktestRuleCompleteness,
  computeLastWeekdayWithHolidayShift,
  computeRulesVersionHash,
  getActiveRulesStore,
  inferExchangeForInstrument,
  rulesAsOf,
  type MarketRulesStore,
  type ReliedOnRuleNotice,
} from './rulesResolver';

// ============================================================ Pure Date & Strike Helpers

export function roundTo500(val: number): number {
  return Math.round(val / 500) * 500;
}

export function parseIsoDateUtc(dateIso: string): Date {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
}

export function formatIsoDateUtc(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysBetweenIso(startIso: string, endIso: string): number {
  const ms = parseIsoDateUtc(endIso).getTime() - parseIsoDateUtc(startIso).getTime();
  return Math.max(0, Math.round(ms / 86_400_000));
}

export interface ResolvedExpiryInfo {
  expiry: string;
  estimated: boolean;
  holidayShifted: boolean;
  source: 'contract_file' | 'bhavcopy' | 'manual' | 'weekday_fallback';
  reason: string | null;
}

export interface ExpiryResolveOptions {
  instrument?: string;
  contractType?: 'MONTHLY' | 'QUARTERLY';
  rules?: MarketRulesStore | null;
  vaultExpiries?: string[];
  decisionDate?: string;
}

/**
 * Resolves a monthly/quarterly expiry strictly by:
 * 1. Exchange contract calendar (`rules.contractCalendar`)
 * 2. Historical F&O bhavcopy / vault expiries (`vaultExpiries`)
 * 3. Fallback: dated `expiryWeekday` from `rulesAsOf` (Thu before 1 Sep 2025, Tue from 1 Sep 2025 for NIFTY),
 *    shifted backward past weekends & exchange holidays, always marked `estimated: true`.
 */
export function resolveGoldenGooseExpiry(
  year: number,
  month1: number,
  opts?: ExpiryResolveOptions
): ResolvedExpiryInfo {
  const inst = String(opts?.instrument || 'NIFTY').trim().toUpperCase();
  const ym = `${year}-${String(month1).padStart(2, '0')}`;
  const store = opts?.rules !== undefined ? opts.rules : getActiveRulesStore();
  const decision = opts?.decisionDate ? opts.decisionDate.slice(0, 10) : undefined;

  // 1. Contract calendar (contract file / bhavcopy rows stored in market-rules.json)
  if (store?.contractCalendar?.length) {
    const match = store.contractCalendar.find(
      (c) =>
        c.instrument.toUpperCase() === inst &&
        c.expiry.startsWith(ym) &&
        (!opts?.contractType || c.contractType === opts.contractType) &&
        (!decision || !c.announcedOn || c.announcedOn <= decision)
    );
    if (match) {
      return {
        expiry: match.expiry,
        estimated: false,
        holidayShifted: false,
        source: match.source,
        reason: match.verified ? null : match.unverifiedReason || 'Unverified contract calendar entry.',
      };
    }
  }

  // 2. Loaded bhavcopy vault expiries for that month
  if (opts?.vaultExpiries?.length) {
    const monthMatches = opts.vaultExpiries.filter((e) => e.startsWith(ym)).sort();
    if (monthMatches.length) {
      // Monthly/quarterly contract is the last expiry traded in that month
      return {
        expiry: monthMatches[monthMatches.length - 1],
        estimated: false,
        holidayShifted: false,
        source: 'bhavcopy',
        reason: null,
      };
    }
  }

  // 3. Dated weekday fallback via single rulesAsOf resolver (shifted backward on exchange holidays)
  const monthMid = `${ym}-15`;
  const exchange = inferExchangeForInstrument(inst);
  const resolved = rulesAsOf(monthMid, inst, { decisionDate: decision || monthMid, rules: store });
  // Only fall back to historical pre-Sep 2025 Thu / post-Sep 2025 Tue if rules store didn't provide an expiryWeekday
  const weekday =
    resolved.expiryWeekday !== null
      ? resolved.expiryWeekday
      : monthMid >= '2025-09-01' && exchange === 'NSE'
        ? 2
        : 4;
  const shifted = computeLastWeekdayWithHolidayShift(year, month1, weekday, resolved.holidays, exchange);
  return {
    expiry: shifted.expiry,
    estimated: true,
    holidayShifted: shifted.holidayShifted,
    source: 'weekday_fallback',
    reason: shifted.shiftReason
      ? `Estimated (weekday fallback): ${shifted.shiftReason}`
      : 'Estimated (weekday fallback — no contract file or bhavcopy expiry for period)',
  };
}

/**
 * Golden Goose Quarterly LEAPS expiry selector with full provenance metadata.
 * - Jan–Feb -> Mar; Apr–May -> Jun; Jul–Aug -> Sep; Oct–Nov -> Dec
 * - Inside an expiry month (Mar, Jun, Sep, Dec) -> ALWAYS skip to the NEXT quarter!
 */
export function getQuarterlyLeapsExpiryInfo(dateIso: string, opts?: ExpiryResolveOptions): ResolvedExpiryInfo {
  const [y, m] = dateIso.split('-').map(Number);
  let targetYear = y;
  let targetMonth: number;
  if (m === 1 || m === 2) {
    targetMonth = 3;
  } else if (m === 3 || m === 4 || m === 5) {
    targetMonth = 6;
  } else if (m === 6 || m === 7 || m === 8) {
    targetMonth = 9;
  } else if (m === 9 || m === 10 || m === 11) {
    targetMonth = 12;
  } else {
    targetMonth = 3;
    targetYear = y + 1;
  }
  return resolveGoldenGooseExpiry(targetYear, targetMonth, {
    ...opts,
    contractType: 'QUARTERLY',
    decisionDate: opts?.decisionDate || dateIso,
  });
}

export function getQuarterlyLeapsExpiry(dateIso: string, opts?: ExpiryResolveOptions): string {
  return getQuarterlyLeapsExpiryInfo(dateIso, opts).expiry;
}

/**
 * Returns the active monthly hedge expiry with full provenance metadata.
 * - Before rollDayOfMonth (default 18): current month's resolved expiry.
 * - On/after rollDayOfMonth: next month's resolved expiry.
 */
export function getMonthlyHedgeExpiryInfo(
  dateIso: string,
  rollDayOfMonth = 18,
  opts?: ExpiryResolveOptions
): ResolvedExpiryInfo {
  const [y, m, d] = dateIso.split('-').map(Number);
  let targetYear = y;
  let targetMonth = m;
  if (d >= rollDayOfMonth) {
    targetMonth += 1;
    if (targetMonth > 12) {
      targetMonth = 1;
      targetYear += 1;
    }
  }
  return resolveGoldenGooseExpiry(targetYear, targetMonth, {
    ...opts,
    contractType: 'MONTHLY',
    decisionDate: opts?.decisionDate || dateIso,
  });
}

export function getMonthlyHedgeExpiry(
  dateIso: string,
  rollDayOfMonth = 18,
  opts?: ExpiryResolveOptions
): string {
  return getMonthlyHedgeExpiryInfo(dateIso, rollDayOfMonth, opts).expiry;
}

/**
 * Computes mandatory ~2% OTM hedge strike rounded to nearest 500 multiple.
 * Ensures the hedge sits strictly OTM relative to shortStrike when otmPct > 0.
 */
export function computeHedgeStrike(
  shortStrike: number,
  optionType: 'PE' | 'CE',
  otmPct = 2
): number {
  const raw =
    optionType === 'PE'
      ? shortStrike * (1 - otmPct / 100)
      : shortStrike * (1 + otmPct / 100);
  let rounded = roundTo500(raw);
  if (otmPct > 0) {
    if (optionType === 'PE' && rounded >= shortStrike) rounded = shortStrike - 500;
    if (optionType === 'CE' && rounded <= shortStrike) rounded = shortStrike + 500;
  }
  return Math.max(500, rounded);
}

// ============================================================ BB21 Median (SMA21)

export function computeBb21Median(closes: number[], period = 21): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= period) {
      sum -= closes[i - period];
    }
    if (i >= period - 1) {
      out[i] = Number((sum / period).toFixed(2));
    }
  }
  return out;
}

// ============================================================ Explicit Black-Scholes Fallback Pricer

function normCdf(x: number): number {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * absX);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

/**
 * European Black-Scholes pricer used ONLY when user explicitly opts into
 * "Simulated (Black-Scholes)" mode. Never passed off as real fills.
 */
export function bsOptionPrice(
  spot: number,
  strike: number,
  tYears: number,
  rate: number,
  sigma: number,
  type: 'CE' | 'PE'
): number {
  const s = Math.max(1, spot);
  const k = Math.max(1, strike);
  if (tYears <= 1e-6) {
    return type === 'CE' ? Math.max(0.05, s - k) : Math.max(0.05, k - s);
  }
  const vol = Math.max(0.04, Math.min(1.5, sigma));
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(s / k) + (rate + 0.5 * vol * vol) * tYears) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const disc = Math.exp(-rate * tYears);
  const price =
    type === 'CE'
      ? s * normCdf(d1) - k * disc * normCdf(d2)
      : k * disc * normCdf(-d2) - s * normCdf(-d1);
  return Math.max(0.05, Number(price.toFixed(2)));
}

// ============================================================ Vault Indexing & Parsers

const MONTH_MAP: Record<string, string> = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

export function normalizeDateValue(raw: unknown): string | null {
  if (raw == null) return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return formatIsoDateUtc(raw);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Handle Unix ms / sec timestamps from Parquet
    const ms = raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : NaN;
    if (Number.isFinite(ms)) return formatIsoDateUtc(new Date(ms));
    return null;
  }
  if (typeof raw === 'bigint') {
    const n = Number(raw);
    const ms = n > 1e12 ? n : n > 1e9 ? n * 1000 : NaN;
    if (Number.isFinite(ms)) return formatIsoDateUtc(new Date(ms));
    return null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  // Already YYYY-MM-DD or ISO timestamp
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  // NSE legacy format: 28-MAR-2024 or 28-Mar-24
  const dmyAlpha = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[-\s/](\d{2,4})$/);
  if (dmyAlpha) {
    const day = dmyAlpha[1].padStart(2, '0');
    const mon = MONTH_MAP[dmyAlpha[2].toUpperCase()];
    const yr = dmyAlpha[3].length === 2 ? `20${dmyAlpha[3]}` : dmyAlpha[3];
    if (mon) return `${yr}-${mon}-${day}`;
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmyNum = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyNum) {
    return `${dmyNum[3]}-${dmyNum[2].padStart(2, '0')}-${dmyNum[1].padStart(2, '0')}`;
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) return formatIsoDateUtc(new Date(parsed));
  return null;
}

function pickField(row: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (k in row && row[k] != null && row[k] !== '') return row[k];
  }
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.toLowerCase().trim(), v);
  }
  for (const k of keys) {
    const val = lowerMap.get(k.toLowerCase());
    if (val != null && val !== '') return val;
  }
  return undefined;
}

function toFiniteNumber(raw: unknown): number {
  if (raw == null || raw === '') return NaN;
  if (typeof raw === 'bigint') return Number(raw);
  const n = Number(raw);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Extracts a comparable sortable timestamp (ms) from a row's datetime/timestamp field.
 */
function extractRowTimestampMs(row: Record<string, unknown>): number {
  const raw = pickField(row, ['datetime', 'timestamp', 'TIMESTAMP', 'TradDt', 'date', 'trading_day']);
  if (raw == null || raw === '') return 0;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? 0 : raw.getTime();
  if (typeof raw === 'bigint') {
    const n = Number(raw);
    return n > 1e12 ? n : n > 1e9 ? n * 1000 : n;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : raw;
  }
  const ms = Date.parse(String(raw).trim());
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Collapses intraday (e.g. 1-minute) option rows into one daily EOD bar per
 * (date, symbol, expiry, strike, optionType), keeping the latest timestamp's close/OI.
 */
export function aggregateDailyEodRows(
  rows: Record<string, unknown>[],
  filterSymbol?: string
): { bars: VaultOptionBar[]; detectedSymbols: string[]; dateRange: [string, string] | null; rawBarCount: number } {
  const symFilter = filterSymbol ? filterSymbol.toUpperCase().replace(/^\^/, '').replace('NSEI', 'NIFTY') : null;
  const bestByKey = new Map<string, { bar: VaultOptionBar; ts: number }>();
  const symbolsSet = new Set<string>();
  let minDate = '';
  let maxDate = '';
  let rawBarCount = 0;

  for (const row of rows) {
    const rawSym = pickField(row, ['TckrSymb', 'SYMBOL', 'symbol', 'underlying', 'stock_code', 'ticker']);
    const sym = String(rawSym || '').trim().toUpperCase();
    if (!sym) continue;

    const rawOpt = pickField(row, ['OptnTp', 'OPTION_TYP', 'option_type', 'optionType', 'right', 'optt', 'type', 'ce_pe']);
    const optStr = String(rawOpt || '').trim().toUpperCase();
    if (optStr !== 'CE' && optStr !== 'PE' && optStr !== 'CALL' && optStr !== 'PUT') continue;
    const optionType: 'CE' | 'PE' = optStr === 'CE' || optStr === 'CALL' ? 'CE' : 'PE';

    const date = normalizeDateValue(
      pickField(row, ['TradDt', 'trading_day', 'trade_date', 'tradeDate', 'date', 'datetime', 'TIMESTAMP', 'dt'])
    );
    const expiry = normalizeDateValue(
      pickField(row, ['XpryDt', 'EXPIRY_DT', 'expiry', 'expiry_date', 'expiryDate', 'exp'])
    );
    if (!date || !expiry) continue;

    const strike = toFiniteNumber(pickField(row, ['StrkPric', 'STRIKE_PR', 'strike', 'strike_price', 'strikePrice']));
    const close = toFiniteNumber(
      pickField(row, ['ClsPric', 'CLOSE', 'close', 'premium', 'ltp', 'SttlmPric', 'SETTLE_PR', 'settle'])
    );
    if (!Number.isFinite(strike) || strike <= 0 || !Number.isFinite(close) || close <= 0) continue;

    symbolsSet.add(sym);
    if (symFilter && sym !== symFilter && !(symFilter === 'NIFTY' && sym === 'NIFTY50')) continue;
    rawBarCount += 1;

    const settleVal = toFiniteNumber(pickField(row, ['SttlmPric', 'SETTLE_PR', 'settle_price', 'settle']));
    const oiVal = toFiniteNumber(pickField(row, ['OpnIntrst', 'OPEN_INT', 'oi', 'open_interest']));
    const ts = extractRowTimestampMs(row);
    const key = `${date}|${sym}|${expiry}|${strike}|${optionType}`;
    const existing = bestByKey.get(key);
    if (!existing || ts >= existing.ts) {
      bestByKey.set(key, {
        ts,
        bar: {
          date,
          symbol: sym,
          expiry,
          strike,
          optionType,
          close,
          settle: Number.isFinite(settleVal) && settleVal > 0 ? settleVal : null,
          oi: Number.isFinite(oiVal) && oiVal >= 0 ? oiVal : null,
        },
      });
    }
    if (!minDate || date < minDate) minDate = date;
    if (!maxDate || date > maxDate) maxDate = date;
  }

  return {
    bars: Array.from(bestByKey.values()).map((v) => v.bar),
    detectedSymbols: Array.from(symbolsSet).sort(),
    dateRange: minDate && maxDate ? [minDate, maxDate] : null,
    rawBarCount,
  };
}

/**
 * Normalizes Parquet / CSV / JSON rows from:
 * - NSE UDiFF Bhavcopy (TradDt, TckrSymb, XpryDt, StrkPric, OptnTp, ClsPric, SttlmPric, OpnIntrst)
 * - Legacy NSE Bhavcopy (TIMESTAMP, SYMBOL, EXPIRY_DT, STRIKE_PR, OPTION_TYP, CLOSE, SETTLE_PR, OPEN_INT)
 * - Pavan2pk / rissin nse-options-intraday (date, underlying, expiry, strike, option_type, close, oi, settle_price)
 * - thetrademarkk india-index-options-1m (trading_day, timestamp, symbol, expiry, strike, option_type, close, open_interest)
 * - Optiondatashop nifty-options-1min (datetime, stock_code, expiry_date, strike_price, right, close, open_interest)
 * - nse_fno_vault_sync.py exports (date, symbol, expiry, strike, option_type/type, close/premium/ltp, oi)
 */
export function normalizeVaultRows(
  rows: Record<string, unknown>[],
  filterSymbol?: string
): { bars: VaultOptionBar[]; detectedSymbols: string[]; dateRange: [string, string] | null } {
  const symFilter = filterSymbol ? filterSymbol.toUpperCase().replace(/^\^/, '').replace('NSEI', 'NIFTY') : null;
  const bars: VaultOptionBar[] = [];
  const symbolsSet = new Set<string>();
  let minDate = '';
  let maxDate = '';

  for (const row of rows) {
    const rawSym = pickField(row, ['TckrSymb', 'SYMBOL', 'symbol', 'underlying', 'stock_code', 'ticker']);
    const sym = String(rawSym || '').trim().toUpperCase();
    if (!sym) continue;

    const rawOpt = pickField(row, ['OptnTp', 'OPTION_TYP', 'option_type', 'optionType', 'right', 'optt', 'type', 'ce_pe']);
    const optStr = String(rawOpt || '').trim().toUpperCase();
    if (optStr !== 'CE' && optStr !== 'PE' && optStr !== 'CALL' && optStr !== 'PUT') continue;
    const optionType: 'CE' | 'PE' = optStr === 'CE' || optStr === 'CALL' ? 'CE' : 'PE';

    const date = normalizeDateValue(
      pickField(row, ['TradDt', 'trading_day', 'trade_date', 'tradeDate', 'date', 'datetime', 'TIMESTAMP', 'dt'])
    );
    const expiry = normalizeDateValue(
      pickField(row, ['XpryDt', 'EXPIRY_DT', 'expiry', 'expiry_date', 'expiryDate', 'exp'])
    );
    if (!date || !expiry) continue;

    const strike = toFiniteNumber(pickField(row, ['StrkPric', 'STRIKE_PR', 'strike', 'strike_price', 'strikePrice']));
    const closeRaw = pickField(row, ['ClsPric', 'CLOSE', 'close', 'premium', 'ltp', 'SttlmPric', 'SETTLE_PR', 'settle']);
    const close = toFiniteNumber(closeRaw);
    if (!Number.isFinite(strike) || strike <= 0 || !Number.isFinite(close) || close <= 0) continue;

    symbolsSet.add(sym);
    if (symFilter && sym !== symFilter && !(symFilter === 'NIFTY' && sym === 'NIFTY50')) continue;

    const settleVal = toFiniteNumber(pickField(row, ['SttlmPric', 'SETTLE_PR', 'settle_price', 'settle']));
    const oiVal = toFiniteNumber(pickField(row, ['OpnIntrst', 'OPEN_INT', 'oi', 'open_interest']));

    bars.push({
      date,
      symbol: sym,
      expiry,
      strike,
      optionType,
      close,
      settle: Number.isFinite(settleVal) && settleVal > 0 ? settleVal : null,
      oi: Number.isFinite(oiVal) && oiVal >= 0 ? oiVal : null,
    });
    if (!minDate || date < minDate) minDate = date;
    if (!maxDate || date > maxDate) maxDate = date;
  }

  return {
    bars,
    detectedSymbols: Array.from(symbolsSet).sort(),
    dateRange: minDate && maxDate ? [minDate, maxDate] : null,
  };
}

export function parseCsvToObjects(csvText: string): Record<string, unknown>[] {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = parseLine(lines[0]);
  const rows: Record<string, unknown>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseLine(lines[i]);
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = vals[c] ?? '';
    }
    rows.push(obj);
  }
  return rows;
}

// ============================================================ Vault Index

interface VaultIndex {
  byDateSide: Map<string, VaultOptionBar[]>;
  byExact: Map<string, VaultOptionBar>;
  expiriesByDate: Map<string, string[]>;
}

function buildVaultIndex(bars: VaultOptionBar[]): VaultIndex {
  const byDateSide = new Map<string, VaultOptionBar[]>();
  const byExact = new Map<string, VaultOptionBar>();
  const expSetByDate = new Map<string, Set<string>>();

  for (const b of bars) {
    const exactKey = `${b.date}|${b.expiry}|${b.strike}|${b.optionType}`;
    byExact.set(exactKey, b);
    const sideKey = `${b.date}|${b.optionType}`;
    const arr = byDateSide.get(sideKey);
    if (arr) arr.push(b);
    else byDateSide.set(sideKey, [b]);

    let expSet = expSetByDate.get(b.date);
    if (!expSet) {
      expSet = new Set();
      expSetByDate.set(b.date, expSet);
    }
    expSet.add(b.expiry);
  }

  const expiriesByDate = new Map<string, string[]>();
  for (const [d, s] of expSetByDate.entries()) {
    expiriesByDate.set(d, Array.from(s).sort());
  }

  return { byDateSide, byExact, expiriesByDate };
}

function nearestVaultExpiry(targetExpiry: string, available: string[] | undefined): string | null {
  if (!available || !available.length) return null;
  if (available.includes(targetExpiry)) return targetExpiry;
  const targetMs = parseIsoDateUtc(targetExpiry).getTime();
  let best = available[0];
  let bestDiff = Math.abs(parseIsoDateUtc(best).getTime() - targetMs);
  for (let i = 1; i < available.length; i++) {
    const diff = Math.abs(parseIsoDateUtc(available[i]).getTime() - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = available[i];
    }
  }
  return bestDiff <= 14 * 86_400_000 ? best : null;
}

// ============================================================ Cost Calculator

function computeLegCostRs(params: {
  premium: number;
  qty: number;
  side: 'BUY' | 'SELL';
  brokeragePerLegRs: number;
  slippagePtsPerLeg: number;
  sttSellPct: number;
  otherChargesPct: number;
}): number {
  const turnover = Math.max(0, params.premium * params.qty);
  const stt = params.side === 'SELL' ? turnover * (params.sttSellPct / 100) : 0;
  const other = turnover * (params.otherChargesPct / 100);
  const slippage = Math.max(0, params.slippagePtsPerLeg * params.qty);
  return params.brokeragePerLegRs + stt + other + slippage;
}

// ============================================================ Main Golden Goose Backtest Engine

export function runGoldenGooseBacktest(
  dailyBars: DailySpotBar[],
  params: GoldenGooseParams,
  vaultBars: VaultOptionBar[] = []
): GoldenGooseResult {
  const warnings: string[] = [];
  const sortedBars = dailyBars
    .filter((b) => b && b.date && Number.isFinite(b.close) && b.close > 0)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  const lotSize = Math.max(1, Math.round(params.lotSize || 65));
  const lots = Math.max(1, Math.round(params.lots || 1));
  const qty = lotSize * lots;
  const premMin = Math.max(10, Math.min(params.premiumMin || 200, params.premiumMax || 400));
  const premMax = Math.max(premMin, Math.max(params.premiumMin || 200, params.premiumMax || 400));
  const premMid = (premMin + premMax) / 2;
  const otmPct = Math.max(0.5, Math.min(10, params.hedgeOtmPct || 2));
  const rollDay = Math.max(1, Math.min(28, Math.round(params.rollDayOfMonth || 18)));
  const r = Number.isFinite(params.riskFreeRate) ? params.riskFreeRate : 0.065;
  const defaultVix = Math.max(5, Math.min(80, params.defaultVixPct || 14));
  const blackoutSet = new Set(params.useBlackoutDates ? params.blackoutDates : []);

  const rulesStore = params.rules !== undefined ? params.rules : getActiveRulesStore();
  const rulesVersion = rulesStore ? (rulesStore.rulesVersion || computeRulesVersionHash(rulesStore)) : 'rules-not-loaded';
  const instrument = String(params.symbol || 'NIFTY').trim().toUpperCase();

  const isRealMode = params.dataMode === 'vault_real';
  const vaultIdx = isRealMode && vaultBars.length > 0 ? buildVaultIndex(vaultBars) : null;
  if (isRealMode && !vaultIdx) {
    warnings.push('Real Vault mode selected but no matching option rows were loaded.');
  }

  const startDate = sortedBars.length ? sortedBars[0].date : null;
  const completenessCheck = startDate
    ? checkBacktestRuleCompleteness(rulesStore, startDate, [
        'equityPrices',
        'chargesAndTaxes',
        'indexLotSizes',
        'expiryWeekdays',
        'sessionsAndAuctions',
      ])
    : { complete: false, incomplete: [] };

  if (startDate && !completenessCheck.complete) {
    const summary = completenessCheck.incomplete
      .map((i) => `${i.ruleType} (complete from ${i.earliestCompleteDate || 'not populated'})`)
      .join(', ');
    warnings.push(`Backtest starts ${startDate}, before complete verified rule coverage for: ${summary}.`);
  }

  const unverifiedNoticesMap = new Map<string, ReliedOnRuleNotice>();
  const estimatedExpiriesMap = new Map<string, { expiry: string; reason: string; holidayShifted: boolean }>();
  const recordExpiryNotice = (info: ResolvedExpiryInfo) => {
    if (info.estimated || info.holidayShifted) {
      const k = `${info.expiry}|${info.reason || ''}`;
      if (!estimatedExpiriesMap.has(k)) {
        estimatedExpiriesMap.set(k, {
          expiry: info.expiry,
          reason: info.reason || 'Estimated expiry',
          holidayShifted: info.holidayShifted,
        });
      }
    }
  };
  const recordRulesForDate = (dateIso: string) => {
    const r = rulesAsOf(dateIso, instrument, { decisionDate: dateIso, rules: rulesStore });
    for (const n of r.unverifiedOrEstimated) {
      const k = `${n.group}|${n.key}|${n.effectiveFrom}`;
      if (!unverifiedNoticesMap.has(k)) unverifiedNoticesMap.set(k, n);
    }
  };

  if (params.strictCompleteness && startDate && !completenessCheck.complete) {
    return {
      trades: [],
      equityCurve: [],
      quarterlyPnl: [],
      yearlyPnl: [],
      kpis: {
        totalTrades: 0,
        winningTrades: 0,
        winRatePct: 0,
        netPoints: 0,
        netPnlRs: 0,
        totalCostsRs: 0,
        maxDrawdownRs: 0,
        avgHoldDays: 0,
        totalRollovers: 0,
        blockedEntries: 0,
        missingVaultLookups: 0,
      },
      dataSourceLabel: isRealMode ? 'Real Vault' : 'Simulated (Black-Scholes)',
      dataMode: params.dataMode,
      warnings,
      rulesVersion,
      refused: true,
      reliedOnRules: { unverified: [], estimatedExpiries: [] },
      completeness: { startDate, ...completenessCheck },
    };
  }

  const dataSourceLabel = isRealMode ? 'Real Vault' : 'Simulated (Black-Scholes)';
  const closes = sortedBars.map((b) => b.close);
  const bb21Arr = computeBb21Median(closes, 21);

  const getSigma = (bar: DailySpotBar) =>
    Math.max(0.06, Math.min(1.0, ((bar.vix && bar.vix > 0 ? bar.vix : defaultVix) / 100)));

  const priceOption = (
    bar: DailySpotBar,
    expiry: string,
    strike: number,
    type: 'CE' | 'PE'
  ): { price: number; missing: boolean } => {
    if (isRealMode && vaultIdx) {
      const exact = vaultIdx.byExact.get(`${bar.date}|${expiry}|${strike}|${type}`);
      if (exact && exact.close > 0) return { price: exact.close, missing: false };
      return { price: 0, missing: true };
    }
    const tYears = Math.max(0, daysBetweenIso(bar.date, expiry) / 365);
    return { price: bsOptionPrice(bar.close, strike, tYears, r, getSigma(bar), type), missing: false };
  };

  const selectShortLeg = (
    bar: DailySpotBar,
    optionType: 'PE' | 'CE'
  ): { expiry: string; strike: number; prem: number; missing: boolean } | null => {
    recordRulesForDate(bar.date);
    const expInfo = getQuarterlyLeapsExpiryInfo(bar.date, {
      instrument,
      rules: rulesStore,
      vaultExpiries: vaultIdx?.expiriesByDate.get(bar.date),
      decisionDate: bar.date,
    });
    recordExpiryNotice(expInfo);
    const targetExp = expInfo.expiry;

    if (isRealMode && vaultIdx) {
      const exp = nearestVaultExpiry(targetExp, vaultIdx.expiriesByDate.get(bar.date));
      if (!exp) return null;
      const pool = (vaultIdx.byDateSide.get(`${bar.date}|${optionType}`) || []).filter(
        (b) => b.expiry === exp && b.strike % 500 === 0 && b.close > 0
      );
      if (!pool.length) return null;
      const inBand = pool.filter((b) => b.close >= premMin && b.close <= premMax);
      const search = inBand.length ? inBand : pool;
      const chosen = search
        .slice()
        .sort((a, b) => Math.abs(a.close - premMid) - Math.abs(b.close - premMid))[0];
      return { expiry: exp, strike: chosen.strike, prem: chosen.close, missing: false };
    }

    // Simulated (Black-Scholes) strike scan across 500-point multiples around spot
    const atm500 = roundTo500(bar.close);
    const tYears = Math.max(0.01, daysBetweenIso(bar.date, targetExp) / 365);
    const sigma = getSigma(bar);
    let best: { strike: number; prem: number; dist: number; inBand: boolean } | null = null;
    for (let offset = -12; offset <= 12; offset++) {
      const strike = Math.max(500, atm500 + offset * 500);
      // Prefer OTM/ATM strikes on the regime's short side
      if (optionType === 'PE' && strike > atm500) continue;
      if (optionType === 'CE' && strike < atm500) continue;
      const prem = bsOptionPrice(bar.close, strike, tYears, r, sigma, optionType);
      const inBand = prem >= premMin && prem <= premMax;
      const dist = Math.abs(prem - premMid);
      if (
        !best ||
        (inBand && !best.inBand) ||
        (inBand === best.inBand && dist < best.dist)
      ) {
        best = { strike, prem, dist, inBand };
      }
    }
    if (!best) return null;
    return { expiry: targetExp, strike: best.strike, prem: best.prem, missing: false };
  };

  const selectHedgeLeg = (
    bar: DailySpotBar,
    shortStrike: number,
    optionType: 'PE' | 'CE',
    forceNextMonth = false
  ): { expiry: string; strike: number; prem: number; missing: boolean } => {
    const targetStrike = computeHedgeStrike(shortStrike, optionType, otmPct);
    recordRulesForDate(bar.date);
    const vaultExpiries = vaultIdx?.expiriesByDate.get(bar.date);
    const baseExpInfo = forceNextMonth
      ? (() => {
          const [y, m] = bar.date.split('-').map(Number);
          const nm = m === 12 ? 1 : m + 1;
          const ny = m === 12 ? y + 1 : y;
          return resolveGoldenGooseExpiry(ny, nm, {
            instrument,
            contractType: 'MONTHLY',
            rules: rulesStore,
            vaultExpiries,
            decisionDate: bar.date,
          });
        })()
      : getMonthlyHedgeExpiryInfo(bar.date, rollDay, {
          instrument,
          rules: rulesStore,
          vaultExpiries,
          decisionDate: bar.date,
        });
    recordExpiryNotice(baseExpInfo);
    const baseTargetExp = baseExpInfo.expiry;

    if (isRealMode && vaultIdx) {
      const exp = nearestVaultExpiry(baseTargetExp, vaultIdx.expiriesByDate.get(bar.date)) || baseTargetExp;
      const pool = (vaultIdx.byDateSide.get(`${bar.date}|${optionType}`) || []).filter(
        (b) => b.expiry === exp && b.strike % 500 === 0 && b.close > 0
      );
      if (pool.length) {
        const chosen = pool
          .slice()
          .sort((a, b) => Math.abs(a.strike - targetStrike) - Math.abs(b.strike - targetStrike))[0];
        return { expiry: exp, strike: chosen.strike, prem: chosen.close, missing: false };
      }
      return { expiry: exp, strike: targetStrike, prem: 0, missing: true };
    }

    const tYears = Math.max(0.01, daysBetweenIso(bar.date, baseTargetExp) / 365);
    const prem = bsOptionPrice(bar.close, targetStrike, tYears, r, getSigma(bar), optionType);
    return { expiry: baseTargetExp, strike: targetStrike, prem, missing: false };
  };

  interface ActivePosition {
    regime: 'SELL_PE' | 'SELL_CE';
    optionType: 'PE' | 'CE';
    entryDate: string;
    entrySpot: number;
    entryBb21: number;
    shortExpiry: string;
    shortStrike: number;
    shortEntryPrem: number;
    lastShortPrem: number;
    hedgeInitialExpiry: string;
    hedgeExpiry: string;
    hedgeStrike: number;
    hedgeEntryPrem: number;
    lastHedgePrem: number;
    hedgeLegMonthKey: string; // YYYY-MM when current hedge was opened/rolled
    rolloverCount: number;
    rolloverDates: string[];
    rolloverHedgeNetPts: number;
    costsRs: number;
    missingVaultDays: number;
  }

  const trades: GoldenGooseTrade[] = [];
  const equityCurve: GoldenGooseEquityPoint[] = [];
  let active: ActivePosition | null = null;
  let realizedRs = 0;
  let peakEquityRs = 0;
  let maxDrawdownRs = 0;
  let totalCostsRs = 0;
  let blockedEntries = 0;
  let missingVaultLookups = 0;
  let nextTradeId = 1;

  const openPosition = (bar: DailySpotBar, bb21: number, regime: 'SELL_PE' | 'SELL_CE'): ActivePosition | null => {
    const optionType: 'PE' | 'CE' = regime === 'SELL_PE' ? 'PE' : 'CE';
    const shortLeg = selectShortLeg(bar, optionType);
    if (!shortLeg) {
      missingVaultLookups++;
      return null;
    }
    const hedgeLeg = selectHedgeLeg(bar, shortLeg.strike, optionType, false);
    if (hedgeLeg.missing) {
      missingVaultLookups++;
      return null;
    }
    const entryCosts =
      computeLegCostRs({
        premium: shortLeg.prem,
        qty,
        side: 'SELL',
        brokeragePerLegRs: params.brokeragePerLegRs,
        slippagePtsPerLeg: params.slippagePtsPerLeg,
        sttSellPct: params.sttSellPct,
        otherChargesPct: params.otherChargesPct,
      }) +
      computeLegCostRs({
        premium: hedgeLeg.prem,
        qty,
        side: 'BUY',
        brokeragePerLegRs: params.brokeragePerLegRs,
        slippagePtsPerLeg: params.slippagePtsPerLeg,
        sttSellPct: params.sttSellPct,
        otherChargesPct: params.otherChargesPct,
      });

    return {
      regime,
      optionType,
      entryDate: bar.date,
      entrySpot: bar.close,
      entryBb21: bb21,
      shortExpiry: shortLeg.expiry,
      shortStrike: shortLeg.strike,
      shortEntryPrem: shortLeg.prem,
      lastShortPrem: shortLeg.prem,
      hedgeInitialExpiry: hedgeLeg.expiry,
      hedgeExpiry: hedgeLeg.expiry,
      hedgeStrike: hedgeLeg.strike,
      hedgeEntryPrem: hedgeLeg.prem,
      lastHedgePrem: hedgeLeg.prem,
      hedgeLegMonthKey: bar.date.slice(0, 7),
      rolloverCount: 0,
      rolloverDates: [],
      rolloverHedgeNetPts: 0,
      costsRs: entryCosts,
      missingVaultDays: 0,
    };
  };

  const closePosition = (
    pos: ActivePosition,
    bar: DailySpotBar,
    bb21: number,
    exitReason: 'BB21 Flip' | 'End of Data'
  ): GoldenGooseTrade => {
    const sp = priceOption(bar, pos.shortExpiry, pos.shortStrike, pos.optionType);
    const hp = priceOption(bar, pos.hedgeExpiry, pos.hedgeStrike, pos.optionType);
    const shortExit = sp.missing ? pos.lastShortPrem : sp.price;
    const hedgeExit = hp.missing ? pos.lastHedgePrem : hp.price;
    if (sp.missing) pos.missingVaultDays++;
    if (hp.missing) pos.missingVaultDays++;

    const exitCosts =
      computeLegCostRs({
        premium: shortExit,
        qty,
        side: 'BUY',
        brokeragePerLegRs: params.brokeragePerLegRs,
        slippagePtsPerLeg: params.slippagePtsPerLeg,
        sttSellPct: params.sttSellPct,
        otherChargesPct: params.otherChargesPct,
      }) +
      computeLegCostRs({
        premium: hedgeExit,
        qty,
        side: 'SELL',
        brokeragePerLegRs: params.brokeragePerLegRs,
        slippagePtsPerLeg: params.slippagePtsPerLeg,
        sttSellPct: params.sttSellPct,
        otherChargesPct: params.otherChargesPct,
      });

    const totalTradeCosts = pos.costsRs + exitCosts;
    const shortPts = pos.shortEntryPrem - shortExit; // Short leg: sold entry, bought exit
    const currentHedgePts = hedgeExit - pos.hedgeEntryPrem; // Active hedge leg: bought entry, sold exit
    const grossPts = shortPts + pos.rolloverHedgeNetPts + currentHedgePts;
    const grossPnlRs = grossPts * qty;
    const netPnlRs = grossPnlRs - totalTradeCosts;
    const netPts = qty > 0 ? netPnlRs / qty : grossPts;

    realizedRs += netPnlRs;
    totalCostsRs += totalTradeCosts;
    missingVaultLookups += pos.missingVaultDays;

    return {
      id: nextTradeId++,
      regime: pos.regime,
      optionType: pos.optionType,
      entryDate: pos.entryDate,
      exitDate: bar.date,
      holdDays: Math.max(1, daysBetweenIso(pos.entryDate, bar.date)),
      entrySpot: Number(pos.entrySpot.toFixed(2)),
      exitSpot: Number(bar.close.toFixed(2)),
      entryBb21: Number(pos.entryBb21.toFixed(2)),
      exitBb21: Number(bb21.toFixed(2)),
      shortExpiry: pos.shortExpiry,
      shortStrike: pos.shortStrike,
      shortEntryPrem: Number(pos.shortEntryPrem.toFixed(2)),
      shortExitPrem: Number(shortExit.toFixed(2)),
      hedgeInitialExpiry: pos.hedgeInitialExpiry,
      hedgeFinalExpiry: pos.hedgeExpiry,
      hedgeStrike: pos.hedgeStrike,
      hedgeEntryPrem: Number(pos.hedgeEntryPrem.toFixed(2)),
      hedgeExitPrem: Number(hedgeExit.toFixed(2)),
      rolloverCount: pos.rolloverCount,
      rolloverDates: pos.rolloverDates,
      rolloverHedgeNetPts: Number(pos.rolloverHedgeNetPts.toFixed(2)),
      grossPts: Number(grossPts.toFixed(2)),
      netPts: Number(netPts.toFixed(2)),
      grossPnlRs: Math.round(grossPnlRs),
      costsRs: Math.round(totalTradeCosts),
      netPnlRs: Math.round(netPnlRs),
      lotSize,
      lots,
      qty,
      exitReason,
      dataSource: dataSourceLabel,
      missingVaultDays: pos.missingVaultDays,
    };
  };

  for (let i = 0; i < sortedBars.length; i++) {
    const bar = sortedBars[i];
    const bb21 = bb21Arr[i];
    if (bb21 === null) {
      equityCurve.push({
        date: bar.date,
        spot: bar.close,
        bb21: null,
        vix: bar.vix,
        regime: 'FLAT',
        equityRs: 0,
        drawdownRs: 0,
        event: null,
      });
      continue;
    }

    const signal: 'SELL_PE' | 'SELL_CE' | null =
      bar.close > bb21 ? 'SELL_PE' : bar.close < bb21 ? 'SELL_CE' : null;
    const isBlackout = blackoutSet.has(bar.date);
    let event: GoldenGooseEquityPoint['event'] = null;

    if (!active) {
      if (signal) {
        if (isBlackout) {
          blockedEntries++;
          event = 'BLACKOUT';
        } else {
          const opened = openPosition(bar, bb21, signal);
          if (opened) {
            active = opened;
            event = signal === 'SELL_PE' ? 'ENTRY_PE' : 'ENTRY_CE';
          }
        }
      }
    } else if (signal && signal !== active.regime) {
      // Exit & Flip rule (deduplicates monthly hedge roll if flip occurs on the 18th!)
      const closed = closePosition(active, bar, bb21, 'BB21 Flip');
      trades.push(closed);
      active = null;
      if (isBlackout) {
        blockedEntries++;
        event = 'BLACKOUT';
      } else {
        const reopened = openPosition(bar, bb21, signal);
        if (reopened) {
          active = reopened;
          event = signal === 'SELL_PE' ? 'FLIP_TO_PE' : 'FLIP_TO_CE';
        }
      }
    } else {
      // No flip: mark to market and check monthly hedge rollover on/after the 18th
      const sp = priceOption(bar, active.shortExpiry, active.shortStrike, active.optionType);
      const hp = priceOption(bar, active.hedgeExpiry, active.hedgeStrike, active.optionType);
      if (!sp.missing) active.lastShortPrem = sp.price;
      else active.missingVaultDays++;
      if (!hp.missing) active.lastHedgePrem = hp.price;
      else active.missingVaultDays++;

      const monthKey = bar.date.slice(0, 7);
      const dom = Number(bar.date.slice(8, 10));
      if (dom >= rollDay && active.hedgeLegMonthKey !== monthKey) {
        const nextHedge = selectHedgeLeg(bar, active.shortStrike, active.optionType, true);
        if (!nextHedge.missing && nextHedge.expiry > active.hedgeExpiry) {
          const closingHedgePrem = active.lastHedgePrem;
          const rollNetPts = closingHedgePrem - active.hedgeEntryPrem;
          const rollCosts =
            computeLegCostRs({
              premium: closingHedgePrem,
              qty,
              side: 'SELL',
              brokeragePerLegRs: params.brokeragePerLegRs,
              slippagePtsPerLeg: params.slippagePtsPerLeg,
              sttSellPct: params.sttSellPct,
              otherChargesPct: params.otherChargesPct,
            }) +
            computeLegCostRs({
              premium: nextHedge.prem,
              qty,
              side: 'BUY',
              brokeragePerLegRs: params.brokeragePerLegRs,
              slippagePtsPerLeg: params.slippagePtsPerLeg,
              sttSellPct: params.sttSellPct,
              otherChargesPct: params.otherChargesPct,
            });
          active.rolloverHedgeNetPts += rollNetPts;
          active.costsRs += rollCosts;
          active.hedgeExpiry = nextHedge.expiry;
          active.hedgeStrike = nextHedge.strike;
          active.hedgeEntryPrem = nextHedge.prem;
          active.lastHedgePrem = nextHedge.prem;
          active.hedgeLegMonthKey = monthKey;
          active.rolloverCount += 1;
          active.rolloverDates.push(bar.date);
          event = 'ROLL';
        }
      }
    }

    // Compute live equity including open unrealized P&L
    let unrealizedRs = 0;
    if (active) {
      const openPts =
        active.shortEntryPrem -
        active.lastShortPrem +
        active.rolloverHedgeNetPts +
        (active.lastHedgePrem - active.hedgeEntryPrem);
      unrealizedRs = openPts * qty - active.costsRs;
    }
    const equityRs = Math.round(realizedRs + unrealizedRs);
    if (equityRs > peakEquityRs) peakEquityRs = equityRs;
    const drawdownRs = equityRs - peakEquityRs; // <= 0
    if (drawdownRs < maxDrawdownRs) maxDrawdownRs = drawdownRs;

    equityCurve.push({
      date: bar.date,
      spot: bar.close,
      bb21,
      vix: bar.vix,
      regime: active ? active.regime : 'FLAT',
      equityRs,
      drawdownRs,
      event,
    });
  }

  // Close open position at End of Data so trade log captures full period P&L
  if (active && sortedBars.length > 0) {
    const lastBar = sortedBars[sortedBars.length - 1];
    const lastBb = bb21Arr[bb21Arr.length - 1] ?? lastBar.close;
    const finalTrade = closePosition(active, lastBar, lastBb, 'End of Data');
    trades.push(finalTrade);
    if (equityCurve.length > 0) {
      const finalEq = Math.round(realizedRs);
      equityCurve[equityCurve.length - 1].equityRs = finalEq;
      if (finalEq > peakEquityRs) peakEquityRs = finalEq;
      const finalDd = finalEq - peakEquityRs;
      equityCurve[equityCurve.length - 1].drawdownRs = finalDd;
      if (finalDd < maxDrawdownRs) maxDrawdownRs = finalDd;
    }
  }

  // Aggregate quarterly & yearly P&L
  const qMap = new Map<string, PeriodPnlBar>();
  const yMap = new Map<string, PeriodPnlBar>();
  for (const t of trades) {
    const yr = t.exitDate.slice(0, 4);
    const mo = Number(t.exitDate.slice(5, 7));
    const qtr = `${yr}-Q${Math.floor((mo - 1) / 3) + 1}`;
    const qEntry = qMap.get(qtr) || { period: qtr, pnlRs: 0, trades: 0, wins: 0 };
    qEntry.pnlRs += t.netPnlRs;
    qEntry.trades += 1;
    if (t.netPnlRs > 0) qEntry.wins += 1;
    qMap.set(qtr, qEntry);

    const yEntry = yMap.get(yr) || { period: yr, pnlRs: 0, trades: 0, wins: 0 };
    yEntry.pnlRs += t.netPnlRs;
    yEntry.trades += 1;
    if (t.netPnlRs > 0) yEntry.wins += 1;
    yMap.set(yr, yEntry);
  }

  const winningTrades = trades.filter((t) => t.netPnlRs > 0).length;
  const totalHoldDays = trades.reduce((s, t) => s + t.holdDays, 0);
  const totalRollovers = trades.reduce((s, t) => s + t.rolloverCount, 0);
  const totalNetPts = trades.reduce((s, t) => s + t.netPts, 0);

  if (!isRealMode) {
    warnings.push(
      'Simulated (Black-Scholes): Option premiums are modeled from real Yahoo daily spot and India VIX—not actual exchange fills.'
    );
  } else if (missingVaultLookups > 0) {
    warnings.push(
      `${missingVaultLookups} option contract lookup(s) were missing in the loaded Vault file and used last known premium or were skipped.`
    );
  }

  return {
    trades,
    equityCurve,
    quarterlyPnl: Array.from(qMap.values()).sort((a, b) => a.period.localeCompare(b.period)),
    yearlyPnl: Array.from(yMap.values()).sort((a, b) => a.period.localeCompare(b.period)),
    kpis: {
      totalTrades: trades.length,
      winningTrades,
      winRatePct: trades.length ? Number(((winningTrades / trades.length) * 100).toFixed(1)) : 0,
      netPoints: Number(totalNetPts.toFixed(2)),
      netPnlRs: Math.round(realizedRs),
      totalCostsRs: Math.round(totalCostsRs),
      maxDrawdownRs: Math.round(maxDrawdownRs),
      avgHoldDays: trades.length ? Number((totalHoldDays / trades.length).toFixed(1)) : 0,
      totalRollovers,
      blockedEntries,
      missingVaultLookups,
    },
    dataSourceLabel,
    dataMode: params.dataMode,
    warnings,
    rulesVersion,
    refused: false,
    reliedOnRules: {
      unverified: Array.from(unverifiedNoticesMap.values()),
      estimatedExpiries: Array.from(estimatedExpiriesMap.values()),
    },
    completeness: {
      startDate,
      ...completenessCheck,
    },
  };
}

// ============================================================ CSV Export

export function goldenGooseTradesToCsv(trades: GoldenGooseTrade[]): string {
  const headers = [
    'id',
    'data_source',
    'regime',
    'option_type',
    'entry_date',
    'exit_date',
    'hold_days',
    'entry_spot',
    'exit_spot',
    'entry_bb21',
    'exit_bb21',
    'short_expiry',
    'short_strike',
    'short_entry_prem',
    'short_exit_prem',
    'hedge_initial_expiry',
    'hedge_final_expiry',
    'hedge_strike',
    'hedge_entry_prem',
    'hedge_exit_prem',
    'rollover_count',
    'rollover_dates',
    'gross_pts',
    'net_pts',
    'gross_pnl_rs',
    'costs_rs',
    'net_pnl_rs',
    'lot_size',
    'lots',
    'qty',
    'exit_reason',
  ];
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = trades.map((t) =>
    [
      t.id,
      t.dataSource,
      t.regime,
      t.optionType,
      t.entryDate,
      t.exitDate,
      t.holdDays,
      t.entrySpot,
      t.exitSpot,
      t.entryBb21,
      t.exitBb21,
      t.shortExpiry,
      t.shortStrike,
      t.shortEntryPrem,
      t.shortExitPrem,
      t.hedgeInitialExpiry,
      t.hedgeFinalExpiry,
      t.hedgeStrike,
      t.hedgeEntryPrem,
      t.hedgeExitPrem,
      t.rolloverCount,
      t.rolloverDates.join(';'),
      t.grossPts,
      t.netPts,
      t.grossPnlRs,
      t.costsRs,
      t.netPnlRs,
      t.lotSize,
      t.lots,
      t.qty,
      t.exitReason,
    ]
      .map(esc)
      .join(',')
  );
  return [headers.join(','), ...rows].join('\n');
}
