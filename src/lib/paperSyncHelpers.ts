// Pure helpers for cloud record merging, local pre-merge backup, paper slippage,
// and single-scheduler coordination (navigator.locks across tabs + expiring lease across devices).

export const DEFAULT_SLIPPAGE_PCT_PER_SIDE = 0.5;
export const PAPER_PRE_MERGE_BACKUP_KEY = 'td_paper_trader_v2_pre_merge_backup';
export const SCHEDULER_LEASE_TTL_MS = 90_000;

export function clampSlippagePct(value: unknown, fallback = DEFAULT_SLIPPAGE_PCT_PER_SIDE): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(5, Number(n.toFixed(4))));
}

/**
 * Applies adverse slippage per side to a paper fill price.
 * - Buying (entry BUY, or closing a SELL position) fills higher: price * (1 + pct/100)
 * - Selling (entry SELL, or closing a BUY position) fills lower: price * (1 - pct/100)
 */
export function computeSlippageFillPrice(
  rawPrice: number,
  executionSide: 'BUY' | 'SELL',
  slippagePctPerSide = DEFAULT_SLIPPAGE_PCT_PER_SIDE
): { fillPrice: number; slippageAmt: number; slippagePct: number } {
  const pct = clampSlippagePct(slippagePctPerSide, DEFAULT_SLIPPAGE_PCT_PER_SIDE);
  const px = Number(rawPrice);
  if (!Number.isFinite(px) || px <= 0 || pct === 0) {
    return {
      fillPrice: Number.isFinite(px) && px > 0 ? Number(px.toFixed(2)) : 0,
      slippageAmt: 0,
      slippagePct: pct,
    };
  }
  const factor = executionSide === 'BUY' ? 1 + pct / 100 : 1 - pct / 100;
  const fillPrice = Number(Math.max(0.01, px * factor).toFixed(2));
  const slippageAmt = Number(Math.abs(fillPrice - px).toFixed(2));
  return { fillPrice, slippageAmt, slippagePct: pct };
}

/**
 * Merges local and remote collections by normalized ID without ever dropping local-only records.
 * Remote wins when both share the same ID (unless preferLocalOnConflict is true).
 */
