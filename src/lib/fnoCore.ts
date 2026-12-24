// Core domain engine for TradeDesk F&O / MCX Desk & Autonomous AI Algo Trader.
// Pure TypeScript with zero React dependencies — safe in browser and Node.

import {
  getActiveRulesStore,
  rulesAsOf,
  setActiveRulesStore,
  type MarketRulesStore,
} from './rulesResolver';

export type MarketSegment = 'INDEX' | 'MCX_ENERGY' | 'MCX_BULLION' | 'MCX_METAL';
export type DataFeedMode = 'flattrade' | 'yahoo' | 'groww' | 'sample' | 'eod';
export type OptionType = 'CE' | 'PE';
export type TradeBias = 'BULL' | 'BEAR' | 'NEUTRAL';
export type TimeframeKey = '1m' | '5m' | '15m' | '60m';

export interface FnoSymbolSpec {
  id: string; // e.g. NIFTY, BANKNIFTY, MCX_CRUDEOIL
  displayName: string;
  tdId: string; // maps to TradeDesk 561-symbol engine ID for INDEX only (empty for MCX)
  yahooTicker: string;
  exchange: 'NSE' | 'BSE' | 'MCX';
  segment: MarketSegment;
  marketGroup: 'INDEX' | 'MCX';
  lotSize: number | null; // populated exclusively from /api/config/rules; never hardcoded
  strikeStep: number;
  tickSize: number;
  defaultSpot: number;
  defaultIv: number; // annualised decimal e.g. 0.14 = 14%
  usdToInrScale?: boolean; // true when Yahoo gives USD commodity futures
  unitFactor?: number; // converts scaled contract quote to MCX unit
  // Guardrail volatility buffers (%)
  trendBufferPct: number; // 0.7 Energy, 0.5 MCX, 0.4 Index
  chopBreakawayPct: number; // 0.60 Energy, 0.45 MCX, 0.35 Index
  srBufferPct: number;
  expiryType: 'weekly' | 'monthly';
  expiryWeekday: number; // 0=Sun..4=Thu
}

export const FNO_SYMBOLS: FnoSymbolSpec[] = [
  // NSE/BSE Indices
  {
    id: 'NIFTY',
    displayName: 'NIFTY 50',
    tdId: 'NIFTY50',
    yahooTicker: '^NSEI',
    exchange: 'NSE',
    segment: 'INDEX',
    marketGroup: 'INDEX',
    lotSize: null,
    strikeStep: 50,
    tickSize: 0.05,
    defaultSpot: 25560,
    defaultIv: 0.135,
    trendBufferPct: 0.4,
    chopBreakawayPct: 0.35,
    srBufferPct: 0.35,
    expiryType: 'weekly',
    expiryWeekday: 4, // Thursday
  },
  {
    id: 'BANKNIFTY',
    displayName: 'BANK NIFTY',
    tdId: 'NIFTYBANK',
    yahooTicker: '^NSEBANK',
    exchange: 'NSE',
    segment: 'INDEX',
    marketGroup: 'INDEX',
    lotSize: null,
    strikeStep: 100,
    tickSize: 0.05,
    defaultSpot: 62900,
    defaultIv: 0.155,
    trendBufferPct: 0.4,
    chopBreakawayPct: 0.35,
    srBufferPct: 0.4,
    expiryType: 'monthly',
    expiryWeekday: 3, // Wednesday
  },
  {
    id: 'FINNIFTY',
    displayName: 'FIN NIFTY',
    tdId: 'NIFTYBANK',
    yahooTicker: 'NIFTY_FIN_SERVICE.NS',
    exchange: 'NSE',
    segment: 'INDEX',
    marketGroup: 'INDEX',
    lotSize: null,
    strikeStep: 50,
    tickSize: 0.05,
    defaultSpot: 28440,
    defaultIv: 0.145,
    trendBufferPct: 0.4,
    chopBreakawayPct: 0.35,
    srBufferPct: 0.35,
    expiryType: 'monthly',
    expiryWeekday: 2, // Tuesday
  },
  {
    id: 'SENSEX',
    displayName: 'BSE SENSEX',
    tdId: 'SENSEX',
    yahooTicker: '^BSESN',
    exchange: 'BSE',
    segment: 'INDEX',
    marketGroup: 'INDEX',
    lotSize: null,
    strikeStep: 100,
    tickSize: 0.05,
    defaultSpot: 83280,
    defaultIv: 0.135,
    trendBufferPct: 0.4,
    chopBreakawayPct: 0.35,
    srBufferPct: 0.35,
    expiryType: 'weekly',
    expiryWeekday: 5, // Friday
  },
  // MCX Energy (namespaced MCX_* with empty tdId so they NEVER collide with global USD series)
  {
    id: 'MCX_CRUDEOIL',
    displayName: 'MCX Crude Oil',
    tdId: '',
    yahooTicker: 'CL=F',
    exchange: 'MCX',
    segment: 'MCX_ENERGY',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 50,
    tickSize: 1,
    defaultSpot: 7550,
    defaultIv: 0.34,
    usdToInrScale: true,
    unitFactor: 1,
    trendBufferPct: 0.7,
    chopBreakawayPct: 0.6,
    srBufferPct: 0.65,
    expiryType: 'monthly',
    expiryWeekday: 3,
  },
  {
    id: 'MCX_CRUDEOILM',
    displayName: 'MCX Crude Oil Mini',
    tdId: '',
    yahooTicker: 'CL=F',
    exchange: 'MCX',
    segment: 'MCX_ENERGY',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 50,
    tickSize: 1,
    defaultSpot: 7550,
    defaultIv: 0.34,
    usdToInrScale: true,
    unitFactor: 1,
    trendBufferPct: 0.7,
    chopBreakawayPct: 0.6,
    srBufferPct: 0.65,
    expiryType: 'monthly',
    expiryWeekday: 3,
  },
  {
    id: 'MCX_NATURALGAS',
    displayName: 'MCX Natural Gas',
    tdId: '',
    yahooTicker: 'NG=F',
    exchange: 'MCX',
    segment: 'MCX_ENERGY',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 5,
    tickSize: 0.1,
    defaultSpot: 324,
    defaultIv: 0.56,
    usdToInrScale: true,
    unitFactor: 1,
    trendBufferPct: 0.7,
    chopBreakawayPct: 0.6,
    srBufferPct: 0.7,
    expiryType: 'monthly',
    expiryWeekday: 2,
  },
  {
    id: 'MCX_NATGASMINI',
    displayName: 'MCX NatGas Mini',
    tdId: '',
    yahooTicker: 'NG=F',
    exchange: 'MCX',
    segment: 'MCX_ENERGY',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 5,
    tickSize: 0.1,
    defaultSpot: 324,
    defaultIv: 0.56,
    usdToInrScale: true,
    unitFactor: 1,
    trendBufferPct: 0.7,
    chopBreakawayPct: 0.6,
    srBufferPct: 0.7,
    expiryType: 'monthly',
    expiryWeekday: 2,
  },
  // MCX Bullion
  {
    id: 'MCX_GOLD',
    displayName: 'MCX Gold (10g)',
    tdId: '',
    yahooTicker: 'GC=F',
    exchange: 'MCX',
    segment: 'MCX_BULLION',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 500,
    tickSize: 1,
    defaultSpot: 124660,
    defaultIv: 0.165,
    usdToInrScale: true,
    unitFactor: 0.321507, // 10g / 31.1035g troy oz
    trendBufferPct: 0.5,
    chopBreakawayPct: 0.45,
    srBufferPct: 0.45,
    expiryType: 'monthly',
    expiryWeekday: 5,
  },
  {
    id: 'MCX_GOLDM',
    displayName: 'MCX Gold Mini',
    tdId: '',
    yahooTicker: 'GC=F',
    exchange: 'MCX',
    segment: 'MCX_BULLION',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 500,
    tickSize: 1,
    defaultSpot: 123945,
    defaultIv: 0.165,
    usdToInrScale: true,
    unitFactor: 0.321507,
    trendBufferPct: 0.5,
    chopBreakawayPct: 0.45,
    srBufferPct: 0.45,
    expiryType: 'monthly',
    expiryWeekday: 5,
  },
  {
    id: 'MCX_SILVER',
    displayName: 'MCX Silver (1kg)',
    tdId: '',
    yahooTicker: 'SI=F',
    exchange: 'MCX',
    segment: 'MCX_BULLION',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 1000,
    tickSize: 1,
    defaultSpot: 148800,
    defaultIv: 0.28,
    usdToInrScale: true,
    unitFactor: 32.1507, // 1000g / 31.1035g troy oz
    trendBufferPct: 0.5,
    chopBreakawayPct: 0.45,
    srBufferPct: 0.5,
    expiryType: 'monthly',
    expiryWeekday: 5,
  },
  {
    id: 'MCX_SILVERM',
    displayName: 'MCX Silver Mini',
    tdId: '',
    yahooTicker: 'SI=F',
    exchange: 'MCX',
    segment: 'MCX_BULLION',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 1000,
    tickSize: 1,
    defaultSpot: 150350,
    defaultIv: 0.28,
    usdToInrScale: true,
    unitFactor: 32.1507,
    trendBufferPct: 0.5,
    chopBreakawayPct: 0.45,
    srBufferPct: 0.5,
    expiryType: 'monthly',
    expiryWeekday: 5,
  },
  // MCX Base Metals
  {
    id: 'MCX_COPPER',
    displayName: 'MCX Copper (1kg)',
    tdId: '',
    yahooTicker: 'HG=F',
    exchange: 'MCX',
    segment: 'MCX_METAL',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 10,
    tickSize: 0.05,
    defaultSpot: 1150,
    defaultIv: 0.23,
    usdToInrScale: true,
    unitFactor: 2.20462, // 1kg / lb
    trendBufferPct: 0.5,
    chopBreakawayPct: 0.45,
    srBufferPct: 0.45,
    expiryType: 'monthly',
    expiryWeekday: 4,
  },
  {
    id: 'MCX_ZINC',
    displayName: 'MCX Zinc (1kg)',
    tdId: '',
    yahooTicker: '',
    exchange: 'MCX',
    segment: 'MCX_METAL',
    marketGroup: 'MCX',
    lotSize: null,
    strikeStep: 5,
    tickSize: 0.05,
    defaultSpot: 355,
    defaultIv: 0.22,
    trendBufferPct: 0.5,
    chopBreakawayPct: 0.45,
    srBufferPct: 0.45,
    expiryType: 'monthly',
    expiryWeekday: 4,
  },
];

export const FNO_SYMBOL_MAP: Record<string, FnoSymbolSpec> = Object.fromEntries(
  FNO_SYMBOLS.map((s) => [s.id, s])
);

export const QUOTE_MAX_AGE_MS = 60_000;

export function isQuoteFresh(
  ts: number | string | null | undefined,
  maxAgeMs = QUOTE_MAX_AGE_MS,
  nowMs = Date.now()
): boolean {
  if (ts == null) return false;
  const ms = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(ms)) return false;
  return nowMs - ms <= maxAgeMs;
}

export function getFnoSpec(id: string): FnoSymbolSpec {
  return FNO_SYMBOL_MAP[id.toUpperCase()] || FNO_SYMBOLS[0];
}

