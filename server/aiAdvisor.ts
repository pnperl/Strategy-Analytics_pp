import { GoogleGenAI } from '@google/genai';

// Server-side AI Trade Advisor using @google/genai Interactions API
// Features:
// - Per-minute RPM tracking
// - Auto model failover: gemini-3.5-flash-lite <-> gemini-helium on 429/quota/503
// - Adaptive cooldowns + retry-delay parsing
// - Short TTL cache ONLY on non-actionable WAIT / HOLD_POSITION results
// - In-flight request deduplication
// - Compact structured JSON output via response_format

export const MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;
export type ModelId = (typeof MODELS)[number];

interface ModelState {
  rpmTimestamps: number[];
  cooldownUntil: number;
  calls: number;
  errors: number;
  lastError: string | null;
}

const modelStates: Record<ModelId, ModelState> = {
  'gemini-3.5-flash-lite': { rpmTimestamps: [], cooldownUntil: 0, calls: 0, errors: 0, lastError: null },
  'gemini-helium': { rpmTimestamps: [], cooldownUntil: 0, calls: 0, errors: 0, lastError: null },
};

let activeModelIdx = 0;
let cacheHits = 0;
let dedupeHits = 0;
let fastPathSkips = 0;

const waitCache = new Map<string, { expiresAt: number; payload: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();
const WAIT_CACHE_TTL_MS = 45_000;

let sharedAi: GoogleGenAI | null = null;
export function getGeminiClient(): GoogleGenAI | null {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAi;
}
function getClient(): GoogleGenAI | null {
  return getGeminiClient();
}

function pruneRpm(state: ModelState, now = Date.now()): number {
  const cutoff = now - 60_000;
  state.rpmTimestamps = state.rpmTimestamps.filter((t) => t > cutoff);
  return state.rpmTimestamps.length;
}

export function parseRetryDelayMs(errText: string): number {
  const m = errText.match(/retry[^\d]{0,16}(\d+(?:\.\d+)?)\s*(s|sec|seconds|ms)?/i);
  if (!m) return 25_000;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 25_000;
  return m[2]?.toLowerCase() === 'ms' ? Math.min(120_000, val) : Math.min(120_000, val * 1000);
}

function pickAvailableModel(): ModelId {
  const now = Date.now();
  for (let i = 0; i < MODELS.length; i++) {
    const idx = (activeModelIdx + i) % MODELS.length;
    const id = MODELS[idx];
    if (modelStates[id].cooldownUntil <= now) {
      activeModelIdx = idx;
      return id;
    }
  }
  // All cooling down — pick earliest expiring
  return MODELS.slice().sort((a, b) => modelStates[a].cooldownUntil - modelStates[b].cooldownUntil)[0];
}

export function getAiTelemetry() {
  const now = Date.now();
  return {
    configured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    activeModel: MODELS[activeModelIdx],
    cacheHits,
    dedupeHits,
    fastPathSkips,
    models: MODELS.map((id) => {
      const s = modelStates[id];
      const rpm = pruneRpm(s, now);
      return {
        model: id,
        rpm,
        cooldownSec: s.cooldownUntil > now ? Math.ceil((s.cooldownUntil - now) / 1000) : 0,
        calls: s.calls,
        errors: s.errors,
        lastError: s.lastError,
      };
    }),
  };
}

export interface TradePlanRequest {
  symbol: string;
  spot: number;
  dayChgPct: number;
  pcr: number;
  maxPain: number;
  expiry: string;
  dte: number;
  bias: string;
  score: number;
  confidence: number;
  rsi14: number | null;
  ema9: number | null;
  ema21: number | null;
  oiFlow: string;
  nearestS1: number | null;
  nearestR1: number | null;
  suggestedContract?: string | null;
  suggestedLtp?: number | null;
  suggestedDelta?: number | null;
  slPct: number;
  targetPct: number;
  fastPathReason?: string | null;
}

export interface TradePlanResponse {
  action: 'BUY_CE' | 'BUY_PE' | 'WAIT';
  direction: 'BULL' | 'BEAR' | 'NEUTRAL';
  confidence: number;
  suggestedStrike: string;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  riskReward: number;
  rationale: string[];
  riskWarnings: string[];
  modelUsed: string;
  estimateLabel?: 'model estimate';
  cached?: boolean;
  fastPath?: boolean;
}

const TRADE_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['BUY_CE', 'BUY_PE', 'WAIT'] },
    direction: { type: 'string', enum: ['BULL', 'BEAR', 'NEUTRAL'] },
    confidence: { type: 'number' },
    suggestedStrike: { type: 'string' },
    entryPrice: { type: 'number' },
    stopLoss: { type: 'number' },
    targetPrice: { type: 'number' },
    riskReward: { type: 'number' },
    rationale: { type: 'array', items: { type: 'string' } },
    riskWarnings: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'action',
    'direction',
    'confidence',
    'suggestedStrike',
    'entryPrice',
    'stopLoss',
    'targetPrice',
    'riskReward',
    'rationale',
    'riskWarnings',
  ],
};

