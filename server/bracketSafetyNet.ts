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

let trackedPositions: TrackedPosition[] = [];
let pendingTriggers: SafetyTriggerEvent[] = [];
let lastCheckAt: string | null = null;
let totalChecks = 0;

function saveSnapshot() {
  try {
    fs.writeFileSync(
      SNAPSHOT_FILE,
      JSON.stringify({ trackedPositions, pendingTriggers, lastCheckAt }),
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
      lastCheckAt?: string | null;
    };
    if (Array.isArray(raw.trackedPositions)) trackedPositions = raw.trackedPositions;
    if (Array.isArray(raw.pendingTriggers)) pendingTriggers = raw.pendingTriggers;
    lastCheckAt = raw.lastCheckAt || null;
  }
} catch {
  // ignore corrupted snapshot
}

export function syncTrackedPositions(positions: TrackedPosition[]): {
  ok: true;
  trackedCount: number;
  triggered: SafetyTriggerEvent[];
  lastCheckAt: string | null;
} {
  trackedPositions = Array.isArray(positions) ? positions.slice(0, 100) : [];
  const activeIds = new Set(trackedPositions.map((p) => p.id));
  // Drain triggers that correspond to positions being acknowledged/synced
  const delivered = pendingTriggers.filter((t) => activeIds.has(t.positionId));
  pendingTriggers = pendingTriggers.filter((t) => !activeIds.has(t.positionId));
  saveSnapshot();
  return {
    ok: true,
    trackedCount: trackedPositions.length,
    triggered: delivered,
    lastCheckAt,
  };
}

export function getSafetyNetStatus() {
  return {
    trackedCount: trackedPositions.length,
    pendingTriggersCount: pendingTriggers.length,
    lastCheckAt,
    totalChecks,
  };
}

export function startBracketSafetyLoop(getLtp: (symbol: string) => number | null): void {
  setInterval(() => {
    totalChecks++;
    lastCheckAt = new Date().toISOString();
    if (!trackedPositions.length) return;

    const alreadyTriggered = new Set(pendingTriggers.map((t) => t.positionId));
    let changed = false;

    for (const pos of trackedPositions) {
      if (alreadyTriggered.has(pos.id)) continue;

      // Time-stop check
      if (pos.maxHoldMin && pos.maxHoldMin > 0) {
        const holdMin = (Date.now() - new Date(pos.openedAt).getTime()) / 60_000;
        if (holdMin >= pos.maxHoldMin) {
          const exitPx = pos.isOption ? pos.entryPrice : getLtp(pos.symbol) ?? pos.entryPrice;
          pendingTriggers.push({
            positionId: pos.id,
            symbol: pos.symbol,
            contractSymbol: pos.contractSymbol,
            exitPrice: exitPx,
            reason: `Server Time-Stop (${Math.round(holdMin)}m ≥ ${pos.maxHoldMin}m)`,
            triggeredAt: new Date().toISOString(),
          });
          changed = true;
          continue;
        }
      }

      // Skip option contract price comparison against spot price
      if (pos.isOption) continue;

      const ltp = getLtp(pos.symbol);
      if (!ltp || !Number.isFinite(ltp) || ltp <= 0) continue;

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
          triggeredAt: new Date().toISOString(),
        });
        changed = true;
      }
    }

    if (changed) saveSnapshot();
  }, 5_000).unref();
}