type MinimalMarketRuleRow = { key: string; value: unknown; effectiveFrom: string; effectiveTo?: string | null };
type MinimalMarketRules = Partial<MarketRulesStore> & { groups?: Record<string, MinimalMarketRuleRow[]> };
let runtimeMarketRules: MinimalMarketRules | null = null;

export function setRuntimeMarketRules(rules: MinimalMarketRules | null): void {
  runtimeMarketRules = rules;
  setActiveRulesStore(rules && rules.groups ? (rules as MarketRulesStore) : null);
}

// Date-dependent lot sizes sourced strictly from rulesAsOf (config/market-rules.json).
// Returns null when market rules have not been loaded or do not define the symbol.
export function getEffectiveLotSize(id: string, tradeDateIso?: string): number | null {
  const upper = String(id || '').toUpperCase();
  const dateStr = (tradeDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const store = (runtimeMarketRules && runtimeMarketRules.groups ? (runtimeMarketRules as MarketRulesStore) : null) || getActiveRulesStore();
  if (!store?.groups) return null;
  const resolved = rulesAsOf(dateStr, upper, { rules: store });
  return resolved.lotSize && Number.isFinite(resolved.lotSize) && resolved.lotSize > 0 ? resolved.lotSize : null;
}

// ============================================================ Compact Indian Number Formatting
export function formatCompactINR(val: number, withSign = false): string {
  if (!Number.isFinite(val)) return '–';
  const sign = val < 0 ? '-' : withSign && val > 0 ? '+' : '';
  const abs = Math.abs(val);
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return `${sign}₹${abs.toLocaleString('en-IN', { maximumFractionDigits: abs >= 1000 ? 0 : 2 })}`;
}

export function formatCompactCount(val: number): string {
  if (!Number.isFinite(val)) return '–';
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${Math.round(abs)}`;
}

export function formatStrike(val: number): string {
  if (!Number.isFinite(val)) return '–';
  return val.toLocaleString('en-IN', { maximumFractionDigits: 1 });
}

export function formatOptPx(val: number): string {
  if (!Number.isFinite(val)) return '–';
  return val >= 100 ? val.toFixed(1) : val.toFixed(2);
}

// ============================================================ IST Market-Hours Awareness
export interface MarketSessionStatus {
  marketGroup: 'INDEX' | 'MCX';
  isOpen: boolean;
  label: string;
  phase: 'PRE_OPEN' | 'OPENING_CHOP' | 'ACTIVE' | 'LATE_ENTRY_CUTOFF' | 'EOD_SQUAREOFF' | 'CLOSED';
  isOpeningChop: boolean;
  isLateEntryCutoff: boolean;
  isEodSquareOff: boolean;
  shouldPauseScans: boolean;
  istTimeStr: string;
  minutesToClose: number;
  detail: string;
  openWindowText: string;
  closeMin?: number;
  lateEntryMin?: number;
  eodSquareOffMin?: number;
  settlementMethod?: string;
  casWindow?: string | null;
}

export function formatMinutesIst(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getContractCloseMinutesIst(
  marketGroup: 'INDEX' | 'MCX',
  dateIso: string,
  opts?: {
    symbol?: string;
    isExpiringContract?: boolean;
    isCash?: boolean;
    nowForDst?: Date;
  }
): {
  openMin: number;
  closeMin: number;
  lateEntryMin: number;
  eodSquareOffMin: number;
  settlementMethod: string;
  casWindow: string | null;
} {
  if (marketGroup === 'MCX') {
    const dt = opts?.nowForDst || new Date(`${dateIso.slice(0, 10)}T12:00:00Z`);
    const closeMin = isUsDstForMcx(dt) ? 23 * 60 + 30 : 23 * 60 + 55;
    return {
      openMin: 9 * 60,
      closeMin,
      lateEntryMin: closeMin - 25,
      eodSquareOffMin: closeMin - 15,
      settlementMethod: 'MCX_DUE_DATE_RATE',
      casWindow: null,
    };
  }
  const resolved = rulesAsOf(dateIso.slice(0, 10), opts?.symbol || 'ALL');
  const s = resolved.session;
  const openMin = s.cashOpenMinIst;
  const closeMin = opts?.isCash
    ? s.cashCloseMinIst
    : opts?.isExpiringContract
      ? s.foExpiringIndexCloseMinIst
      : s.foNormalCloseMinIst;
  const casWindow =
    s.casEnabled && s.casStartMinIst !== null && s.casEndMinIst !== null
      ? `${formatMinutesIst(s.casStartMinIst)}–${formatMinutesIst(s.casEndMinIst)} IST`
      : null;
  return {
    openMin,
    closeMin,
    lateEntryMin: closeMin - 25,
    eodSquareOffMin: closeMin - 15,
    settlementMethod: s.expirySettlementMethod,
    casWindow,
  };
}

export function getIstParts(now = new Date()): {
  day: number; // 0=Sun..6=Sat
  hour: number;
  minute: number;
  second: number;
  totalMinutes: number;
  dateStr: string;
  timeStr: string;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;

  const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  return {
    day: dayMap[map.weekday] ?? 1,
    hour,
    minute,
    second,
    totalMinutes: hour * 60 + minute,
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} IST`,
  };
}

export function stripMcxPrefix(symbol: string): string {
  return String(symbol || '').trim().toUpperCase().replace(/^MCX_/, '');
}

export function isGoldOrSilverSymbol(symbol: string): boolean {
  const base = stripMcxPrefix(symbol);
  return base.startsWith('GOLD') || base.startsWith('SILVER');
}

export interface AlgoSegmentThresholds {
  segmentKey: 'MCX_ENERGY' | 'MCX_OTHER' | 'INDEX';
  emaMin: number;
  chg3hMin: number;
  dayMin: number;
  strong3h: number;
  emaFlatTol: number;
  minSrBufferPct: number;
  minCrossFlipBreakoutPct: number;
  sidewaysEmaTol: number;
  pcrWeight: number;
}

export function getAlgoSegmentThresholds(symbol: string): AlgoSegmentThresholds {
  const base = stripMcxPrefix(symbol);
  if (
    base.startsWith('CRUDEOIL') ||
    base.startsWith('NATURALGAS') ||
    base === 'NATGASMINI'
  ) {
    return {
      segmentKey: 'MCX_ENERGY',
      emaMin: 0.25,
      chg3hMin: 0.45,
      dayMin: 1.15,
      strong3h: 1.0,
      emaFlatTol: 0.08,
      minSrBufferPct: 0.35,
      minCrossFlipBreakoutPct: 0.6,
      sidewaysEmaTol: 0.08,
      pcrWeight: 12,
    };
  }
  if (
    base.startsWith('GOLD') ||
    base.startsWith('SILVER') ||
    base === 'COPPER' ||
    base === 'ZINC'
  ) {
    return {
      segmentKey: 'MCX_OTHER',
      emaMin: 0.18,
      chg3hMin: 0.3,
      dayMin: 0.85,
      strong3h: 0.75,
      emaFlatTol: 0.05,
      minSrBufferPct: 0.25,
      minCrossFlipBreakoutPct: 0.45,
      sidewaysEmaTol: 0.05,
      pcrWeight: 12,
    };
  }
  return {
    segmentKey: 'INDEX',
    emaMin: 0.12,
    chg3hMin: 0.18,
    dayMin: 0.65,
    strong3h: 0.55,
    emaFlatTol: 0.05,
    minSrBufferPct: 0.2,
    minCrossFlipBreakoutPct: 0.35,
    sidewaysEmaTol: 0.03,
    pcrWeight: 18,
  };
}

/**
 * US Daylight Saving Time check for MCX trading hours:
 * EDT (2nd Sun Mar .. 1st Sun Nov) -> MCX closes 23:30 IST; EST -> 23:55 IST.
 */
export function isUsDstForMcx(now = new Date()): boolean {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      timeZoneName: 'shortOffset',
    }).formatToParts(now);
    const tz = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    return tz.includes('-4');
  } catch {
    const m = now.getUTCMonth();
    return m >= 3 && m <= 9;
  }
}

export interface ExchangeHoliday {
  date: string;
  name: string;
  exchange?: string;
  source?: string;
}

export interface McxHoliday {
  date: string;
  name: string;
  morningClosed: boolean; // 09:00–17:00 IST
  eveningClosed: boolean; // 17:00–close IST
  source?: string;
}

let runtimeExchangeHolidays: ExchangeHoliday[] = [];
let runtimeMcxHolidays: McxHoliday[] = [];

export function setRuntimeHolidays(holidays: {
  exchangeHolidays?: ExchangeHoliday[];
  mcxHolidays?: McxHoliday[];
}): void {
  if (Array.isArray(holidays.exchangeHolidays)) {
    runtimeExchangeHolidays = holidays.exchangeHolidays.filter(
      (h) => h && typeof h.date === 'string' && typeof h.name === 'string'
    );
  }
  if (Array.isArray(holidays.mcxHolidays)) {
    runtimeMcxHolidays = holidays.mcxHolidays.filter(
      (h) => h && typeof h.date === 'string' && typeof h.name === 'string'
    );
  }
}

export function getRuntimeHolidays(): {
  exchangeHolidays: ExchangeHoliday[];
  mcxHolidays: McxHoliday[];
} {
  return {
    exchangeHolidays: runtimeExchangeHolidays,
    mcxHolidays: runtimeMcxHolidays,
  };
}

export const MCX_EVENING_OPEN_MIN = 17 * 60; // 17:00 IST

