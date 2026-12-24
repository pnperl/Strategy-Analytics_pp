import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AlgoCycleLog,
  type AlgoExitTrigger,
  type ChecklistItem,
  type FnoSymbolSpec,
  type GuardrailMemory,
  type MarketSegment,
  type OptionType,
  QUOTE_MAX_AGE_MS,
  estimateIndianCharges,
  getFnoSpec,
  getIstParts,
  getMarketSession,
  isQuoteFresh,
} from '../lib/fnoCore';
import {
  type SoundPreset,
  type SoundSettings,
  loadSoundSettings,
  saveSoundSettings,
  triggerAlert,
} from '../lib/soundAlerts';
import { authFetch } from '../lib/authClient';
import {
  getMarketRulesState,
  subscribeMarketRules,
  type MarketRulesLoadStatus,
  type RulesFreshnessResult,
} from '../lib/marketRulesClient';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import {
  buildAccountSyncHash,
  buildPositionBracketHash,
  createCloudTrade,
  deleteCloudPosition,
  deleteCloudTrade,
  ensureCloudUserDoc,
  loadCloudPaperExists,
  sanitizeFirestoreId,
  seedCloudFromLocal,
  subscribeCloudPaperState,
  syncAccountSummaryToCloud,
  upsertCloudPosition,
} from '../lib/paperCloudSync';
import {
  DEFAULT_SLIPPAGE_PCT_PER_SIDE,
  backupLocalPaperState,
  clampSlippagePct,
  computeSlippageFillPrice,
  mergeById,
} from '../lib/paperSyncHelpers';
import { adjustOpenPaperPositionForCorporateAction } from '../lib/corporateActions';

export interface CloudSyncState {
  status: 'disconnected' | 'connecting' | 'synced' | 'error';
  uid: string | null;
  email: string | null;
  displayName: string | null;
  lastSyncedAt: string | null;
  error: string | null;
}

export type PaperOrderSide = 'BUY' | 'SELL';
export type PaperOrderType = 'MARKET' | 'LIMIT';

export interface UnifiedPaperPosition {
  id: string;
  symbol: string; // underlying or equity symbol
  contractSymbol?: string; // e.g. "NIFTY 24DEC 24500 CE"
  side: PaperOrderSide;
  qty: number;
  lots?: number;
  lotSize?: number;
  isOption?: boolean;
  optionType?: OptionType;
  strike?: number;
  expiryIso?: string;
  dteAtEntry?: number;
  entryPrice: number;
  entrySpot?: number;
  sl: number | null;
  target: number | null;
  openedAt: string;
  strategy: string;
  note?: string;
  appliedCorpActionIds?: string[];
  dividendCredit?: number;
  maxHoldMin?: number;
  segment: 'EQUITY' | MarketSegment;
  directionNote?: string;
  entryLogic?: string;
  checklist?: ChecklistItem[];
  // Entry snapshot metadata per spec
  entryDelta?: number | null;
  entryIv?: number | null;
  entryBid?: number | null;
  entryAsk?: number | null;
  entryTrend?: string | null;
  entryNearestSupport?: number | null;
  entryNearestSupportDistPct?: number | null;
  entryNearestResistance?: number | null;
  entryNearestResistanceDistPct?: number | null;
  rawEntryPrice?: number | null;
  entrySlippagePct?: number | null;
  entrySlippageAmt?: number | null;
}

export interface PendingPaperOrder {
  id: string;
  symbol: string;
  contractSymbol?: string;
  side: PaperOrderSide;
  qty: number;
  lots?: number;
  lotSize?: number;
  isOption?: boolean;
  optionType?: OptionType;
  strike?: number;
  expiryIso?: string;
  limitPrice: number;
  sl: number | null;
  target: number | null;
  createdAt: string;
  segment: 'EQUITY' | MarketSegment;
  note?: string;
}

export interface UnifiedPaperTrade {
  id: string;
  positionId?: string;
  symbol: string;
  contractSymbol?: string;
  side: PaperOrderSide;
  qty: number;
  lots?: number;
  isOption?: boolean;
  optionType?: OptionType;
  strike?: number;
  entryPrice: number;
  exitPrice: number;
  entrySpot?: number;
  exitSpot?: number;
  sl?: number | null;
  target?: number | null;
  grossPnl: number;
  charges: number;
  pnl: number; // net P&L after charges
  pnlPct: number;
  openedAt: string;
  closedAt: string;
  strategy: string;
  reason: string;
  exitTrigger?: AlgoExitTrigger | string;
  segment: 'EQUITY' | MarketSegment;
  dteAtEntry?: number;
  directionNote?: string;
  entryLogic?: string;
  exitLogic?: string;
  guardrailNote?: string;
  checklist?: ChecklistItem[];
  // Spec entry/exit analytics
  entryDelta?: number | null;
  entryIv?: number | null;
  entryBid?: number | null;
  entryAsk?: number | null;
  entryTrend?: string | null;
  entryNearestSupport?: number | null;
  entryNearestSupportDistPct?: number | null;
  entryNearestResistance?: number | null;
  entryNearestResistanceDistPct?: number | null;
  exitIv?: number | null;
  rawEntryPrice?: number | null;
  entrySlippagePct?: number | null;
  entrySlippageAmt?: number | null;
  rawExitPrice?: number | null;
  exitSlippagePct?: number | null;
  exitSlippageAmt?: number | null;
}

export interface PaperLogEntry {
  id: string;
  ts: string;
  level: 'info' | 'exec' | 'exit' | 'skip' | 'warn';
  message: string;
}

export interface ScanCycleAuditEntry {
  id: string;
  ts: string;
  symbol: string;
  spot: number;
  pcr: number;
  expiry: string;
  dte: number;
  directionNote: string;
  action: 'ENTER' | 'SKIP' | 'EXIT' | 'WAIT' | 'PAUSED';
  entryLogic?: string;
  exitLogic?: string;
  guardrailNote: string;
  checklist: ChecklistItem[];
  aiModel?: string;
}

export interface PaperOrderDraft {
  symbol: string;
  contractSymbol?: string;
  side: PaperOrderSide;
  qty?: number;
  lots?: number;
  lotSize?: number;
  isOption?: boolean;
  optionType?: OptionType;
  strike?: number;
  expiryIso?: string;
  dte?: number;
  price: number;
  sl?: number | null;
  target?: number | null;
  note?: string;
  segment?: 'EQUITY' | MarketSegment;
}

export interface AlgoFnoConfig {
  algoSchemaVersion: 2;
  mode: 'fno_ai' | 'equity';
  enabled: boolean;
  intervalMinutes: number; // 1..240, presets [5,15,30,45,60]
  symbols: string[]; // unique list of NSE/BSE/MCX
  lotsPerTrade: number; // 1..25
  maxOpenPositions: number; // 1..6
  minConfidencePct: number; // 50..90
  maxSlPct: number; // 6..25
  targetPct: number; // 12..60
  maxHoldMinutes: number; // 15..360
  allowAutoEntry: boolean;
  allowAutoExit: boolean;
  rollExpiryUnder2Dte: boolean;
  chimePreset: SoundPreset;
  chimeVolume: number; // 0.1..1.0
  notifyOnEntry: boolean;
  notifyOnExit: boolean;
  browserNotifyAlgo: boolean;
  // Equity mode settings preserved
  equityUniverse: 'n50' | 'fno' | 'cmdty' | 'watch';
  equityStrategy: 'signal_engine' | 'supertrend_rsi' | 'pattern_breakout' | 'sma_cross';
  riskPct: number;
  rrRatio: number;
  allowShorts: boolean;
  slippagePctPerSide: number; // assumption, default 0.5% per side
}

export interface PaperAccountData {
  initialCapital: number;
  cash: number;
  positions: UnifiedPaperPosition[];
  pendingOrders: PendingPaperOrder[];
  trades: UnifiedPaperTrade[];
  logs: PaperLogEntry[];
  scanAudits: ScanCycleAuditEntry[];
  cycleLogs: AlgoCycleLog[]; // latest 500
  lastCycleAt: string | null;
  nextCycleAt: string | null;
  totalCyclesRun: number;
  guardrailMemory: GuardrailMemory;
  algo: AlgoFnoConfig;
}

export const DEFAULT_PAPER_CAPITAL = 500_000;
export const PAPER_STORAGE_KEY = 'td_paper_trader_v2';
const STORAGE_KEY = PAPER_STORAGE_KEY;

export const DEFAULT_ALGO_CONFIG: AlgoFnoConfig = {
  algoSchemaVersion: 2,
  mode: 'fno_ai',
  enabled: false,
  intervalMinutes: 30,
  symbols: ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX', 'MCX_CRUDEOIL', 'MCX_GOLD', 'MCX_SILVER'],
  lotsPerTrade: 1,
  maxOpenPositions: 2,
  minConfidencePct: 65,
  maxSlPct: 15,
  targetPct: 28,
  maxHoldMinutes: 90,
  allowAutoEntry: true,
  allowAutoExit: true,
  rollExpiryUnder2Dte: true,
  chimePreset: 'chime',
  chimeVolume: 0.55,
  notifyOnEntry: true,
  notifyOnExit: true,
  browserNotifyAlgo: false,
  equityUniverse: 'n50',
  equityStrategy: 'signal_engine',
  riskPct: 1,
  rrRatio: 2,
  allowShorts: true,
  slippagePctPerSide: DEFAULT_SLIPPAGE_PCT_PER_SIDE,
};

const MCX_LEGACY_RENAMES: Record<string, string> = {
  CRUDEOIL: 'MCX_CRUDEOIL',
  CRUDEOILM: 'MCX_CRUDEOILM',
  NATURALGAS: 'MCX_NATURALGAS',
  NATGASMINI: 'MCX_NATGASMINI',
  GOLD: 'MCX_GOLD',
  GOLDM: 'MCX_GOLDM',
  SILVER: 'MCX_SILVER',
  SILVERM: 'MCX_SILVERM',
  COPPER: 'MCX_COPPER',
  ZINC: 'MCX_ZINC',
};

