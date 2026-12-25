import type { MarketRulesStore, ReliedOnRuleNotice } from './rulesResolver';

export type GoldenGooseRange = '1y' | '2y' | '5y' | '10y';

export type GoldenGooseDataMode = 'vault_real' | 'simulated_bs';

export interface DriveParquetRef {
  fileId: string;
  fileName: string;
  drivePath: string;
  mimeType: string;
  sizeBytes?: number | null;
  modifiedTime?: string | null;
  savedAt: string;
}

export interface GoldenGooseConfig {
  schemaVersion: number;
  updatedAt: string | null;
  driveParquet: DriveParquetRef | null;
  localVaultPath: string;
  defaults: {
    symbol: string;
    vixSymbol: string;
    range: GoldenGooseRange;
    lotSize: number;
    lots: number;
    premiumMin: number;
    premiumMax: number;
    hedgeOtmPct: number;
    rollDayOfMonth: number;
    brokeragePerLegRs: number;
    slippagePtsPerLeg: number;
    useBlackoutDates: boolean;
    customBlackoutDates: string[];
  };
}

export interface DailySpotBar {
  date: string; // YYYY-MM-DD (IST)
  open: number;
  high: number;
  low: number;
  close: number;
  vix: number | null;
}

export interface VaultOptionBar {
  date: string; // YYYY-MM-DD
  symbol: string; // e.g. NIFTY
  expiry: string; // YYYY-MM-DD
  strike: number;
  optionType: 'CE' | 'PE';
  close: number; // EOD / 3:15 PM close premium
  settle?: number | null;
  oi?: number | null;
}

export interface GoldenGooseParams {
  lotSize: number; // default 65
  lots: number; // default 1 (locked for full backtest)
  premiumMin: number; // default 200
  premiumMax: number; // default 400
  hedgeOtmPct: number; // default 2 (%)
  rollDayOfMonth: number; // default 18
  brokeragePerLegRs: number; // default 20
  slippagePtsPerLeg: number; // default 1
  sttSellPct: number; // default 0.1 (% of sell option premium, per current NSE rule)
  otherChargesPct: number; // default 0.05 (exchange + SEBI + GST + stamp approx %)
  riskFreeRate: number; // default 0.065 (for opt-in Black-Scholes fallback)
  defaultVixPct: number; // fallback VIX if Yahoo VIX bar is null on a date (default 14)
  useBlackoutDates: boolean;
  blackoutDates: string[]; // YYYY-MM-DD
  dataMode: GoldenGooseDataMode;
  symbol?: string;
  rules?: MarketRulesStore | null;
  strictCompleteness?: boolean;
}

export interface GoldenGooseTrade {
  id: number;
  regime: 'SELL_PE' | 'SELL_CE';
  optionType: 'PE' | 'CE';
  entryDate: string;
  exitDate: string;
  holdDays: number;
  entrySpot: number;
  exitSpot: number;
  entryBb21: number;
  exitBb21: number;
  shortExpiry: string;
  shortStrike: number;
  shortEntryPrem: number;
  shortExitPrem: number;
  hedgeInitialExpiry: string;
  hedgeFinalExpiry: string;
  hedgeStrike: number;
  hedgeEntryPrem: number;
  hedgeExitPrem: number;
  rolloverCount: number;
  rolloverDates: string[];
  rolloverHedgeNetPts: number;
  grossPts: number;
  netPts: number;
  grossPnlRs: number;
  costsRs: number;
  netPnlRs: number;
  lotSize: number;
  lots: number;
  qty: number;
  exitReason: 'BB21 Flip' | 'End of Data';
  dataSource: 'Real Vault' | 'Simulated (Black-Scholes)';
  missingVaultDays: number;
}

export interface GoldenGooseEquityPoint {
  date: string;
  spot: number;
  bb21: number | null;
  vix: number | null;
  regime: 'SELL_PE' | 'SELL_CE' | 'FLAT';
  equityRs: number;
  drawdownRs: number;
  event?: 'ENTRY_PE' | 'ENTRY_CE' | 'FLIP_TO_PE' | 'FLIP_TO_CE' | 'ROLL' | 'BLACKOUT' | null;
}

export interface PeriodPnlBar {
  period: string; // e.g. 2025-Q1 or 2025
  pnlRs: number;
  trades: number;
  wins: number;
}

export interface GoldenGooseKpis {
  totalTrades: number;
  winningTrades: number;
  winRatePct: number;
  netPoints: number;
  netPnlRs: number;
  totalCostsRs: number;
  maxDrawdownRs: number;
  avgHoldDays: number;
  totalRollovers: number;
  blockedEntries: number;
  missingVaultLookups: number;
}

export interface GoldenGooseResult {
  trades: GoldenGooseTrade[];
  equityCurve: GoldenGooseEquityPoint[];
  quarterlyPnl: PeriodPnlBar[];
  yearlyPnl: PeriodPnlBar[];
  kpis: GoldenGooseKpis;
  dataSourceLabel: string;
  dataMode: GoldenGooseDataMode;
  warnings: string[];
  rulesVersion?: string;
  refused?: boolean;
  reliedOnRules?: {
    unverified: ReliedOnRuleNotice[];
    estimatedExpiries: Array<{ expiry: string; reason: string; holidayShifted: boolean }>;
  };
  completeness?: {
    startDate: string | null;
    complete: boolean;
    incomplete: Array<{ ruleType: string; earliestCompleteDate: string | null; verified: boolean; note: string }>;
  };
}

export type HfSourceId =
  | 'pavan2pk_daily'
  | 'rissin_daily'
  | 'trademarkk_1m'
  | 'optiondatashop_1m';

export type HfIndependenceGroup =
  | 'nse_bhavcopy_mirror'
  | 'independent_trademarkk'
  | 'independent_optiondatashop';

export type VerificationOverallStatus =
  | 'verified_independent'
  | 'mirror_match_only'
  | 'divergence_detected'
  | 'insufficient_overlap'
  | 'single_source';

export interface PriceDiffSample {
  date: string;
  symbol: string;
  expiry: string;
  strike: number;
  optionType: 'CE' | 'PE';
  primaryClose: number;
  secondaryClose: number;
  absDiff: number;
  pctDiff: number;
}

export interface SourceComparisonResult {
  secondaryId: HfSourceId;
  secondaryLabel: string;
  secondaryRepo: string;
  independence: 'mirror' | 'independent';
  secondaryBars: number;
  overlapCount: number;
  withinToleranceCount: number;
  matchPct: number;
  exactMatchPct: number;
  medianAbsDiff: number | null;
  medianPctDiff: number | null;
  maxAbsDiff: number | null;
  status: 'verified_independent' | 'mirror_exact' | 'mirror_mismatch' | 'divergence_detected' | 'insufficient_overlap';
  note: string;
  sampleDiffs: PriceDiffSample[];
}

export interface SourceLoadSummary {
  id: HfSourceId;
  label: string;
  repoId: string;
  license: string;
  granularity: string;
  independenceGroup: HfIndependenceGroup;
  ok: boolean;
  error?: string;
  filesLoaded: string[];
  rawRows: number;
  dailyBars: number;
  dateRange: [string, string] | null;
  hasOi: boolean;
  elapsedMs: number;
}

export interface VaultVerificationReport {
  checkedAt: string;
  primaryId: HfSourceId;
  primaryLabel: string;
  primaryBars: number;
  absToleranceRs: number;
  pctTolerancePct: number;
  overallStatus: VerificationOverallStatus;
  summaryNote: string;
  sources: SourceLoadSummary[];
  comparisons: SourceComparisonResult[];
}

