// Server-side Autonomous AI Algo-F&O Trader Engine.
// Implements the full 12-step evaluation pipeline with deterministic zero-token fast-paths,
// strict post-AI guardrail reconciliation, uncached execution quote refresh, and
// gemini-3.5-flash-lite <-> gemini-helium failover.

import { getGeminiClient, MODELS, parseRetryDelayMs, type ModelId } from './aiAdvisor';
import {
  getCandles,
  getOptionChain,
  refreshContractLiveQuote,
  resolveAllowedSymbol,
  type CandleBar,
  type FeedMode,
  type NormalizedOptionChain,
  type OptionLegQuote,
} from './alternateFeeds';
import { loadEffectiveMarketRules, rulesAsOf, syncRuntimeHolidaysFromCalendar } from './marketRules';
import { getRulesFreshnessStatus } from './rulesSync';
import {
  calcEMA,
  calcRSI,
  computeVerifiedMultiTfSr,
  detectOiAnomalies,
  formatCompactCount,
  formatMinutesIst,
  getAlgoSegmentThresholds,
  getContractCloseMinutesIst,
  getFnoSpec,
  getIstParts,
  getMarketSession,
  isGoldOrSilverSymbol,
  isQuoteFresh,
  QUOTE_MAX_AGE_MS,
  stripMcxPrefix,
  type AlgoCycleDetails,
  type AlgoDecision,
  type AlgoExitTrigger,
  type AlgoRecentLossSnapshot,
  type ChecklistItem,
  type MultiTfSrReport,
  type OptionChainSnapshot,
} from '../src/lib/fnoCore';

export const ALGO_SL_FLOOR_PCT = 8; // Override #4: 8% SL floor so AI stop can vary below cap
export const ALGO_SOFT_RPM_THRESHOLD = 8;
export const ALGO_WAIT_CACHE_TTL_MS = 120_000;
export const ALGO_RATE_LIMIT_COOLDOWN_MS = 65_000;
export const ALGO_TRANSIENT_COOLDOWN_MS = 90_000;
export const ALGO_DAILY_QUOTA_COOLDOWN_MS = 30 * 60_000;
export const ALGO_TIME_STOP_MAX_PNL_PCT = 5; // Override #7 / spec: time-stop only if P&L <= +5%
export const ALGO_DAILY_LOSS_LIMIT_PCT = 3;

export interface AlgoOpenPositionInput {
  id: string;
  symbol: string;
  contractSymbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  lots?: number;
  optionType: 'CE' | 'PE';
  strike: number;
  expiryIso?: string;
  dteAtEntry?: number;
  entryPrice: number;
  entrySpot?: number;
  sl: number | null;
  target: number | null;
  openedAt: string;
  maxHoldMin?: number;
}

export interface AlgoEvaluateConfigInput {
  lotsPerTrade: number;
  maxOpenPositions: number;
  minConfidencePct: number;
  maxSlPct: number;
  targetPct: number;
  maxHoldMinutes: number;
  allowAutoEntry: boolean;
  allowAutoExit: boolean;
  rollExpiryUnder2Dte: boolean;
}

export interface AlgoEvaluateRequest {
  symbol: string;
  mode?: FeedMode;
  config: AlgoEvaluateConfigInput;
  openPositions: AlgoOpenPositionInput[];
  recentLosses: AlgoRecentLossSnapshot[];
  accountEquity?: number;
  realizedPnlTodayRs?: number;
  lossesTodayCount?: number;
  rulesLoaded?: boolean;
  nowMs?: number;
}

export interface AlgoEvaluateResponse {
  ok: boolean;
  symbol: string;
  spot: number;
  dayPct: number;
  expiry: string;
  expiryLabel: string;
  dte: number;
  pcr: number;
  maxPain: number;
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
  confidencePct: number;
  decision: AlgoDecision;
  marketSummary: string;
  directionNote: string;
  guardrailReason: string;
  model: string;
  tokenFree: boolean;
  sourceLabel: string;
  synthetic: boolean;
  updatedAt: string;
  checklist: ChecklistItem[];
  details?: AlgoCycleDetails;
  positionUpdates: Record<string, { ltp: number; iv: number; bid: number; ask: number }>;
  entryPlan?: {
    symbol: string;
    contractSymbol: string;
    optionType: 'CE' | 'PE';
    strike: number;
    expiryIso: string;
    dte: number;
    lotSize: number;
    lots: number;
    qty: number;
    ltp: number;
    bid: number;
    ask: number;
    iv: number;
    delta: number;
    spot: number;
    slPct: number;
    targetPct: number;
    slPrice: number;
    targetPrice: number;
    maxHoldMinutes: number;
    trend: string;
    nearestSupport: number | null;
    nearestSupportDistPct: number | null;
    nearestResistance: number | null;
    nearestResistanceDistPct: number | null;
    entryLogic: string;
    entryFactors: string[];
    quoteTs: number;
  };
  exitPlan?: {
    positionId: string;
    contractSymbol: string;
    exitTrigger: AlgoExitTrigger;
    exitPrice: number;
    exitSpot: number;
    exitIv: number | null;
    exitLogic: string;
    exitFactors: string[];
  };
  httpStatus?: number;
}

interface AlgoAiOutput {
  marketDirection: 'BULL' | 'BEAR' | 'NEUTRAL';
  confidencePct: number;
  marketSummary: string;
  decision: AlgoDecision;
  selectedStrike: number | null;
  selectedOptt: 'CE' | 'PE' | null;
  slPct: number;
  targetPct: number;
  exitPositionKey: string | null;
  entryLogic: string;
  entryFactors: string[];
  exitLogic: string;
  exitFactors: string[];
}

const ALGO_AI_SCHEMA = {
  type: 'object',
  properties: {
    marketDirection: { type: 'string', enum: ['BULL', 'BEAR', 'NEUTRAL'] },
    confidencePct: { type: 'number' },
    marketSummary: { type: 'string' },
    decision: {
      type: 'string',
      enum: ['ENTER_BUY_CE', 'ENTER_BUY_PE', 'EXIT_POSITION', 'HOLD_POSITION', 'WAIT'],
    },
    selectedStrike: { type: 'number' },
    selectedOptt: { type: 'string', enum: ['CE', 'PE'] },
    slPct: { type: 'number' },
    targetPct: { type: 'number' },
    exitPositionKey: { type: 'string' },
    entryLogic: { type: 'string' },
    entryFactors: { type: 'array', items: { type: 'string' } },
    exitLogic: { type: 'string' },
    exitFactors: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'marketDirection',
    'confidencePct',
    'marketSummary',
    'decision',
    'slPct',
    'targetPct',
    'entryLogic',
    'entryFactors',
    'exitLogic',
    'exitFactors',
  ],
};

// --- Per-engine AI Token Guard State (independent cache TTL = 120s) ---
interface AlgoModelState {
  rpmTimestamps: number[];
  cooldownUntil: number;
  calls: number;
  errors: number;
  lastError: string | null;
}

const algoModelStates: Record<ModelId, AlgoModelState> = {
  'gemini-3.5-flash-lite': { rpmTimestamps: [], cooldownUntil: 0, calls: 0, errors: 0, lastError: null },
  'gemini-helium': { rpmTimestamps: [], cooldownUntil: 0, calls: 0, errors: 0, lastError: null },
};

let activeIdx = 0;
let algoCacheHits = 0;
let algoDedupeHits = 0;
let algoFastPathSkips = 0;
const algoWaitCache = new Map<string, { expiresAt: number; data: AlgoAiOutput; model: string }>();
const algoInFlight = new Map<string, Promise<{ data: AlgoAiOutput; model: string; cached: boolean }>>();

function pruneModelRpm(s: AlgoModelState, now = Date.now()): number {
  const cutoff = now - 60_000;
  s.rpmTimestamps = s.rpmTimestamps.filter((t) => t > cutoff);
  return s.rpmTimestamps.length;
}

function selectAlgoModel(now = Date.now()): { model: ModelId; coolingDown: boolean } {
  for (let i = 0; i < MODELS.length; i++) {
    const idx = (activeIdx + i) % MODELS.length;
    const id = MODELS[idx];
    const st = algoModelStates[id];
    const rpm = pruneModelRpm(st, now);
    if (st.cooldownUntil <= now && rpm < ALGO_SOFT_RPM_THRESHOLD) {
      activeIdx = idx;
      return { model: id, coolingDown: false };
    }
  }
  // Secondary pass: any non-cooling model even if at soft RPM
  for (let i = 0; i < MODELS.length; i++) {
    const idx = (activeIdx + i) % MODELS.length;
    const id = MODELS[idx];
    if (algoModelStates[id].cooldownUntil <= now) {
      activeIdx = idx;
      return { model: id, coolingDown: false };
    }
  }
  const earliest = MODELS.slice().sort(
    (a, b) => algoModelStates[a].cooldownUntil - algoModelStates[b].cooldownUntil
  )[0];
  return { model: earliest, coolingDown: true };
}

export function getAlgoEngineTelemetry() {
  const now = Date.now();
  return {
    configured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    cacheHits: algoCacheHits,
    dedupeHits: algoDedupeHits,
    fastPathSkips: algoFastPathSkips,
    models: MODELS.map((id) => {
      const s = algoModelStates[id];
      return {
        model: id,
        rpm: pruneModelRpm(s, now),
        cooldownSec: s.cooldownUntil > now ? Math.ceil((s.cooldownUntil - now) / 1000) : 0,
        calls: s.calls,
        errors: s.errors,
        lastError: s.lastError,
      };
    }),
  };
}

// ============================================================ Pure Testable Helpers

export interface AlgoChainMetrics {
  pcr: number;
  netPutCallOiChg: number;
  totalCeOi: number;
  totalPeOi: number;
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
  maxPain: number;
  candidatesCe: OptionLegQuote[];
  candidatesPe: OptionLegQuote[];
  freshCallWriteStrikes: number[];
  freshPutWriteStrikes: number[];
}