function makeInitialPaperState(capital = DEFAULT_PAPER_CAPITAL): PaperAccountData {
  return {
    initialCapital: capital,
    cash: capital,
    positions: [],
    pendingOrders: [],
    trades: [],
    logs: [
      {
        id: 'init',
        ts: new Date().toISOString(),
        level: 'info',
        message: `Paper brokerage account initialized with ₹${capital.toLocaleString('en-IN')} virtual capital.`,
      },
    ],
    scanAudits: [],
    cycleLogs: [],
    lastCycleAt: null,
    nextCycleAt: null,
    totalCyclesRun: 0,
    guardrailMemory: {
      lastStopOutBySide: {},
      strikeLosses: {},
      lastOppositeFlip: {},
    },
    algo: { ...DEFAULT_ALGO_CONFIG },
  };
}

/**
 * Pure one-time migrator from legacy td_paper_trader_v2 payloads to v2 spec schema.
 * NEVER deletes trades, positions, or cash.
 */
export function migratePaperAccountState(raw: Record<string, unknown>): PaperAccountData {
  const p = raw as Partial<PaperAccountData> & { algo?: Record<string, unknown> };
  const legacyAlgo = (p.algo || {}) as Record<string, unknown>;
  const alreadyV2 = legacyAlgo.algoSchemaVersion === 2;

  const rawList = Array.isArray(legacyAlgo.symbols)
    ? legacyAlgo.symbols
    : Array.isArray(legacyAlgo.watchlist)
      ? legacyAlgo.watchlist
      : DEFAULT_ALGO_CONFIG.symbols;
  const normalizedSymbols = Array.from(
    new Set(
      (rawList as unknown[])
        .map((s) => String(s || '').trim().toUpperCase())
        .filter(Boolean)
        .map((s) => MCX_LEGACY_RENAMES[s] || s)
    )
  );

  const clampNum = (val: unknown, fallback: number, min: number, max: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };

  const presetCandidate = String(legacyAlgo.chimePreset || DEFAULT_ALGO_CONFIG.chimePreset);
  const validPresets: SoundPreset[] = ['classic', 'bell', 'pulse', 'radar', 'chime', 'off'];
  const chimePreset: SoundPreset = validPresets.includes(presetCandidate as SoundPreset)
    ? (presetCandidate as SoundPreset)
    : 'chime';

  const algo: AlgoFnoConfig = alreadyV2
    ? {
        ...DEFAULT_ALGO_CONFIG,
        ...(legacyAlgo as Partial<AlgoFnoConfig>),
        algoSchemaVersion: 2,
        symbols: normalizedSymbols.length ? normalizedSymbols : [...DEFAULT_ALGO_CONFIG.symbols],
        intervalMinutes: Math.round(clampNum(legacyAlgo.intervalMinutes, 30, 1, 240)),
        lotsPerTrade: Math.round(clampNum(legacyAlgo.lotsPerTrade, 1, 1, 25)),
        maxOpenPositions: Math.round(clampNum(legacyAlgo.maxOpenPositions, 2, 1, 6)),
        minConfidencePct: Math.round(clampNum(legacyAlgo.minConfidencePct, 65, 50, 90)),
        maxSlPct: clampNum(legacyAlgo.maxSlPct, 15, 6, 25),
        targetPct: clampNum(legacyAlgo.targetPct, 28, 12, 60),
        maxHoldMinutes: Math.round(clampNum(legacyAlgo.maxHoldMinutes, 90, 15, 360)),
        chimePreset,
        chimeVolume: clampNum(legacyAlgo.chimeVolume, 0.55, 0.1, 1.0),
        slippagePctPerSide: clampSlippagePct(legacyAlgo.slippagePctPerSide, DEFAULT_SLIPPAGE_PCT_PER_SIDE),
      }
    : {
        ...DEFAULT_ALGO_CONFIG,
        algoSchemaVersion: 2,
        mode: legacyAlgo.mode === 'equity' ? 'equity' : 'fno_ai',
        enabled: false, // spec default; migrated once safely off
        intervalMinutes: Math.round(clampNum(legacyAlgo.intervalMinutes ?? legacyAlgo.scanIntervalMin, 30, 1, 240)),
        symbols: normalizedSymbols.length ? normalizedSymbols : [...DEFAULT_ALGO_CONFIG.symbols],
        lotsPerTrade: Math.round(clampNum(legacyAlgo.lotsPerTrade, 1, 1, 25)),
        maxOpenPositions: Math.round(clampNum(legacyAlgo.maxOpenPositions ?? legacyAlgo.maxOpen, 2, 1, 6)),
        minConfidencePct: Math.round(clampNum(legacyAlgo.minConfidencePct ?? legacyAlgo.minConfidence, 65, 50, 90)),
        maxSlPct: clampNum(legacyAlgo.maxSlPct, 15, 6, 25),
        targetPct: clampNum(legacyAlgo.targetPct, 28, 12, 60),
        maxHoldMinutes: Math.round(clampNum(legacyAlgo.maxHoldMinutes ?? legacyAlgo.maxHoldMin, 90, 15, 360)),
        allowAutoEntry: legacyAlgo.allowAutoEntry !== undefined ? Boolean(legacyAlgo.allowAutoEntry) : legacyAlgo.autoEntry !== undefined ? Boolean(legacyAlgo.autoEntry) : true,
        allowAutoExit: legacyAlgo.allowAutoExit !== undefined ? Boolean(legacyAlgo.allowAutoExit) : legacyAlgo.autoExit !== undefined ? Boolean(legacyAlgo.autoExit) : true,
        rollExpiryUnder2Dte: legacyAlgo.rollExpiryUnder2Dte !== undefined ? Boolean(legacyAlgo.rollExpiryUnder2Dte) : legacyAlgo.autoRollLowDte !== undefined ? Boolean(legacyAlgo.autoRollLowDte) : true,
        chimePreset,
        chimeVolume: clampNum(legacyAlgo.chimeVolume, 0.55, 0.1, 1.0),
        notifyOnEntry: legacyAlgo.notifyOnEntry !== undefined ? Boolean(legacyAlgo.notifyOnEntry) : true,
        notifyOnExit: legacyAlgo.notifyOnExit !== undefined ? Boolean(legacyAlgo.notifyOnExit) : true,
        browserNotifyAlgo: Boolean(legacyAlgo.browserNotifyAlgo),
        equityUniverse:
          legacyAlgo.equityUniverse === 'fno' || legacyAlgo.equityUniverse === 'cmdty' || legacyAlgo.equityUniverse === 'watch'
            ? legacyAlgo.equityUniverse
            : 'n50',
        equityStrategy:
          legacyAlgo.equityStrategy === 'supertrend_rsi' ||
          legacyAlgo.equityStrategy === 'pattern_breakout' ||
          legacyAlgo.equityStrategy === 'sma_cross'
            ? legacyAlgo.equityStrategy
            : 'signal_engine',
        riskPct: clampNum(legacyAlgo.riskPct, 1, 0.1, 10),
        rrRatio: clampNum(legacyAlgo.rrRatio, 2, 1, 10),
        allowShorts: legacyAlgo.allowShorts !== undefined ? Boolean(legacyAlgo.allowShorts) : true,
      };

  return {
    initialCapital: Number(p.initialCapital) || DEFAULT_PAPER_CAPITAL,
    cash: Number.isFinite(p.cash) ? Number(p.cash) : DEFAULT_PAPER_CAPITAL,
    positions: Array.isArray(p.positions) ? p.positions : [],
    pendingOrders: Array.isArray(p.pendingOrders) ? p.pendingOrders : [],
    trades: Array.isArray(p.trades) ? p.trades : [],
    logs: Array.isArray(p.logs) ? p.logs.slice(0, 150) : [],
    scanAudits: Array.isArray(p.scanAudits) ? p.scanAudits.slice(0, 200) : [],
    cycleLogs: Array.isArray(p.cycleLogs) ? p.cycleLogs.slice(0, 500) : [],
    lastCycleAt: typeof p.lastCycleAt === 'string' ? p.lastCycleAt : null,
    nextCycleAt: typeof p.nextCycleAt === 'string' ? p.nextCycleAt : null,
    totalCyclesRun: Number.isFinite(p.totalCyclesRun) ? Number(p.totalCyclesRun) : 0,
    guardrailMemory: {
      lastStopOutBySide: p.guardrailMemory?.lastStopOutBySide || {},
      strikeLosses: p.guardrailMemory?.strikeLosses || {},
      lastOppositeFlip: p.guardrailMemory?.lastOppositeFlip || {},
    },
    algo,
  };
}

function loadPaperState(): PaperAccountData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const oldRaw = localStorage.getItem('td_paper_trader_v1');
      if (oldRaw) {
        const old = JSON.parse(oldRaw) as Partial<PaperAccountData>;
        return {
          ...makeInitialPaperState(Number(old.initialCapital) || DEFAULT_PAPER_CAPITAL),
          cash: Number.isFinite(old.cash) ? Number(old.cash) : DEFAULT_PAPER_CAPITAL,
          positions: Array.isArray(old.positions) ? old.positions.map((p) => ({ ...p, segment: p.segment || 'EQUITY' })) : [],
          trades: Array.isArray(old.trades)
            ? old.trades.map((t) => ({
                ...t,
                grossPnl: t.grossPnl ?? t.pnl ?? 0,
                charges: t.charges ?? 0,
                segment: t.segment || 'EQUITY',
              }))
            : [],
          logs: Array.isArray(old.logs) ? old.logs.slice(0, 120) : [],
        };
      }
      return makeInitialPaperState();
    }
    return migratePaperAccountState(JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return makeInitialPaperState();
  }
}