async function runWithFailover<T>(
  prompt: string,
  systemInstruction: string,
  schema: Record<string, unknown>,
  cacheKey: string,
  isCacheableResult: (parsed: T) => boolean
): Promise<{ data: T; modelUsed: string; cached: boolean }> {
  const cached = waitCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    cacheHits++;
    return { data: cached.payload as T, modelUsed: 'cache', cached: true };
  }

  const existing = inFlight.get(cacheKey);
  if (existing) {
    dedupeHits++;
    return (await existing) as { data: T; modelUsed: string; cached: boolean };
  }

  const ai = getClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }

  const promise = (async () => {
    let lastErr = 'Unable to reach AI advisor.';
    for (let attempt = 0; attempt < MODELS.length; attempt++) {
      const model = pickAvailableModel();
      const st = modelStates[model];
      try {
        st.rpmTimestamps.push(Date.now());
        st.calls++;
        const interaction = await ai.interactions.create({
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
            schema,
          },
          store: false,
        });
        const text = interaction.output_text?.trim();
        if (!text) throw new Error(`Empty response from ${model}`);
        const parsed = JSON.parse(text) as T;
        if (isCacheableResult(parsed)) {
          waitCache.set(cacheKey, {
            expiresAt: Date.now() + WAIT_CACHE_TTL_MS,
            payload: parsed,
          });
        }
        return { data: parsed, modelUsed: model, cached: false };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastErr = msg;
        st.errors++;
        st.lastError = msg.slice(0, 140);
        if (/429|RESOURCE_EXHAUSTED|quota|503|UNAVAILABLE/i.test(msg)) {
          st.cooldownUntil = Date.now() + parseRetryDelayMs(msg);
          activeModelIdx = (activeModelIdx + 1) % MODELS.length;
          continue;
        }
        throw err;
      }
    }
    throw new Error(lastErr);
  })();

  inFlight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inFlight.delete(cacheKey);
  }
}