export function computeChainMetrics(chain: NormalizedOptionChain): AlgoChainMetrics {
  const totalCeOi = chain.totalCeOi || chain.rows.reduce((s, r) => s + (r.ce.oi || 0), 0);
  const totalPeOi = chain.totalPeOi || chain.rows.reduce((s, r) => s + (r.pe.oi || 0), 0);
  const netPutCallOiChg =
    chain.netPeMinusCeOiChg ??
    chain.rows.reduce((s, r) => s + ((r.pe.oiChg || 0) - (r.ce.oiChg || 0)), 0);
  const pcr = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : chain.pcr || 1;
  const bias: 'BULL' | 'BEAR' | 'NEUTRAL' =
    pcr >= 1.12 || (pcr >= 1.02 && netPutCallOiChg > 0)
      ? 'BULL'
      : pcr <= 0.85 || (pcr <= 0.96 && netPutCallOiChg < 0)
        ? 'BEAR'
        : 'NEUTRAL';

  // ATM ± 4 strikes; prefer volume>0, fallback to oi>0 when feed omits volume (Groww MCX)
  const sortedRows = chain.rows
    .slice()
    .sort((a, b) => Math.abs(a.strike - chain.atm) - Math.abs(b.strike - chain.atm))
    .slice(0, 9);

  const filterSide = (side: 'ce' | 'pe') => {
    const alive = sortedRows.map((r) => r[side]).filter((l) => l.ltp > 0.5);
    const withVol = alive.filter((l) => l.volume > 0);
    return withVol.length ? withVol : alive.filter((l) => l.oi > 0);
  };

  const avgCe = Math.max(1, totalCeOi / Math.max(1, chain.rows.length)) * 0.08;
  const avgPe = Math.max(1, totalPeOi / Math.max(1, chain.rows.length)) * 0.08;

  return {
    pcr,
    netPutCallOiChg,
    totalCeOi,
    totalPeOi,
    bias,
    maxPain: chain.maxPainStrike,
    candidatesCe: filterSide('ce'),
    candidatesPe: filterSide('pe'),
    freshCallWriteStrikes: chain.rows
      .filter((r) => r.ce.buildup === 'Call Writing' && r.ce.oiChg > avgCe)
      .map((r) => r.strike),
    freshPutWriteStrikes: chain.rows
      .filter((r) => r.pe.buildup === 'Put Writing' && r.pe.oiChg > avgPe)
      .map((r) => r.strike),
  };
}

export interface IntradayTrendResult {
  trend: 'Bullish' | 'Bearish' | 'Sideways';
  move3hPct: number;
  ema9: number | null;
  ema21: number | null;
  emaGapPct: number | null;
  rsi14: number | null;
  isStrong: boolean;
}

export function computeIntradayTrend(
  symbol: string,
  dayPct: number,
  candles15m: CandleBar[]
): IntradayTrendResult {
  const th = getAlgoSegmentThresholds(symbol);
  const closes = candles15m.map((c) => c.c);
  const ema9Arr = calcEMA(closes, 9);
  const ema21Arr = calcEMA(closes, 21);
  const rsiArr = calcRSI(closes, 14);
  const lastIdx = closes.length - 1;
  const ema9 = lastIdx >= 0 ? ema9Arr[lastIdx] : null;
  const ema21 = lastIdx >= 0 ? ema21Arr[lastIdx] : null;
  const rsi14 = lastIdx >= 0 ? rsiArr[lastIdx] : null;
  const emaGapPct =
    ema9 !== null && ema21 !== null && ema21 > 0 ? ((ema9 - ema21) / ema21) * 100 : null;

  const bars3h = Math.min(12, Math.max(1, closes.length - 1));
  const move3hPct =
    closes.length > 1
      ? ((closes[lastIdx] - closes[lastIdx - bars3h]) / Math.max(closes[lastIdx - bars3h], 1e-6)) * 100
      : dayPct;

  let trend: 'Bullish' | 'Bearish' | 'Sideways' = 'Sideways';
  if (move3hPct <= -th.strong3h) {
    trend = 'Bearish';
  } else if (move3hPct >= th.strong3h) {
    trend = 'Bullish';
  } else if (emaGapPct !== null && emaGapPct >= th.emaMin && move3hPct >= th.chg3hMin) {
    trend = 'Bullish';
  } else if (emaGapPct !== null && emaGapPct <= -th.emaMin && move3hPct <= -th.chg3hMin) {
    trend = 'Bearish';
  } else if (dayPct >= th.dayMin && move3hPct > 0) {
    trend = 'Bullish';
  } else if (dayPct <= -th.dayMin && move3hPct < 0) {
    trend = 'Bearish';
  }

  const isStrong = Math.abs(move3hPct) >= th.strong3h || Math.abs(dayPct) >= th.dayMin * 1.1;
  return {
    trend,
    move3hPct: Number(move3hPct.toFixed(2)),
    ema9: ema9 !== null ? Number(ema9.toFixed(2)) : null,
    ema21: ema21 !== null ? Number(ema21.toFixed(2)) : null,
    emaGapPct: emaGapPct !== null ? Number(emaGapPct.toFixed(3)) : null,
    rsi14: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
    isStrong,
  };
}

export interface ScoredDirection {
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
  score: number;
  confidencePct: number;
  directionNote: string;
  factors: string[];
}

export function scoreDirection(params: {
  symbol: string;
  dayPct: number;
  trend: IntradayTrendResult;
  pcr: number;
  netPutCallOiChg: number;
  totalOi: number;
}): ScoredDirection {
  const th = getAlgoSegmentThresholds(params.symbol);
  let score = 0;
  const factors: string[] = [];

  if (params.trend.trend === 'Bullish') {
    score += 26;
    factors.push(`Trend Bullish (+26)`);
  } else if (params.trend.trend === 'Bearish') {
    score -= 26;
    factors.push(`Trend Bearish (-26)`);
  } else if (params.dayPct > 0.25) {
    score += 10;
    factors.push(`Day +${params.dayPct.toFixed(2)}% (+10)`);
  } else if (params.dayPct < -0.25) {
    score -= 10;
    factors.push(`Day ${params.dayPct.toFixed(2)}% (-10)`);
  }

  if (params.trend.move3hPct >= 0.25) {
    score += 10;
    factors.push(`3h +${params.trend.move3hPct.toFixed(2)}% (+10)`);
  } else if (params.trend.move3hPct <= -0.25) {
    score -= 10;
    factors.push(`3h ${params.trend.move3hPct.toFixed(2)}% (-10)`);
  }

  if (params.trend.emaGapPct !== null) {
    if (params.trend.emaGapPct > 0.05) {
      score += 14;
      factors.push(`EMA9>21 +${params.trend.emaGapPct.toFixed(2)}% (+14)`);
    } else if (params.trend.emaGapPct < -0.05) {
      score -= 14;
      factors.push(`EMA9<21 ${params.trend.emaGapPct.toFixed(2)}% (-14)`);
    }
  }

  const oiThresh = Math.max(1000, params.totalOi * 0.015);
  if (params.netPutCallOiChg > oiThresh) {
    score += 18;
    factors.push(`Net PE-CE OI +${formatCompactCount(params.netPutCallOiChg)} (+18)`);
  } else if (params.netPutCallOiChg < -oiThresh) {
    score -= 18;
    factors.push(`Net PE-CE OI ${formatCompactCount(params.netPutCallOiChg)} (-18)`);
  }

  if (params.pcr >= 1.12) {
    score += th.pcrWeight;
    factors.push(`PCR ${params.pcr.toFixed(2)} (+${th.pcrWeight})`);
  } else if (params.pcr <= 0.85) {
    score -= th.pcrWeight;
    factors.push(`PCR ${params.pcr.toFixed(2)} (-${th.pcrWeight})`);
  }

  const bias: 'BULL' | 'BEAR' | 'NEUTRAL' = score >= 20 ? 'BULL' : score <= -20 ? 'BEAR' : 'NEUTRAL';
  const confidencePct = Math.min(92, Math.max(35, Math.round(45 + Math.abs(score) * 0.6)));
  const directionNote = `${bias} (score ${score >= 0 ? '+' : ''}${score}): ${factors.join(' · ') || 'Balanced'} — Risk-rule exits (SL/Target/Time-Stop/EOD) protect capital and do not determine script direction.`;
  return { bias, score, confidencePct, directionNote, factors };
}

export function getEffectiveLimits(config: AlgoEvaluateConfigInput, dte: number) {
  const isLowDte = dte <= 1.5;
  const effectiveMaxHoldMinutes = isLowDte
    ? Math.min(config.maxHoldMinutes, 30)
    : config.maxHoldMinutes;
  const effectiveSlCap = isLowDte ? Math.min(config.maxSlPct, 10) : config.maxSlPct;
  return { isLowDte, effectiveMaxHoldMinutes, effectiveSlCap };
}

export function computePositionDte(
  expiryIso: string | undefined,
  fallbackDte: number,
  nowMs: number,
  marketGroup: 'INDEX' | 'MCX',
  symbol?: string
): number {
  const raw = String(expiryIso || '').trim();
  if (!raw) return fallbackDte;
  let expMs = NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const timing = getContractCloseMinutesIst(marketGroup, raw, {
      symbol,
      isExpiringContract: marketGroup === 'INDEX',
      nowForDst: new Date(nowMs),
    });
    expMs = Date.parse(`${raw}T${formatMinutesIst(timing.closeMin)}:00+05:30`);
  } else {
    expMs = Date.parse(raw);
  }
  if (!Number.isFinite(expMs)) return fallbackDte;
  return Math.max(0, (expMs - nowMs) / 86_400_000);
}

export function getCandleEntryBlockReason(params: {
  candles15mFailed: boolean;
  candles15mError?: unknown;
  barCount: number;
  trend: IntradayTrendResult;
}): string | null {
  if (params.candles15mFailed) {
    const detail =
      params.candles15mError instanceof Error
        ? params.candles15mError.message
        : params.candles15mError
          ? String(params.candles15mError)
          : 'fetch failed';
    return `15m candles failed (${detail}) — entries disabled`;
  }
  if (params.barCount < 30) {
    return `Insufficient 15m candles (${params.barCount} < 30 bars) — entries disabled`;
  }
  if (params.trend.rsi14 === null || params.trend.ema9 === null || params.trend.ema21 === null) {
    return '15m indicators unavailable (RSI or EMA is null) — entries disabled';
  }
  return null;
}