function uid() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface PaperContextValue {
  account: PaperAccountData;
  liveOptionPrices: Record<string, number>;
  liveOptionTs: Record<string, number>;
  liveSpotPrices: Record<string, { ltp: number; pct: number; prev: number; t?: number }>;
  fnoSource: string;
  fnoFeedError: string | null;
  stalePositionIds: string[];
  soundSettings: SoundSettings;
  setSoundSettings: (s: SoundSettings) => void;
  updateLiveSpotPrices: (quotes: Record<string, { ltp: number; pct: number; prev: number; t?: number }>, source: string) => void;
  updateLiveOptionPrice: (contractSymbol: string, ltp: number, ts?: number) => void;
  updateLiveOptionPrices: (updates: Record<string, number>, ts?: number) => void;
  refreshContractLiveQuote: (params: {
    symbol: string;
    expiry?: string;
    strike?: number;
    type?: OptionType;
    contractSymbol?: string;
  }) => Promise<{ ok: boolean; ltp: number; bid: number; ask: number; spot: number; sourceLabel: string } | null>;
  getPositionQuote: (pos: UnifiedPaperPosition) => { ltp: number | null; stale: boolean; ageSec: number | null };
  getPositionLtp: (pos: UnifiedPaperPosition) => number | null;
  getUnderlyingSpot: (symbol: string) => number | null;
  placeOrder: (draft: {
    symbol: string;
    contractSymbol?: string;
    side: PaperOrderSide;
    orderType: PaperOrderType;
    qty: number;
    lots?: number;
    lotSize?: number;
    isOption?: boolean;
    optionType?: OptionType;
    strike?: number;
    expiryIso?: string;
    dteAtEntry?: number;
    price: number;
    entrySpot?: number;
    sl: number | null;
    target: number | null;
    strategy: string;
    note?: string;
    maxHoldMin?: number;
    segment: 'EQUITY' | MarketSegment;
    directionNote?: string;
    entryLogic?: string;
    checklist?: ChecklistItem[];
    synthetic?: boolean;
    quoteTs?: number | string | null;
    entryDelta?: number | null;
    entryIv?: number | null;
    entryBid?: number | null;
    entryAsk?: number | null;
    entryTrend?: string | null;
    entryNearestSupport?: number | null;
    entryNearestSupportDistPct?: number | null;
    entryNearestResistance?: number | null;
    entryNearestResistanceDistPct?: number | null;
  }) => { ok: true } | { ok: false; error: string };
  editBracket: (posId: string, sl: number | null, target: number | null) => void;
  cancelPendingOrder: (orderId: string) => void;
  closePosition: (
    posId: string,
    reason?: AlgoExitTrigger | string,
    exitOverride?: number,
    exitLogic?: string,
    guardrailNote?: string,
    exitMeta?: { exitSpot?: number; exitIv?: number | null; exitTrigger?: AlgoExitTrigger }
  ) => void;
  squareOffAll: (reason?: string) => void;
  clearTradeLog: () => void;
  clearScanAudits: () => void;
  clearCycleLogs: () => void;
  clearLogs: () => void;
  resetAccount: (newCapital?: number) => void;
  updateAlgo: <K extends keyof AlgoFnoConfig>(key: K, value: AlgoFnoConfig[K]) => void;
  addLog: (level: PaperLogEntry['level'], message: string) => void;
  addScanAudit: (entry: Omit<ScanCycleAuditEntry, 'id' | 'ts'>) => void;
  addCycleLog: (entry: Omit<AlgoCycleLog, 'id'>) => void;
  recordCycleTiming: (patch: { lastCycleAt?: string; nextCycleAt?: string | null; incrementCycles?: boolean }) => void;
  algoSchedulerState: {
    running: boolean;
    countdownSec: number | null;
    lastStatusText: string | null;
  };
  setAlgoSchedulerState: (s: { running: boolean; countdownSec: number | null; lastStatusText: string | null }) => void;
  registerAlgoRunner: (fn: (() => Promise<void>) | null) => void;
  runAlgoCycleNow: () => Promise<void>;
  orderDraft: PaperOrderDraft | null;
  setOrderDraft: (draft: PaperOrderDraft | null) => void;
  serverSafetyStatus: {
    trackedCount: number;
    staleCount: number;
    missingBracketIds: string[];
    lastCheckAt: string | null;
    storageMode: 'file' | 'database';
    isTemporary: boolean;
    storageWarning: string | null;
  };
  cloudSync: CloudSyncState;
  signInForCloudSync: () => Promise<void>;
  signOutCloudSync: () => Promise<void>;
  rulesLoaded: boolean;
  rulesStatus: MarketRulesLoadStatus;
  rulesError: string | null;
  rulesFreshness: RulesFreshnessResult | null;
  rulesLastUpdated: string | null;
  metrics: {
    deployed: number;
    unrealised: number;
    realisedNet: number;
    totalCharges: number;
    equity: number;
    marginUtilPct: number;
    winRate: number;
    totalReturnPct: number;
    staleCount: number;
  };
  quoteTickVersion: number;
}

const PaperContext = createContext<PaperContextValue | null>(null);