export function getMarketSession(
  marketGroup: 'INDEX' | 'MCX',
  now = new Date(),
  exchange?: 'NSE' | 'BSE' | 'MCX',
  contractOpts?: { symbol?: string; isExpiringContract?: boolean; isCash?: boolean }
): MarketSessionStatus {
  const ist = getIstParts(now);
  const isWeekend = ist.day === 0 || ist.day === 6;
  const timing = getContractCloseMinutesIst(marketGroup, ist.dateStr, {
    symbol: contractOpts?.symbol,
    isExpiringContract: contractOpts?.isExpiringContract,
    isCash: contractOpts?.isCash,
    nowForDst: now,
  });
  const openMin = timing.openMin;
  const chopEndMin = marketGroup === 'INDEX' ? openMin + 30 : openMin + 20;
  const closeMin = timing.closeMin;
  const lateEntryMin = timing.lateEntryMin;
  const eodSquareOffMin = timing.eodSquareOffMin;
  const openWindowText = `${formatMinutesIst(openMin)}–${formatMinutesIst(closeMin)} IST`;

  if (isWeekend) {
    return {
      marketGroup,
      isOpen: false,
      label: 'Closed (Weekend)',
      phase: 'CLOSED',
      isOpeningChop: false,
      isLateEntryCutoff: false,
      isEodSquareOff: false,
      shouldPauseScans: true,
      istTimeStr: ist.timeStr,
      minutesToClose: 0,
      detail: `Weekend — resumes Monday ${marketGroup === 'INDEX' ? '09:15' : '09:00'} IST`,
      openWindowText,
    };
  }

  if (marketGroup === 'INDEX') {
    const reqEx = exchange ? exchange.toUpperCase() : null;
    const eqHol = runtimeExchangeHolidays.find((h) => {
      if (h.date !== ist.dateStr) return false;
      if (!h.exchange) return true;
      const exStr = h.exchange.toUpperCase();
      if (reqEx) return exStr.includes(reqEx);
      return exStr.includes('NSE') || exStr.includes('BSE');
    });
    if (eqHol) {
      return {
        marketGroup,
        isOpen: false,
        label: 'Closed (Holiday)',
        phase: 'CLOSED',
        isOpeningChop: false,
        isLateEntryCutoff: false,
        isEodSquareOff: false,
        shouldPauseScans: true,
        istTimeStr: ist.timeStr,
        minutesToClose: 0,
        detail: `${eqHol.name} — ${eqHol.exchange || 'NSE/BSE'} holiday`,
        openWindowText,
      };
    }
  } else {
    const mcxHol = runtimeMcxHolidays.find((h) => h.date === ist.dateStr);
    if (mcxHol) {
      if (mcxHol.morningClosed && mcxHol.eveningClosed) {
        return {
          marketGroup,
          isOpen: false,
          label: 'Closed (Holiday)',
          phase: 'CLOSED',
          isOpeningChop: false,
          isLateEntryCutoff: false,
          isEodSquareOff: false,
          shouldPauseScans: true,
          istTimeStr: ist.timeStr,
          minutesToClose: 0,
          detail: `${mcxHol.name} — MCX closed full day`,
          openWindowText,
        };
      }
      if (mcxHol.morningClosed && ist.totalMinutes < MCX_EVENING_OPEN_MIN) {
        return {
          marketGroup,
          isOpen: false,
          label: 'Closed (Holiday - Morning)',
          phase: 'CLOSED',
          isOpeningChop: false,
          isLateEntryCutoff: false,
          isEodSquareOff: false,
          shouldPauseScans: true,
          istTimeStr: ist.timeStr,
          minutesToClose: 0,
          detail: `${mcxHol.name} — morning session closed until 17:00 IST`,
          openWindowText,
        };
      }
      if (mcxHol.eveningClosed && ist.totalMinutes >= MCX_EVENING_OPEN_MIN) {
        return {
          marketGroup,
          isOpen: false,
          label: 'Closed (Holiday - Evening)',
          phase: 'CLOSED',
          isOpeningChop: false,
          isLateEntryCutoff: false,
          isEodSquareOff: false,
          shouldPauseScans: true,
          istTimeStr: ist.timeStr,
          minutesToClose: 0,
          detail: `${mcxHol.name} — evening session closed from 17:00 IST`,
          openWindowText,
        };
      }
    }
  }

  if (ist.totalMinutes < openMin) {
    const mins = openMin - ist.totalMinutes;
    return {
      marketGroup,
      isOpen: false,
      label: 'Pre-Open',
      phase: 'PRE_OPEN',
      isOpeningChop: false,
      isLateEntryCutoff: false,
      isEodSquareOff: false,
      shouldPauseScans: true,
      istTimeStr: ist.timeStr,
      minutesToClose: 0,
      detail: `Opens in ${Math.floor(mins / 60)}h ${mins % 60}m (${openWindowText})`,
      openWindowText,
      closeMin,
      lateEntryMin,
      eodSquareOffMin,
      settlementMethod: timing.settlementMethod,
      casWindow: timing.casWindow,
    };
  }

  if (ist.totalMinutes >= closeMin) {
    return {
      marketGroup,
      isOpen: false,
      label: 'Closed',
      phase: 'CLOSED',
      isOpeningChop: false,
      isLateEntryCutoff: false,
      isEodSquareOff: false,
      shouldPauseScans: true,
      istTimeStr: ist.timeStr,
      minutesToClose: 0,
      detail: `Session ended (${openWindowText})`,
      openWindowText,
      closeMin,
      lateEntryMin,
      eodSquareOffMin,
      settlementMethod: timing.settlementMethod,
      casWindow: timing.casWindow,
    };
  }

  const minutesToClose = closeMin - ist.totalMinutes;

  if (ist.totalMinutes < chopEndMin) {
    return {
      marketGroup,
      isOpen: true,
      label: 'Opening Chop Window',
      phase: 'OPENING_CHOP',
      isOpeningChop: true,
      isLateEntryCutoff: false,
      isEodSquareOff: false,
      shouldPauseScans: false,
      istTimeStr: ist.timeStr,
      minutesToClose,
      detail: `Avoid fresh entries until ${marketGroup === 'INDEX' ? '09:45' : '09:20'} IST`,
      openWindowText,
      closeMin,
      lateEntryMin,
      eodSquareOffMin,
      settlementMethod: timing.settlementMethod,
      casWindow: timing.casWindow,
    };
  }

  if (ist.totalMinutes >= eodSquareOffMin) {
    return {
      marketGroup,
      isOpen: true,
      label: 'EOD Square-Off',
      phase: 'EOD_SQUAREOFF',
      isOpeningChop: false,
      isLateEntryCutoff: true,
      isEodSquareOff: true,
      shouldPauseScans: false,
      istTimeStr: ist.timeStr,
      minutesToClose,
      detail: `Final ${minutesToClose}m — auto square-off active (close ${formatMinutesIst(closeMin)} IST)`,
      openWindowText,
      closeMin,
      lateEntryMin,
      eodSquareOffMin,
      settlementMethod: timing.settlementMethod,
      casWindow: timing.casWindow,
    };
  }

  if (ist.totalMinutes >= lateEntryMin) {
    return {
      marketGroup,
      isOpen: true,
      label: 'Late-Entry Cutoff',
      phase: 'LATE_ENTRY_CUTOFF',
      isOpeningChop: false,
      isLateEntryCutoff: true,
      isEodSquareOff: false,
      shouldPauseScans: false,
      istTimeStr: ist.timeStr,
      minutesToClose,
      detail: `Final ${minutesToClose}m — new entries blocked (close ${formatMinutesIst(closeMin)} IST)`,
      openWindowText,
      closeMin,
      lateEntryMin,
      eodSquareOffMin,
      settlementMethod: timing.settlementMethod,
      casWindow: timing.casWindow,
    };
  }

  return {
    marketGroup,
    isOpen: true,
    label: 'Live Session',
    phase: 'ACTIVE',
    isOpeningChop: false,
    isLateEntryCutoff: false,
    isEodSquareOff: false,
    shouldPauseScans: false,
    istTimeStr: ist.timeStr,
    minutesToClose,
    detail: `Closes in ${Math.floor(minutesToClose / 60)}h ${minutesToClose % 60}m (${formatMinutesIst(closeMin)} IST)`,
    openWindowText,
    closeMin,
    lateEntryMin,
    eodSquareOffMin,
    settlementMethod: timing.settlementMethod,
    casWindow: timing.casWindow,
  };
}

// ============================================================ Expiry & Auto-Roll Low-DTE
export interface ExpiryInfo {
  dateIso: string; // YYYY-MM-DD
  label: string; // e.g. 24 Dec 2026
  shortLabel: string; // e.g. 24DEC
  dte: number; // fractional days >= 0.1
  isLowDte: boolean; // <= 1.5 DTE gamma regime
  rolledFrom?: string;
}

export function getAvailableExpiries(spec: FnoSymbolSpec, now = new Date()): ExpiryInfo[] {
  const out: ExpiryInfo[] = [];
  const start = new Date(now.getTime());
  start.setHours(0, 0, 0, 0);

  const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const fullMonth = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  if (spec.expiryType === 'weekly') {
    let cursor = new Date(start.getTime());
    for (let i = 0; i < 42 && out.length < 4; i++) {
      if (cursor.getDay() === spec.expiryWeekday) {
        const diffDays = (cursor.getTime() - now.getTime()) / (1000 * 60 * 60 * 24) + 0.65;
        if (diffDays > 0.1) {
          const dd = String(cursor.getDate()).padStart(2, '0');
          const mm = String(cursor.getMonth() + 1).padStart(2, '0');
          const yyyy = cursor.getFullYear();
          out.push({
            dateIso: `${yyyy}-${mm}-${dd}`,
            label: `${dd} ${fullMonth[cursor.getMonth()]} ${yyyy}`,
            shortLabel: `${dd}${monthNames[cursor.getMonth()]}`,
            dte: Number(Math.max(0.25, diffDays).toFixed(1)),
            isLowDte: diffDays <= 1.5,
          });
        }
      }
      cursor = new Date(cursor.getTime() + 86400_000);
    }
  } else {
    // Monthly last weekday match
    for (let mOff = 0; mOff < 4 && out.length < 3; mOff++) {
      const yr = start.getFullYear() + Math.floor((start.getMonth() + mOff) / 12);
      const mo = (start.getMonth() + mOff) % 12;
      const lastDay = new Date(yr, mo + 1, 0);
      while (lastDay.getDay() !== spec.expiryWeekday) {
        lastDay.setDate(lastDay.getDate() - 1);
      }
      const diffDays = (lastDay.getTime() - now.getTime()) / (1000 * 60 * 60 * 24) + 0.65;
      if (diffDays > 0.1) {
        const dd = String(lastDay.getDate()).padStart(2, '0');
        const mm = String(lastDay.getMonth() + 1).padStart(2, '0');
        out.push({
          dateIso: `${yr}-${mm}-${dd}`,
          label: `${dd} ${fullMonth[mo]} ${yr}`,
          shortLabel: `${dd}${monthNames[mo]}`,
          dte: Number(Math.max(0.25, diffDays).toFixed(1)),
          isLowDte: diffDays <= 1.5,
        });
      }
    }
  }
  return out;
}

export function selectActiveExpiry(
  spec: FnoSymbolSpec,
  preferredIso: string | null,
  autoRollLowDte: boolean,
  now = new Date()
): ExpiryInfo {
  const expiries = getAvailableExpiries(spec, now);
  if (!expiries.length) {
    return {
      dateIso: new Date(now.getTime() + 7 * 86400_000).toISOString().slice(0, 10),
      label: 'Next Weekly',
      shortLabel: 'NEXT',
      dte: 7,
      isLowDte: false,
    };
  }
  const chosen = expiries.find((e) => e.dateIso === preferredIso) || expiries[0];
  if (autoRollLowDte && chosen.dte < 2) {
    const rolled = expiries.find((e) => e.dte >= 2);
    if (rolled) {
      return { ...rolled, rolledFrom: `${chosen.shortLabel} (${chosen.dte}d)` };
    }
  }
  return chosen;
}