export function evaluatePositionFastPath(params: {
  position: AlgoOpenPositionInput;
  ltp: number;
  nearChainDteDays: number;
  marketGroup: 'INDEX' | 'MCX';
  config: AlgoEvaluateConfigInput;
  isEodSquareOff: boolean;
  trend: IntradayTrendResult;
  directionBias: 'BULL' | 'BEAR' | 'NEUTRAL';
  nowMs?: number;
}):
  | { action: 'EXIT_POSITION'; exitCheck: NonNullable<ReturnType<typeof checkPriorityExits>>; posDte: number }
  | { action: 'HOLD_POSITION'; reason: string; posDte: number }
  | { action: 'NEEDS_AI'; posDte: number } {
  const nowMs = params.nowMs ?? Date.now();
  const posDte = computePositionDte(
    params.position.expiryIso,
    params.nearChainDteDays,
    nowMs,
    params.marketGroup
  );
  const exitCheck = checkPriorityExits({
    position: params.position,
    ltp: params.ltp,
    dte: posDte,
    config: params.config,
    isEodSquareOff: params.isEodSquareOff,
    nowMs,
  });
  if (exitCheck) {
    return { action: 'EXIT_POSITION', exitCheck, posDte };
  }

  const { effectiveMaxHoldMinutes } = getEffectiveLimits(params.config, posDte);
  const heldMinutes = Math.max(0, (nowMs - Date.parse(params.position.openedAt)) / 60_000);
  const pnlPct =
    params.position.entryPrice > 0
      ? params.position.side === 'BUY'
        ? ((params.ltp - params.position.entryPrice) / params.position.entryPrice) * 100
        : ((params.position.entryPrice - params.ltp) / params.position.entryPrice) * 100
      : 0;
  const oppositeTrend =
    (params.position.optionType === 'CE' && params.trend.trend === 'Bearish') ||
    (params.position.optionType === 'PE' && params.trend.trend === 'Bullish');
  const thesisWeakened =
    (params.position.optionType === 'CE' && params.directionBias === 'BEAR') ||
    (params.position.optionType === 'PE' && params.directionBias === 'BULL') ||
    oppositeTrend;
  const nearBracketEdge =
    pnlPct <= -6 || pnlPct >= params.config.targetPct * 0.72 || heldMinutes >= effectiveMaxHoldMinutes * 0.65;
  const earlyChurnGrace = heldMinutes < 12 && pnlPct > -6 && !oppositeTrend;

  if (!params.config.allowAutoExit || earlyChurnGrace || (!thesisWeakened && !nearBracketEdge)) {
    const holdReason = !params.config.allowAutoExit
      ? 'Auto-exit disabled — holding position'
      : earlyChurnGrace
        ? `12m early-churn grace (${Math.round(heldMinutes)}m held, P&L ${pnlPct.toFixed(1)}%)`
        : `Thesis intact & away from bracket edge (P&L ${pnlPct.toFixed(1)}%, held ${Math.round(heldMinutes)}m)`;
    return { action: 'HOLD_POSITION', reason: holdReason, posDte };
  }

  return { action: 'NEEDS_AI', posDte };
}

export function checkPriorityExits(params: {
  position: AlgoOpenPositionInput;
  ltp: number;
  dte: number;
  config: AlgoEvaluateConfigInput;
  isEodSquareOff: boolean;
  nowMs?: number;
}): { trigger: AlgoExitTrigger; reason: string; unrealizedPnlPct: number; heldMinutes: number } | null {
  const nowMs = params.nowMs ?? Date.now();
  const pos = params.position;
  const { effectiveMaxHoldMinutes, effectiveSlCap } = getEffectiveLimits(params.config, params.dte);
  const heldMinutes = Math.max(0, (nowMs - Date.parse(pos.openedAt)) / 60_000);
  const unrealizedPnlPct =
    pos.entryPrice > 0
      ? pos.side === 'BUY'
        ? ((params.ltp - pos.entryPrice) / pos.entryPrice) * 100
        : ((pos.entryPrice - params.ltp) / pos.entryPrice) * 100
      : 0;

  // Hard Target hit
  if (pos.target !== null && pos.target > 0) {
    const targetHit = pos.side === 'BUY' ? params.ltp >= pos.target : params.ltp <= pos.target;
    if (targetHit) {
      return {
        trigger: 'Target Hit',
        reason: `Target hit @ ₹${params.ltp.toFixed(2)} (target ₹${pos.target.toFixed(2)}, +${unrealizedPnlPct.toFixed(1)}%)`,
        unrealizedPnlPct,
        heldMinutes,
      };
    }
  }

  // Hard Stop-Loss hit — Override #5: low-DTE hard stop uses effectiveSlCap, not maxSlPct
  const slPctHit = unrealizedPnlPct <= -effectiveSlCap;
  const slPriceHit =
    pos.sl !== null &&
    pos.sl > 0 &&
    (pos.side === 'BUY' ? params.ltp <= pos.sl : params.ltp >= pos.sl);
  if (slPriceHit || slPctHit) {
    return {
      trigger: 'Stop-Loss Hit',
      reason: slPctHit
        ? `Hard stop-loss @ ₹${params.ltp.toFixed(2)} (${unrealizedPnlPct.toFixed(1)}% ≤ -${effectiveSlCap}% cap)`
        : `Stop-loss hit @ ₹${params.ltp.toFixed(2)} (SL ₹${pos.sl?.toFixed(2)})`,
      unrealizedPnlPct,
      heldMinutes,
    };
  }

  // Hard EOD square-off
  if (params.isEodSquareOff) {
    return {
      trigger: 'EOD Square-Off',
      reason: `Mandatory EOD square-off inside final 15m window (${unrealizedPnlPct >= 0 ? '+' : ''}${unrealizedPnlPct.toFixed(1)}%)`,
      unrealizedPnlPct,
      heldMinutes,
    };
  }

  // Hard Time-Stop: ONLY if P&L <= +5%
  const maxHold = pos.maxHoldMin && pos.maxHoldMin > 0 ? Math.min(pos.maxHoldMin, effectiveMaxHoldMinutes) : effectiveMaxHoldMinutes;
  if (heldMinutes >= maxHold && unrealizedPnlPct <= ALGO_TIME_STOP_MAX_PNL_PCT) {
    return {
      trigger: 'Algo Time-Stop',
      reason: `Time-stop (${Math.round(heldMinutes)}m ≥ ${maxHold}m, P&L ${unrealizedPnlPct.toFixed(1)}% ≤ +${ALGO_TIME_STOP_MAX_PNL_PCT}%)`,
      unrealizedPnlPct,
      heldMinutes,
    };
  }

  return null;
}

export function pickAlgoCandidate(
  legs: OptionLegQuote[],
  isLowDte: boolean,
  filter?: { trend: IntradayTrendResult; bias: 'BULL' | 'BEAR' | 'NEUTRAL' }
): OptionLegQuote | null {
  const targetDelta = isLowDte ? 0.63 : 0.56;
  const alive = legs.filter((l) => l.ltp > 0.5);
  const withVol = alive.filter((l) => l.volume > 0);
  const pool = withVol.length ? withVol : alive.filter((l) => l.oi > 0);
  if (!pool.length) return null;
  const sorted = pool
    .slice()
    .sort((a, b) => Math.abs(Math.abs(a.delta) - targetDelta) - Math.abs(Math.abs(b.delta) - targetDelta));
  if (filter) {
    const clean = sorted.find((l) => !isWriterWallBlocking(l, filter.trend, filter.bias));
    if (clean) return clean;
  }
  return sorted[0];
}

export function isWriterWallBlocking(
  leg: OptionLegQuote,
  trend: IntradayTrendResult,
  bias: 'BULL' | 'BEAR' | 'NEUTRAL'
): string | null {
  const oiChg = leg.oiChg || 0;
  const baseOi = Math.max(0, (leg.oi || 0) - oiChg);
  const ratio = baseOi > 0 ? oiChg / baseOi : 0;
  const confirmed =
    (leg.type === 'CE' && trend.trend === 'Bullish' && bias === 'BULL') ||
    (leg.type === 'PE' && trend.trend === 'Bearish' && bias === 'BEAR');

  const wallThreshold = confirmed ? 0.5 : 0.2;
  if (oiChg > 0 && baseOi > 0 && ratio >= wallThreshold) {
    return `Strike writer-wall at ${leg.strike} ${leg.type} (OI +${(ratio * 100).toFixed(0)}%, limit ${(wallThreshold * 100).toFixed(0)}%)`;
  }
  if (!confirmed && ((baseOi > 0 && ratio >= 0.08) || (baseOi <= 0 && oiChg >= 1000))) {
    return `Unconfirmed writer buildup at ${leg.strike} ${leg.type} (+${oiChg})`;
  }
  return null;
}

