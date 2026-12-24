import { getMarketSession } from '../src/lib/fnoCore';
import { getStorageAdapter, getStorageStatus } from './storage';
import { syncRuntimeHolidaysFromCalendar } from './marketRules';

// Server-side bracket safety net scoped per authenticated user: checks open paper
// positions against FRESH server LTP quotes (never relying on cached option ticks)
// every 7s so SL/Target/time-stop (P&L <= +5%)/EOD square-off fire independently of scan interval.
// Enforces idempotent closes so client and server never close a position twice.
// Persists via the single storage adapter (file default or DATABASE_URL).

export interface TrackedPosition {
  id: string;
  symbol: string;
  contractSymbol?: string;
  side: 'BUY' | 'SELL';
  qty: number;
  entryPrice: number;
  sl: number | null;
  target: number | null;
  openedAt: string;
  isOption?: boolean;
  optionType?: 'CE' | 'PE';
  strike?: number;
  expiryIso?: string;
  underlyingSymbol?: string;
  underlyingEntrySpot?: number;
  maxHoldMin?: number;
  dteAtEntry?: number;
}

export interface SafetyTriggerEvent {
  positionId: string;
  symbol: string;
  contractSymbol?: string;
  exitPrice: number;
  reason: string;
  triggeredAt: string;
}

export interface RestoredBracket {
  positionId: string;
  sl: number | null;
  target: number | null;
  maxHoldMin?: number;
}

export interface BracketReconciliationReport {
  reconciledAt: string;
  restored: RestoredBracket[];
  missingBracketIds: string[];
  restoredCount: number;
  flaggedCount: number;
}

interface UserSafetyBucket {
  trackedPositions: TrackedPosition[];
  pendingTriggers: SafetyTriggerEvent[];
  closedPositionIds: string[]; // bounded idempotency ledger
  stalePositionIds: string[];
  missingBracketIds: string[];
  updatedAt: string;
}

interface PersistedBracketsSnapshot {
  users: Record<string, UserSafetyBucket>;
  lastCheckAt: string | null;
}

const BRACKETS_STORAGE_KEY = 'paper_brackets';
const QUOTE_MAX_AGE_MS = 60_000;
const TIME_STOP_MAX_PNL_PCT = 5; // Override #7: time-stop ONLY if unrealized P&L <= +5%
const MAX_USERS = 500;
const MAX_POSITIONS_PER_USER = 100;
const MAX_CLOSED_IDS = 300;
const SAFETY_POLL_MS = 7_000; // within 5–10s per override #7

const userBuckets = new Map<string, UserSafetyBucket>();
const savedBracketsSnapshot = new Map<string, Map<string, RestoredBracket>>();
const reconciledUsers = new Set<string>();
let lastCheckAt: string | null = null;
let totalChecks = 0;

function sanitizeUserId(userId: string): string {
  const clean = String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!clean) throw new Error('Invalid userId for paper position scoping');
  return clean;
}

function getOrCreateBucket(userId: string): UserSafetyBucket {
  const id = sanitizeUserId(userId);
  let bucket = userBuckets.get(id);
  if (!bucket) {
    if (userBuckets.size >= MAX_USERS) {
      let evictKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, b] of userBuckets.entries()) {
        const ts = Date.parse(b.updatedAt) || 0;
        if (b.trackedPositions.length === 0 && ts < oldestTs) {
          oldestTs = ts;
          evictKey = k;
        }
      }
      if (!evictKey) {
        evictKey = userBuckets.keys().next().value ?? null;
      }
      if (evictKey) userBuckets.delete(evictKey);
    }
    bucket = {
      trackedPositions: [],
      pendingTriggers: [],
      closedPositionIds: [],
      stalePositionIds: [],
      missingBracketIds: [],
      updatedAt: new Date().toISOString(),
    };
    userBuckets.set(id, bucket);
  }
  return bucket;
}

function recordClosedId(bucket: UserSafetyBucket, positionId: string): void {
  if (!bucket.closedPositionIds.includes(positionId)) {
    bucket.closedPositionIds.push(positionId);
    if (bucket.closedPositionIds.length > MAX_CLOSED_IDS) {
      bucket.closedPositionIds = bucket.closedPositionIds.slice(-MAX_CLOSED_IDS);
    }
  }
}