export function PaperProvider({
  children,
  quoteTickVersion,
}: {
  children: React.ReactNode;
  quoteTickVersion: number;
}) {
  const [account, setAccount] = useState<PaperAccountData>(() => loadPaperState());
  const [soundSettings, setSoundState] = useState<SoundSettings>(() => loadSoundSettings());
  const [liveSpotPrices, setLiveSpotPrices] = useState<Record<string, { ltp: number; pct: number; prev: number; t?: number }>>({});
  const [liveOptionPrices, setLiveOptionPrices] = useState<Record<string, number>>({});
  const [liveOptionTs, setLiveOptionTs] = useState<Record<string, number>>({});
  const [fnoSource, setFnoSource] = useState<string>('Connecting...');
  const [fnoFeedError, setFnoFeedError] = useState<string | null>(null);
  const [serverStaleIds, setServerStaleIds] = useState<string[]>([]);
  const [orderDraft, setOrderDraft] = useState<PaperOrderDraft | null>(null);
  const [serverSafetyStatus, setServerSafetyStatus] = useState<{
    trackedCount: number;
    staleCount: number;
    missingBracketIds: string[];
    lastCheckAt: string | null;
    storageMode: 'file' | 'database';
    isTemporary: boolean;
    storageWarning: string | null;
  }>({
    trackedCount: 0,
    staleCount: 0,
    missingBracketIds: [],
    lastCheckAt: null,
    storageMode: 'file',
    isTemporary: true,
    storageWarning: 'Storage is temporary: paper positions and stops will be lost on restart',
  });
  const [rulesState, setRulesState] = useState(() => getMarketRulesState());
  useEffect(() => {
    setRulesState(getMarketRulesState());
    return subscribeMarketRules(setRulesState);
  }, []);

  // Idempotently apply dated corporate actions (splits, bonuses, dividends) to open paper positions on ex-date
  useEffect(() => {
    const actions = rulesState.rules?.corporateActions || [];
    if (!actions.length) return;
    const todayIst = getIstParts(new Date()).dateStr;
    setAccount((prev) => {
      if (!prev.positions.length) return prev;
      let changed = false;
      let cashDelta = 0;
      const nextPositions = prev.positions.map((pos) => {
        let cur = pos as UnifiedPaperPosition;
        for (const act of actions) {
          const res = adjustOpenPaperPositionForCorporateAction(cur, act, todayIst);
          if (res.applied) {
            changed = true;
            cashDelta += res.dividendDelta;
            cur = res.position as UnifiedPaperPosition;
          }
        }
        return cur;
      });
      if (!changed) return prev;
      return {
        ...prev,
        cash: Math.round((prev.cash + cashDelta) * 100) / 100,
        positions: nextPositions,
      };
    });
  }, [rulesState.rules?.corporateActions, rulesState.rulesVersion]);

  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSync, setCloudSync] = useState<CloudSyncState>({
    status: 'disconnected',
    uid: null,
    email: null,
    displayName: null,
    lastSyncedAt: null,
    error: null,
  });
  const cloudReadyRef = useRef(false);
  const cloudAccountExistsRef = useRef(false);
  const cloudPositionsSyncedRef = useRef(false);
  const cloudTradesSyncedRef = useRef(false);
  const [cloudSnapshotsReady, setCloudSnapshotsReady] = useState(false);
  const lastCloudHashRef = useRef<{
    accountHash: string;
    positions: Map<string, string>;
    tradeIds: Set<string>;
  }>({
    accountHash: '',
    positions: new Map(),
    tradeIds: new Set(),
  });
  const accountLatestRef = useRef<PaperAccountData>(account);
  accountLatestRef.current = account;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const unsub = onAuthStateChanged(auth, (u) => {
      setCloudUser(u);
      setAuthReady(true);
      if (!u) {
        cloudReadyRef.current = false;
        cloudAccountExistsRef.current = false;
        cloudPositionsSyncedRef.current = false;
        cloudTradesSyncedRef.current = false;
        setCloudSnapshotsReady(false);
        lastCloudHashRef.current = { accountHash: '', positions: new Map(), tradeIds: new Set() };
        setCloudSync({
          status: 'disconnected',
          uid: null,
          email: null,
          displayName: null,
          lastSyncedAt: null,
          error: null,
        });
      }
    });
    return unsub;
  }, []);

  const signInForCloudSync = useCallback(async () => {
    try {
      setCloudSync((prev) => ({ ...prev, status: 'connecting', error: null }));
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setCloudSync((prev) => ({
        ...prev,
        status: 'error',
        error: err instanceof Error ? err.message : 'Google sign-in failed.',
      }));
    }
  }, []);

  const signOutCloudSync = useCallback(async () => {
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
  }, []);

  // Auth-gated Firestore bootstrap & real-time cross-device listeners
  useEffect(() => {
    if (!authReady || !cloudUser) return;
    const uid = cloudUser.uid;
    let cancelled = false;
    let unsubFirestore: (() => void) | null = null;

    setCloudSync({
      status: 'connecting',
      uid,
      email: cloudUser.email,
      displayName: cloudUser.displayName,
      lastSyncedAt: null,
      error: null,
    });

    (async () => {
      try {
        await ensureCloudUserDoc(uid, cloudUser.displayName);
        if (cancelled) return;

        // Always back up local paper state before the first cloud merge for this account
        try {
          backupLocalPaperState(window.localStorage, accountLatestRef.current, { uid });
        } catch {
          // ignore storage errors
        }

        const exists = await loadCloudPaperExists(uid);
        if (cancelled) return;

        if (!exists) {
          const snapshot = accountLatestRef.current;
          await seedCloudFromLocal(uid, snapshot);
          if (cancelled) return;
          lastCloudHashRef.current = {
            accountHash: buildAccountSyncHash(snapshot),
            positions: new Map(
              snapshot.positions.map((p) => [sanitizeFirestoreId(p.id), buildPositionBracketHash(p)])
            ),
            tradeIds: new Set(snapshot.trades.map((t) => sanitizeFirestoreId(t.id))),
          };
        }
        cloudAccountExistsRef.current = true;

        unsubFirestore = subscribeCloudPaperState(uid, {
          onAccount: (data) => {
            if (cancelled) return;
            setAccount((prev) => {
              const merged: PaperAccountData = {
                ...prev,
                initialCapital: data.initialCapital,
                cash: data.cash,
                totalCyclesRun: data.totalCyclesRun,
                lastCycleAt: data.lastCycleAt,
                nextCycleAt: data.nextCycleAt,
                algo: { ...prev.algo, ...data.algo },
                guardrailMemory: data.guardrailMemory
                  ? {
                      lastStopOutBySide: data.guardrailMemory.lastStopOutBySide || {},
                      strikeLosses: data.guardrailMemory.strikeLosses || {},
                      lastOppositeFlip: data.guardrailMemory.lastOppositeFlip || {},
                    }
                  : prev.guardrailMemory,
              };
              lastCloudHashRef.current.accountHash = buildAccountSyncHash(merged);
              return merged;
            });
            cloudReadyRef.current = true;
            if (cloudPositionsSyncedRef.current && cloudTradesSyncedRef.current) {
              setCloudSnapshotsReady(true);
            }
            setCloudSync((prev) => ({
              ...prev,
              status: 'synced',
              lastSyncedAt: new Date().toISOString(),
              error: null,
            }));
          },
          onPositions: (remotePositions) => {
            if (cancelled) return;
            const remoteMap = new Map<string, string>();
            for (const p of remotePositions) {
              remoteMap.set(sanitizeFirestoreId(p.id), buildPositionBracketHash(p));
            }
            const isInitial = !cloudPositionsSyncedRef.current;
            cloudPositionsSyncedRef.current = true;
            if (cloudReadyRef.current && cloudTradesSyncedRef.current) {
              setCloudSnapshotsReady(true);
            }
            lastCloudHashRef.current.positions = remoteMap;
            setAccount((prev) => {
              // Merge local + remote by ID on initial sync so un-uploaded local positions are never dropped
              if (isInitial) {
                const { merged } = mergeById(prev.positions, remotePositions, {
                  normalizeId: sanitizeFirestoreId,
                });
                return { ...prev, positions: merged };
              }
              return { ...prev, positions: remotePositions };
            });
            setCloudSync((prev) => ({
              ...prev,
              status: 'synced',
              lastSyncedAt: new Date().toISOString(),
              error: null,
            }));
          },
          onTrades: (remoteTrades) => {
            if (cancelled) return;
            cloudTradesSyncedRef.current = true;
            if (cloudReadyRef.current && cloudPositionsSyncedRef.current) {
              setCloudSnapshotsReady(true);
            }
            lastCloudHashRef.current.tradeIds = new Set(
              remoteTrades.map((t) => sanitizeFirestoreId(t.id))
            );
            // Always merge by ID so local history is NEVER dropped due to a cloud query cap
            setAccount((prev) => {
              const { merged } = mergeById(prev.trades, remoteTrades, {
                normalizeId: sanitizeFirestoreId,
                sortBy: (a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')),
              });
              return { ...prev, trades: merged };
            });
            setCloudSync((prev) => ({
              ...prev,
              status: 'synced',
              lastSyncedAt: new Date().toISOString(),
              error: null,
            }));
          },
          onError: (err) => {
            if (cancelled) return;
            setCloudSync((prev) => ({
              ...prev,
              status: 'error',
              error: err instanceof Error ? err.message : 'Cloud sync error',
            }));
          },
        });
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Cloud sync initialization failed.';
          setCloudSync((prev) => ({ ...prev, status: 'error', error: msg }));
        }
      }
    })();

    return () => {
      cancelled = true;
      cloudReadyRef.current = false;
      cloudPositionsSyncedRef.current = false;
      cloudTradesSyncedRef.current = false;
      setCloudSnapshotsReady(false);
      if (unsubFirestore) unsubFirestore();
    };
  }, [authReady, cloudUser]);

  // Debounced diff-based push from local mutations -> Firestore (no-op when matching snapshot)
  useEffect(() => {
    if (!authReady || !cloudUser || !cloudReadyRef.current || !cloudSnapshotsReady) return;
    const uid = cloudUser.uid;
    const timer = setTimeout(() => {
      if (!cloudReadyRef.current || !cloudPositionsSyncedRef.current || !cloudTradesSyncedRef.current) return;
      const run = async () => {
        try {
          let didWrite = false;

          const nextAccHash = buildAccountSyncHash(account);
          if (nextAccHash !== lastCloudHashRef.current.accountHash) {
            await syncAccountSummaryToCloud(uid, account, !cloudAccountExistsRef.current);
            cloudAccountExistsRef.current = true;
            lastCloudHashRef.current.accountHash = nextAccHash;
            didWrite = true;
          }

          const currentPosMap = new Map<string, UnifiedPaperPosition>();
          for (const p of account.positions) {
            currentPosMap.set(sanitizeFirestoreId(p.id), p);
          }
          for (const [id, pos] of currentPosMap.entries()) {
            const prevHash = lastCloudHashRef.current.positions.get(id);
            const nextHash = buildPositionBracketHash(pos);
            if (prevHash === undefined) {
              await upsertCloudPosition(uid, pos, true);
              lastCloudHashRef.current.positions.set(id, nextHash);
              didWrite = true;
            } else if (prevHash !== nextHash) {
              await upsertCloudPosition(uid, pos, false);
              lastCloudHashRef.current.positions.set(id, nextHash);
              didWrite = true;
            }
          }
          for (const oldId of Array.from(lastCloudHashRef.current.positions.keys())) {
            if (!currentPosMap.has(oldId)) {
              await deleteCloudPosition(uid, oldId);
              lastCloudHashRef.current.positions.delete(oldId);
              didWrite = true;
            }
          }

          const currentTradeIds = new Set<string>();
          for (const t of account.trades) {
            const tid = sanitizeFirestoreId(t.id);
            currentTradeIds.add(tid);
            if (!lastCloudHashRef.current.tradeIds.has(tid)) {
              await createCloudTrade(uid, t);
              lastCloudHashRef.current.tradeIds.add(tid);
              didWrite = true;
            }
          }
          for (const oldTid of Array.from(lastCloudHashRef.current.tradeIds)) {
            if (!currentTradeIds.has(oldTid)) {
              await deleteCloudTrade(uid, oldTid);
              lastCloudHashRef.current.tradeIds.delete(oldTid);
              didWrite = true;
            }
          }

          if (didWrite) {
            setCloudSync((prev) => ({
              ...prev,
              status: 'synced',
              lastSyncedAt: new Date().toISOString(),
              error: null,
            }));
          }
        } catch (err) {
          setCloudSync((prev) => ({
            ...prev,
            status: 'error',
            error: err instanceof Error ? err.message : 'Cloud sync write failed.',
          }));
        }
      };
      void run();
    }, 1000);
    return () => clearTimeout(timer);
  }, [authReady, cloudUser, cloudSnapshotsReady, account]);

  const soundRef = useRef(soundSettings);
  soundRef.current = soundSettings;
  const closedIdsRef = useRef<Set<string>>(new Set());
  const algoRunnerRef = useRef<(() => Promise<void>) | null>(null);
  const [algoSchedulerState, setAlgoSchedulerState] = useState<{
    running: boolean;
    countdownSec: number | null;
    lastStatusText: string | null;
  }>({ running: false, countdownSec: null, lastStatusText: null });

  const registerAlgoRunner = useCallback((fn: (() => Promise<void>) | null) => {
    algoRunnerRef.current = fn;
  }, []);

  const runAlgoCycleNow = useCallback(async () => {
    if (algoRunnerRef.current) await algoRunnerRef.current();
  }, []);

  const setSoundSettings = useCallback((s: SoundSettings) => {
    setSoundState(s);
    saveSoundSettings(s);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(account));
    } catch {
      // ignore quota errors
    }
  }, [account]);

  const updateLiveSpotPrices = useCallback(
    (quotes: Record<string, { ltp: number; pct: number; prev: number; t?: number }>, source: string) => {
      const now = Date.now();
      const stamped: Record<string, { ltp: number; pct: number; prev: number; t?: number }> = {};
      for (const [k, v] of Object.entries(quotes)) {
        if (!Number.isFinite(v?.ltp) || v.ltp <= 0) continue;
        stamped[k.toUpperCase()] = { ...v, t: v.t && Number.isFinite(v.t) ? v.t : now };
      }
      if (!Object.keys(stamped).length) return;
      setLiveSpotPrices((prev) => ({ ...prev, ...stamped }));
      setFnoSource(source);
      setFnoFeedError(null);
    },
    []
  );

  const updateLiveOptionPrice = useCallback((contractSymbol: string, ltp: number, ts = Date.now()) => {
    if (!Number.isFinite(ltp) || ltp <= 0) return;
    setLiveOptionPrices((prev) => (prev[contractSymbol] === ltp ? prev : { ...prev, [contractSymbol]: ltp }));
    setLiveOptionTs((prev) => ({ ...prev, [contractSymbol]: ts }));
  }, []);

  const updateLiveOptionPrices = useCallback((updates: Record<string, number>, ts = Date.now()) => {
    const entries = Object.entries(updates).filter(([, px]) => Number.isFinite(px) && px > 0);
    if (!entries.length) return;
    setLiveOptionPrices((prev) => {
      let changed = false;
      for (const [k, px] of entries) {
        if (prev[k] !== px) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      return { ...prev, ...Object.fromEntries(entries) };
    });
    setLiveOptionTs((prev) => {
      const next = { ...prev };
      for (const [k] of entries) next[k] = ts;
      return next;
    });
  }, []);

  const refreshContractLiveQuote = useCallback(
    async (params: {
      symbol: string;
      expiry?: string;
      strike?: number;
      type?: OptionType;
      contractSymbol?: string;
    }) => {
      try {
        const qs = new URLSearchParams({ symbol: params.symbol, mode: 'groww' });
        if (params.expiry) qs.set('expiry', params.expiry);
        if (params.strike != null) qs.set('strike', String(params.strike));
        if (params.type) qs.set('type', params.type);
        if (params.contractSymbol) qs.set('contract', params.contractSymbol);
        const resp = await fetch(`/api/live/contract-quote?${qs.toString()}`, { cache: 'no-store' });
        if (!resp.ok) return null;
        const data = await resp.json();
        if (data?.ok && Number.isFinite(data.ltp) && data.ltp > 0) {
          if (data.contractSymbol) {
            updateLiveOptionPrice(data.contractSymbol, data.ltp);
          }
          return {
            ok: true,
            ltp: Number(data.ltp),
            bid: Number(data.bid || data.ltp),
            ask: Number(data.ask || data.ltp),
            spot: Number(data.spot || 0),
            sourceLabel: String(data.sourceLabel || 'Groww Live'),
          };
        }
      } catch {
        // ignore network error
      }
      return null;
    },
    [updateLiveOptionPrice]
  );

  const getUnderlyingSpot = useCallback(
    (symbol: string): number | null => {
      const up = symbol.toUpperCase();
      if (liveSpotPrices[up]?.ltp > 0) return liveSpotPrices[up].ltp;
      // MCX_* instruments must NEVER fall back to global USD series (GOLD/SILVER/COPPER) in td-core.js
      if (up.startsWith('MCX_')) return null;
      const spec: FnoSymbolSpec | undefined = getFnoSpec(up);
      const q =
        window.TD?.data?.quote?.(up) ||
        (spec && spec.id === up && spec.marketGroup === 'INDEX' && spec.tdId
          ? window.TD?.data?.quote?.(spec.tdId)
          : null);
      if (q && Number.isFinite(q.c) && q.c > 0) return q.c;
      return null;
    },
    [liveSpotPrices]
  );

  const getPositionQuote = useCallback(
    (pos: UnifiedPaperPosition): { ltp: number | null; stale: boolean; ageSec: number | null } => {
      const now = Date.now();
      const serverFlaggedStale = serverStaleIds.includes(pos.id);
      if (pos.isOption && pos.contractSymbol) {
        const px = liveOptionPrices[pos.contractSymbol];
        const ts = liveOptionTs[pos.contractSymbol];
        if (!px || !Number.isFinite(px) || px <= 0) {
          return { ltp: null, stale: true, ageSec: null };
        }
        const ageSec = ts ? Math.max(0, Math.round((now - ts) / 1000)) : null;
        const stale = serverFlaggedStale || !ts || now - ts > QUOTE_MAX_AGE_MS;
        return { ltp: px, stale, ageSec };
      }
      const up = pos.symbol.toUpperCase();
      const spotEntry = liveSpotPrices[up];
      if (spotEntry && Number.isFinite(spotEntry.ltp) && spotEntry.ltp > 0) {
        const ts = spotEntry.t;
        const ageSec = ts ? Math.max(0, Math.round((now - ts) / 1000)) : null;
        const stale = serverFlaggedStale || !ts || now - ts > QUOTE_MAX_AGE_MS;
        return { ltp: spotEntry.ltp, stale, ageSec };
      }
      const fallback = getUnderlyingSpot(pos.symbol);
      if (fallback && fallback > 0) {
        return { ltp: fallback, stale: serverFlaggedStale, ageSec: null };
      }
      return { ltp: null, stale: true, ageSec: null };
    },
    [liveOptionPrices, liveOptionTs, liveSpotPrices, serverStaleIds, getUnderlyingSpot]
  );

  const getPositionLtp = useCallback(
    (pos: UnifiedPaperPosition): number | null => {
      return getPositionQuote(pos).ltp;
    },
    [getPositionQuote]
  );

  const addLog = useCallback((level: PaperLogEntry['level'], message: string) => {
    setAccount((prev) => ({
      ...prev,
      logs: [{ id: uid(), ts: new Date().toISOString(), level, message }, ...prev.logs].slice(0, 150),
    }));
  }, []);

  const addScanAudit = useCallback((entry: Omit<ScanCycleAuditEntry, 'id' | 'ts'>) => {
    setAccount((prev) => ({
      ...prev,
      scanAudits: [{ id: uid(), ts: new Date().toISOString(), ...entry }, ...prev.scanAudits].slice(0, 200),
    }));
  }, []);

  const addCycleLog = useCallback((entry: Omit<AlgoCycleLog, 'id'>) => {
    setAccount((prev) => ({
      ...prev,
      cycleLogs: [{ id: uid(), ...entry }, ...(prev.cycleLogs || [])].slice(0, 500),
    }));
  }, []);

  const recordCycleTiming = useCallback(
    (patch: { lastCycleAt?: string; nextCycleAt?: string | null; incrementCycles?: boolean }) => {
      setAccount((prev) => ({
        ...prev,
        lastCycleAt: patch.lastCycleAt !== undefined ? patch.lastCycleAt : prev.lastCycleAt,
        nextCycleAt: patch.nextCycleAt !== undefined ? patch.nextCycleAt : prev.nextCycleAt,
        totalCyclesRun: patch.incrementCycles ? (prev.totalCyclesRun || 0) + 1 : prev.totalCyclesRun || 0,
      }));
    },
    []
  );

  const applyClose = useCallback(
    (
      prev: PaperAccountData,
      pos: UnifiedPaperPosition,
      exitPrice: number,
      reason: string,
      exitLogic?: string,
      guardrailNote?: string,
      exitMeta?: { exitSpot?: number; exitIv?: number | null; exitTrigger?: AlgoExitTrigger; closedAt?: string }
    ): { next: PaperAccountData; trade: UnifiedPaperTrade | null } => {
      // Idempotency: ensure one position closes at most once even across client/server races
      if (closedIdsRef.current.has(pos.id) || !prev.positions.some((p) => p.id === pos.id)) {
        return { next: prev, trade: null };
      }
      closedIdsRef.current.add(pos.id);
      if (closedIdsRef.current.size > 500) {
        const oldest = closedIdsRef.current.values().next().value;
        if (oldest) closedIdsRef.current.delete(oldest);
      }

      // Apply adverse exit slippage % per side (assumption, default 0.5%)
      const exitExecSide: 'BUY' | 'SELL' = pos.side === 'BUY' ? 'SELL' : 'BUY';
      const slipPct = clampSlippagePct(prev.algo.slippagePctPerSide, DEFAULT_SLIPPAGE_PCT_PER_SIDE);
      const exitSlip = computeSlippageFillPrice(exitPrice, exitExecSide, slipPct);
      const slippedExitPrice = exitSlip.fillPrice;

      const entryNotional = pos.entryPrice * pos.qty;
      const exitNotional = slippedExitPrice * pos.qty;
      const grossPnl =
        pos.side === 'BUY'
          ? (slippedExitPrice - pos.entryPrice) * pos.qty
          : (pos.entryPrice - slippedExitPrice) * pos.qty;
      const buyTurn = pos.side === 'BUY' ? entryNotional : exitNotional;
      const sellTurn = pos.side === 'BUY' ? exitNotional : entryNotional;
      const charges = estimateIndianCharges(pos.segment, buyTurn, sellTurn, Boolean(pos.isOption)).total;
      const netPnl = grossPnl - charges;
      const pnlPct = entryNotional > 0 ? (netPnl / entryNotional) * 100 : 0;
      const exitSpot = exitMeta?.exitSpot ?? getUnderlyingSpot(pos.symbol) ?? undefined;
      const triggerMs = exitMeta?.closedAt ? Date.parse(exitMeta.closedAt) : NaN;
      const nowMs = Number.isFinite(triggerMs) ? triggerMs : Date.now();
      const nowIso = Number.isFinite(triggerMs) ? new Date(triggerMs).toISOString() : new Date().toISOString();

      const trade: UnifiedPaperTrade = {
        id: uid(),
        positionId: pos.id,
        symbol: pos.symbol,
        contractSymbol: pos.contractSymbol,
        side: pos.side,
        qty: pos.qty,
        lots: pos.lots,
        isOption: pos.isOption,
        optionType: pos.optionType,
        strike: pos.strike,
        entryPrice: pos.entryPrice,
        exitPrice: slippedExitPrice,
        entrySpot: pos.entrySpot,
        exitSpot,
        sl: pos.sl,
        target: pos.target,
        grossPnl,
        charges,
        pnl: netPnl,
        pnlPct,
        openedAt: pos.openedAt,
        closedAt: nowIso,
        strategy: pos.strategy,
        reason,
        exitTrigger: exitMeta?.exitTrigger || reason,
        segment: pos.segment,
        dteAtEntry: pos.dteAtEntry,
        directionNote: pos.directionNote,
        entryLogic: pos.entryLogic,
        exitLogic: exitLogic || reason,
        guardrailNote,
        checklist: pos.checklist,
        entryDelta: pos.entryDelta ?? null,
        entryIv: pos.entryIv ?? null,
        entryBid: pos.entryBid ?? null,
        entryAsk: pos.entryAsk ?? null,
        entryTrend: pos.entryTrend ?? null,
        entryNearestSupport: pos.entryNearestSupport ?? null,
        entryNearestSupportDistPct: pos.entryNearestSupportDistPct ?? null,
        entryNearestResistance: pos.entryNearestResistance ?? null,
        entryNearestResistanceDistPct: pos.entryNearestResistanceDistPct ?? null,
        exitIv: exitMeta?.exitIv ?? null,
        rawEntryPrice: pos.rawEntryPrice ?? pos.entryPrice,
        entrySlippagePct: pos.entrySlippagePct ?? 0,
        entrySlippageAmt: pos.entrySlippageAmt ?? 0,
        rawExitPrice: exitPrice,
        exitSlippagePct: exitSlip.slippagePct,
        exitSlippageAmt: exitSlip.slippageAmt,
      };

      const memory: GuardrailMemory = {
        lastStopOutBySide: { ...prev.guardrailMemory.lastStopOutBySide },
        strikeLosses: { ...prev.guardrailMemory.strikeLosses },
        lastOppositeFlip: { ...prev.guardrailMemory.lastOppositeFlip },
      };
      if (netPnl < 0 && pos.optionType) {
        if (reason.toLowerCase().includes('stop')) {
          memory.lastStopOutBySide[`${pos.symbol}_${pos.optionType}`] = nowMs;
        }
        if (pos.contractSymbol) {
          const cur = memory.strikeLosses[pos.contractSymbol] || { count: 0, lockedUntil: 0 };
          const nextCount = cur.count + 1;
          memory.strikeLosses[pos.contractSymbol] = {
            count: nextCount,
            lockedUntil: nextCount >= 2 ? nowMs + 8 * 3_600_000 : cur.lockedUntil,
          };
        }
        if (exitSpot) {
          memory.lastOppositeFlip[pos.symbol] = {
            side: pos.optionType,
            spot: exitSpot,
            ts: nowMs,
          };
        }
      }

      const label = pos.contractSymbol || pos.symbol;
      triggerAlert(
        netPnl >= 0 ? 'profit' : 'loss',
        `TradeDesk Exit: ${label}`,
        `${reason} · Net ${netPnl >= 0 ? '+' : ''}₹${Math.round(netPnl).toLocaleString('en-IN')}`,
        soundRef.current
      );

      return {
        trade,
        next: {
          ...prev,
          cash: prev.cash + entryNotional + netPnl,
          positions: prev.positions.filter((p) => p.id !== pos.id),
          trades: [trade, ...prev.trades],
          guardrailMemory: memory,
          logs: [
            {
              id: uid(),
              ts: nowIso,
              level: 'exit' as const,
              message: `Closed ${pos.side} ${pos.qty} ${label} @ ${slippedExitPrice.toFixed(2)} (raw ${exitPrice.toFixed(2)}, slip ${exitSlip.slippagePct}% assumed) (${reason}) · Net ₹${Math.round(netPnl).toLocaleString('en-IN')} (chg ₹${charges.toFixed(0)})`,
            },
            ...prev.logs,
          ].slice(0, 150),
        },
      };
    },
    [getUnderlyingSpot]
  );

  const placeOrder: PaperContextValue['placeOrder'] = useCallback(
    (draft) => {
      if (!getMarketRulesState().loaded) {
        return { ok: false, error: 'Market rules not loaded. Paper order entry is disabled.' };
      }
      if (draft.synthetic) {
        return { ok: false, error: 'Paper orders are disabled on synthetic/SAMPLE data.' };
      }
      if (draft.segment !== 'EQUITY') {
        const marketGroup = draft.segment === 'INDEX' ? 'INDEX' : 'MCX';
        const session = getMarketSession(marketGroup);
        const tsToCheck =
          draft.quoteTs ??
          (draft.isOption && draft.contractSymbol
            ? liveOptionTs[draft.contractSymbol]
            : liveSpotPrices[draft.symbol.toUpperCase()]?.t);
        if (session.isOpen && !isQuoteFresh(tsToCheck, QUOTE_MAX_AGE_MS)) {
          return {
            ok: false,
            error: 'Paper order blocked: quote is missing or older than 60s during market hours.',
          };
        }
      }
      if (!Number.isFinite(draft.price) || draft.price <= 0) {
        return { ok: false, error: 'Invalid order price.' };
      }
      if (!Number.isFinite(draft.qty) || draft.qty <= 0) {
        return { ok: false, error: 'Quantity must be greater than zero.' };
      }
      // Apply adverse entry slippage % per side (assumption, default 0.5%) on MARKET orders
      const entrySlipPct = clampSlippagePct(account.algo.slippagePctPerSide, DEFAULT_SLIPPAGE_PCT_PER_SIDE);
      const entrySlip =
        draft.orderType === 'MARKET'
          ? computeSlippageFillPrice(draft.price, draft.side, entrySlipPct)
          : { fillPrice: draft.price, slippageAmt: 0, slippagePct: entrySlipPct };
      const fillPrice = entrySlip.fillPrice;
      const notional = fillPrice * draft.qty;
      if (notional > account.cash) {
        return { ok: false, error: `Insufficient cash (₹${Math.round(account.cash).toLocaleString('en-IN')} available).` };
      }

      // Daily loss limit (3%) in IST day
      const todayIst = getIstParts().dateStr;
      const realizedToday = account.trades
        .filter((t) => getIstParts(new Date(t.closedAt)).dateStr === todayIst)
        .reduce((acc, t) => acc + (Number(t.pnl) || 0), 0);
      const dailyLossLimitAmt = (account.initialCapital || DEFAULT_PAPER_CAPITAL) * 0.03;
      if (realizedToday <= -dailyLossLimitAmt) {
        return {
          ok: false,
          error: `Daily loss limit reached (₹${Math.round(realizedToday).toLocaleString('en-IN')} ≤ -₹${Math.round(dailyLossLimitAmt).toLocaleString('en-IN')}). New paper orders blocked for today.`,
        };
      }

      // Prompt 8 Item D: sector exposure warning above 30% of account equity
      const sectorOf = (sym: string, seg: MarketSegment | 'EQUITY'): string => {
        if (seg !== 'EQUITY') return seg;
        const info = (window as unknown as { TD?: { data?: { info?: (id: string) => { i?: string } | null } } }).TD?.data?.info?.(sym.toUpperCase());
        return info?.i || 'EQUITY';
      };
      const targetSector = sectorOf(draft.symbol, draft.segment);
      const currentSectorNotional = account.positions
        .filter((p) => sectorOf(p.symbol, p.segment) === targetSector)
        .reduce((acc, p) => acc + p.entryPrice * p.qty, 0);
      const totalEquity = Math.max(1, account.initialCapital || account.cash + account.positions.reduce((a, p) => a + p.entryPrice * p.qty, 0));
      const nextSectorPct = ((currentSectorNotional + notional) / totalEquity) * 100;
      if (nextSectorPct > 30) {
        window.TD?.util?.toast?.(
          `Sector exposure warning: ${targetSector} will be ${nextSectorPct.toFixed(1)}% of equity (> 30%).`,
          'amber'
        );
      }

      const nowIso = new Date().toISOString();
      const label = draft.contractSymbol || draft.symbol;

      if (draft.orderType === 'LIMIT') {
        const pending: PendingPaperOrder = {
          id: uid(),
          symbol: draft.symbol,
          contractSymbol: draft.contractSymbol,
          side: draft.side,
          qty: draft.qty,
          lots: draft.lots,
          lotSize: draft.lotSize,
          isOption: draft.isOption,
          optionType: draft.optionType,
          strike: draft.strike,
          expiryIso: draft.expiryIso,
          limitPrice: draft.price,
          sl: draft.sl,
          target: draft.target,
          createdAt: nowIso,
          segment: draft.segment,
          note: draft.note,
        };
        setAccount((prev) => ({
          ...prev,
          pendingOrders: [pending, ...prev.pendingOrders],
          logs: [
            {
              id: uid(),
              ts: nowIso,
              level: 'info' as const,
              message: `Pending LIMIT ${draft.side} ${draft.qty} ${label} @ ${draft.price.toFixed(2)}`,
            },
            ...prev.logs,
          ].slice(0, 150),
        }));
        window.TD?.util?.toast?.(`Limit order placed: ${label} @ ${draft.price.toFixed(2)}`, 'green');
        return { ok: true };
      }

      const pos: UnifiedPaperPosition = {
        id: uid(),
        symbol: draft.symbol,
        contractSymbol: draft.contractSymbol,
        side: draft.side,
        qty: draft.qty,
        lots: draft.lots,
        lotSize: draft.lotSize,
        isOption: draft.isOption,
        optionType: draft.optionType,
        strike: draft.strike,
        expiryIso: draft.expiryIso,
        dteAtEntry: draft.dteAtEntry,
        entryPrice: fillPrice,
        entrySpot: draft.entrySpot ?? getUnderlyingSpot(draft.symbol) ?? undefined,
        sl: draft.sl,
        target: draft.target,
        openedAt: nowIso,
        strategy: draft.strategy,
        note: draft.note,
        maxHoldMin: draft.maxHoldMin,
        segment: draft.segment,
        directionNote: draft.directionNote,
        entryLogic: draft.entryLogic,
        checklist: draft.checklist,
        entryDelta: draft.entryDelta ?? null,
        entryIv: draft.entryIv ?? null,
        entryBid: draft.entryBid ?? null,
        entryAsk: draft.entryAsk ?? null,
        entryTrend: draft.entryTrend ?? null,
        entryNearestSupport: draft.entryNearestSupport ?? null,
        entryNearestSupportDistPct: draft.entryNearestSupportDistPct ?? null,
        entryNearestResistance: draft.entryNearestResistance ?? null,
        entryNearestResistanceDistPct: draft.entryNearestResistanceDistPct ?? null,
        rawEntryPrice: draft.price,
        entrySlippagePct: entrySlip.slippagePct,
        entrySlippageAmt: entrySlip.slippageAmt,
      };
      setAccount((prev) => ({
        ...prev,
        cash: prev.cash - notional,
        positions: [pos, ...prev.positions],
        logs: [
          {
            id: uid(),
            ts: nowIso,
            level: 'exec' as const,
            message: `${draft.strategy}: ${draft.side} ${draft.qty} ${label} @ ${fillPrice.toFixed(2)} (raw ${draft.price.toFixed(2)}, slip ${entrySlip.slippagePct}% assumed)${draft.sl ? ` · SL ${draft.sl.toFixed(2)}` : ''}${draft.target ? ` · TG ${draft.target.toFixed(2)}` : ''}`,
          },
          ...prev.logs,
        ].slice(0, 150),
      }));
      triggerAlert('entry', `TradeDesk Entry: ${label}`, `${draft.side} ${draft.qty} @ ₹${fillPrice.toFixed(2)}`, soundRef.current);
      window.TD?.util?.toast?.(`Paper ${draft.side} filled: ${draft.qty} ${label}`, 'green');
      return { ok: true };
    },
    [account.algo.slippagePctPerSide, account.cash, getUnderlyingSpot, liveOptionTs, liveSpotPrices]
  );

  const editBracket = useCallback((posId: string, sl: number | null, target: number | null) => {
    setAccount((prev) => ({
      ...prev,
      positions: prev.positions.map((p) => (p.id === posId ? { ...p, sl, target } : p)),
      logs: [
        {
          id: uid(),
          ts: new Date().toISOString(),
          level: 'info' as const,
          message: `Updated bracket: SL ${sl !== null ? sl.toFixed(2) : '–'} · TG ${target !== null ? target.toFixed(2) : '–'}`,
        },
        ...prev.logs,
      ].slice(0, 150),
    }));
  }, []);

  const cancelPendingOrder = useCallback((orderId: string) => {
    setAccount((prev) => ({
      ...prev,
      pendingOrders: prev.pendingOrders.filter((o) => o.id !== orderId),
      logs: [
        { id: uid(), ts: new Date().toISOString(), level: 'info' as const, message: 'Cancelled pending limit order.' },
        ...prev.logs,
      ].slice(0, 150),
    }));
  }, []);

  const closePosition = useCallback(
    (
      posId: string,
      reason: AlgoExitTrigger | string = 'Manual',
      exitOverride?: number,
      exitLogic?: string,
      guardrailNote?: string,
      exitMeta?: { exitSpot?: number; exitIv?: number | null; exitTrigger?: AlgoExitTrigger }
    ) => {
      setAccount((prev) => {
        const pos = prev.positions.find((p) => p.id === posId);
        if (!pos || closedIdsRef.current.has(posId)) return prev;
        const q = getPositionQuote(pos);
        const exitPx = exitOverride && exitOverride > 0 ? exitOverride : q.ltp;
        if (!exitPx || exitPx <= 0 || (!exitOverride && q.stale)) {
          const label = pos.contractSymbol || pos.symbol;
          return {
            ...prev,
            logs: [
              {
                id: uid(),
                ts: new Date().toISOString(),
                level: 'warn' as const,
                message: `Exit skipped for ${label}: no fresh quote (marked STALE; kept open, never exiting at entry price).`,
              },
              ...prev.logs,
            ].slice(0, 150),
          };
        }
        return applyClose(prev, pos, exitPx, reason, exitLogic, guardrailNote, exitMeta).next;
      });
    },
    [applyClose, getPositionQuote]
  );

  const squareOffAll = useCallback(
    (reason = 'Square Off All') => {
      setAccount((prev) => {
        if (!prev.positions.length) return prev;
        let state = prev;
        let skipped = 0;
        for (const pos of [...prev.positions]) {
          const q = getPositionQuote(pos);
          if (!q.ltp || q.ltp <= 0 || q.stale) {
            skipped++;
            continue;
          }
          state = applyClose(state, pos, q.ltp, reason).next;
        }
        if (skipped > 0) {
          state = {
            ...state,
            logs: [
              {
                id: uid(),
                ts: new Date().toISOString(),
                level: 'warn' as const,
                message: `Square Off kept ${skipped} STALE position(s) open (no fresh quote available; never exited at entry price).`,
              },
              ...state.logs,
            ].slice(0, 150),
          };
        }
        return state;
      });
    },
    [applyClose, getPositionQuote]
  );

  const clearTradeLog = useCallback(() => {
    setAccount((prev) => ({
      ...prev,
      trades: [],
      logs: [
        { id: uid(), ts: new Date().toISOString(), level: 'info' as const, message: 'Cleared closed trade history (open positions preserved).' },
        ...prev.logs,
      ].slice(0, 150),
    }));
  }, []);

  const clearScanAudits = useCallback(() => {
    setAccount((prev) => ({ ...prev, scanAudits: [] }));
  }, []);

  const clearCycleLogs = useCallback(() => {
    setAccount((prev) => ({ ...prev, cycleLogs: [] }));
  }, []);

  const clearLogs = useCallback(() => {
    setAccount((prev) => ({ ...prev, logs: [] }));
  }, []);

  const resetAccount = useCallback((newCapital = DEFAULT_PAPER_CAPITAL) => {
    setAccount(makeInitialPaperState(newCapital));
    window.TD?.util?.toast?.(`Paper account reset to ₹${newCapital.toLocaleString('en-IN')}`, 'green');
  }, []);

  const updateAlgo = useCallback(<K extends keyof AlgoFnoConfig>(key: K, value: AlgoFnoConfig[K]) => {
    setAccount((prev) => ({ ...prev, algo: { ...prev.algo, [key]: value } }));
  }, []);

  // Client-side bracket & pending order watcher on every price/tick update
  useEffect(() => {
    setAccount((prev) => {
      if (!prev.positions.length && !prev.pendingOrders.length) return prev;
      let state = prev;
      let changed = false;

      // Check pending limit fills
      const remainingPending: PendingPaperOrder[] = [];
      for (const ord of state.pendingOrders) {
        const ltp = ord.isOption && ord.contractSymbol
          ? liveOptionPrices[ord.contractSymbol]
          : getUnderlyingSpot(ord.symbol);
        const hit =
          ltp &&
          ltp > 0 &&
          ((ord.side === 'BUY' && ltp <= ord.limitPrice) || (ord.side === 'SELL' && ltp >= ord.limitPrice));
        const cost = ord.limitPrice * ord.qty;
        if (hit && state.cash >= cost) {
          changed = true;
          const pos: UnifiedPaperPosition = {
            id: uid(),
            symbol: ord.symbol,
            contractSymbol: ord.contractSymbol,
            side: ord.side,
            qty: ord.qty,
            lots: ord.lots,
            lotSize: ord.lotSize,
            isOption: ord.isOption,
            optionType: ord.optionType,
            strike: ord.strike,
            expiryIso: ord.expiryIso,
            entryPrice: ord.limitPrice,
            entrySpot: getUnderlyingSpot(ord.symbol) ?? undefined,
            sl: ord.sl,
            target: ord.target,
            openedAt: new Date().toISOString(),
            strategy: 'Limit Fill',
            note: ord.note,
            segment: ord.segment,
          };
          state = {
            ...state,
            cash: state.cash - cost,
            positions: [pos, ...state.positions],
            logs: [
              { id: uid(), ts: new Date().toISOString(), level: 'exec' as const, message: `LIMIT filled: ${ord.side} ${ord.qty} ${ord.contractSymbol || ord.symbol} @ ${ord.limitPrice.toFixed(2)}` },
              ...state.logs,
            ].slice(0, 150),
          };
        } else {
          remainingPending.push(ord);
        }
      }
      if (changed) state = { ...state, pendingOrders: remainingPending };

      // Check SL / Target / Time-Stop exits on open positions (ONLY when fresh quote exists)
      for (const pos of [...state.positions]) {
        const q = getPositionQuote(pos);
        if (!q.ltp || q.ltp <= 0 || q.stale) continue;
        const ltp = q.ltp;

        let reason: AlgoExitTrigger | null = null;
        if (pos.side === 'BUY') {
          if (pos.sl !== null && ltp <= pos.sl) reason = 'Stop-Loss Hit';
          else if (pos.target !== null && ltp >= pos.target) reason = 'Target Hit';
        } else {
          if (pos.sl !== null && ltp >= pos.sl) reason = 'Stop-Loss Hit';
          else if (pos.target !== null && ltp <= pos.target) reason = 'Target Hit';
        }

        if (!reason && pos.isOption) {
          const symUpper = pos.symbol.toUpperCase();
          const mktGroup = symUpper.startsWith('MCX_') ? 'MCX' : 'INDEX';
          const ex = mktGroup === 'MCX' ? 'MCX' : symUpper === 'SENSEX' ? 'BSE' : 'NSE';
          const todayIst = getIstParts(new Date()).dateStr;
          const isExpiringContract = Boolean(pos.expiryIso && pos.expiryIso.slice(0, 10) === todayIst);
          if (getMarketSession(mktGroup, new Date(), ex, { symbol: symUpper, isExpiringContract }).isEodSquareOff) {
            reason = 'EOD Square-Off';
          }
        }

        if (!reason && pos.maxHoldMin && pos.maxHoldMin > 0) {
          const holdMin = (Date.now() - new Date(pos.openedAt).getTime()) / 60_000;
          const pnlPct =
            pos.entryPrice > 0
              ? pos.side === 'BUY'
                ? ((ltp - pos.entryPrice) / pos.entryPrice) * 100
                : ((pos.entryPrice - ltp) / pos.entryPrice) * 100
              : 0;
          // Override #7 / spec: Time-stop ONLY if unrealized P&L <= +5%
          if (holdMin >= pos.maxHoldMin && pnlPct <= 5) {
            reason = 'Algo Time-Stop';
          }
        }

        if (reason) {
          changed = true;
          state = applyClose(
            state,
            pos,
            ltp,
            reason,
            `Hard bracket / time-stop triggered @ ${ltp.toFixed(2)}`,
            'Capital protection exit (does not define script direction)',
            { exitTrigger: reason }
          ).next;
        }
      }
      return changed ? state : prev;
    });
  }, [quoteTickVersion, liveOptionPrices, liveSpotPrices, applyClose, getUnderlyingSpot, getPositionQuote]);

  // Background F&O 14-symbol live quote poller (every 30s) so position rail & safety net stay live everywhere
  useEffect(() => {
    let active = true;
    const pull = async () => {
      try {
        const resp = await fetch('/api/live/fno-quotes', { cache: 'no-store' });
        if (!resp.ok || !active) return;
        const data = await resp.json();
        if (active) {
          if (data?.ok && data?.quotes && Object.keys(data.quotes).length > 0) {
            setLiveSpotPrices((prev) => ({ ...prev, ...data.quotes }));
            setFnoSource(data.source || 'Groww/Yahoo Live');
            setFnoFeedError(null);
          } else {
            setFnoSource('Unavailable');
            setFnoFeedError(data?.reason || 'Live F&O/MCX feed unavailable.');
          }
        }
      } catch {
        if (active) {
          setFnoSource('Unavailable');
          setFnoFeedError('Failed to reach live F&O/MCX quote endpoint.');
        }
      }
    };
    pull();
    const t = setInterval(pull, 30_000);

    // Subscribe to real-time normalized Groww tick stream (SSE)
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/live/ticks/stream');
      es.onmessage = (ev) => {
        if (!active) return;
        try {
          const msg = JSON.parse(ev.data) as {
            ticks?: Array<{
              sym: string;
              lp: number;
              pc: number;
              ts?: number;
              isOption: boolean;
              underlying?: string;
            }>;
          };
          if (!Array.isArray(msg?.ticks) || !msg.ticks.length) return;
          const now = Date.now();
          const optBatch: Record<string, number> = {};
          const optTsBatch: Record<string, number> = {};
          const spotBatch: Record<string, { ltp: number; pct: number; prev: number; t: number }> = {};
          for (const tk of msg.ticks) {
            if (!Number.isFinite(tk.lp) || tk.lp <= 0) continue;
            const ts = tk.ts && Number.isFinite(tk.ts) ? tk.ts : now;
            if (tk.isOption) {
              optBatch[tk.sym] = tk.lp;
              optTsBatch[tk.sym] = ts;
            } else {
              const prev = tk.pc ? tk.lp / (1 + tk.pc / 100) : tk.lp;
              spotBatch[tk.sym] = { ltp: tk.lp, pct: tk.pc || 0, prev, t: ts };
            }
          }
          if (Object.keys(optBatch).length) {
            setLiveOptionPrices((prev) => ({ ...prev, ...optBatch }));
            setLiveOptionTs((prev) => ({ ...prev, ...optTsBatch }));
          }
          if (Object.keys(spotBatch).length) {
            setLiveSpotPrices((prev) => ({ ...prev, ...spotBatch }));
          }
        } catch {
          // ignore malformed SSE chunk
        }
      };
    } catch {
      // EventSource unsupported fallback
    }

    return () => {
      active = false;
      clearInterval(t);
      es?.close();
    };
  }, []);

  // Server-side bracket safety net sync (every 10s when positions exist)
  useEffect(() => {
    const sync = async () => {
      try {
        const resp = await authFetch('/api/paper/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            positions: account.positions.map((p) => ({
              id: p.id,
              symbol: p.symbol,
              contractSymbol: p.contractSymbol,
              side: p.side,
              qty: p.qty,
              entryPrice: p.entryPrice,
              sl: p.sl,
              target: p.target,
              openedAt: p.openedAt,
              isOption: p.isOption,
              optionType: p.optionType,
              strike: p.strike,
              expiryIso: p.expiryIso,
              maxHoldMin: p.maxHoldMin,
              dteAtEntry: p.dteAtEntry,
            })),
            closedAckIds: Array.from(closedIdsRef.current),
          }),
        });
        if (!resp.ok) return;
        const data = await resp.json();
        const staleIds = Array.isArray(data.stalePositionIds) ? (data.stalePositionIds as string[]) : [];
        const missingIds = Array.isArray(data.missingBracketIds) ? (data.missingBracketIds as string[]) : [];
        setServerStaleIds(staleIds);
        setServerSafetyStatus({
          trackedCount: Number(data.trackedCount || 0),
          staleCount: staleIds.length,
          missingBracketIds: missingIds,
          lastCheckAt: data.lastCheckAt || null,
          storageMode: data.storageMode === 'database' ? 'database' : 'file',
          isTemporary: data.isTemporary !== false,
          storageWarning: typeof data.storageWarning === 'string' ? data.storageWarning : null,
        });
        if (data.reconciliation && Array.isArray(data.reconciliation.restored) && data.reconciliation.restored.length > 0) {
          const restoredMap = new Map<string, { sl: number | null; target: number | null; maxHoldMin?: number }>(
            data.reconciliation.restored.map((r: { positionId: string; sl: number | null; target: number | null; maxHoldMin?: number }) => [r.positionId, r])
          );
          setAccount((prev) => {
            let anyRestored = false;
            const nextPos = prev.positions.map((p) => {
              const r = restoredMap.get(p.id);
              if (r && p.sl === null && p.target === null && (r.sl !== null || r.target !== null)) {
                anyRestored = true;
                return { ...p, sl: r.sl, target: r.target, maxHoldMin: r.maxHoldMin ?? p.maxHoldMin };
              }
              return p;
            });
            return anyRestored ? { ...prev, positions: nextPos } : prev;
          });
        }
        if (Array.isArray(data.triggered) && data.triggered.length > 0) {
          setAccount((prev) => {
            let state = prev;
            for (const ev of data.triggered) {
              const pos = state.positions.find((p) => p.id === ev.positionId);
              const exitPx = Number(ev.exitPrice);
              if (pos && Number.isFinite(exitPx) && exitPx > 0) {
                state = applyClose(state, pos, exitPx, ev.reason, undefined, undefined, {
                  closedAt: ev.triggeredAt,
                }).next;
              }
            }
            return state;
          });
        }
      } catch {
        // ignore network errors
      }
    };
    sync();
    const timer = setInterval(sync, 10_000);
    return () => clearInterval(timer);
  }, [account.positions, applyClose]);

  const stalePositionIds = useMemo(() => {
    void quoteTickVersion;
    const ids = new Set<string>(serverStaleIds);
    for (const pos of account.positions) {
      if (getPositionQuote(pos).stale) ids.add(pos.id);
    }
    return Array.from(ids);
  }, [account.positions, serverStaleIds, getPositionQuote, quoteTickVersion]);

  const metrics = useMemo(() => {
    void quoteTickVersion;
    let deployed = 0;
    let unrealised = 0;
    let staleCount = 0;
    for (const pos of account.positions) {
      const q = getPositionQuote(pos);
      deployed += pos.entryPrice * pos.qty;
      if (q.ltp === null || q.stale) {
        staleCount++;
        continue;
      }
      unrealised +=
        pos.side === 'BUY' ? (q.ltp - pos.entryPrice) * pos.qty : (pos.entryPrice - q.ltp) * pos.qty;
    }
    const realisedNet = account.trades.reduce((s, t) => s + t.pnl, 0);
    const totalCharges = account.trades.reduce((s, t) => s + (t.charges || 0), 0);
    const equity = account.cash + deployed + unrealised;
    const marginUtilPct = equity > 0 ? Math.min(100, (deployed / equity) * 100) : 0;
    const winners = account.trades.filter((t) => t.pnl > 0).length;
    const winRate = account.trades.length ? (winners / account.trades.length) * 100 : 0;
    const totalReturnPct =
      account.initialCapital > 0 ? ((equity - account.initialCapital) / account.initialCapital) * 100 : 0;
    return { deployed, unrealised, realisedNet, totalCharges, equity, marginUtilPct, winRate, totalReturnPct, staleCount };
  }, [account, getPositionQuote, quoteTickVersion]);

  const value: PaperContextValue = {
    account,
    liveOptionPrices,
    liveOptionTs,
    liveSpotPrices,
    fnoSource,
    fnoFeedError,
    stalePositionIds,
    soundSettings,
    setSoundSettings,
    updateLiveSpotPrices,
    updateLiveOptionPrice,
    updateLiveOptionPrices,
    refreshContractLiveQuote,
    getPositionQuote,
    getPositionLtp,
    getUnderlyingSpot,
    placeOrder,
    editBracket,
    cancelPendingOrder,
    closePosition,
    squareOffAll,
    clearTradeLog,
    clearScanAudits,
    clearCycleLogs,
    clearLogs,
    resetAccount,
    updateAlgo,
    addLog,
    addScanAudit,
    addCycleLog,
    recordCycleTiming,
    algoSchedulerState,
    setAlgoSchedulerState,
    registerAlgoRunner,
    runAlgoCycleNow,
    orderDraft,
    setOrderDraft,
    serverSafetyStatus,
    cloudSync,
    signInForCloudSync,
    signOutCloudSync,
    rulesLoaded: rulesState.loaded,
    rulesStatus: rulesState.status,
    rulesError: rulesState.error,
    rulesFreshness: rulesState.freshness,
    rulesLastUpdated: rulesState.rulesLastUpdated,
    metrics,
    quoteTickVersion,
  };

  return <PaperContext.Provider value={value}>{children}</PaperContext.Provider>;
}

export function usePaper(): PaperContextValue {
  const ctx = useContext(PaperContext);
  if (!ctx) throw new Error('usePaper must be used inside PaperProvider');
  return ctx;
}