// ============================================================ Black-Scholes Greeks & IV
export function normPDF(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export function normCDF(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x >= 0 ? 1 - p : p;
}

export interface BsGreeks {
  price: number;
  delta: number;
  gamma: number;
  theta: number; // per calendar day
  vega: number; // per 1% IV change
}

export function bsGreeks(
  type: OptionType,
  spot: number,
  strike: number,
  timeYears: number,
  iv: number,
  rate = 0.068
): BsGreeks {
  const T = Math.max(timeYears, 1 / 3650);
  const sigma = Math.max(iv, 0.03);
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(Math.max(spot, 1e-6) / Math.max(strike, 1e-6)) + (rate + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const nd1 = normPDF(d1);
  const disc = Math.exp(-rate * T);

  if (type === 'CE') {
    const price = Math.max(0.05, spot * normCDF(d1) - strike * disc * normCDF(d2));
    const delta = normCDF(d1);
    const gamma = nd1 / (spot * sigma * sqrtT);
    const theta = (-(spot * nd1 * sigma) / (2 * sqrtT) - rate * strike * disc * normCDF(d2)) / 365;
    const vega = (spot * nd1 * sqrtT) / 100;
    return { price, delta, gamma, theta, vega };
  }
  const price = Math.max(0.05, strike * disc * normCDF(-d2) - spot * normCDF(-d1));
  const delta = normCDF(d1) - 1;
  const gamma = nd1 / (spot * sigma * sqrtT);
  const theta = (-(spot * nd1 * sigma) / (2 * sqrtT) + rate * strike * disc * normCDF(-d2)) / 365;
  const vega = (spot * nd1 * sqrtT) / 100;
  return { price, delta, gamma, theta, vega };
}

// Black-76 pricing & Greeks for MCX options on futures (discounted futures forward model)
export function black76Greeks(
  type: OptionType,
  futuresPrice: number,
  strike: number,
  timeYears: number,
  iv: number,
  rate = 0.068
): BsGreeks {
  const F = Math.max(futuresPrice, 1e-6);
  const K = Math.max(strike, 1e-6);
  const T = Math.max(timeYears, 1 / 3650);
  const sigma = Math.max(iv, 0.03);
  const sqrtT = Math.sqrt(T);
  const disc = Math.exp(-rate * T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const nd1 = normPDF(d1);

  if (type === 'CE') {
    const Nd1 = normCDF(d1);
    const Nd2 = normCDF(d2);
    const price = Math.max(0.05, disc * (F * Nd1 - K * Nd2));
    const delta = disc * Nd1;
    const gamma = (disc * nd1) / (F * sigma * sqrtT);
    const theta = (-(F * disc * nd1 * sigma) / (2 * sqrtT) + rate * F * disc * Nd1 - rate * K * disc * Nd2) / 365;
    const vega = (disc * F * nd1 * sqrtT) / 100;
    return { price, delta, gamma, theta, vega };
  }
  const Nmd1 = normCDF(-d1);
  const Nmd2 = normCDF(-d2);
  const price = Math.max(0.05, disc * (K * Nmd2 - F * Nmd1));
  const delta = disc * (normCDF(d1) - 1);
  const gamma = (disc * nd1) / (F * sigma * sqrtT);
  const theta = (-(F * disc * nd1 * sigma) / (2 * sqrtT) - rate * F * disc * Nmd1 + rate * K * disc * Nmd2) / 365;
  const vega = (disc * F * nd1 * sqrtT) / 100;
  return { price, delta, gamma, theta, vega };
}

export function solveImpliedVol(
  type: OptionType,
  marketPrice: number,
  spot: number,
  strike: number,
  timeYears: number,
  rate = 0.068,
  useBlack76 = false
): number {
  let sigma = 0.2;
  for (let i = 0; i < 20; i++) {
    const g = useBlack76
      ? black76Greeks(type, spot, strike, timeYears, sigma, rate)
      : bsGreeks(type, spot, strike, timeYears, sigma, rate);
    const diff = g.price - marketPrice;
    if (Math.abs(diff) < 0.02) break;
    const vegaRaw = g.vega * 100;
    if (vegaRaw < 1e-5) break;
    sigma = Math.max(0.04, Math.min(2.0, sigma - diff / vegaRaw));
  }
  return sigma;
}

// ============================================================ Deterministic Seeded Helper
function hashNum(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

// ============================================================ Option Chain & OI Analytics
export interface OptionLeg {
  contractSymbol: string;
  token?: string;
  exchange?: 'NSE' | 'BSE' | 'MCX';
  strike: number;
  type: OptionType;
  ltp: number;
  chgPct: number;
  oi: number;
  oiChg: number;
  volume: number;
  bid: number;
  ask: number;
  bidAskEstimated?: boolean;
  iv: number; // %
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  buildup: 'Call Writing' | 'Put Writing' | 'Long Buildup' | 'Short Covering' | 'Long Unwinding';
}

export interface OptionChainRow {
  strike: number;
  isAtm: boolean;
  ce: OptionLeg;
  pe: OptionLeg;
}

export interface OptionChainSnapshot {
  symbol: string;
  spec: FnoSymbolSpec;
  spot: number;
  prevClose: number;
  dayChgPct: number;
  expiry: ExpiryInfo;
  source: string;
  synthetic?: boolean;
  reason?: string;
  updatedAt: string;
  atmStrike: number;
  rows: OptionChainRow[];
  totalCeOi: number;
  totalPeOi: number;
  totalCeOiChg: number;
  totalPeOiChg: number;
  pcr: number;
  oiChgPcr: number;
  netPeMinusCeOiChg: number;
  maxPainStrike: number;
  callWallStrike: number;
  putWallStrike: number;
  maxCeOi: number;
  maxPeOi: number;
  freshCallWriteStrikes: number[];
  freshPutWriteStrikes: number[];
}

export function classifyBuildup(
  type: OptionType,
  priceChgPct: number,
  oiChg: number
): OptionLeg['buildup'] {
  if (oiChg >= 0) {
    if (priceChgPct < 0) return type === 'CE' ? 'Call Writing' : 'Put Writing';
    return 'Long Buildup';
  }
  if (priceChgPct > 0) return 'Short Covering';
  return 'Long Unwinding';
}

export function buildOptionChain(
  spec: FnoSymbolSpec,
  spot: number,
  dayChgPct: number,
  expiry: ExpiryInfo,
  source: OptionChainSnapshot['source'],
  tickSeed = 0
): OptionChainSnapshot {
  const safeSpot = spot > 0 ? spot : spec.defaultSpot;
  const prevClose = safeSpot / (1 + dayChgPct / 100);
  const atmStrike = Math.round(safeSpot / spec.strikeStep) * spec.strikeStep;
  const timeYears = Math.max(0.25, expiry.dte) / 365;
  const countHalf = 10; // 21 strikes centered around ATM
  const symHash = spec.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const biasShift = Math.max(-1, Math.min(1, dayChgPct / 1.4));

  const rows: OptionChainRow[] = [];
  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeOiChg = 0;
  let totalPeOiChg = 0;
  let callWallStrike = atmStrike;
  let putWallStrike = atmStrike;
  let maxCeOi = 0;
  let maxPeOi = 0;

  for (let i = -countHalf; i <= countHalf; i++) {
    const strike = atmStrike + i * spec.strikeStep;
    const dist = i;
    const seedBase = symHash * 17 + i * 31 + Math.floor(tickSeed / 3);
    const r1 = hashNum(seedBase + 1);
    const r2 = hashNum(seedBase + 2);
    const r3 = hashNum(seedBase + 3);
    const r4 = hashNum(seedBase + 4);

    // Volatility smile
    const moneyness = (strike - safeSpot) / safeSpot;
    const smile = 1 + Math.abs(moneyness) * 5.2 + (moneyness < 0 ? Math.abs(moneyness) * 2.5 : 0);
    const ivCe = spec.defaultIv * smile * (0.96 + r1 * 0.08);
    const ivPe = spec.defaultIv * (smile + 0.015) * (0.96 + r2 * 0.08);

    const gCe =
      spec.marketGroup === 'MCX'
        ? black76Greeks('CE', safeSpot, strike, timeYears, ivCe)
        : bsGreeks('CE', safeSpot, strike, timeYears, ivCe);
    const gPe =
      spec.marketGroup === 'MCX'
        ? black76Greeks('PE', safeSpot, strike, timeYears, ivPe)
        : bsGreeks('PE', safeSpot, strike, timeYears, ivPe);

    const ceLtp = Math.max(spec.tickSize, Number((gCe.price * (0.985 + r1 * 0.03)).toFixed(2)));
    const peLtp = Math.max(spec.tickSize, Number((gPe.price * (0.985 + r2 * 0.03)).toFixed(2)));
    const spreadCe = Math.max(spec.tickSize, ceLtp * (spec.marketGroup === 'INDEX' ? 0.004 : 0.012));
    const spreadPe = Math.max(spec.tickSize, peLtp * (spec.marketGroup === 'INDEX' ? 0.004 : 0.012));

    const ceChgPct = Number((dayChgPct * (2.5 + Math.abs(gCe.delta) * 4.5) - 1.2 + (r3 - 0.5) * 4).toFixed(2));
    const peChgPct = Number((-dayChgPct * (2.5 + Math.abs(gPe.delta) * 4.5) - 1.2 + (r4 - 0.5) * 4).toFixed(2));

    // OI shaped with realistic round-number walls & ATM liquidity
    const distWeight = Math.exp(-(dist * dist) / 28);
    const roundBoost = i % 5 === 0 ? 1.55 : i % 2 === 0 ? 1.15 : 0.85;
    const baseOiUnit = spec.marketGroup === 'INDEX' ? 180_000 : 12_500;
    const callSkew = dist >= 0 ? 1.35 - biasShift * 0.22 : 0.55;
    const putSkew = dist <= 0 ? 1.35 + biasShift * 0.26 : 0.55;

    const ceOi = Math.round(baseOiUnit * distWeight * roundBoost * callSkew * (0.75 + r1 * 0.65));
    const peOi = Math.round(baseOiUnit * distWeight * roundBoost * putSkew * (0.75 + r2 * 0.65));

    const ceOiChg = Math.round(ceOi * (-biasShift * 0.12 + (r3 - 0.42) * 0.22));
    const peOiChg = Math.round(peOi * (biasShift * 0.14 + (r4 - 0.4) * 0.22));

    const ceVol = Math.round(ceOi * (0.8 + r3 * 1.9));
    const peVol = Math.round(peOi * (0.8 + r4 * 1.9));

    if (ceOi > maxCeOi && dist >= -1) {
      maxCeOi = ceOi;
      callWallStrike = strike;
    }
    if (peOi > maxPeOi && dist <= 1) {
      maxPeOi = peOi;
      putWallStrike = strike;
    }

    totalCeOi += ceOi;
    totalPeOi += peOi;
    totalCeOiChg += ceOiChg;
    totalPeOiChg += peOiChg;

    const ceLeg: OptionLeg = {
      contractSymbol: `${spec.id} ${expiry.shortLabel} ${strike} CE`,
      strike,
      type: 'CE',
      ltp: ceLtp,
      chgPct: ceChgPct,
      oi: ceOi,
      oiChg: ceOiChg,
      volume: ceVol,
      bid: Number(Math.max(spec.tickSize, ceLtp - spreadCe / 2).toFixed(2)),
      ask: Number((ceLtp + spreadCe / 2).toFixed(2)),
      iv: Number((ivCe * 100).toFixed(1)),
      delta: Number(gCe.delta.toFixed(3)),
      gamma: Number(gCe.gamma.toFixed(5)),
      theta: Number(gCe.theta.toFixed(2)),
      vega: Number(gCe.vega.toFixed(2)),
      buildup: classifyBuildup('CE', ceChgPct, ceOiChg),
    };

    const peLeg: OptionLeg = {
      contractSymbol: `${spec.id} ${expiry.shortLabel} ${strike} PE`,
      strike,
      type: 'PE',
      ltp: peLtp,
      chgPct: peChgPct,
      oi: peOi,
      oiChg: peOiChg,
      volume: peVol,
      bid: Number(Math.max(spec.tickSize, peLtp - spreadPe / 2).toFixed(2)),
      ask: Number((peLtp + spreadPe / 2).toFixed(2)),
      iv: Number((ivPe * 100).toFixed(1)),
      delta: Number(gPe.delta.toFixed(3)),
      gamma: Number(gPe.gamma.toFixed(5)),
      theta: Number(gPe.theta.toFixed(2)),
      vega: Number(gPe.vega.toFixed(2)),
      buildup: classifyBuildup('PE', peChgPct, peOiChg),
    };

    rows.push({ strike, isAtm: strike === atmStrike, ce: ceLeg, pe: peLeg });
  }

  // Max Pain calculation (strike minimizing aggregate intrinsic option payout)
  let maxPainStrike = atmStrike;
  let minPayout = Infinity;
  for (const cand of rows) {
    let payout = 0;
    for (const r of rows) {
      if (cand.strike > r.strike) payout += (cand.strike - r.strike) * r.ce.oi;
      if (cand.strike < r.strike) payout += (r.strike - cand.strike) * r.pe.oi;
    }
    if (payout < minPayout) {
      minPayout = payout;
      maxPainStrike = cand.strike;
    }
  }

  const pcr = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : 1;
  const oiChgPcr =
    Math.abs(totalCeOiChg) > 0
      ? Number((Math.max(0, totalPeOiChg) / Math.max(1, Math.abs(totalCeOiChg))).toFixed(2))
      : 1;

  const avgCeChg = Math.max(1, totalCeOi / rows.length) * 0.08;
  const avgPeChg = Math.max(1, totalPeOi / rows.length) * 0.08;
  const freshCallWriteStrikes = rows
    .filter((r) => r.ce.buildup === 'Call Writing' && r.ce.oiChg > avgCeChg)
    .map((r) => r.strike);
  const freshPutWriteStrikes = rows
    .filter((r) => r.pe.buildup === 'Put Writing' && r.pe.oiChg > avgPeChg)
    .map((r) => r.strike);

  return {
    symbol: spec.id,
    spec,
    spot: safeSpot,
    prevClose,
    dayChgPct,
    expiry,
    source: source.toUpperCase().includes('SAMPLE') ? source : 'SAMPLE Simulation (Synthetic)',
    synthetic: true,
    updatedAt: new Date().toISOString(),
    atmStrike,
    rows,
    totalCeOi,
    totalPeOi,
    totalCeOiChg,
    totalPeOiChg,
    pcr,
    oiChgPcr,
    netPeMinusCeOiChg: totalPeOiChg - totalCeOiChg,
    maxPainStrike,
    callWallStrike,
    putWallStrike,
    maxCeOi,
    maxPeOi,
    freshCallWriteStrikes,
    freshPutWriteStrikes,
  };
}

// ============================================================ Candles, Heikin-Ashi & Indicators
export interface Candle {
  t: number; // unix ms
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export function generateSyntheticCandles(
  anchorPrice: number,
  tf: TimeframeKey,
  count = 96,
  seed = 17,
  volatilityScale = 0.0028,
  dayChgPct = 0
): Candle[] {
  const tfMs: Record<TimeframeKey, number> = {
    '1m': 60_000,
    '5m': 300_000,
    '15m': 900_000,
    '60m': 3_600_000,
  };
  const step = tfMs[tf];
  const scaleFactor = Math.sqrt(step / 300_000);
  const vol = Math.max(0.0008, volatilityScale * scaleFactor);
  const startPrice = anchorPrice / (1 + Math.max(-0.18, Math.min(0.18, (dayChgPct / 100) * 0.9)));

  const now = Math.floor(Date.now() / step) * step;
  const rawCloses: number[] = [];
  let p = startPrice;
  for (let i = 0; i < count; i++) {
    const r = hashNum(seed * 37 + i * 19 + tf.charCodeAt(0));
    const drift = ((anchorPrice - p) / Math.max(anchorPrice, 1)) * 0.09;
    const ret = (r - 0.495) * vol * 2.1 + drift;
    p = Math.max(anchorPrice * 0.25, p * (1 + ret));
    rawCloses.push(p);
  }
  // Anchor final close exactly to live price
  const ratio = anchorPrice / Math.max(rawCloses[rawCloses.length - 1], 1e-6);
  const candles: Candle[] = [];
  let prevC = startPrice * ratio;
  for (let i = 0; i < count; i++) {
    const c = rawCloses[i] * ratio;
    const o = i === 0 ? prevC : candles[i - 1].c;
    const rH = hashNum(seed * 13 + i * 41);
    const rL = hashNum(seed * 23 + i * 53);
    const bodyMax = Math.max(o, c);
    const bodyMin = Math.min(o, c);
    const wick = Math.max(bodyMax * vol * 0.38, Math.abs(c - o) * 0.45);
    const h = bodyMax + wick * (0.3 + rH);
    const l = Math.max(0.05, bodyMin - wick * (0.3 + rL));
    const v = Math.round(1200 + hashNum(seed * 7 + i * 11) * 9800);
    candles.push({
      t: now - (count - 1 - i) * step,
      o: Number(o.toFixed(2)),
      h: Number(h.toFixed(2)),
      l: Number(l.toFixed(2)),
      c: Number(c.toFixed(2)),
      v,
    });
    prevC = c;
  }
  return candles;
}

export function toHeikinAshi(candles: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < candles.length; i++) {
    const k = candles[i];
    const haC = (k.o + k.h + k.l + k.c) / 4;
    const haO = i === 0 ? (k.o + k.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    const haH = Math.max(k.h, haO, haC);
    const haL = Math.min(k.l, haO, haC);
    out.push({ t: k.t, o: haO, h: haH, l: haL, c: haC, v: k.v });
  }
  return out;
}

export function calcEMA(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calcVWAP(candles: Candle[]): Array<number | null> {
  const out: Array<number | null> = [];
  let pv = 0;
  let vv = 0;
  for (const k of candles) {
    const tp = (k.h + k.l + k.c) / 3;
    pv += tp * Math.max(1, k.v);
    vv += Math.max(1, k.v);
    out.push(pv / vv);
  }
  return out;
}

export function calcBollinger(values: number[], period = 20, mult = 2): {
  mid: Array<number | null>;
  upper: Array<number | null>;
  lower: Array<number | null>;
} {
  const mid: Array<number | null> = new Array(values.length).fill(null);
  const upper: Array<number | null> = new Array(values.length).fill(null);
  const lower: Array<number | null> = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += values[j];
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) sq += (values[j] - mean) ** 2;
    const sd = Math.sqrt(sq / period);
    mid[i] = mean;
    upper[i] = mean + mult * sd;
    lower[i] = mean - mult * sd;
  }
  return { mid, upper, lower };
}

export function calcRSI(values: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgG = gain / period;
  let avgL = loss / period;
  out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    avgG = (avgG * (period - 1) + Math.max(0, diff)) / period;
    avgL = (avgL * (period - 1) + Math.max(0, -diff)) / period;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

export function calcMACD(values: number[], fast = 12, slow = 26, sig = 9): {
  macd: Array<number | null>;
  signal: Array<number | null>;
  hist: Array<number | null>;
} {
  const eF = calcEMA(values, fast);
  const eS = calcEMA(values, slow);
  const macd: Array<number | null> = values.map((_, i) =>
    eF[i] !== null && eS[i] !== null ? (eF[i] as number) - (eS[i] as number) : null
  );
  const validIndices: number[] = [];
  const validVals: number[] = [];
  macd.forEach((v, i) => {
    if (v !== null) {
      validIndices.push(i);
      validVals.push(v);
    }
  });
  const sigVals = calcEMA(validVals, sig);
  const signal: Array<number | null> = new Array(values.length).fill(null);
  const hist: Array<number | null> = new Array(values.length).fill(null);
  sigVals.forEach((sv, idx) => {
    const orig = validIndices[idx];
    if (sv !== null && macd[orig] !== null) {
      signal[orig] = sv;
      hist[orig] = (macd[orig] as number) - sv;
    }
  });
  return { macd, signal, hist };
}

// ============================================================ Verified Multi-TF S&R Engine
export interface SupportResistanceZone {
  level: number;
  kind: 'SUPPORT' | 'RESISTANCE';
  strength: 'STRONG' | 'MODERATE';
  touches: number;
  timeframes: string[];
  distancePct: number; // positive = above spot, negative = below spot
  proximityWarning: string | null;
}

export interface MultiTfSrReport {
  spot: number;
  supports: SupportResistanceZone[];
  resistances: SupportResistanceZone[];
  nearestSupport: SupportResistanceZone | null;
  nearestResistance: SupportResistanceZone | null;
  distToS1Pct: number | null;
  distToR1Pct: number | null;
  warning: string | null;
}

function findPivots(candles: Candle[], lookback = 2): Array<{ level: number; kind: 'SUPPORT' | 'RESISTANCE' }> {
  const pts: Array<{ level: number; kind: 'SUPPORT' | 'RESISTANCE' }> = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      if (candles[j].h >= candles[i].h) isHigh = false;
      if (candles[j].l <= candles[i].l) isLow = false;
    }
    if (isHigh) pts.push({ level: candles[i].h, kind: 'RESISTANCE' });
    if (isLow) pts.push({ level: candles[i].l, kind: 'SUPPORT' });
  }
  return pts;
}

export function computeVerifiedMultiTfSr(
  spot: number,
  spec: FnoSymbolSpec,
  tfCandles: Partial<Record<'5m' | '15m' | '60m' | '1D', Candle[]>>,
  oiWalls?: { callWall: number; putWall: number }
): MultiTfSrReport {
  const safeSpot = spot > 0 ? spot : spec.defaultSpot;
  const tol = Math.max(0.0018, spec.srBufferPct / 100);
  const rawPoints: Array<{ level: number; kind: 'SUPPORT' | 'RESISTANCE'; tf: string }> = [];

  for (const tf of ['5m', '15m', '60m', '1D'] as const) {
    const arr = tfCandles[tf];
    if (!arr || arr.length < 10) continue;
    for (const p of findPivots(arr, tf === '1D' ? 3 : 2)) {
      rawPoints.push({ ...p, tf });
    }
  }
  if (oiWalls?.callWall) {
    rawPoints.push({ level: oiWalls.callWall, kind: 'RESISTANCE', tf: 'OI' });
  }
  if (oiWalls?.putWall) {
    rawPoints.push({ level: oiWalls.putWall, kind: 'SUPPORT', tf: 'OI' });
  }

  // Cluster pivots within tolerance band
  const clusters: Array<{ sum: number; count: number; tfs: Set<string>; resVotes: number; supVotes: number }> = [];
  rawPoints.sort((a, b) => a.level - b.level);
  for (const pt of rawPoints) {
    const match = clusters.find((c) => Math.abs(c.sum / c.count - pt.level) / safeSpot <= tol);
    if (match) {
      match.sum += pt.level;
      match.count += 1;
      match.tfs.add(pt.tf);
      if (pt.kind === 'RESISTANCE') match.resVotes += 1;
      else match.supVotes += 1;
    } else {
      clusters.push({
        sum: pt.level,
        count: 1,
        tfs: new Set([pt.tf]),
        resVotes: pt.kind === 'RESISTANCE' ? 1 : 0,
        supVotes: pt.kind === 'SUPPORT' ? 1 : 0,
      });
    }
  }

  const zones: SupportResistanceZone[] = clusters.map((c) => {
    const level = c.sum / c.count;
    const kind: 'SUPPORT' | 'RESISTANCE' = level <= safeSpot ? 'SUPPORT' : 'RESISTANCE';
    const timeframes = Array.from(c.tfs);
    const strength: 'STRONG' | 'MODERATE' =
      c.count >= 3 || timeframes.length >= 2 || timeframes.includes('1D') || timeframes.includes('OI')
        ? 'STRONG'
        : 'MODERATE';
    const distancePct = ((level - safeSpot) / safeSpot) * 100;
    let proximityWarning: string | null = null;
    if (Math.abs(distancePct) <= spec.srBufferPct * 0.8) {
      proximityWarning =
        kind === 'RESISTANCE'
          ? `Approaching ${strength.toLowerCase()} R wall (${distancePct.toFixed(2)}%) — watch rejection / breakout`
          : `Testing ${strength.toLowerCase()} S wall (${distancePct.toFixed(2)}%) — watch bounce / breakdown`;
    }
    return {
      level: Number(level.toFixed(2)),
      kind,
      strength,
      touches: c.count,
      timeframes,
      distancePct: Number(distancePct.toFixed(2)),
      proximityWarning,
    };
  });

  const supports = zones
    .filter((z) => z.kind === 'SUPPORT')
    .sort((a, b) => b.level - a.level)
    .slice(0, 4);
  const resistances = zones
    .filter((z) => z.kind === 'RESISTANCE')
    .sort((a, b) => a.level - b.level)
    .slice(0, 4);

  const nearestSupport = supports[0] || null;
  const nearestResistance = resistances[0] || null;
  const distToS1Pct = nearestSupport ? Math.abs(nearestSupport.distancePct) : null;
  const distToR1Pct = nearestResistance ? Math.abs(nearestResistance.distancePct) : null;

  let warning: string | null = null;
  if (nearestResistance?.proximityWarning && (!nearestSupport?.proximityWarning || (distToR1Pct ?? 99) <= (distToS1Pct ?? 99))) {
    warning = nearestResistance.proximityWarning;
  } else if (nearestSupport?.proximityWarning) {
    warning = nearestSupport.proximityWarning;
  }

  return {
    spot: safeSpot,
    supports,
    resistances,
    nearestSupport,
    nearestResistance,
    distToS1Pct,
    distToR1Pct,
    warning,
  };
}

// ============================================================ OI Anomaly Detection Engine
export type AnomalySensitivity = 'low' | 'medium' | 'high';

export interface OiAnomalyEvent {
  id: string;
  ts: string;
  symbol: string;
  strike: number;
  optionType: OptionType;
  category: OptionLeg['buildup'];
  oiChange: number;
  oiChangePct: number;
  priceChgPct: number;
  velocityScore: number; // 0-100 spike magnitude
  message: string;
}

export function detectOiAnomalies(
  chain: OptionChainSnapshot,
  sensitivity: AnomalySensitivity
): OiAnomalyEvent[] {
  const thresh = sensitivity === 'high' ? 8 : sensitivity === 'medium' ? 14 : 21;
  const events: OiAnomalyEvent[] = [];
  const now = new Date().toISOString();

  for (const row of chain.rows) {
    for (const leg of [row.ce, row.pe]) {
      const base = Math.max(1, leg.oi - leg.oiChg);
      const oiChgPct = (leg.oiChg / base) * 100;
      if (Math.abs(oiChgPct) >= thresh && Math.abs(leg.oiChg) > 0) {
        const velocityScore = Math.min(99, Math.round(Math.abs(oiChgPct) * 3.1));
        events.push({
          id: `${chain.symbol}_${leg.strike}_${leg.type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          ts: now,
          symbol: chain.symbol,
          strike: leg.strike,
          optionType: leg.type,
          category: leg.buildup,
          oiChange: leg.oiChg,
          oiChangePct: Number(oiChgPct.toFixed(1)),
          priceChgPct: leg.chgPct,
          velocityScore,
          message: `${leg.buildup}: ${chain.symbol} ${leg.strike} ${leg.type} OI ${leg.oiChg >= 0 ? '+' : ''}${formatCompactCount(leg.oiChg)} (${oiChgPct >= 0 ? '+' : ''}${oiChgPct.toFixed(1)}%)`,
        });
      }
    }
  }
  return events.sort((a, b) => b.velocityScore - a.velocityScore).slice(0, 12);
}

// ============================================================ Realistic Indian F&O / MCX Charges
// Delegates to the single canonical dated rate table loaded by /engine/charge-rates.js.
export interface ChargeRateSource {
  label: string;
  effectiveFrom: string;
  url: string;
  note: string;
}

export interface TradeChargeBreakdown {
  brokerage: number;
  stt: number;
  ctt: number;
  sttOrCtt: number;
  exchangeTxn: number;
  sebi: number;
  stampDuty: number;
  gst: number;
  total: number;
  effectiveFrom: string;
  scheduleLabel: string;
  asOfDate: string;
  exchangeCode: string;
  sources: ChargeRateSource[];
}

export interface ChargeOptions {
  tradeDate?: string | number | Date;
  exchange?: 'NSE' | 'BSE' | 'MCX';
  isExercise?: boolean;
  intrinsicValue?: number;
  isAgri?: boolean;
  brokerageFlat?: number;
  deliveryFree?: boolean;
}

interface ChargeRateTableApi {
  AS_OF_DATE: string;
  SOURCES: ChargeRateSource[];
  getSchedule: (tradeDate?: string | number | Date) => { effectiveFrom: string; label: string };
  computeRoundTripCharges: (
    segment: string,
    buyTurnover: number,
    sellTurnover: number,
    isOption: boolean,
    opts?: ChargeOptions
  ) => TradeChargeBreakdown;
}

export function getChargeRateTableMeta(): { asOfDate: string; sources: ChargeRateSource[] } {
  const api = (globalThis as { TD_CHARGE_RATES?: ChargeRateTableApi }).TD_CHARGE_RATES;
  if (!api) {
    throw new Error('TD_CHARGE_RATES is not loaded. Include /engine/charge-rates.js before calling estimateIndianCharges.');
  }
  return { asOfDate: api.AS_OF_DATE, sources: api.SOURCES };
}

export function estimateIndianCharges(
  segment: 'EQUITY' | MarketSegment,
  buyTurnover: number,
  sellTurnover: number,
  isOption = true,
  opts?: ChargeOptions
): TradeChargeBreakdown {
  const api = (globalThis as { TD_CHARGE_RATES?: ChargeRateTableApi }).TD_CHARGE_RATES;
  if (!api) {
    throw new Error('TD_CHARGE_RATES is not loaded. Include /engine/charge-rates.js before calling estimateIndianCharges.');
  }
  return api.computeRoundTripCharges(segment, buyTurnover, sellTurnover, isOption, opts);
}

// ============================================================ Multi-Factor Direction Scorer & Built-In Guardrails
export interface ChecklistItem {
  rule: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

export interface DirectionScoreResult {
  bias: TradeBias;
  score: number; // -5 to +5
  confidence: number; // 0..100
  spotTrend: string;
  move3hPct: number;
  ema9: number | null;
  ema21: number | null;
  rsi14: number | null;
  oiFlowLabel: string;
  pcr: number;
  directionNote: string;
  factors: Array<{ name: string; score: number; detail: string }>;
}

export function scoreMultiFactorDirection(
  chain: OptionChainSnapshot,
  candles15m: Candle[]
): DirectionScoreResult {
  const closes = candles15m.map((c) => c.c);
  const ema9Arr = calcEMA(closes, 9);
  const ema21Arr = calcEMA(closes, 21);
  const rsiArr = calcRSI(closes, 14);
  const lastIdx = closes.length - 1;
  const ema9 = lastIdx >= 0 ? ema9Arr[lastIdx] : null;
  const ema21 = lastIdx >= 0 ? ema21Arr[lastIdx] : null;
  const rsi14 = lastIdx >= 0 ? rsiArr[lastIdx] : null;
  const bars3h = Math.min(12, Math.max(1, closes.length - 1));
  const move3hPct =
    closes.length > 1
      ? ((closes[lastIdx] - closes[lastIdx - bars3h]) / Math.max(closes[lastIdx - bars3h], 1e-6)) * 100
      : chain.dayChgPct;

  const buf = chain.spec.trendBufferPct;
  const factors: Array<{ name: string; score: number; detail: string }> = [];
  let total = 0;

  // 1. Spot day trend (volatility-scaled buffer)
  let s1 = 0;
  if (chain.dayChgPct >= buf) s1 = 1;
  else if (chain.dayChgPct <= -buf) s1 = -1;
  total += s1;
  factors.push({
    name: 'Spot Trend',
    score: s1,
    detail: `${chain.dayChgPct >= 0 ? '+' : ''}${chain.dayChgPct.toFixed(2)}% (buffer ±${buf}%)`,
  });

  // 2. 3h move momentum
  let s2 = 0;
  if (move3hPct >= buf * 0.65) s2 = 1;
  else if (move3hPct <= -buf * 0.65) s2 = -1;
  total += s2;
  factors.push({
    name: '3h Momentum',
    score: s2,
    detail: `${move3hPct >= 0 ? '+' : ''}${move3hPct.toFixed(2)}% over last 3h`,
  });

  // 3. EMA 9/21 trend alignment
  let s3 = 0;
  if (ema9 !== null && ema21 !== null) {
    const gapPct = ((ema9 - ema21) / Math.max(ema21, 1e-6)) * 100;
    if (gapPct > 0.08 && chain.spot >= ema9) s3 = 1;
    else if (gapPct < -0.08 && chain.spot <= ema9) s3 = -1;
    factors.push({
      name: 'EMA 9/21',
      score: s3,
      detail: `EMA9 ${ema9.toFixed(1)} vs EMA21 ${ema21.toFixed(1)} (${gapPct >= 0 ? '+' : ''}${gapPct.toFixed(2)}%)`,
    });
  } else {
    factors.push({ name: 'EMA 9/21', score: 0, detail: 'Insufficient bars' });
  }
  total += s3;

  // 4. Intraday OI flow (PE OI chg - CE OI chg)
  let s4 = 0;
  const oiDelta = chain.netPeMinusCeOiChg;
  const oiThreshold = Math.max(1000, (chain.totalCeOi + chain.totalPeOi) * 0.015);
  if (oiDelta > oiThreshold) s4 = 1;
  else if (oiDelta < -oiThreshold) s4 = -1;
  total += s4;
  const oiFlowLabel = s4 > 0 ? 'Put Writing Dominance' : s4 < 0 ? 'Call Writing Dominance' : 'Balanced OI Flow';
  factors.push({
    name: 'Intraday OI Flow',
    score: s4,
    detail: `Net PE-CE ${oiDelta >= 0 ? '+' : ''}${formatCompactCount(oiDelta)}`,
  });

  // 5. PCR sentiment
  let s5 = 0;
  if (chain.pcr >= 1.12) s5 = 1;
  else if (chain.pcr <= 0.88) s5 = -1;
  total += s5;
  factors.push({
    name: 'PCR',
    score: s5,
    detail: `${chain.pcr.toFixed(2)} (${s5 > 0 ? 'bullish' : s5 < 0 ? 'bearish' : 'neutral'})`,
  });

  const bias: TradeBias = total >= 2 ? 'BULL' : total <= -2 ? 'BEAR' : 'NEUTRAL';
  const confidence = Math.min(94, Math.max(32, 48 + Math.abs(total) * 9));
  const spotTrend = bias === 'BULL' ? 'Bullish Expansion' : bias === 'BEAR' ? 'Bearish Pressure' : 'Sideways / Chop';
  const directionNote = `${bias} (${total >= 0 ? '+' : ''}${total}/5): ${spotTrend} · ${oiFlowLabel} · PCR ${chain.pcr.toFixed(2)}`;

  return {
    bias,
    score: total,
    confidence,
    spotTrend,
    move3hPct: Number(move3hPct.toFixed(2)),
    ema9: ema9 !== null ? Number(ema9.toFixed(2)) : null,
    ema21: ema21 !== null ? Number(ema21.toFixed(2)) : null,
    rsi14: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
    oiFlowLabel,
    pcr: chain.pcr,
    directionNote,
    factors,
  };
}

export function pickSlightItmOption(
  chain: OptionChainSnapshot,
  optionType: OptionType
): OptionLeg | null {
  const targetDelta = chain.expiry.isLowDte ? 0.63 : 0.56;
  const sideLegs = chain.rows
    .map((r) => (optionType === 'CE' ? r.ce : r.pe))
    .filter((leg) => leg.ltp > 0.5);
  // Prefer volume-verified strikes; fall back to OI-screened strikes when a feed omits option volume (e.g. Groww MCX).
  const volFiltered = sideLegs.filter((leg) => leg.volume > 0);
  const candidates = volFiltered.length ? volFiltered : sideLegs.filter((leg) => leg.oi > 0);
  if (!candidates.length) return null;
  return candidates.sort(
    (a, b) => Math.abs(Math.abs(a.delta) - targetDelta) - Math.abs(Math.abs(b.delta) - targetDelta)
  )[0];
}

export interface GuardrailMemory {
  lastStopOutBySide: Record<string, number>; // key: `${sym}_${CE|PE}` -> epoch ms
  strikeLosses: Record<string, { count: number; lockedUntil: number }>; // key: contractSymbol
  lastOppositeFlip: Record<string, { side: OptionType; spot: number; ts: number }>; // key: sym
}

export interface GuardrailEvaluation {
  canEnter: boolean;
  skipAiCall: boolean; // Zero-token deterministic fast-path flag
  recommendedOptionType: OptionType | null;
  suggestedLeg: OptionLeg | null;
  effectiveSlPct: number;
  effectiveTargetPct: number;
  effectiveMaxHoldMin: number;
  checklist: ChecklistItem[];
  guardrailNote: string;
}

export function evaluateEntryGuardrails(params: {
  chain: OptionChainSnapshot;
  direction: DirectionScoreResult;
  sr: MultiTfSrReport;
  session: MarketSessionStatus;
  memory: GuardrailMemory;
  configuredSlPct: number;
  configuredTargetPct: number;
  configuredMaxHoldMin: number;
  minConfidence: number;
  nowMs?: number;
}): GuardrailEvaluation {
  const {
    chain,
    direction,
    sr,
    session,
    memory,
    configuredSlPct,
    configuredTargetPct,
    configuredMaxHoldMin,
    minConfidence,
    nowMs = Date.now(),
  } = params;

  const checklist: ChecklistItem[] = [];
  let hardBlock = false;
  let blockReason = '';

  // Low-DTE adaptive settings
  const effectiveMaxHoldMin = chain.expiry.isLowDte
    ? Math.min(configuredMaxHoldMin, 30)
    : configuredMaxHoldMin;
  const effectiveSlPct =
    configuredSlPct >= 15 && chain.expiry.dte >= 2 ? Math.max(15, configuredSlPct) : configuredSlPct;
  const effectiveTargetPct = Math.max(configuredTargetPct, Number((effectiveSlPct * 1.6).toFixed(1)));

  // 1. Market hours & session phase
  if (!session.isOpen) {
    hardBlock = true;
    blockReason = 'Market closed';
    checklist.push({ rule: 'IST Session', status: 'FAIL', detail: session.detail });
  } else if (session.isOpeningChop) {
    hardBlock = true;
    blockReason = 'Opening chop window';
    checklist.push({ rule: 'Opening Chop Window', status: 'FAIL', detail: session.detail });
  } else if (session.isLateEntryCutoff) {
    hardBlock = true;
    blockReason = 'Late-entry cutoff (final 25m)';
    checklist.push({ rule: 'Late-Entry Cutoff', status: 'FAIL', detail: session.detail });
  } else {
    checklist.push({ rule: 'IST Session', status: 'PASS', detail: `${session.label} · ${session.minutesToClose}m left` });
  }

  // 2. Direction & confidence
  const optionType: OptionType | null =
    direction.bias === 'BULL' ? 'CE' : direction.bias === 'BEAR' ? 'PE' : null;
  if (!optionType) {
    hardBlock = true;
    blockReason = blockReason || 'Neutral / sideways chop';
    checklist.push({ rule: 'Multi-Factor Direction', status: 'FAIL', detail: direction.directionNote });
  } else if (direction.confidence < minConfidence) {
    hardBlock = true;
    blockReason = blockReason || `Confidence ${direction.confidence}% < min ${minConfidence}%`;
    checklist.push({
      rule: 'Confidence Gate',
      status: 'WARN',
      detail: `${direction.confidence}% below threshold (${minConfidence}%)`,
    });
  } else {
    checklist.push({
      rule: 'Multi-Factor Direction',
      status: 'PASS',
      detail: `${direction.bias} · ${direction.confidence}% conf`,
    });
  }

  // 3. RSI overbought / oversold filter
  if (direction.rsi14 !== null && optionType) {
    if (optionType === 'CE' && direction.rsi14 >= 72) {
      hardBlock = true;
      blockReason = blockReason || `RSI overbought (${direction.rsi14})`;
      checklist.push({ rule: 'RSI Exhaustion Gate', status: 'FAIL', detail: `RSI ${direction.rsi14} ≥ 72 blocks CE entry` });
    } else if (optionType === 'PE' && direction.rsi14 <= 28) {
      hardBlock = true;
      blockReason = blockReason || `RSI oversold (${direction.rsi14})`;
      checklist.push({ rule: 'RSI Exhaustion Gate', status: 'FAIL', detail: `RSI ${direction.rsi14} ≤ 28 blocks PE entry` });
    } else {
      checklist.push({ rule: 'RSI Exhaustion Gate', status: 'PASS', detail: `RSI ${direction.rsi14} inside 28–72 band` });
    }
  }

  // 4. Slight-ITM strike pick (~0.56 normal, ~0.63 low-DTE)
  const suggestedLeg = optionType ? pickSlightItmOption(chain, optionType) : null;
  if (suggestedLeg) {
    const volNote = suggestedLeg.volume > 0 ? '' : ' · OI-screened (feed omits volume)';
    checklist.push({
      rule: 'Slight-ITM Selection',
      status: chain.expiry.isLowDte || suggestedLeg.volume <= 0 ? 'WARN' : 'PASS',
      detail: `${suggestedLeg.strike} ${suggestedLeg.type} (Δ ${suggestedLeg.delta.toFixed(2)}, target ~${chain.expiry.isLowDte ? '0.63' : '0.56'}${volNote})`,
    });
  } else if (optionType) {
    hardBlock = true;
    blockReason = blockReason || `No liquid ${optionType} contract found (LTP > ₹0.50 with volume/OI)`;
    checklist.push({
      rule: 'Slight-ITM Selection',
      status: 'FAIL',
      detail: `No active ${optionType} strike with LTP > ₹0.50 and volume or OI`,
    });
  }

  // 5. 90m Same-Side Cooldown & 8h Strike Lock
  if (optionType) {
    const sideKey = `${chain.symbol}_${optionType}`;
    const lastStop = memory.lastStopOutBySide[sideKey] || 0;
    const minsSinceStop = (nowMs - lastStop) / 60_000;
    if (lastStop > 0 && minsSinceStop < 90) {
      hardBlock = true;
      blockReason = blockReason || `90m same-side cooldown (${Math.ceil(90 - minsSinceStop)}m left)`;
      checklist.push({
        rule: '90m Same-Side Cooldown',
        status: 'FAIL',
        detail: `${optionType} stopped out ${Math.floor(minsSinceStop)}m ago`,
      });
    } else {
      checklist.push({ rule: '90m Same-Side Cooldown', status: 'PASS', detail: 'Clear' });
    }

    if (suggestedLeg) {
      const lock = memory.strikeLosses[suggestedLeg.contractSymbol];
      if (lock && lock.lockedUntil > nowMs) {
        const hrsLeft = ((lock.lockedUntil - nowMs) / 3_600_000).toFixed(1);
        hardBlock = true;
        blockReason = blockReason || `8h strike lock (${hrsLeft}h left)`;
        checklist.push({
          rule: '8h Strike Lock',
          status: 'FAIL',
          detail: `${suggestedLeg.contractSymbol} locked after ${lock.count} losses`,
        });
      }
    }

    // 6. 35m Cross-Direction Chop Cooldown
    const lastFlip = memory.lastOppositeFlip[chain.symbol];
    if (lastFlip && lastFlip.side !== optionType) {
      const minsFlip = (nowMs - lastFlip.ts) / 60_000;
      const moveFromFlip = Math.abs(((chain.spot - lastFlip.spot) / Math.max(lastFlip.spot, 1)) * 100);
      if (minsFlip < 35 && moveFromFlip < chain.spec.chopBreakawayPct) {
        hardBlock = true;
        blockReason = blockReason || `35m chop flip cooldown (need ≥${chain.spec.chopBreakawayPct}% breakaway)`;
        checklist.push({
          rule: '35m Cross-Direction Chop',
          status: 'FAIL',
          detail: `Spot moved ${moveFromFlip.toFixed(2)}% vs required ≥${chain.spec.chopBreakawayPct}%`,
        });
      } else {
        checklist.push({
          rule: '35m Cross-Direction Chop',
          status: 'PASS',
          detail: `Move ${moveFromFlip.toFixed(2)}% / ≥${chain.spec.chopBreakawayPct}%`,
        });
      }
    }
  }

  // 7. OI-Flow & Strike Writer-Wall Gate
  if (optionType === 'PE') {
    const netPutWrite = chain.netPeMinusCeOiChg > (chain.totalCeOi + chain.totalPeOi) * 0.025;
    const hitPutWall = suggestedLeg ? chain.freshPutWriteStrikes.includes(suggestedLeg.strike) : false;
    if (netPutWrite || hitPutWall) {
      hardBlock = true;
      blockReason = blockReason || 'OI Writer-Wall Gate (heavy Put writing)';
      checklist.push({
        rule: 'OI Writer-Wall Gate',
        status: 'FAIL',
        detail: hitPutWall ? `Fresh Put writing wall at ${suggestedLeg?.strike}` : 'Net intraday Put writing dominates',
      });
    } else {
      checklist.push({ rule: 'OI Writer-Wall Gate', status: 'PASS', detail: 'No Put-writer wall blocking PE' });
    }
  } else if (optionType === 'CE') {
    const netCallWrite = chain.netPeMinusCeOiChg < -(chain.totalCeOi + chain.totalPeOi) * 0.025;
    const hitCallWall = suggestedLeg ? chain.freshCallWriteStrikes.includes(suggestedLeg.strike) : false;
    if (netCallWrite || hitCallWall) {
      hardBlock = true;
      blockReason = blockReason || 'OI Writer-Wall Gate (heavy Call writing)';
      checklist.push({
        rule: 'OI Writer-Wall Gate',
        status: 'FAIL',
        detail: hitCallWall ? `Fresh Call writing wall at ${suggestedLeg?.strike}` : 'Net intraday Call writing dominates',
      });
    } else {
      checklist.push({ rule: 'OI Writer-Wall Gate', status: 'PASS', detail: 'No Call-writer wall blocking CE' });
    }
  }

  // 8. S&R wall trap buffer check
  if (optionType === 'CE' && sr.distToR1Pct !== null && sr.distToR1Pct < chain.spec.srBufferPct * 0.65) {
    hardBlock = true;
    blockReason = blockReason || `Too close to R1 wall (${sr.distToR1Pct.toFixed(2)}%)`;
    checklist.push({ rule: 'S&R Wall Buffer', status: 'FAIL', detail: `R1 only ${sr.distToR1Pct.toFixed(2)}% above spot` });
  } else if (optionType === 'PE' && sr.distToS1Pct !== null && sr.distToS1Pct < chain.spec.srBufferPct * 0.65) {
    hardBlock = true;
    blockReason = blockReason || `Too close to S1 wall (${sr.distToS1Pct.toFixed(2)}%)`;
    checklist.push({ rule: 'S&R Wall Buffer', status: 'FAIL', detail: `S1 only ${sr.distToS1Pct.toFixed(2)}% below spot` });
  } else {
    checklist.push({ rule: 'S&R Wall Buffer', status: 'PASS', detail: `Clear (buffer ${chain.spec.srBufferPct}%)` });
  }

  // Low-DTE regime note
  if (chain.expiry.isLowDte) {
    checklist.push({
      rule: 'Low-DTE Gamma Mode',
      status: 'WARN',
      detail: `${chain.expiry.dte} DTE — max hold tightened to ${effectiveMaxHoldMin}m, Δ~0.63 ITM`,
    });
  }

  return {
    canEnter: !hardBlock && Boolean(suggestedLeg),
    skipAiCall: hardBlock, // Zero-token fast-path!
    recommendedOptionType: optionType,
    suggestedLeg,
    effectiveSlPct,
    effectiveTargetPct,
    effectiveMaxHoldMin,
    checklist,
    guardrailNote: hardBlock || !suggestedLeg
      ? `WAIT (zero-token fast-path): ${blockReason || 'No liquid option contract found'}`
      : `CLEAR: ${suggestedLeg.contractSymbol} · SL ${effectiveSlPct}% · Target ${effectiveTargetPct}% · Hold ≤${effectiveMaxHoldMin}m`,
  };
}

// ============================================================ Automated Loss Diagnosis Engine
export interface LossDiagnosis {
  category:
    | 'Theta / Time Decay'
    | 'S&R Wall Trap'
    | 'Direction / Spot Reversal'
    | 'Gamma / Expiry Chop'
    | 'Early Stop / Volatility Noise'
    | 'Risk EOD Exit';
  summary: string;
  spotDeltaText: string;
  holdMinutes: number;
  reportText: string;
}

export type AlgoDecision =
  | 'ENTER_BUY_CE'
  | 'ENTER_BUY_PE'
  | 'EXIT_POSITION'
  | 'HOLD_POSITION'
  | 'WAIT';

export type AlgoExitTrigger =
  | 'Stop-Loss Hit'
  | 'Target Hit'
  | 'Algo Time-Stop'
  | 'EOD Square-Off'
  | 'Algo AI Exit'
  | 'Manual'
  | 'Square Off All';

export interface AlgoRecentLossSnapshot {
  symbol: string;
  tsym: string;
  optt: 'CE' | 'PE';
  exitAt: string;
  netPnlRs: number;
  exitSpot: number;
}

export interface AlgoCycleDetails {
  sessionPhase?: string;
  sessionLabel?: string;
  sessionDetail?: string;
  istTime?: string;
  segmentKey?: string;
  dayPct?: number;
  bias?: 'BULL' | 'BEAR' | 'NEUTRAL';
  score?: number;
  scoreFactors?: string[];
  engineConfidencePct?: number;
  aiConfidencePct?: number | null;
  trend?: 'Bullish' | 'Bearish' | 'Sideways';
  isStrongTrend?: boolean;
  move3hPct?: number;
  ema9?: number | null;
  ema21?: number | null;
  emaGapPct?: number | null;
  rsi14?: number | null;
  candle15mCount?: number;
  netPutCallOiChg?: number;
  totalCeOi?: number;
  totalPeOi?: number;
  maxPain?: number;
  s1?: number | null;
  s1DistPct?: number | null;
  r1?: number | null;
  r1DistPct?: number | null;
  candidateContract?: string | null;
  candidateStrike?: number | null;
  candidateType?: 'CE' | 'PE' | null;
  candidateDelta?: number | null;
  candidateLtp?: number | null;
  candidateOi?: number | null;
  candidateVolume?: number | null;
  isLowDte?: boolean;
  effectiveSlCap?: number;
  effectiveMaxHoldMin?: number;
  minConfidencePct?: number;
  targetPct?: number;
  sourceLabel?: string;
  synthetic?: boolean;
  isProxyCandles?: boolean;
  marketSummary?: string;
  thresholds?: AlgoSegmentThresholds;
  logicSummary?: string[];
}

export interface AlgoCycleLog {
  id: string;
  time: string;
  symbol: string;
  spot: number;
  pcr: number;
  expiry: string;
  dte: number;
  decision: AlgoDecision;
  confidence: number;
  guardrailReason: string;
  model: string;
  tokenFree: boolean;
  directionNote?: string;
  checklist?: ChecklistItem[];
  details?: AlgoCycleDetails;
}

export function diagnoseLosingTrade(trade: {
  symbol: string;
  contractSymbol?: string;
  side: string;
  optionType?: OptionType;
  entryPrice: number;
  exitPrice: number;
  entrySpot?: number;
  exitSpot?: number;
  pnl: number;
  pnlPct: number;
  openedAt: string;
  closedAt: string;
  reason: string;
  dteAtEntry?: number;
  entryNearestSupportDistPct?: number | null;
  entryNearestResistanceDistPct?: number | null;
  entryIv?: number | null;
  exitIv?: number | null;
  entryDelta?: number | null;
  entryTrend?: string | null;
}): LossDiagnosis {
  const holdMinutes = Math.max(
    1,
    Math.round((new Date(trade.closedAt).getTime() - new Date(trade.openedAt).getTime()) / 60_000)
  );
  const spotDiff =
    trade.entrySpot && trade.exitSpot ? trade.exitSpot - trade.entrySpot : null;
  const spotDiffPct =
    spotDiff !== null && trade.entrySpot ? (spotDiff / trade.entrySpot) * 100 : null;
  const spotDeltaText =
    trade.entrySpot && trade.exitSpot
      ? `${trade.entrySpot.toFixed(1)} → ${trade.exitSpot.toFixed(1)} (${spotDiffPct !== null && spotDiffPct >= 0 ? '+' : ''}${spotDiffPct?.toFixed(2)}%)`
      : 'Not captured';

  const thresh = getAlgoSegmentThresholds(trade.symbol);
  const wallDistAtEntry =
    trade.optionType === 'CE'
      ? trade.entryNearestResistanceDistPct
      : trade.optionType === 'PE'
        ? trade.entryNearestSupportDistPct
        : null;
  const enteredNearWall =
    typeof wallDistAtEntry === 'number' &&
    Number.isFinite(wallDistAtEntry) &&
    Math.abs(wallDistAtEntry) <= thresh.minSrBufferPct;

  const rLow = trade.reason.toLowerCase();
  let category: LossDiagnosis['category'] = 'Direction / Spot Reversal';
  let summary = 'Underlying moved against the trade thesis and triggered capital protection.';

  if (rLow.includes('eod')) {
    category = 'Risk EOD Exit';
    summary = 'Forced square-off inside the final 15-minute EOD window to prevent overnight gap/theta risk.';
  } else if (enteredNearWall) {
    // Override #8: assign "S&R Wall Trap" ONLY if the wall distance stored at entry was within minSrBufferPct
    category = 'S&R Wall Trap';
    summary = `Entry was only ${Math.abs(wallDistAtEntry as number).toFixed(2)}% from nearest ${trade.optionType === 'CE' ? 'resistance' : 'support'} wall (≤ ${thresh.minSrBufferPct}% min buffer).`;
  } else if ((trade.dteAtEntry !== undefined && trade.dteAtEntry <= 1.5) && holdMinutes <= 35) {
    category = 'Gamma / Expiry Chop';
    summary = 'Low-DTE gamma amplified premium swings near expiry. Consider enabling <2 DTE auto-roll.';
  } else if (rLow.includes('time-stop') || (holdMinutes >= 45 && spotDiffPct !== null && Math.abs(spotDiffPct) < 0.25)) {
    category = 'Theta / Time Decay';
    summary = 'Spot stayed range-bound while option time value decayed, eroding premium despite small spot move.';
  } else if (holdMinutes <= 12) {
    category = 'Early Stop / Volatility Noise';
    summary = 'Stopped out quickly inside initial noise band — widen volatility-scaled SL buffer or wait for candle close.';
  }

  const label = trade.contractSymbol || trade.symbol;
  const ivNote =
    trade.entryIv != null || trade.exitIv != null
      ? `IV Entry → Exit: ${trade.entryIv != null ? `${trade.entryIv.toFixed(1)}%` : '–'} → ${trade.exitIv != null ? `${trade.exitIv.toFixed(1)}%` : '–'}`
      : null;
  const wallNote =
    typeof wallDistAtEntry === 'number' && Number.isFinite(wallDistAtEntry)
      ? `Entry Wall Dist: ${Math.abs(wallDistAtEntry).toFixed(2)}% (limit ${thresh.minSrBufferPct}%)`
      : null;

  const reportText = [
    `TradeDesk Loss Diagnosis Report`,
    `Instrument: ${label} (${trade.side})`,
    `Category: ${category}`,
    `P&L: ${formatCompactINR(trade.pnl, true)} (${trade.pnlPct.toFixed(2)}%)`,
    `Premium: ${formatOptPx(trade.entryPrice)} → ${formatOptPx(trade.exitPrice)}`,
    `Spot Entry → Exit: ${spotDeltaText}`,
    ...(ivNote ? [ivNote] : []),
    ...(wallNote ? [wallNote] : []),
    ...(trade.entryDelta != null ? [`Entry Delta: ${trade.entryDelta.toFixed(3)}`] : []),
    ...(trade.entryTrend ? [`Entry Trend: ${trade.entryTrend}`] : []),
    `Hold Duration: ${holdMinutes}m`,
    `Exit Reason: ${trade.reason}`,
    `Diagnosis: ${summary}`,
  ].join('\n');

  return { category, summary, spotDeltaText, holdMinutes, reportText };
}