export function checkCooldownsAndGuards(params: {
  symbol: string;
  spot: number;
  dayPct: number;
  optionType: 'CE' | 'PE';
  candidate: OptionLegQuote | null;
  trend: IntradayTrendResult;
  direction: ScoredDirection;
  sr: MultiTfSrReport;
  netPutCallOiChg: number;
  totalOi: number;
  config: AlgoEvaluateConfigInput;
  openPositions: AlgoOpenPositionInput[];
  recentLosses: AlgoRecentLossSnapshot[];
  accountEquity?: number;
  realizedPnlTodayRs?: number;
  lossesTodayCount?: number;
  rulesLoaded?: boolean;
  rulesBlockReason?: string | null;
  isMarketOpen: boolean;
  isOpeningChop: boolean;
  isLateEntryCutoff: boolean;
  synthetic: boolean;
  quoteUpdatedAt?: string | number | null;
  nowMs?: number;
}): { blockedReason: string | null; checklist: ChecklistItem[] } {
  const nowMs = params.nowMs ?? Date.now();
  const th = getAlgoSegmentThresholds(params.symbol);
  const checklist: ChecklistItem[] = [];
  let blockedReason: string | null = null;
  const fail = (rule: string, detail: string) => {
    if (!blockedReason) blockedReason = detail;
    checklist.push({ rule, status: 'FAIL', detail });
  };
  const pass = (rule: string, detail: string) => checklist.push({ rule, status: 'PASS', detail });

  // 1. Rules loaded & freshness gate (entries only — exits always keep working)
  if (params.rulesLoaded === false) {
    fail('Market Rules', 'Market rules not loaded');
  } else if (params.rulesBlockReason) {
    fail('Rules Freshness', params.rulesBlockReason);
  } else {
    pass('Market Rules', 'Loaded');
  }

  // 2. Synthetic / stale quote
  if (params.synthetic) {
    fail('Live Quote', 'Synthetic/estimate feed — auto-entry disabled');
  } else if (params.isMarketOpen && params.quoteUpdatedAt != null && !isQuoteFresh(params.quoteUpdatedAt, QUOTE_MAX_AGE_MS, nowMs)) {
    fail('Live Quote', 'Quote older than 60s during market hours');
  } else {
    pass('Live Quote', 'Fresh live quote');
  }

  // 3. Session & cutoff
  if (!params.isMarketOpen) fail('IST Session', 'Market closed');
  else if (params.isOpeningChop) fail('IST Session', 'Opening chop window');
  else if (params.isLateEntryCutoff) fail('IST Session', 'Late-entry cutoff (final 25m)');
  else pass('IST Session', 'Active trading window');

  // 4. Auto-entry enabled & capacity
  if (!params.config.allowAutoEntry) fail('Auto-Entry', 'Auto-entry disabled');
  else pass('Auto-Entry', 'Enabled');

  if (params.openPositions.length >= params.config.maxOpenPositions) {
    fail('Max Positions', `Open ${params.openPositions.length} ≥ max ${params.config.maxOpenPositions}`);
  } else {
    pass('Max Positions', `${params.openPositions.length}/${params.config.maxOpenPositions}`);
  }

  // 5. Override #9: only 1 open position across gold and silver combined (after stripping MCX_)
  if (isGoldOrSilverSymbol(params.symbol)) {
    const bullionOpen = params.openPositions.filter((p) => isGoldOrSilverSymbol(p.symbol));
    if (bullionOpen.length >= 1) {
      fail('Gold+Silver Cap', `Combined gold/silver cap reached (${bullionOpen[0].contractSymbol || bullionOpen[0].symbol} open)`);
    } else {
      pass('Gold+Silver Cap', '0/1 bullion open');
    }
  }

  // 6. Existing 3% daily loss limit
  if (typeof params.accountEquity === 'number' && params.accountEquity > 0 && typeof params.realizedPnlTodayRs === 'number') {
    const limitRs = params.accountEquity * (ALGO_DAILY_LOSS_LIMIT_PCT / 100);
    if (params.realizedPnlTodayRs <= -limitRs) {
      fail('Daily Loss Limit', `Realised ₹${Math.round(params.realizedPnlTodayRs)} ≤ -₹${Math.round(limitRs)} (${ALGO_DAILY_LOSS_LIMIT_PCT}%)`);
    } else {
      pass('Daily Loss Limit', `₹${Math.round(params.realizedPnlTodayRs)} / -₹${Math.round(limitRs)}`);
    }
  }

  // 8. Sideways / neutral range filter
  if (params.direction.bias === 'NEUTRAL' && params.trend.trend === 'Sideways' && Math.abs(params.dayPct) < 0.25) {
    fail('Sideways Filter', `NEUTRAL / Sideways (${params.dayPct.toFixed(2)}%)`);
  } else if (params.direction.confidencePct < params.config.minConfidencePct) {
    fail('Confidence Gate', `Confidence ${params.direction.confidencePct}% < min ${params.config.minConfidencePct}%`);
  } else {
    pass('Direction & Confidence', `${params.direction.bias} · ${params.direction.confidencePct}%`);
  }

  // 9. Net OI-flow conflict gate
  const oiThresh = Math.max(1000, params.totalOi * 0.02);
  if (params.optionType === 'CE' && params.netPutCallOiChg < -oiThresh) {
    fail('OI Flow Gate', `Net Call writing conflicts with CE (${formatCompactCount(params.netPutCallOiChg)})`);
  } else if (params.optionType === 'PE' && params.netPutCallOiChg > oiThresh) {
    fail('OI Flow Gate', `Net Put writing conflicts with PE (+${formatCompactCount(params.netPutCallOiChg)})`);
  } else {
    pass('OI Flow Gate', 'Aligned');
  }

  // 10. 90m same-side cooldown & 35m cross-direction chop cooldown & 8h strike lock
  const symBase = stripMcxPrefix(params.symbol);
  const symLosses = params.recentLosses.filter((l) => stripMcxPrefix(l.symbol) === symBase && l.netPnlRs < 0);

  const sameSideRecent = symLosses.find((l) => {
    if (l.optt !== params.optionType) return false;
    const mins = (nowMs - Date.parse(l.exitAt)) / 60_000;
    return mins >= 0 && mins < 90;
  });
  if (sameSideRecent) {
    const minsLeft = Math.ceil(90 - (nowMs - Date.parse(sameSideRecent.exitAt)) / 60_000);
    fail('90m Same-Side Cooldown', `90m same-side ${params.optionType} cooldown (${minsLeft}m left)`);
  } else {
    pass('90m Same-Side Cooldown', 'Clear');
  }

  const oppRecent = symLosses
    .filter((l) => l.optt !== params.optionType)
    .sort((a, b) => Date.parse(b.exitAt) - Date.parse(a.exitAt))[0];
  if (oppRecent) {
    const mins = (nowMs - Date.parse(oppRecent.exitAt)) / 60_000;
    const movePct =
      oppRecent.exitSpot > 0 ? Math.abs((params.spot - oppRecent.exitSpot) / oppRecent.exitSpot) * 100 : 0;
    if (mins >= 0 && mins < 35 && movePct < th.minCrossFlipBreakoutPct) {
      fail(
        '35m Cross-Flip Cooldown',
        `35m cross-direction chop cooldown (moved ${movePct.toFixed(2)}% < ${th.minCrossFlipBreakoutPct}% needed)`
      );
    } else {
      pass('35m Cross-Flip Cooldown', `Breakout ${movePct.toFixed(2)}% / ${th.minCrossFlipBreakoutPct}%`);
    }
  } else {
    pass('35m Cross-Flip Cooldown', 'Clear');
  }

  if (params.candidate) {
    const eightHoursAgo = nowMs - 8 * 3_600_000;
    const strikeLosses = symLosses.filter(
      (l) => l.tsym === params.candidate!.contractSymbol && Date.parse(l.exitAt) >= eightHoursAgo
    );
    if (strikeLosses.length >= 2) {
      fail('8h Strike Lock', `${params.candidate.contractSymbol} locked (≥2 losses in 8h)`);
    } else {
      pass('8h Strike Lock', 'Clear');
    }

    const wallBlock = isWriterWallBlocking(params.candidate, params.trend, params.direction.bias);
    if (wallBlock) fail('Strike Writer-Wall', wallBlock);
    else pass('Strike Writer-Wall', 'Clear');
  }

  // 11. RSI exhaustion gate (>=72 / <=28)
  if (params.trend.rsi14 !== null) {
    if (params.optionType === 'CE' && params.trend.rsi14 >= 72) {
      fail('RSI Gate', `RSI ${params.trend.rsi14} ≥ 72 blocks CE`);
    } else if (params.optionType === 'PE' && params.trend.rsi14 <= 28) {
      fail('RSI Gate', `RSI ${params.trend.rsi14} ≤ 28 blocks PE`);
    } else {
      pass('RSI Gate', `RSI ${params.trend.rsi14} ok`);
    }
  }

  // 12. MTF S&R proximity (<= minSrBufferPct)
  const distToWall = params.optionType === 'CE' ? params.sr.distToR1Pct : params.sr.distToS1Pct;
  if (distToWall !== null && distToWall <= th.minSrBufferPct) {
    fail(
      'S&R Buffer',
      `Too close to ${params.optionType === 'CE' ? 'R1' : 'S1'} wall (${distToWall.toFixed(2)}% ≤ ${th.minSrBufferPct}%)`
    );
  } else {
    pass('S&R Buffer', `Clear (min ${th.minSrBufferPct}%)`);
  }

  return { blockedReason, checklist };
}

export function reconcileAiDecision(params: {
  ai: AlgoAiOutput;
  config: AlgoEvaluateConfigInput;
  dte: number;
  fallbackLeg: OptionLegQuote | null;
  bias?: 'BULL' | 'BEAR' | 'NEUTRAL';
  trend?: 'Bullish' | 'Bearish' | 'Sideways';
  engineConfidencePct?: number;
}): { slPct: number; targetPct: number; decision: AlgoDecision; overrideReason: string | null } {
  const { isLowDte, effectiveSlCap } = getEffectiveLimits(params.config, params.dte);
  const rawSl = Number.isFinite(params.ai.slPct) ? params.ai.slPct : effectiveSlCap;
  // Override #4: SL floor is 8% (clamped up to effectiveSlCap if cap < 8)
  const floor = Math.min(ALGO_SL_FLOOR_PCT, effectiveSlCap);
  const slPct = Number(Math.max(floor, Math.min(effectiveSlCap, rawSl)).toFixed(1));

  const minTarget = Math.round(slPct * 1.5);
  const maxTarget = isLowDte ? 22 : Math.max(params.config.targetPct, 40);
  const rawTarget = Number.isFinite(params.ai.targetPct) ? params.ai.targetPct : params.config.targetPct;
  const targetPct = Number(Math.max(minTarget, Math.min(maxTarget, rawTarget)).toFixed(1));

  let decision = params.ai.decision;
  let overrideReason: string | null = null;

  if (decision === 'ENTER_BUY_CE' || decision === 'ENTER_BUY_PE') {
    const aiConf = Number(params.ai.confidencePct);
    if (!params.fallbackLeg) {
      decision = 'WAIT';
      overrideReason = 'No liquid option contract candidate';
    } else if (decision === 'ENTER_BUY_CE' && params.bias && params.bias !== 'BULL') {
      decision = 'WAIT';
      overrideReason = `AI CE blocked: scored bias is ${params.bias} (must be BULL)`;
    } else if (decision === 'ENTER_BUY_PE' && params.bias && params.bias !== 'BEAR') {
      decision = 'WAIT';
      overrideReason = `AI PE blocked: scored bias is ${params.bias} (must be BEAR)`;
    } else if (decision === 'ENTER_BUY_CE' && params.trend === 'Bearish') {
      decision = 'WAIT';
      overrideReason = 'AI CE blocked: against Bearish intraday trend';
    } else if (decision === 'ENTER_BUY_PE' && params.trend === 'Bullish') {
      decision = 'WAIT';
      overrideReason = 'AI PE blocked: against Bullish intraday trend';
    } else if (!Number.isFinite(aiConf) || aiConf < params.config.minConfidencePct) {
      decision = 'WAIT';
      overrideReason = `AI confidence ${Number.isFinite(aiConf) ? aiConf : 0}% < min ${params.config.minConfidencePct}%`;
    } else if (
      params.engineConfidencePct !== undefined &&
      params.engineConfidencePct < params.config.minConfidencePct
    ) {
      decision = 'WAIT';
      overrideReason = `Engine confidence ${params.engineConfidencePct}% < min ${params.config.minConfidencePct}%`;
    }
  }
  return { slPct, targetPct, decision, overrideReason };
}

// ============================================================ AI Call with Failover & 120s WAIT/HOLD Cache

