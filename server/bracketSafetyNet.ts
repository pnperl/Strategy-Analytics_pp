import fs from 'node:fs';
import path from 'node:path';

// Server-side bracket safety net scoped per authenticated user: checks open paper
// positions against live server LTP quotes so SL/Target/time-stop triggers fire
// without leaking positions across users.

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

interface UserSafetyBucket {
  trackedPositions: TrackedPosition[];
  pendingTriggers: SafetyTriggerEvent[];
  stalePositionIds: string[];
  updatedAt: string;
}

const SNAPSHOT_FILE = path.resolve('/tmp', 'td_paper_brackets_v2.json');
const QUOTE_MAX_AGE_MS = 60_000;
const MAX_USERS = 500;
const MAX_POSITIONS_PER_USER = 100;

const userBuckets = new Map<string, UserSafetyBucket>();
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
      // Evict the oldest bucket with no tracked positions, or oldest overall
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
      stalePositionIds: [],
      updatedAt: new Date().toISOString(),
    };
    userBuckets.set(id, bucket);
  }
  return bucket;
}

function saveSnapshot() {
  try {
    const users: Record<string, UserSafetyBucket> = {};
    for (const [k, v] of userBuckets.entries()) {
      users[k] = v;
    }
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify({ users, lastCheckAt }), 'utf8');
  } catch {
    // ignore ephemeral fs issues
  }
}

try {
  if (fs.existsSync(SNAPSHOT_FILE)) {
    const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8')) as {
      users?: Record<string, UserSafetyBucket>;
      lastCheckAt?: string | null;
    };
    if (raw.users && typeof raw.users === 'object') {
      for (const [k, b] of Object.entries(raw.users)) {
        const safeId = String(k).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        if (!safeId || !b || typeof b !== 'object') continue;
        userBuckets.set(safeId, {
          trackedPositions: Array.isArray(b.trackedPositions) ? b.trackedPositions.slice(0, MAX_POSITIONS_PER_USER) : [],
          pendingTriggers: Array.isArray(b.pendingTriggers) ? b.pendingTriggers : [],
          stalePositionIds: Array.isArray(b.stalePositionIds) ? b.stalePositionIds : [],
          updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : new Date().toISOString(),
        });
      }
    }
    lastCheckAt = raw.lastCheckAt || null;
  }
} catch {
  // ignore corrupted snapshot
}

export function syncTrackedPositions(
  userId: string,
  positions: TrackedPosition[]
): {
  ok: true;
  userId: string;
  trackedCount: number;
  triggered: SafetyTriggerEvent[];
  stalePositionIds: string[];
  lastCheckAt: string | null;
} {
  const safeId = sanitizeUserId(userId);
  const bucket = getOrCreateBucket(safeId);
  bucket.trackedPositions = Array.isArray(positions) ? positions.slice(0, MAX_POSITIONS_PER_USER) : [];
  bucket.updatedAt = new Date().toISOString();
  const activeIds = new Set(bucket.trackedPositions.map((p) => p.id));
  const delivered = bucket.pendingTriggers.filter((t) => activeIds.has(t.positionId));
  bucket.pendingTriggers = bucket.pendingTriggers.filter((t) => !activeIds.has(t.positionId));
  bucket.stalePositionIds = bucket.stalePositionIds.filter((id) => activeIds.has(id));
  saveSnapshot();
  return {
    ok: true,
    userId: safeId,
    trackedCount: bucket.trackedPositions.length,
    triggered: delivered,
    stalePositionIds: bucket.stalePositionIds,
    lastCheckAt,
  };
}

export function getSafetyNetStatus(userId?: string) {
  if (userId) {
    const safeId = sanitizeUserId(userId);
    const bucket = userBuckets.get(safeId);
    return {
      userId: safeId,
      trackedCount: bucket ? bucket.trackedPositions.length : 0,
      pendingTriggersCount: bucket ? bucket.pendingTriggers.length : 0,
      staleCount: bucket ? bucket.stalePositionIds.length : 0,
      stalePositionIds: bucket ? [...bucket.stalePositionIds] : [],
      lastCheckAt,
      totalChecks,
    };
  }
  // Aggregate counts only (never expose user IDs or individual positions)
  let trackedCount = 0;
  let pendingTriggersCount = 0;
  let staleCount = 0;
  for (const bucket of userBuckets.values()) {
    trackedCount += bucket.trackedPositions.length;
    pendingTriggersCount += bucket.pendingTriggers.length;
    staleCount += bucket.stalePositionIds.length;
  }
  return {
    trackedCount,
    pendingTriggersCount,
    staleCount,
    activeUsers: userBuckets.size,
    lastCheckAt,
    totalChecks,
  };
}

export interface FreshQuoteLookup {
  ltp: number;
  ts: number; // epoch ms when quote was fetched
}

export function startBracketSafetyLoop(
  getQuote: (symbol: string) => FreshQuoteLookup | null
): void {
  setInterval(() => {
    totalChecks++;
    const now = Date.now();
    lastCheckAt = new Date(now).toISOString();
    if (userBuckets.size === 0) return;

    let changed = false;

    for (const bucket of userBuckets.values()) {
      if (!bucket.trackedPositions.length) {
        if (bucket.stalePositionIds.length > 0) {
          bucket.stalePositionIds = [];
          changed = true;
        }
        continue;
      }

      const alreadyTriggered = new Set(bucket.pendingTriggers.map((t) => t.positionId));
      const nextStale: string[] = [];

      for (const pos of bucket.trackedPositions) {
        if (alreadyTriggered.has(pos.id)) continue;

        // Require a real, fresh quote (<= 60s old). Never exit at entry price!
        const lookupKey = pos.isOption && pos.contractSymbol ? pos.contractSymbol : pos.symbol;
        const q = getQuote(lookupKey);
        const isFresh =
          q !== null &&
          Number.isFinite(q.ltp) &&
          q.ltp > 0 &&
          Number.isFinite(q.ts) &&
          now - q.ts <= QUOTE_MAX_AGE_MS;

        if (!isFresh) {
          nextStale.push(pos.id);
          continue;
        }

        const ltp = q.ltp;

        if (pos.maxHoldMin && pos.maxHoldMin > 0) {
          const holdMin = (now - new Date(pos.openedAt).getTime()) / 60_000;
          if (holdMin >= pos.maxHoldMin) {
            bucket.pendingTriggers.push({
              positionId: pos.id,
              symbol: pos.symbol,
              contractSymbol: pos.contractSymbol,
              exitPrice: ltp,
              reason: `Server Time-Stop (${Math.round(holdMin)}m ≥ ${pos.maxHoldMin}m)`,
              triggeredAt: new Date(now).toISOString(),
            });
            changed = true;
            continue;
          }
        }

        let reason: string | null = null;
        if (pos.side === 'BUY') {
          if (pos.sl !== null && ltp <= pos.sl) reason = 'Server Stop-Loss hit';
          else if (pos.target !== null && ltp >= pos.target) reason = 'Server Target hit';
        } else {
          if (pos.sl !== null && ltp >= pos.sl) reason = 'Server Stop-Loss hit';
          else if (pos.target !== null && ltp <= pos.target) reason = 'Server Target hit';
        }

        if (reason) {
          bucket.pendingTriggers.push({
            positionId: pos.id,
            symbol: pos.symbol,
            contractSymbol: pos.contractSymbol,
            exitPrice: ltp,
            reason,
            triggeredAt: new Date(now).toISOString(),
          });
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

    if (changed) saveSnapshot();
  }, 5_000).unref();
}