export async function generateTradePlan(req: TradePlanRequest): Promise<TradePlanResponse> {
  // Zero-token deterministic fast-path check
  if (req.fastPathReason) {
    fastPathSkips++;
    const entry = Number(req.suggestedLtp || 0);
    return {
      action: 'WAIT',
      direction: req.bias === 'BULL' ? 'BULL' : req.bias === 'BEAR' ? 'BEAR' : 'NEUTRAL',
      confidence: Math.round(req.confidence),
      suggestedStrike: req.suggestedContract || `${req.symbol} — no entry`,
      entryPrice: entry,
      stopLoss: 0,
      targetPrice: 0,
      riskReward: 0,
      rationale: [
        `Zero-token guardrail fast-path skipped AI call: ${req.fastPathReason}.`,
        `Spot trend ${req.dayChgPct >= 0 ? '+' : ''}${req.dayChgPct.toFixed(2)}% · PCR ${req.pcr.toFixed(2)} · OI flow: ${req.oiFlow}.`,
      ],
      riskWarnings: ['Capital protection rule active — waiting for clean setup.'],
      modelUsed: 'deterministic-fast-path',
      fastPath: true,
    };
  }

  const compactPayload = {
    sym: req.symbol,
    spot: req.spot,
    chg: req.dayChgPct,
    pcr: req.pcr,
    mp: req.maxPain,
    exp: req.expiry,
    dte: req.dte,
    bias: req.bias,
    sc: req.score,
    conf: req.confidence,
    rsi: req.rsi14,
    e9: req.ema9,
    e21: req.ema21,
    oi: req.oiFlow,
    s1: req.nearestS1,
    r1: req.nearestR1,
    leg: req.suggestedContract || 'ATM/slight-ITM',
    ltp: req.suggestedLtp || 0,
    dl: req.suggestedDelta || 0.56,
    slP: req.slPct,
    tgP: Math.max(req.targetPct, Number((req.slPct * 1.6).toFixed(1))),
  };

  const oiKey = String(req.oiFlow || 'none').toLowerCase().replace(/\s+/g, '_').slice(0, 24);
  const legKey = String(req.suggestedContract || 'auto').toUpperCase().replace(/\s+/g, '_');
  const premKey = Number.isFinite(Number(req.suggestedLtp)) ? Number(req.suggestedLtp).toFixed(2) : '0';
  const cacheKey = `plan:${req.symbol}:${Math.round(req.spot)}:${req.bias}:${req.dte}:${legKey}:${premKey}:${oiKey}:${Number(req.pcr || 0).toFixed(2)}`;
  const sys =
    'You are a concise Indian F&O & MCX options risk advisor. Return strict JSON. Lock entryPrice exactly to the provided ltp. Keep stop/target within nearest S1/R1 mapped by delta. Enforce minimum R:R >= 1.6 for BUY_CE/BUY_PE trades. Prefer slight-ITM strikes. Keep rationale to 2-4 crisp bullets and riskWarnings to 1-2 crisp warnings. Do not fabricate broker orders.';
  const prompt = `Analyze setup JSON and produce trade plan (all numeric outputs are model estimates): ${JSON.stringify(compactPayload)}`;

  const res = await runWithFailover<Omit<TradePlanResponse, 'modelUsed' | 'cached'>>(
    prompt,
    sys,
    TRADE_PLAN_SCHEMA,
    cacheKey,
    (p) => p.action === 'WAIT'
  );

  // Lock entryPrice to provided suggestedLtp, clamp SL/Target inside nearest S1/R1 mapped via delta, and enforce R:R >= 1.6
  const d = { ...res.data };
  const lockedLtp = req.suggestedLtp != null && Number.isFinite(req.suggestedLtp) && req.suggestedLtp > 0 ? Number(req.suggestedLtp) : 0;
  if (d.action !== 'WAIT') {
    const entry = lockedLtp > 0 ? lockedLtp : d.entryPrice;
    d.entryPrice = Number(entry.toFixed(2));
    if (d.entryPrice > 0) {
      const absDelta = Math.max(0.15, Math.min(0.95, Math.abs(Number(req.suggestedDelta ?? 0.5))));
      let sl = d.stopLoss > 0 && d.stopLoss < d.entryPrice ? d.stopLoss : d.entryPrice * (1 - req.slPct / 100);
      let tg = d.targetPrice > d.entryPrice ? d.targetPrice : d.entryPrice * (1 + Math.max(req.targetPct, req.slPct * 1.6) / 100);

      // Clamp stop/target against nearest S1/R1 mapped onto option premium
      const isCall = d.action === 'BUY_CE';
      if (isCall) {
        if (req.nearestS1 != null && Number.isFinite(req.nearestS1) && req.nearestS1 < req.spot) {
          const optSlFloor = Math.max(0.05, d.entryPrice - (req.spot - req.nearestS1) * absDelta);
          if (sl < optSlFloor) {
            sl = optSlFloor;
            d.riskWarnings = [...(d.riskWarnings || []), 'Stop-loss clamped to S1 option-equivalent level (model estimate).'];
          }
        }
        if (req.nearestR1 != null && Number.isFinite(req.nearestR1) && req.nearestR1 > req.spot) {
          const optTgCap = d.entryPrice + (req.nearestR1 - req.spot) * absDelta;
          if (tg > optTgCap) {
            tg = optTgCap;
            d.riskWarnings = [...(d.riskWarnings || []), 'Target clamped to R1 option-equivalent level (model estimate).'];
          }
        }
      } else if (d.action === 'BUY_PE') {
        if (req.nearestR1 != null && Number.isFinite(req.nearestR1) && req.nearestR1 > req.spot) {
          const optSlFloor = Math.max(0.05, d.entryPrice - (req.nearestR1 - req.spot) * absDelta);
          if (sl < optSlFloor) {
            sl = optSlFloor;
            d.riskWarnings = [...(d.riskWarnings || []), 'Stop-loss clamped to R1 option-equivalent level (model estimate).'];
          }
        }
        if (req.nearestS1 != null && Number.isFinite(req.nearestS1) && req.nearestS1 < req.spot) {
          const optTgCap = d.entryPrice + (req.spot - req.nearestS1) * absDelta;
          if (tg > optTgCap) {
            tg = optTgCap;
            d.riskWarnings = [...(d.riskWarnings || []), 'Target clamped to S1 option-equivalent level (model estimate).'];
          }
        }
      }

      const risk = Math.max(d.entryPrice - sl, 0.05);
      const rr = (tg - d.entryPrice) / risk;
      if (rr < 1.6) {
        d.action = 'WAIT';
        d.riskWarnings = [...(d.riskWarnings || []), `Rejected to WAIT: S1/R1-clamped R:R (${rr.toFixed(2)}) is below minimum 1.6.`];
      }
      d.stopLoss = Number(sl.toFixed(2));
      d.targetPrice = Number(tg.toFixed(2));
      d.riskReward = Number(rr.toFixed(2));
    }
  }

  return { ...d, estimateLabel: 'model estimate', modelUsed: res.modelUsed, cached: res.cached };
}