async function callAlgoAi(params: {
  cacheKey: string;
  compactPayload: Record<string, unknown>;
}): Promise<{ data: AlgoAiOutput; model: string; cached: boolean; rateLimited?: boolean }> {
  const now = Date.now();
  const hit = algoWaitCache.get(params.cacheKey);
  if (hit && hit.expiresAt > now) {
    algoCacheHits++;
    return { data: hit.data, model: `${hit.model} (cache)`, cached: true };
  }

  const inflight = algoInFlight.get(params.cacheKey);
  if (inflight) {
    algoDedupeHits++;
    return await inflight;
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  const systemInstruction =
    'You are TradeDesk autonomous F&O/MCX paper-trading risk verifier. Return strict JSON only. Reject weak/choppy setups with WAIT. Never override hard risk limits. For SL %, stay between 8% and effectiveSlCap.';
  const prompt = JSON.stringify(params.compactPayload);

  const p = (async () => {
    let lastErr = 'AI unavailable';
    let sawRateLimit = false;
    for (let attempt = 0; attempt < MODELS.length; attempt++) {
      const { model, coolingDown } = selectAlgoModel();
      if (coolingDown && attempt === 0) {
        sawRateLimit = true;
        throw Object.assign(new Error('All AI models in cooldown'), { rateLimited: true });
      }
      const st = algoModelStates[model];
      try {
        st.rpmTimestamps.push(Date.now());
        st.calls++;
        const resp = await ai.interactions.create({
          model,
          input: prompt,
          system_instruction: systemInstruction,
          generation_config:
            model === 'gemini-3.5-flash-lite'
              ? { thinking_level: 'minimal' }
              : { thinking_level: 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ALGO_AI_SCHEMA,
          },
          store: false,
        });
        const text = resp.output_text?.trim();
        if (!text) throw new Error(`Empty response from ${model}`);
        const parsed = JSON.parse(text) as AlgoAiOutput;
        // Cache ONLY non-actionable WAIT / HOLD_POSITION for 120s
        if (parsed.decision === 'WAIT' || parsed.decision === 'HOLD_POSITION') {
          algoWaitCache.set(params.cacheKey, {
            expiresAt: Date.now() + ALGO_WAIT_CACHE_TTL_MS,
            data: parsed,
            model,
          });
        }
        return { data: parsed, model, cached: false };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastErr = msg;
        st.errors++;
        st.lastError = msg.slice(0, 140);
        if (/daily|quota.*day|per_day/i.test(msg)) {
          st.cooldownUntil = Date.now() + ALGO_DAILY_QUOTA_COOLDOWN_MS;
          sawRateLimit = true;
        } else if (/429|RESOURCE_EXHAUSTED|rate/i.test(msg)) {
          const parsedDelay = parseRetryDelayMs(msg);
          st.cooldownUntil = Date.now() + Math.max(ALGO_RATE_LIMIT_COOLDOWN_MS, parsedDelay);
          sawRateLimit = true;
        } else if (/503|UNAVAILABLE|timeout|ECONN/i.test(msg)) {
          st.cooldownUntil = Date.now() + ALGO_TRANSIENT_COOLDOWN_MS;
        } else {
          throw err;
        }
        activeIdx = (activeIdx + 1) % MODELS.length;
      }
    }
    throw Object.assign(new Error(lastErr), { rateLimited: sawRateLimit });
  })();

  algoInFlight.set(params.cacheKey, p);
  try {
    return await p;
  } finally {
    algoInFlight.delete(params.cacheKey);
  }
}

// ============================================================ Helpers for Lot Size & Chain Snapshot

function resolveLotSize(symbol: string, chainLotSize: number | undefined): number | null {
  if (typeof chainLotSize === 'number' && Number.isFinite(chainLotSize) && chainLotSize > 0) {
    return chainLotSize;
  }
  try {
    const loaded = loadEffectiveMarketRules();
    const today = getIstParts().dateStr;
    const lot = rulesAsOf(today, symbol, { rules: loaded.rules }).lotSize;
    if (lot && lot > 0) return lot;
  } catch {
    // rules unavailable
  }
  return null;
}

function isFallbackOrEstimateSource(sourceLabel: string): boolean {
  return /fallback|parity|estimate|synthetic|sample/i.test(sourceLabel || '');
}

function toCoreChainSnapshot(chain: NormalizedOptionChain, lotSize: number | null): OptionChainSnapshot {
  const spec = { ...getFnoSpec(chain.symbol), lotSize };
  return {
    symbol: chain.symbol,
    spec,
    spot: chain.spot,
    prevClose: chain.spotPrevClose,
    dayChgPct: chain.dayChgPct,
    expiry: {
      dateIso: chain.expiry,
      label: chain.expiryLabel,
      shortLabel: chain.expiryLabel,
      dte: chain.dteDays,
      isLowDte: chain.dteDays <= 1.5,
    },
    source: chain.sourceLabel,
    synthetic: Boolean(chain.synthetic),
    updatedAt: chain.updatedAt,
    atmStrike: chain.atm,
    rows: chain.rows.map((r) => ({
      strike: r.strike,
      isAtm: r.isAtm,
      ce: { ...r.ce },
      pe: { ...r.pe },
    })),
    totalCeOi: chain.totalCeOi,
    totalPeOi: chain.totalPeOi,
    totalCeOiChg: chain.rows.reduce((s, r) => s + (r.ce.oiChg || 0), 0),
    totalPeOiChg: chain.rows.reduce((s, r) => s + (r.pe.oiChg || 0), 0),
    pcr: chain.pcr,
    oiChgPcr: 1,
    netPeMinusCeOiChg: chain.netPeMinusCeOiChg,
    maxPainStrike: chain.maxPainStrike,
    callWallStrike: chain.callWallStrike,
    putWallStrike: chain.putWallStrike,
    maxCeOi: chain.maxCeOi,
    maxPeOi: chain.maxPeOi,
    freshCallWriteStrikes: [],
    freshPutWriteStrikes: [],
  };
}

// ============================================================ Main 12-Step Pipeline

export async function evaluateAlgoSymbol(req: AlgoEvaluateRequest): Promise<AlgoEvaluateResponse> {
  const nowMs = req.nowMs ?? Date.now();
  const allowed = resolveAllowedSymbol(req.symbol);
  if (!allowed) {
    return {
      ok: false,
      symbol: String(req.symbol || '').toUpperCase(),
      spot: 0,
      dayPct: 0,
      expiry: '',
      expiryLabel: '',
      dte: 0,
      pcr: 0,
      maxPain: 0,
      bias: 'NEUTRAL',
      confidencePct: 0,
      decision: 'WAIT',
      marketSummary: `Unsupported symbol: ${req.symbol}`,
      directionNote: 'N/A',
      guardrailReason: `Unsupported symbol: ${req.symbol}`,
      model: 'deterministic',
      tokenFree: true,
      sourceLabel: 'None',
      synthetic: false,
      updatedAt: new Date(nowMs).toISOString(),
      checklist: [],
      positionUpdates: {},
      httpStatus: 400,
    };
  }

  const sym = allowed.id;
  syncRuntimeHolidaysFromCalendar();
  const rulesFreshness = getRulesFreshnessStatus(getIstParts(new Date(nowMs)).dateStr).freshness;
  const feedMode: FeedMode = req.mode === 'sample' ? 'sample' : req.mode === 'yahoo' ? 'yahoo' : 'groww';
  const session = getMarketSession(allowed.marketGroup, new Date(nowMs), getFnoSpec(sym).exchange);
  const cfg: AlgoEvaluateConfigInput = {
    ...req.config,
    lotsPerTrade: Math.max(1, Math.min(25, Math.round(req.config.lotsPerTrade || 1))),
    maxOpenPositions: Math.max(1, Math.min(6, Math.round(req.config.maxOpenPositions || 2))),
    minConfidencePct: Math.max(50, Math.min(90, Math.round(req.config.minConfidencePct || 65))),
    maxSlPct: Math.max(6, Math.min(25, Number(req.config.maxSlPct || 15))),
    targetPct: Math.max(12, Math.min(60, Number(req.config.targetPct || 28))),
    maxHoldMinutes: Math.max(15, Math.min(360, Math.round(req.config.maxHoldMinutes || 90))),
  };

  // Step 1: Fresh live chain; retry once if sourceLabel indicates fallback/parity estimate
  let nearChain: NormalizedOptionChain;
  try {
    nearChain = await getOptionChain(sym, { count: 10, mode: feedMode, forceFresh: true });
    if (feedMode !== 'sample' && isFallbackOrEstimateSource(nearChain.sourceLabel)) {
      nearChain = await getOptionChain(sym, { count: 10, mode: feedMode, forceFresh: true });
    }
  } catch (err) {
    return {
      ok: false,
      symbol: sym,
      spot: 0,
      dayPct: 0,
      expiry: '',
      expiryLabel: '',
      dte: 0,
      pcr: 0,
      maxPain: 0,
      bias: 'NEUTRAL',
      confidencePct: 0,
      decision: 'WAIT',
      marketSummary: err instanceof Error ? err.message : 'Option chain unavailable',
      directionNote: 'N/A',
      guardrailReason: err instanceof Error ? err.message : 'Option chain unavailable',
      model: 'deterministic',
      tokenFree: true,
      sourceLabel: 'Unavailable',
      synthetic: false,
      updatedAt: new Date(nowMs).toISOString(),
      checklist: [{ rule: 'Live Chain', status: 'FAIL', detail: err instanceof Error ? err.message : 'Fetch failed' }],
      positionUpdates: {},
      httpStatus: 502,
    };
  }

  const isEstimateOrSynthetic = Boolean(nearChain.synthetic) || isFallbackOrEstimateSource(nearChain.sourceLabel);
  const effectiveAllowAutoEntry = isEstimateOrSynthetic ? false : cfg.allowAutoEntry;

  // Step 2: Index near-expiry LTPs/IVs for open positions on this symbol
  const positionUpdates: Record<string, { ltp: number; iv: number; bid: number; ask: number }> = {};
  const indexLegPrices = (chain: NormalizedOptionChain) => {
    for (const row of chain.rows) {
      for (const leg of [row.ce, row.pe]) {
        positionUpdates[leg.contractSymbol] = {
          ltp: leg.ltp,
          iv: leg.iv,
          bid: leg.bid,
          ask: leg.ask,
        };
      }
    }
  };
  indexLegPrices(nearChain);

  // Step 3: Auto-roll < 2 DTE if enabled while keeping near-expiry LTPs indexed above
  let chain = nearChain;
  if (cfg.rollExpiryUnder2Dte && nearChain.dteDays < 2 && nearChain.expiryDates.length > 1) {
    const nextExpiry = nearChain.expiryDates.find((d) => d > nearChain.expiry);
    if (nextExpiry) {
      try {
        const rolled = await getOptionChain(sym, {
          expiry: nextExpiry,
          count: 10,
          mode: feedMode,
          forceFresh: true,
        });
        if (!rolled.synthetic && rolled.rows.length) {
          chain = rolled;
          indexLegPrices(rolled);
        }
      } catch {
        // keep nearChain
      }
    }
  }

  // Step 4: Chain metrics
  const metrics = computeChainMetrics(chain);

  // Step 5: Intraday trend (15m) + Multi-TF S&R (5m, 15m, 60m, 1D)
  const [c5, c15, c60] = await Promise.allSettled([
    getCandles(sym, { interval: '5m', mode: feedMode }),
    getCandles(sym, { interval: '15m', mode: feedMode }),
    getCandles(sym, { interval: '60m', mode: feedMode }),
  ]);
  const candles5m = c5.status === 'fulfilled' ? c5.value.candles : [];
  const candles15m = c15.status === 'fulfilled' ? c15.value.candles : [];
  const candles60m = c60.status === 'fulfilled' ? c60.value.candles : [];
  const trend = computeIntradayTrend(sym, chain.dayChgPct, candles15m);
  const candleEntryBlockReason = getCandleEntryBlockReason({
    candles15mFailed: c15.status === 'rejected',
    candles15mError: c15.status === 'rejected' ? c15.reason : undefined,
    barCount: candles15m.length,
    trend,
  });
  const spec = getFnoSpec(sym);
  const sr = computeVerifiedMultiTfSr(
    chain.spot,
    spec,
    {
      '5m': candles5m,
      '15m': candles15m,
      '60m': candles60m,
    },
    { callWall: chain.callWallStrike, putWall: chain.putWallStrike }
  );

  // Step 6: Multi-factor scorer
  const direction = scoreDirection({
    symbol: sym,
    dayPct: chain.dayChgPct,
    trend,
    pcr: metrics.pcr,
    netPutCallOiChg: metrics.netPutCallOiChg,
    totalOi: metrics.totalCeOi + metrics.totalPeOi,
  });

  const segThresholds = getAlgoSegmentThresholds(sym);
  const { isLowDte, effectiveMaxHoldMinutes, effectiveSlCap } = getEffectiveLimits(cfg, chain.dteDays);
  const desiredOptt: 'CE' | 'PE' = direction.bias === 'BEAR' ? 'PE' : 'CE';
  const candidatePool = desiredOptt === 'CE' ? metrics.candidatesCe : metrics.candidatesPe;
  const candidate = pickAlgoCandidate(candidatePool, isLowDte, { trend, bias: direction.bias });

  const buildDetails = (extra?: Partial<AlgoCycleDetails>): AlgoCycleDetails => {
    const totalOi = metrics.totalCeOi + metrics.totalPeOi;
    const scoreOiThresh = Math.max(1000, Math.round(totalOi * 0.015));
    const gateOiThresh = Math.max(1000, Math.round(totalOi * 0.02));
    const rawConf = 45 + Math.abs(direction.score) * 0.6;
    const trendRuleMatched =
      trend.move3hPct <= -segThresholds.strong3h
        ? `3h ${trend.move3hPct.toFixed(2)}% ≤ -${segThresholds.strong3h}% → Bearish (strong3h)`
        : trend.move3hPct >= segThresholds.strong3h
          ? `3h +${trend.move3hPct.toFixed(2)}% ≥ +${segThresholds.strong3h}% → Bullish (strong3h)`
          : trend.emaGapPct !== null && trend.emaGapPct >= segThresholds.emaMin && trend.move3hPct >= segThresholds.chg3hMin
            ? `EMA gap +${trend.emaGapPct.toFixed(3)}% ≥ ${segThresholds.emaMin}% & 3h +${trend.move3hPct.toFixed(2)}% ≥ ${segThresholds.chg3hMin}% → Bullish`
            : trend.emaGapPct !== null && trend.emaGapPct <= -segThresholds.emaMin && trend.move3hPct <= -segThresholds.chg3hMin
              ? `EMA gap ${trend.emaGapPct.toFixed(3)}% ≤ -${segThresholds.emaMin}% & 3h ${trend.move3hPct.toFixed(2)}% ≤ -${segThresholds.chg3hMin}% → Bearish`
              : chain.dayChgPct >= segThresholds.dayMin && trend.move3hPct > 0
                ? `Day +${chain.dayChgPct.toFixed(2)}% ≥ +${segThresholds.dayMin}% & 3h > 0 → Bullish`
                : chain.dayChgPct <= -segThresholds.dayMin && trend.move3hPct < 0
                  ? `Day ${chain.dayChgPct.toFixed(2)}% ≤ -${segThresholds.dayMin}% & 3h < 0 → Bearish`
                  : `No rule met (3h ${trend.move3hPct.toFixed(2)}%, EMA gap ${trend.emaGapPct ?? 'n/a'}%, Day ${chain.dayChgPct.toFixed(2)}%) → Sideways`;

    return {
      sessionPhase: session.phase,
      sessionLabel: session.label,
      sessionDetail: session.detail,
      istTime: session.istTimeStr,
      segmentKey: segThresholds.segmentKey,
      dayPct: Number(chain.dayChgPct.toFixed(2)),
      bias: direction.bias,
      score: direction.score,
      scoreFactors: direction.factors,
      engineConfidencePct: direction.confidencePct,
      aiConfidencePct: null,
      trend: trend.trend,
      isStrongTrend: trend.isStrong,
      move3hPct: trend.move3hPct,
      ema9: trend.ema9,
      ema21: trend.ema21,
      emaGapPct: trend.emaGapPct,
      rsi14: trend.rsi14,
      candle15mCount: candles15m.length,
      netPutCallOiChg: metrics.netPutCallOiChg,
      totalCeOi: metrics.totalCeOi,
      totalPeOi: metrics.totalPeOi,
      maxPain: metrics.maxPain,
      s1: sr.nearestSupport?.level ?? null,
      s1DistPct: sr.distToS1Pct,
      r1: sr.nearestResistance?.level ?? null,
      r1DistPct: sr.distToR1Pct,
      candidateContract: candidate?.contractSymbol ?? null,
      candidateStrike: candidate?.strike ?? null,
      candidateType: candidate?.type ?? null,
      candidateDelta: candidate?.delta ?? null,
      candidateLtp: candidate?.ltp ?? null,
      candidateOi: candidate?.oi ?? null,
      candidateVolume: candidate?.volume ?? null,
      isLowDte,
      effectiveSlCap,
      effectiveMaxHoldMin: effectiveMaxHoldMinutes,
      minConfidencePct: cfg.minConfidencePct,
      targetPct: cfg.targetPct,
      sourceLabel: chain.sourceLabel,
      synthetic: isEstimateOrSynthetic,
      isProxyCandles: spec.marketGroup === 'MCX',
      marketSummary: extra?.marketSummary,
      thresholds: segThresholds,
      logicSummary: [
        `Session (${session.istTimeStr} IST): ${session.label} — ${session.detail}`,
        `${rulesFreshness.summary}${rulesFreshness.entriesBlocked ? ' [ENTRIES BLOCKED — exits active]' : ''}`,
        `Trend Rule (${segThresholds.segmentKey}${spec.marketGroup === 'MCX' ? ' · proxy candles' : ''}): ${trendRuleMatched}`,
        `Score & Bias: ${direction.score >= 0 ? '+' : ''}${direction.score} (≥+20 BULL, ≤-20 BEAR) → ${direction.bias}`,
        `Confidence Formula: clamp(35, 92, round(45 + |${direction.score}| × 0.6)) = round(${rawConf.toFixed(1)}) = ${direction.confidencePct}% (min ${cfg.minConfidencePct}%)`,
        `OI Flow: Net PE−CE OI Chg ${formatCompactCount(metrics.netPutCallOiChg)} (score ±${formatCompactCount(scoreOiThresh)} = 1.5%, gate ±${formatCompactCount(gateOiThresh)} = 2.0%)`,
        `PCR: ${metrics.pcr.toFixed(2)} (chain bias: BULL ≥1.12 or ≥1.02 & net>0; BEAR ≤0.85 or ≤0.96 & net<0; else NEUTRAL)`,
        `DTE Limits (${chain.dteDays}d): ${isLowDte ? 'Low-DTE (≤1.5d)' : 'Normal (>1.5d)'} · SL ${ALGO_SL_FLOOR_PCT}%–${effectiveSlCap}% · Target ${cfg.targetPct}% · Max Hold ${effectiveMaxHoldMinutes}m · Δ target ~${isLowDte ? '0.63' : '0.56'}`,
        ...(spec.marketGroup === 'MCX'
          ? ['MCX note: Trend, RSI and S&R are computed from rescaled Yahoo futures proxy candles.']
          : []),
      ],
      ...extra,
    };
  };

  // Check open positions on this symbol
  const symPositions = req.openPositions.filter(
    (p) => p.symbol.toUpperCase() === sym
  );
  const openPos = symPositions[0] || null;

  // Step 7 & Step 8: Deterministic priority exits & HOLD fast-path (using position's own expiryIso DTE)
  if (openPos) {
    const posQuote = positionUpdates[openPos.contractSymbol];
    const posLtp = posQuote?.ltp ?? null;
    if (posLtp && posLtp > 0) {
      const fp = evaluatePositionFastPath({
        position: openPos,
        ltp: posLtp,
        nearChainDteDays: nearChain.dteDays,
        marketGroup: allowed.marketGroup,
        config: cfg,
        isEodSquareOff: session.isEodSquareOff,
        trend,
        directionBias: direction.bias,
        nowMs,
      });
      if (fp.action === 'EXIT_POSITION') {
        const exitCheck = fp.exitCheck;
        algoFastPathSkips++;
        // Step 12 quote refresh before returning EXIT_POSITION
        let exitPx = posLtp;
        let exitSpot = chain.spot;
        let exitIv: number | null = posQuote?.iv ?? null;
        try {
          const fresh = await refreshContractLiveQuote({
            symbol: sym,
            expiry: openPos.expiryIso,
            strike: openPos.strike,
            type: openPos.optionType,
            contractSymbol: openPos.contractSymbol,
            mode: feedMode === 'sample' ? 'groww' : feedMode,
          });
          if (fresh.ok && fresh.ltp > 0) {
            exitPx = fresh.ltp;
            exitSpot = fresh.spot || exitSpot;
          }
        } catch {
          // keep chain LTP if refresh fails during urgent exit
        }
        return {
          ok: true,
          symbol: sym,
          spot: chain.spot,
          dayPct: chain.dayChgPct,
          expiry: chain.expiry,
          expiryLabel: chain.expiryLabel,
          dte: chain.dteDays,
          pcr: metrics.pcr,
          maxPain: metrics.maxPain,
          bias: direction.bias,
          confidencePct: direction.confidencePct,
          decision: 'EXIT_POSITION',
          marketSummary: exitCheck.reason,
          directionNote: direction.directionNote,
          guardrailReason: `${exitCheck.trigger}: ${exitCheck.reason}`,
          model: 'deterministic-fast-path',
          tokenFree: true,
          sourceLabel: chain.sourceLabel,
          synthetic: isEstimateOrSynthetic,
          updatedAt: chain.updatedAt,
          checklist: [{ rule: exitCheck.trigger, status: 'FAIL', detail: exitCheck.reason }],
          details: buildDetails({ marketSummary: exitCheck.reason }),
          positionUpdates,
          exitPlan: {
            positionId: openPos.id,
            contractSymbol: openPos.contractSymbol,
            exitTrigger: exitCheck.trigger,
            exitPrice: exitPx,
            exitSpot,
            exitIv,
            exitLogic: exitCheck.reason,
            exitFactors: [exitCheck.trigger, `Held ${Math.round(exitCheck.heldMinutes)}m`, `P&L ${exitCheck.unrealizedPnlPct.toFixed(1)}%`],
          },
        };
      }

      if (fp.action === 'HOLD_POSITION') {
        algoFastPathSkips++;
        const holdReason = fp.reason;
        return {
          ok: true,
          symbol: sym,
          spot: chain.spot,
          dayPct: chain.dayChgPct,
          expiry: chain.expiry,
          expiryLabel: chain.expiryLabel,
          dte: chain.dteDays,
          pcr: metrics.pcr,
          maxPain: metrics.maxPain,
          bias: direction.bias,
          confidencePct: direction.confidencePct,
          decision: 'HOLD_POSITION',
          marketSummary: holdReason,
          directionNote: direction.directionNote,
          guardrailReason: holdReason,
          model: 'deterministic-fast-path',
          tokenFree: true,
          sourceLabel: chain.sourceLabel,
          synthetic: isEstimateOrSynthetic,
          updatedAt: chain.updatedAt,
          checklist: [{ rule: 'Hold Fast-Path', status: 'PASS', detail: holdReason }],
          details: buildDetails({ marketSummary: holdReason }),
          positionUpdates,
        };
      }
    }
  }

  // Step 9: Zero-token WAIT pre-filter when flat (no open position on this symbol)

  if (!openPos) {
    if (candleEntryBlockReason) {
      algoFastPathSkips++;
      return {
        ok: true,
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: direction.confidencePct,
        decision: 'WAIT',
        marketSummary: `WAIT: ${candleEntryBlockReason}`,
        directionNote: direction.directionNote,
        guardrailReason: candleEntryBlockReason,
        model: 'deterministic-fast-path',
        tokenFree: true,
        sourceLabel: chain.sourceLabel,
        synthetic: isEstimateOrSynthetic,
        updatedAt: chain.updatedAt,
        checklist: [{ rule: '15m Candles', status: 'FAIL', detail: candleEntryBlockReason }],
        details: buildDetails({ marketSummary: `WAIT: ${candleEntryBlockReason}` }),
        positionUpdates,
      };
    }

    const preGuard = checkCooldownsAndGuards({
      symbol: sym,
      spot: chain.spot,
      dayPct: chain.dayChgPct,
      optionType: desiredOptt,
      candidate,
      trend,
      direction,
      sr,
      netPutCallOiChg: metrics.netPutCallOiChg,
      totalOi: metrics.totalCeOi + metrics.totalPeOi,
      config: { ...cfg, allowAutoEntry: effectiveAllowAutoEntry },
      openPositions: req.openPositions,
      recentLosses: req.recentLosses,
      accountEquity: req.accountEquity,
      realizedPnlTodayRs: req.realizedPnlTodayRs,
      lossesTodayCount: req.lossesTodayCount,
      rulesLoaded: req.rulesLoaded,
      rulesBlockReason: rulesFreshness.entriesBlocked ? rulesFreshness.reason : null,
      isMarketOpen: session.isOpen,
      isOpeningChop: session.isOpeningChop,
      isLateEntryCutoff: session.isLateEntryCutoff,
      synthetic: isEstimateOrSynthetic,
      quoteUpdatedAt: chain.updatedAt,
      nowMs,
    });

    if (preGuard.blockedReason || !candidate || direction.bias === 'NEUTRAL') {
      algoFastPathSkips++;
      const reason = preGuard.blockedReason || (!candidate ? `No liquid ${desiredOptt} candidate` : 'Neutral bias');
      return {
        ok: true,
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: direction.confidencePct,
        decision: 'WAIT',
        marketSummary: `WAIT: ${reason}`,
        directionNote: direction.directionNote,
        guardrailReason: reason,
        model: 'deterministic-fast-path',
        tokenFree: true,
        sourceLabel: chain.sourceLabel,
        synthetic: isEstimateOrSynthetic,
        updatedAt: chain.updatedAt,
        checklist: preGuard.checklist,
        details: buildDetails({ marketSummary: `WAIT: ${reason}` }),
        positionUpdates,
      };
    }
  }

  // Step 10: AI Decision Call (compact JSON, failover gemini-3.5-flash-lite <-> gemini-helium)
  const anomalies = detectOiAnomalies(toCoreChainSnapshot(chain, resolveLotSize(sym, chain.lotSize)), 'medium').slice(0, 3);
  const topCandidates = candidatePool
    .filter((l) => !isWriterWallBlocking(l, trend, direction.bias))
    .slice(0, 3)
    .map((l) => ({
      strike: l.strike,
      type: l.type,
      ltp: l.ltp,
      delta: l.delta,
      iv: l.iv,
      oi: l.oi,
      oiChg: l.oiChg,
      vol: l.volume,
    }));

  const cacheKey = JSON.stringify({
    s: sym,
    b: direction.bias,
    d: Math.round(chain.spot / Math.max(1, spec.strikeStep)),
    pcr: Math.round(metrics.pcr * 20),
    pos: openPos ? `${openPos.id}:${Math.round((positionUpdates[openPos.contractSymbol]?.ltp || 0) / 2)}` : 'FLAT',
    losses: req.recentLosses.slice(0, 5).map((l) => `${l.tsym}:${l.exitAt}`).join(','),
  });

  let aiResult: AlgoAiOutput | null = null;
  let modelUsed = 'deterministic-fallback';
  try {
    const aiCall = await callAlgoAi({
      cacheKey,
      compactPayload: {
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        bias: direction.bias,
        netOi: metrics.netPutCallOiChg,
        maxPain: metrics.maxPain,
        trend,
        sr: {
          s1: sr.nearestSupport?.level ?? null,
          s1DistPct: sr.distToS1Pct,
          r1: sr.nearestResistance?.level ?? null,
          r1DistPct: sr.distToR1Pct,
        },
        anomalies: anomalies.map((a) => a.message),
        riskLimits: {
          slFloorPct: ALGO_SL_FLOOR_PCT,
          effectiveSlCap,
          targetPct: cfg.targetPct,
          effectiveMaxHoldMinutes,
          minConfidencePct: cfg.minConfidencePct,
        },
        openPosition: openPos
          ? {
              key: openPos.id,
              contract: openPos.contractSymbol,
              type: openPos.optionType,
              entryPrice: openPos.entryPrice,
              ltp: positionUpdates[openPos.contractSymbol]?.ltp ?? null,
              openedAt: openPos.openedAt,
            }
          : null,
        candidates: topCandidates,
      },
    });
    aiResult = aiCall.data;
    modelUsed = aiCall.model;
  } catch (err) {
    const isRate = Boolean((err as { rateLimited?: boolean })?.rateLimited);
    if (isRate) {
      return {
        ok: false,
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: direction.confidencePct,
        decision: openPos ? 'HOLD_POSITION' : 'WAIT',
        marketSummary: 'AI rate limit/cooldown active — skipped without retrying',
        directionNote: direction.directionNote,
        guardrailReason: err instanceof Error ? err.message : 'Rate limited',
        model: 'cooldown',
        tokenFree: true,
        sourceLabel: chain.sourceLabel,
        synthetic: isEstimateOrSynthetic,
        updatedAt: chain.updatedAt,
        checklist: [{ rule: 'AI Rate Guard', status: 'WARN', detail: '429/cooldown active; no auto-retry' }],
        details: buildDetails({ marketSummary: 'AI rate limit/cooldown active — skipped without retrying' }),
        positionUpdates,
        httpStatus: 429,
      };
    }
    // If Gemini is not configured / transient error, return deterministic WAIT/HOLD safely
    aiResult = {
      marketDirection: direction.bias,
      confidencePct: direction.confidencePct,
      marketSummary: err instanceof Error ? `Deterministic fallback (${err.message.slice(0, 60)})` : 'Deterministic mode',
      decision: openPos ? 'HOLD_POSITION' : 'WAIT',
      selectedStrike: null,
      selectedOptt: null,
      slPct: effectiveSlCap,
      targetPct: cfg.targetPct,
      exitPositionKey: null,
      entryLogic: '',
      entryFactors: [],
      exitLogic: '',
      exitFactors: [],
    };
  }

  // Step 11: Post-AI Reconciliation
  const reconciled = reconcileAiDecision({
    ai: aiResult,
    config: cfg,
    dte: chain.dteDays,
    fallbackLeg: candidate,
    bias: direction.bias,
    trend: trend.trend,
    engineConfidencePct: direction.confidencePct,
  });

  if (reconciled.overrideReason && !openPos) {
    return {
      ok: true,
      symbol: sym,
      spot: chain.spot,
      dayPct: chain.dayChgPct,
      expiry: chain.expiry,
      expiryLabel: chain.expiryLabel,
      dte: chain.dteDays,
      pcr: metrics.pcr,
      maxPain: metrics.maxPain,
      bias: direction.bias,
      confidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : direction.confidencePct,
      decision: 'WAIT',
      marketSummary: `WAIT: ${reconciled.overrideReason}`,
      directionNote: direction.directionNote,
      guardrailReason: reconciled.overrideReason,
      model: modelUsed,
      tokenFree: false,
      sourceLabel: chain.sourceLabel,
      synthetic: isEstimateOrSynthetic,
      updatedAt: chain.updatedAt,
      checklist: [{ rule: 'Post-AI Guard', status: 'FAIL', detail: reconciled.overrideReason }],
      details: buildDetails({
        aiConfidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : null,
        marketSummary: `WAIT: ${reconciled.overrideReason}`,
      }),
      positionUpdates,
    };
  }

  if (reconciled.decision === 'EXIT_POSITION' && openPos && cfg.allowAutoExit) {
    const posQuote = positionUpdates[openPos.contractSymbol];
    let exitPx = posQuote?.ltp ?? 0;
    let exitSpot = chain.spot;
    try {
      const fresh = await refreshContractLiveQuote({
        symbol: sym,
        expiry: openPos.expiryIso,
        strike: openPos.strike,
        type: openPos.optionType,
        contractSymbol: openPos.contractSymbol,
        mode: feedMode === 'sample' ? 'groww' : feedMode,
      });
      if (fresh.ok && fresh.ltp > 0) {
        exitPx = fresh.ltp;
        exitSpot = fresh.spot || exitSpot;
      }
    } catch {
      // fall through
    }
    if (exitPx > 0) {
      return {
        ok: true,
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: aiResult.confidencePct || direction.confidencePct,
        decision: 'EXIT_POSITION',
        marketSummary: aiResult.marketSummary,
        directionNote: direction.directionNote,
        guardrailReason: `AI exit approved: ${aiResult.exitLogic || aiResult.marketSummary}`,
        model: modelUsed,
        tokenFree: false,
        sourceLabel: chain.sourceLabel,
        synthetic: isEstimateOrSynthetic,
        updatedAt: chain.updatedAt,
        checklist: [{ rule: 'AI Exit', status: 'WARN', detail: aiResult.exitLogic || 'Thesis invalidated' }],
        details: buildDetails({
          aiConfidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : null,
          marketSummary: aiResult.marketSummary,
        }),
        positionUpdates,
        exitPlan: {
          positionId: openPos.id,
          contractSymbol: openPos.contractSymbol,
          exitTrigger: 'Algo AI Exit',
          exitPrice: exitPx,
          exitSpot,
          exitIv: posQuote?.iv ?? null,
          exitLogic: aiResult.exitLogic || aiResult.marketSummary,
          exitFactors: aiResult.exitFactors || [],
        },
      };
    }
  }

  if ((reconciled.decision === 'ENTER_BUY_CE' || reconciled.decision === 'ENTER_BUY_PE') && !candleEntryBlockReason) {
    const optt: 'CE' | 'PE' = reconciled.decision === 'ENTER_BUY_CE' ? 'CE' : 'PE';
    const pool = optt === 'CE' ? metrics.candidatesCe : metrics.candidatesPe;
    const chosen =
      (aiResult.selectedStrike != null
        ? pool.find((l) => Math.abs(l.strike - Number(aiResult.selectedStrike)) < 0.01)
        : null) || pickAlgoCandidate(pool, isLowDte, { trend, bias: direction.bias });

    // Re-enforce EVERY guardrail after AI decision
    const postGuard = checkCooldownsAndGuards({
      symbol: sym,
      spot: chain.spot,
      dayPct: chain.dayChgPct,
      optionType: optt,
      candidate: chosen,
      trend,
      direction,
      sr,
      netPutCallOiChg: metrics.netPutCallOiChg,
      totalOi: metrics.totalCeOi + metrics.totalPeOi,
      config: { ...cfg, allowAutoEntry: effectiveAllowAutoEntry },
      openPositions: req.openPositions,
      recentLosses: req.recentLosses,
      accountEquity: req.accountEquity,
      realizedPnlTodayRs: req.realizedPnlTodayRs,
      lossesTodayCount: req.lossesTodayCount,
      rulesLoaded: req.rulesLoaded,
      rulesBlockReason: rulesFreshness.entriesBlocked ? rulesFreshness.reason : null,
      isMarketOpen: session.isOpen,
      isOpeningChop: session.isOpeningChop,
      isLateEntryCutoff: session.isLateEntryCutoff,
      synthetic: isEstimateOrSynthetic,
      quoteUpdatedAt: chain.updatedAt,
      nowMs,
    });

    if (postGuard.blockedReason || !chosen) {
      const reason = `Post-AI guardrail blocked: ${postGuard.blockedReason || 'No valid strike'}`;
      return {
        ok: true,
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: aiResult.confidencePct || direction.confidencePct,
        decision: 'WAIT',
        marketSummary: reason,
        directionNote: direction.directionNote,
        guardrailReason: reason,
        model: modelUsed,
        tokenFree: false,
        sourceLabel: chain.sourceLabel,
        synthetic: isEstimateOrSynthetic,
        updatedAt: chain.updatedAt,
        checklist: postGuard.checklist,
        details: buildDetails({
          aiConfidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : null,
          candidateContract: chosen?.contractSymbol ?? null,
          candidateStrike: chosen?.strike ?? null,
          candidateType: chosen?.type ?? null,
          candidateDelta: chosen?.delta ?? null,
          candidateLtp: chosen?.ltp ?? null,
          candidateOi: chosen?.oi ?? null,
          candidateVolume: chosen?.volume ?? null,
          marketSummary: reason,
        }),
        positionUpdates,
      };
    }

    // Step 12: Uncached live execution quote refresh before returning ENTER
    const lotSize = resolveLotSize(sym, chain.lotSize);
    if (!lotSize || lotSize <= 0) {
      const reason = `Lot size unavailable for ${sym} — entry blocked`;
      return {
        ok: true,
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: aiResult.confidencePct || direction.confidencePct,
        decision: 'WAIT',
        marketSummary: reason,
        directionNote: direction.directionNote,
        guardrailReason: reason,
        model: modelUsed,
        tokenFree: false,
        sourceLabel: chain.sourceLabel,
        synthetic: isEstimateOrSynthetic,
        updatedAt: chain.updatedAt,
        checklist: [...postGuard.checklist, { rule: 'Lot Size', status: 'FAIL', detail: reason }],
        details: buildDetails({
          aiConfidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : null,
          marketSummary: reason,
        }),
        positionUpdates,
      };
    }

    try {
      const fresh = await refreshContractLiveQuote({
        symbol: sym,
        expiry: chain.expiry,
        strike: chosen.strike,
        type: chosen.type,
        contractSymbol: chosen.contractSymbol,
        mode: feedMode === 'sample' ? 'groww' : feedMode,
      });
      if (!fresh.ok || fresh.synthetic || isFallbackOrEstimateSource(fresh.sourceLabel) || fresh.ltp <= 0) {
        throw new Error(`Execution refresh returned non-live source (${fresh.sourceLabel || 'none'})`);
      }
      const entryPx = fresh.ltp;
      const slPrice = Number((entryPx * (1 - reconciled.slPct / 100)).toFixed(2));
      const targetPrice = Number((entryPx * (1 + reconciled.targetPct / 100)).toFixed(2));
      return {
        ok: true,
        symbol: sym,
        spot: fresh.spot || chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: aiResult.confidencePct || direction.confidencePct,
        decision: reconciled.decision,
        marketSummary: aiResult.marketSummary,
        directionNote: direction.directionNote,
        guardrailReason: `CLEAR: ${chosen.contractSymbol} · SL ${reconciled.slPct}% · TG ${reconciled.targetPct}%`,
        model: modelUsed,
        tokenFree: false,
        sourceLabel: fresh.sourceLabel,
        synthetic: false,
        updatedAt: fresh.updatedAt || chain.updatedAt,
        checklist: postGuard.checklist,
        details: buildDetails({
          aiConfidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : null,
          candidateContract: chosen.contractSymbol,
          candidateStrike: chosen.strike,
          candidateType: chosen.type,
          candidateDelta: chosen.delta,
          candidateLtp: entryPx,
          candidateOi: chosen.oi,
          candidateVolume: chosen.volume,
          sourceLabel: fresh.sourceLabel,
          synthetic: false,
          marketSummary: aiResult.marketSummary,
        }),
        positionUpdates,
        entryPlan: {
          symbol: sym,
          contractSymbol: chosen.contractSymbol,
          optionType: chosen.type,
          strike: chosen.strike,
          expiryIso: chain.expiry,
          dte: chain.dteDays,
          lotSize,
          lots: cfg.lotsPerTrade,
          qty: lotSize * cfg.lotsPerTrade,
          ltp: entryPx,
          bid: fresh.bid || chosen.bid,
          ask: fresh.ask || chosen.ask,
          iv: chosen.iv,
          delta: chosen.delta,
          spot: fresh.spot || chain.spot,
          slPct: reconciled.slPct,
          targetPct: reconciled.targetPct,
          slPrice,
          targetPrice,
          maxHoldMinutes: effectiveMaxHoldMinutes,
          trend: trend.trend,
          nearestSupport: sr.nearestSupport?.level ?? null,
          nearestSupportDistPct: sr.distToS1Pct,
          nearestResistance: sr.nearestResistance?.level ?? null,
          nearestResistanceDistPct: sr.distToR1Pct,
          entryLogic: aiResult.entryLogic || aiResult.marketSummary,
          entryFactors: aiResult.entryFactors || [],
          quoteTs: Date.now(),
        },
      };
    } catch (err) {
      const reason = `Entry blocked on execution quote refresh: ${err instanceof Error ? err.message : 'failed'}`;
      return {
        ok: true,
        symbol: sym,
        spot: chain.spot,
        dayPct: chain.dayChgPct,
        expiry: chain.expiry,
        expiryLabel: chain.expiryLabel,
        dte: chain.dteDays,
        pcr: metrics.pcr,
        maxPain: metrics.maxPain,
        bias: direction.bias,
        confidencePct: aiResult.confidencePct || direction.confidencePct,
        decision: 'WAIT',
        marketSummary: reason,
        directionNote: direction.directionNote,
        guardrailReason: reason,
        model: modelUsed,
        tokenFree: false,
        sourceLabel: chain.sourceLabel,
        synthetic: isEstimateOrSynthetic,
        updatedAt: chain.updatedAt,
        checklist: [...postGuard.checklist, { rule: 'Execution Quote Refresh', status: 'FAIL', detail: reason }],
        details: buildDetails({
          aiConfidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : null,
          marketSummary: reason,
        }),
        positionUpdates,
      };
    }
  }

  return {
    ok: true,
    symbol: sym,
    spot: chain.spot,
    dayPct: chain.dayChgPct,
    expiry: chain.expiry,
    expiryLabel: chain.expiryLabel,
    dte: chain.dteDays,
    pcr: metrics.pcr,
    maxPain: metrics.maxPain,
    bias: direction.bias,
    confidencePct: aiResult.confidencePct || direction.confidencePct,
    decision: openPos ? 'HOLD_POSITION' : 'WAIT',
    marketSummary: aiResult.marketSummary,
    directionNote: direction.directionNote,
    guardrailReason: aiResult.marketSummary || 'Hold/Wait',
    model: modelUsed,
    tokenFree: false,
    sourceLabel: chain.sourceLabel,
    synthetic: isEstimateOrSynthetic,
    updatedAt: chain.updatedAt,
    checklist: [{ rule: 'AI Decision', status: 'PASS', detail: aiResult.marketSummary }],
    details: buildDetails({
      aiConfidencePct: Number.isFinite(aiResult.confidencePct) ? aiResult.confidencePct : null,
      marketSummary: aiResult.marketSummary,
    }),
    positionUpdates,
  };
}