async function saveSnapshot(): Promise<void> {
  try {
    const users: Record<string, UserSafetyBucket> = {};
    for (const [k, v] of userBuckets.entries()) {
      users[k] = v;
    }
    await getStorageAdapter().set<PersistedBracketsSnapshot>(BRACKETS_STORAGE_KEY, {
      users,
      lastCheckAt,
    });
  } catch (err) {
    console.warn(
      '[TradeDesk SafetyNet] Failed to persist brackets:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

export async function initBracketSafetyStorage(): Promise<void> {
  userBuckets.clear();
  savedBracketsSnapshot.clear();
  reconciledUsers.clear();
  try {
    const raw = await getStorageAdapter().get<PersistedBracketsSnapshot>(BRACKETS_STORAGE_KEY);
    if (raw?.users && typeof raw.users === 'object') {
      for (const [k, b] of Object.entries(raw.users)) {
        const safeId = String(k).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        if (!safeId || !b || typeof b !== 'object') continue;
        const positions = Array.isArray(b.trackedPositions) ? b.trackedPositions.slice(0, MAX_POSITIONS_PER_USER) : [];
        userBuckets.set(safeId, {
          trackedPositions: positions,
          pendingTriggers: Array.isArray(b.pendingTriggers) ? b.pendingTriggers : [],
          closedPositionIds: Array.isArray(b.closedPositionIds) ? b.closedPositionIds.slice(-MAX_CLOSED_IDS) : [],
          stalePositionIds: Array.isArray(b.stalePositionIds) ? b.stalePositionIds : [],
          missingBracketIds: Array.isArray(b.missingBracketIds) ? b.missingBracketIds : [],
          updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : new Date().toISOString(),
        });
        const bracketMap = new Map<string, RestoredBracket>();
        for (const p of positions) {
          if (p.id && (p.sl !== null || p.target !== null || (p.maxHoldMin && p.maxHoldMin > 0))) {
            bracketMap.set(p.id, {
              positionId: p.id,
              sl: p.sl,
              target: p.target,
              maxHoldMin: p.maxHoldMin,
            });
          }
        }
        savedBracketsSnapshot.set(safeId, bracketMap);
      }
    }
    lastCheckAt = raw?.lastCheckAt || null;
  } catch {
    // ignore corrupted snapshot; next sync will flag positions without saved brackets
  }
}

/**
 * Simulates a server restart by wiping in-memory state and reloading from the active storage adapter.
 */
export async function simulateRestartForTest(): Promise<void> {
  await initBracketSafetyStorage();
}

export function reconcilePositionsWithSavedBrackets(
  userId: string,
  positions: TrackedPosition[]
): BracketReconciliationReport {
  const safeId = sanitizeUserId(userId);
  const saved = savedBracketsSnapshot.get(safeId) || new Map<string, RestoredBracket>();
  const restored: RestoredBracket[] = [];
  const missingBracketIds: string[] = [];

  for (const pos of positions) {
    const savedBr = saved.get(pos.id);
    if (savedBr) {
      restored.push(savedBr);
    } else {
      missingBracketIds.push(pos.id);
    }
  }

  return {
    reconciledAt: new Date().toISOString(),
    restored,
    missingBracketIds,
    restoredCount: restored.length,
    flaggedCount: missingBracketIds.length,
  };
}

export async function syncTrackedPositions(
  userId: string,
  positions: TrackedPosition[],
  closedAckIds?: string[]
): Promise<{
  ok: true;
  userId: string;
  trackedCount: number;
  triggered: SafetyTriggerEvent[];
  stalePositionIds: string[];
  missingBracketIds: string[];
  reconciliation: BracketReconciliationReport | null;
  lastCheckAt: string | null;
  storageMode: 'file' | 'database';
  isTemporary: boolean;
  storageWarning: string | null;
}> {
  const safeId = sanitizeUserId(userId);
  const bucket = getOrCreateBucket(safeId);

  if (Array.isArray(closedAckIds)) {
    for (const cid of closedAckIds) {
      if (typeof cid === 'string' && cid) recordClosedId(bucket, cid);
    }
  }

  const closedSet = new Set(bucket.closedPositionIds);
  const incoming = (Array.isArray(positions) ? positions.slice(0, MAX_POSITIONS_PER_USER) : []).filter(
    (p) => p && typeof p.id === 'string' && !closedSet.has(p.id)
  );

  let reconciliation: BracketReconciliationReport | null = null;
  if (!reconciledUsers.has(safeId)) {
    reconciledUsers.add(safeId);
    reconciliation = reconcilePositionsWithSavedBrackets(safeId, incoming);
    bucket.missingBracketIds = reconciliation.missingBracketIds;
  } else {
    const activeById = new Map(incoming.map((p) => [p.id, p]));
    bucket.missingBracketIds = bucket.missingBracketIds.filter((id) => {
      const p = activeById.get(id);
      return p && p.sl === null && p.target === null;
    });
  }

  const restoredById = new Map((reconciliation?.restored || []).map((r) => [r.positionId, r]));
  bucket.trackedPositions = incoming.map((p) => {
    const r = restoredById.get(p.id);
    if (r && p.sl === null && p.target === null) {
      return { ...p, sl: r.sl, target: r.target, maxHoldMin: r.maxHoldMin ?? p.maxHoldMin };
    }
    return p;
  });

  bucket.updatedAt = new Date().toISOString();
  const activeIds = new Set(bucket.trackedPositions.map((p) => p.id));
  const delivered = bucket.pendingTriggers.filter(
    (t) => activeIds.has(t.positionId) && !closedSet.has(t.positionId)
  );
  // Idempotency: mark delivered trigger IDs as closed so they can never fire or deliver twice
  for (const d of delivered) {
    recordClosedId(bucket, d.positionId);
  }
  bucket.pendingTriggers = bucket.pendingTriggers.filter(
    (t) => !activeIds.has(t.positionId) && !closedSet.has(t.positionId)
  );
  bucket.stalePositionIds = bucket.stalePositionIds.filter((id) => activeIds.has(id));
  await saveSnapshot();

  const storage = getStorageStatus();
  return {
    ok: true,
    userId: safeId,
    trackedCount: bucket.trackedPositions.length,
    triggered: delivered,
    stalePositionIds: bucket.stalePositionIds,
    missingBracketIds: [...bucket.missingBracketIds],
    reconciliation,
    lastCheckAt,
    storageMode: storage.mode,
    isTemporary: storage.isTemporary,
    storageWarning: storage.warning,
  };
}

export function getSafetyNetStatus(userId?: string) {
  const storage = getStorageStatus();
  if (userId) {
    const safeId = sanitizeUserId(userId);
    const bucket = userBuckets.get(safeId);
    return {
      userId: safeId,
      trackedCount: bucket ? bucket.trackedPositions.length : 0,
      pendingTriggersCount: bucket ? bucket.pendingTriggers.length : 0,
      staleCount: bucket ? bucket.stalePositionIds.length : 0,
      stalePositionIds: bucket ? [...bucket.stalePositionIds] : [],
      missingBracketIds: bucket ? [...bucket.missingBracketIds] : [],
      lastCheckAt,
      totalChecks,
      storageMode: storage.mode,
      isTemporary: storage.isTemporary,
      storageWarning: storage.warning,
    };
  }
  let trackedCount = 0;
  let pendingTriggersCount = 0;
  let staleCount = 0;
  let missingBracketCount = 0;
  for (const bucket of userBuckets.values()) {
    trackedCount += bucket.trackedPositions.length;
    pendingTriggersCount += bucket.pendingTriggers.length;
    staleCount += bucket.stalePositionIds.length;
    missingBracketCount += bucket.missingBracketIds.length;
  }
  return {
    trackedCount,
    pendingTriggersCount,
    staleCount,
    missingBracketCount,
    activeUsers: userBuckets.size,
    lastCheckAt,
    totalChecks,
    storageMode: storage.mode,
    isTemporary: storage.isTemporary,
    storageWarning: storage.warning,
  };
}

export interface FreshQuoteLookup {
  ltp: number;
  ts: number; // epoch ms when quote was fetched
}

function getUnrealizedPnlPct(pos: TrackedPosition, ltp: number): number {
  if (!pos.entryPrice || pos.entryPrice <= 0) return 0;
  return pos.side === 'BUY'
    ? ((ltp - pos.entryPrice) / pos.entryPrice) * 100
    : ((pos.entryPrice - ltp) / pos.entryPrice) * 100;
}

/**
 * Pure single-pass bracket evaluator used by both the live 7s loop and deterministic unit tests.
 */
export async function evaluateBracketTriggersOnce(params: {
  getQuote: (symbol: string) => FreshQuoteLookup | null;
  fetchFreshOptionQuote?: (pos: TrackedPosition) => Promise<FreshQuoteLookup | null>;
  nowMs?: number;
  isEodOverride?: boolean;
}): Promise<{ triggered: SafetyTriggerEvent[]; staleCount: number }> {
  const now = params.nowMs ?? Date.now();
  syncRuntimeHolidaysFromCalendar();
  totalChecks++;
  lastCheckAt = new Date(now).toISOString();
  const emitted: SafetyTriggerEvent[] = [];
  let staleCount = 0;

  if (userBuckets.size === 0) return { triggered: emitted, staleCount };

  let changed = false;

  for (const bucket of userBuckets.values()) {
    if (!bucket.trackedPositions.length) {
      if (bucket.stalePositionIds.length > 0) {
        bucket.stalePositionIds = [];
        changed = true;
      }
      continue;
    }

    const alreadyTriggered = new Set([
      ...bucket.pendingTriggers.map((t) => t.positionId),
      ...bucket.closedPositionIds,
    ]);
    const nextStale: string[] = [];

    for (const pos of bucket.trackedPositions) {
      if (alreadyTriggered.has(pos.id)) continue;

      const symUpper = String(pos.symbol || '').toUpperCase();
      const marketGroup: 'INDEX' | 'MCX' = symUpper.startsWith('MCX_') ? 'MCX' : 'INDEX';
      const exchange: 'NSE' | 'BSE' | 'MCX' =
        marketGroup === 'MCX' ? 'MCX' : symUpper === 'SENSEX' ? 'BSE' : 'NSE';
      const todayIst = new Date(now + 19_800_000).toISOString().slice(0, 10);
      const isExpiringContract = Boolean(pos.expiryIso && pos.expiryIso.slice(0, 10) === todayIst);
      const session = getMarketSession(marketGroup, new Date(now), exchange, {
        symbol: symUpper,
        isExpiringContract,
      });
      // Do not close or mark stale while that market is closed (weekend, holiday, off-hours).
      if (!session.isOpen) {
        continue;
      }

      let q: FreshQuoteLookup | null = null;
      if (pos.isOption && params.fetchFreshOptionQuote) {
        try {
          q = await params.fetchFreshOptionQuote(pos);
        } catch {
          q = null;
        }
      } else {
        const lookupKey = pos.isOption && pos.contractSymbol ? pos.contractSymbol : pos.symbol;
        q = params.getQuote(lookupKey);
      }

      const isFresh =
        q !== null &&
        Number.isFinite(q.ltp) &&
        q.ltp > 0 &&
        Number.isFinite(q.ts) &&
        now - q.ts <= QUOTE_MAX_AGE_MS;

      if (!q || !isFresh) {
        nextStale.push(pos.id);
        staleCount++;
        continue;
      }

      const ltp = q.ltp;
      const pnlPct = getUnrealizedPnlPct(pos, ltp);
      const isEod =
        params.isEodOverride !== undefined
          ? params.isEodOverride
          : Boolean(pos.isOption && session.isEodSquareOff);

      let reason: string | null = null;
      if (pos.side === 'BUY') {
        if (pos.sl !== null && ltp <= pos.sl) reason = 'Stop-Loss Hit';
        else if (pos.target !== null && ltp >= pos.target) reason = 'Target Hit';
      } else {
        if (pos.sl !== null && ltp >= pos.sl) reason = 'Stop-Loss Hit';
        else if (pos.target !== null && ltp <= pos.target) reason = 'Target Hit';
      }

      if (!reason && isEod) {
        reason = 'EOD Square-Off';
      }

      if (!reason && pos.maxHoldMin && pos.maxHoldMin > 0) {
        const holdMin = (now - new Date(pos.openedAt).getTime()) / 60_000;
        // Override #7 / spec: Time-Stop triggers ONLY when P&L <= +5%
        if (holdMin >= pos.maxHoldMin && pnlPct <= TIME_STOP_MAX_PNL_PCT) {
          reason = 'Algo Time-Stop';
        }
      }

      if (reason) {
        const ev: SafetyTriggerEvent = {
          positionId: pos.id,
          symbol: pos.symbol,
          contractSymbol: pos.contractSymbol,
          exitPrice: ltp,
          reason,
          triggeredAt: new Date(now).toISOString(),
        };
        bucket.pendingTriggers.push(ev);
        alreadyTriggered.add(pos.id);
        emitted.push(ev);
        changed = true;
      }
    }

    if (
      nextStale.length !== bucket.stalePositionIds.length ||
      nextStale.some((id, i) => bucket.stalePositionIds[i] !== id)
    ) {
      bucket.stalePositionIds = nextStale;
      changed = true;
    }
  }

  if (changed) {
    await saveSnapshot();
  }

  return { triggered: emitted, staleCount };
}

let pollInFlight = false;

export function startBracketSafetyLoop(
  getQuote: (symbol: string) => FreshQuoteLookup | null,
  fetchFreshOptionQuote?: (pos: TrackedPosition) => Promise<FreshQuoteLookup | null>
): void {
  setInterval(() => {
    if (pollInFlight) return;
    pollInFlight = true;
    evaluateBracketTriggersOnce({ getQuote, fetchFreshOptionQuote })
      .catch(() => {})
      .finally(() => {
        pollInFlight = false;
      });
  }, SAFETY_POLL_MS).unref();
}

