export interface TDQuote {
  c: number;
  prev: number;
  chg: number;
  pct: number;
  o: number;
  h: number;
  l: number;
  v: number;
  t: number;
  bars: number;
  live?: boolean;
  source?: string;
}

export interface TDSymbolInfo {
  n: string;
  y?: string;
  k: string;
  i?: string;
  g?: string[];
  lot?: number;
  f?: Record<string, unknown>;
}

export interface TDSearchResult {
  id: string;
  s: TDSymbolInfo;
  score: number;
}

export interface TDLiveMeta {
  source: string;
  updatedAt: string | null;
  count: number;
}

export interface TDStatusInfo {
  asof: string;
  liveMeta: TDLiveMeta;
  fxLive: boolean;
}

export interface TDSignalTarget {
  name: string;
  price: number;
  rr: number;
  note?: string;
}

export interface TDSignalResult {
  action: string;
  confidence: number;
  confLabel?: string;
  bias?: string;
  dir: number;
  price: number;
  entry: number;
  stop: number;
  riskPerShare: number;
  targets: TDSignalTarget[];
  t1?: number;
  t2?: number;
  rr?: number;
  reasons?: string[];
  against?: string[];
  horizon?: string;
  pattern?: TDPattern | null;
  sizing?: {
    capital: number;
    riskPct: number;
    riskAmt: number;
    qty: number;
    lot?: number;
    lots?: number;
    notional: number;
  };
}

export interface TDPattern {
  type: string;
  dir: number;
  status: string;
  confidence: number;
  breakout?: number;
  invalidation?: number;
  target?: number;
  notes?: string[];
}

export interface TDSeries {
  n: number;
  t: ArrayLike<number>;
  o: ArrayLike<number>;
  h: ArrayLike<number>;
  l: ArrayLike<number>;
  c: ArrayLike<number>;
  v?: ArrayLike<number>;
}

export interface TDGlobal {
  data: {
    S: {
      meta: { asof?: string; built?: string; universe?: string };
      s: Record<string, TDSymbolInfo>;
    } | null;
    liveMeta: TDLiveMeta;
    setData: (dataObj: unknown) => void;
    applyLiveQuotes: (
      ticks: Record<string, unknown>,
      source?: string,
      updatedAt?: string,
      asofDate?: string
    ) => number;
    clearLiveQuotes: () => void;
    quote: (id: string) => TDQuote | null;
    info: (id: string) => TDSymbolInfo | null;
    name: (id: string) => string;
    asof: () => string;
    stocks: () => string[];
    markets: () => string[];
    series: (id: string, tf?: string) => TDSeries | null;
    search: (q: string, limit?: number) => TDSearchResult[];
  };
  ind: {
    all: (s: TDSeries) => {
      sma20: Array<number | null>;
      sma50: Array<number | null>;
      rsi: Array<number | null>;
      atr: Array<number | null>;
      st: { dir: Array<number>; line: Array<number> };
      macd: { hist: Array<number | null> };
    };
  };
  patterns: {
    scan: (s: TDSeries, end?: number, opt?: unknown) => TDPattern[];
  };
  signals: {
    evaluate: (id: string, tf?: string) => TDSignalResult | null;
  };
  app: {
    order: string[];
    titles: Record<string, string>;
    currentPage: string;
    currentArg: string | null;
    state: {
      settings: { capital: number; riskPct: number; product: string };
      watch: string[];
      holdings: Array<{ id?: string; symbol?: string }>;
      alerts: unknown[];
      journal: unknown[];
    };
    universe: (key: string) => string[];
    isFno: (id: string) => boolean;
    go: (page: string, arg?: string | null) => void;
    route: () => void;
    softRefresh: () => boolean;
    setStatus: () => void;
    bootInto: (opts: {
      viewEl: HTMLElement;
      scrollEl?: HTMLElement | null;
      data?: unknown;
      onRoute?: (page: string, arg: string | null) => void;
      onStatus?: (info: TDStatusInfo) => void;
    }) => void;
    checkAlerts: (silent?: boolean) => unknown[];
    save: () => void;
  };
  ui?: {
    setAllSections: (collapsed: boolean) => void;
    setSectionOpen: (id: string, open: boolean) => void;
  };
  util: {
    px: (v: number) => string;
    pct: (v: number) => string;
    inr?: (v: number, dec?: boolean) => string;
    csv?: (name: string, rows: Array<Record<string, unknown>>) => void;
    toast: (msg: string, kind?: string) => void;
  };
}

declare global {
  interface Window {
    TD?: TDGlobal;
    fflate?: {
      gunzipSync: (data: Uint8Array) => Uint8Array;
    };
  }
}

export {};