export interface MarketScanItemInput {
  symbol: string;
  spot: number;
  dayChgPct: number;
  pcr: number;
  bias: string;
  score: number;
  confidence: number;
  dte: number;
  oiFlow: string;
  contract?: string | null;
  ltp?: number | null;
  blockedReason?: string | null;
}

export interface MarketScanResult {
  summary: string;
  topPicks: Array<{
    symbol: string;
    action: 'BUY_CE' | 'BUY_PE' | 'WAIT';
    confidence: number;
    strike: string;
    reason: string;
  }>;
  fastPathSkipped: number;
  modelUsed: string;
  cached: boolean;
}

const MARKET_SCAN_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    topPicks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          symbol: { type: 'string' },
          action: { type: 'string', enum: ['BUY_CE', 'BUY_PE', 'WAIT'] },
          confidence: { type: 'number' },
          strike: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['symbol', 'action', 'confidence', 'strike', 'reason'],
      },
    },
  },
  required: ['summary', 'topPicks'],
};

export async function generateMarketScan(items: MarketScanItemInput[]): Promise<MarketScanResult> {
  const actionable = items.filter((it) => !it.blockedReason && it.bias !== 'NEUTRAL');
  const skippedCount = items.length - actionable.length;
  fastPathSkips += skippedCount;

  if (actionable.length === 0) {
    return {
      summary: `Zero-token fast-path evaluated ${items.length} symbol(s). All are currently blocked by guardrails, sideways chop, or closed session — skipped AI call to save quota.`,
      topPicks: items.slice(0, 5).map((it) => ({
        symbol: it.symbol,
        action: 'WAIT',
        confidence: Math.round(it.confidence),
        strike: it.contract || '–',
        reason: it.blockedReason || 'Neutral / sideways chop',
      })),
      fastPathSkipped: skippedCount,
      modelUsed: 'deterministic-fast-path',
      cached: false,
    };
  }

  const compact = actionable.map((i) => ({
    s: i.symbol,
    px: i.spot,
    c: i.dayChgPct,
    pcr: i.pcr,
    b: i.bias,
    sc: i.score,
    cf: i.confidence,
    dte: i.dte,
    oi: i.oiFlow,
    leg: i.contract || '',
    ltp: i.ltp || 0,
  }));

  const cacheKey = `scan:${compact.map((x) => `${x.s}:${x.b}:${Math.round(x.cf)}`).join('|')}`;
  const sys =
    'Rank Indian F&O/MCX option setups conservatively. Return concise JSON with summary (1-2 sentences) and topPicks (max 5). Recommend WAIT when conviction is weak.';
  const prompt = `Scan setups: ${JSON.stringify(compact)}`;

  const res = await runWithFailover<{ summary: string; topPicks: MarketScanResult['topPicks'] }>(
    prompt,
    sys,
    MARKET_SCAN_SCHEMA,
    cacheKey,
    (p) => p.topPicks.every((x) => x.action === 'WAIT')
  );

  return {
    summary: res.data.summary,
    topPicks: res.data.topPicks,
    fastPathSkipped: skippedCount,
    modelUsed: res.modelUsed,
    cached: res.cached,
  };
}