export function mergeById<T extends { id: string }>(
  localItems: T[],
  remoteItems: T[],
  options?: {
    normalizeId?: (id: string) => string;
    preferLocalOnConflict?: boolean;
    sortBy?: (a: T, b: T) => number;
  }
): { merged: T[]; localOnly: T[]; remoteOnly: T[] } {
  const normalize = options?.normalizeId || ((id: string) => String(id || ''));
  const localMap = new Map<string, T>();
  for (const item of localItems) {
    const k = normalize(item.id);
    if (!k) continue;
    localMap.set(k, item);
  }
  const remoteMap = new Map<string, T>();
  for (const item of remoteItems) {
    const k = normalize(item.id);
    if (!k) continue;
    remoteMap.set(k, item);
  }

  const mergedMap = new Map<string, T>();
  const localOnly: T[] = [];
  const remoteOnly: T[] = [];

  for (const [k, loc] of localMap.entries()) {
    if (!remoteMap.has(k)) {
      mergedMap.set(k, loc);
      localOnly.push(loc);
    } else if (options?.preferLocalOnConflict) {
      mergedMap.set(k, loc);
    } else {
      mergedMap.set(k, { ...loc, ...remoteMap.get(k)! });
    }
  }
  for (const [k, rem] of remoteMap.entries()) {
    if (!localMap.has(k)) {
      mergedMap.set(k, rem);
      remoteOnly.push(rem);
    }
  }

  const merged = Array.from(mergedMap.values());
  if (options?.sortBy) {
    merged.sort(options.sortBy);
  }
  return { merged, localOnly, remoteOnly };
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

/**
 * Saves a local snapshot backup before the first cloud merge for a user/session.
 * Never overwrites an existing pre-merge backup for the same key.
 */
export function backupLocalPaperState(
  storage: StorageLike | null | undefined,
  stateToBackup: unknown,
  options?: { uid?: string | null; backupKey?: string; nowIso?: string }
): { backedUp: boolean; backupKey: string; error?: string } {
  const backupKey =
    options?.backupKey ||
    (options?.uid
      ? `${PAPER_PRE_MERGE_BACKUP_KEY}_${options.uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`
      : PAPER_PRE_MERGE_BACKUP_KEY);

  if (!storage) {
    return { backedUp: false, backupKey, error: 'Storage unavailable' };
  }
  try {
    if (storage.getItem(backupKey) !== null) {
      return { backedUp: false, backupKey };
    }
    const payload = JSON.stringify({
      backedUpAt: options?.nowIso || new Date().toISOString(),
      uid: options?.uid || null,
      state: stateToBackup,
    });
    storage.setItem(backupKey, payload);
    return { backedUp: true, backupKey };
  } catch (err) {
    return {
      backedUp: false,
      backupKey,
      error: err instanceof Error ? err.message : 'Failed to write pre-merge backup',
    };
  }
}

export interface WebLocksLike {
  request: <T>(
    name: string,
    options: { ifAvailable?: boolean; mode?: 'exclusive' | 'shared' },
    callback: (lock: unknown | null) => Promise<T> | T
  ) => Promise<T>;
}

export interface SchedulerLeaseAcquireResult {
  acquired: boolean;
  holder: string | null;
  expiresAt: number | null;
  unavailable?: boolean;
  error?: string | null;
}

export interface SchedulerGuardOptions {
  scope: string;
  ownerToken: string;
  locks?: WebLocksLike | null;
  acquireLease?: (ownerToken: string, ttlMs: number) => Promise<SchedulerLeaseAcquireResult>;
  releaseLease?: (ownerToken: string) => Promise<void>;
  ttlMs?: number;
}

export interface SchedulerGuardResult<T> {
  ran: boolean;
  skippedReason?: 'tab_lock_held' | 'device_lease_held';
  leaseUnavailable?: boolean;
  leaseError?: string | null;
  result?: T;
}

/**
 * Ensures only one scheduler runs per account:
 * - Across browser tabs via navigator.locks ({ ifAvailable: true })
 * - Across devices via an expiring Firestore lease (acquireLease / releaseLease)
 *
 * If the remote lease is genuinely held by another device (unexpired), this skips cleanly.
 * If the remote lease backend is unavailable (e.g., permission-denied or network outage),
 * this falls back to the local browser-tab lock and flags leaseUnavailable so cycles and
 * protective exits never freeze silently.
 */
export async function runWithSingleSchedulerLock<T>(
  opts: SchedulerGuardOptions,
  fn: () => Promise<T>
): Promise<SchedulerGuardResult<T>> {
  const lockName = `tradedesk-algo-scheduler-${opts.scope.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}`;
  const ttlMs = opts.ttlMs ?? SCHEDULER_LEASE_TTL_MS;

  const executeWithDeviceLease = async (): Promise<SchedulerGuardResult<T>> => {
    if (opts.acquireLease) {
      let lease: SchedulerLeaseAcquireResult;
      try {
        lease = await opts.acquireLease(opts.ownerToken, ttlMs);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || 'lease error');
        const result = await fn();
        return { ran: true, leaseUnavailable: true, leaseError: msg, result };
      }

      if (!lease.acquired) {
        if (lease.unavailable) {
          const result = await fn();
          return {
            ran: true,
            leaseUnavailable: true,
            leaseError: lease.error || 'Cross-device lease unavailable',
            result,
          };
        }
        return { ran: false, skippedReason: 'device_lease_held' };
      }

      try {
        const result = await fn();
        return { ran: true, result };
      } finally {
        if (opts.releaseLease) {
          await opts.releaseLease(opts.ownerToken).catch(() => {});
        }
      }
    }
    const result = await fn();
    return { ran: true, result };
  };

  if (opts.locks && typeof opts.locks.request === 'function') {
    return await opts.locks.request(lockName, { ifAvailable: true, mode: 'exclusive' }, async (lock) => {
      if (!lock) {
        return { ran: false, skippedReason: 'tab_lock_held' as const };
      }
      return await executeWithDeviceLease();
    });
  }

  return await executeWithDeviceLease();
}

export function isLeaseExpired(expiresAtMs: number | null | undefined, nowMs = Date.now()): boolean {
  if (expiresAtMs == null || !Number.isFinite(expiresAtMs)) return true;
  return expiresAtMs <= nowMs;
}
