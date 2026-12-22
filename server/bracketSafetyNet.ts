import fs from 'node:fs';
import path from 'node:path';

// Server-side bracket safety net: checks open paper positions & pending orders
// against live server LTP quotes so SL/Target/EOD triggers fire even if the tab throttles.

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

const SNAPSHOT_FILE = path.resolve('/tmp', 'td_paper_brackets.json');

const QUOTE_MAX_AGE_MS = 60_000;

let trackedPositions: TrackedPosition[] = [];
let pendingTriggers: SafetyTriggerEvent[] = [];
let stalePositionIds: string[] = [];
let lastCheckAt: string | null = null;
let totalChecks = 0;

function saveSnapshot() {
  try {
    fs.writeFileSync(
      SNAPSHOT_FILE,
      JSON.stringify({ trackedPositions, pendingTriggers, stalePositionIds, lastCheckAt }),
      'utf8'
    );
  } catch {
    // ignore ephemeral fs issues
  }
}

try {
  if (fs.existsSync(SNAPSHOT_FILE)) {
    const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8')) as {
      trackedPositions?: TrackedPosition[];
      pendingTriggers?: SafetyTriggerEvent[];
      stalePositionIds?: string[];
      lastCheckAt?: string | null;
    };
    if (Array.isArray(raw.trackedPositions)) trackedPositions = raw.trackedPositions;
    if (Array.isArray(raw.pendingTriggers)) pendingTriggers = raw.pendingTriggers;
    if (Array.isArray(raw.stalePositionIds)) stalePositionIds = raw.stalePositionIds;
    lastCheckAt = raw.lastCheckAt || null;
  }
} catch {
  // ignore corrupted snapshot
}

export function syncTrackedPositions(positions: TrackedPosition[]): {
  ok: true;
  trackedCount: number;
  triggered: SafetyTriggerEvent[];
  stalePositionIds: string[];
  lastCheckAt: string | null;
} {
  trackedPositions = Array.isArray(positions) ? positions.slice(0, 100) : [];
  const activeIds = new Set(trackedPositions.map((p) => p.id));
  // Drain triggers that correspond to positions being acknowledged/synced
  const delivered = pendingTriggers.filter((t) => activeIds.has(t.positionId));
  pendingTriggers = pendingTriggers.filter((t) => !activeIds.has(t.positionId));
  stalePositionIds = stalePositionIds.filter((id) => activeIds.has(id));
  saveSnapshot();
  return {
    ok: true,
    trackedCount: trackedPositions.length,
    triggered: delivered,
    stalePositionIds,
    lastCheckAt,
  };
}

export function getSafetyNetStatus() {
  return {
    trackedCount: trackedPositions.length,
    pendingTriggersCount: pendingTriggers.length,
    staleCount: stalePositionIds.length,
    stalePositionIds,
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
    if (!trackedPositions.length) {
      stalePositionIds = [];
      return;
    }

    const alreadyTriggered = new Set(pendingTriggers.map((t) => t.positionId));
    const nextStale: string[] = [];
    let changed = false;

    for (const pos of trackedPositions) {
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

      // Time-stop check — only triggers when a fresh quote exists
      if (pos.maxHoldMin && pos.maxHoldMin > 0) {
        const holdMin = (now - new Date(pos.openedAt).getTime()) / 60_000;
        if (holdMin >= pos.maxHoldMin) {
          pendingTriggers.push({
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
        pendingTriggers.push({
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
      nextStale.length !== stalePositionIds.length ||
      nextStale.some((id, i) => stalePositionIds[i] !== id)
    ) {
      stalePositionIds = nextStale;
      changed = true;
    }

    if (changed) saveSnapshot();
  }, 5_000).unref();
}
