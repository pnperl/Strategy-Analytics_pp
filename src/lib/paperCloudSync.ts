import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  DEFAULT_SLIPPAGE_PCT_PER_SIDE,
  SCHEDULER_LEASE_TTL_MS,
  clampSlippagePct,
  type SchedulerLeaseAcquireResult,
} from './paperSyncHelpers';
import type {
  AlgoFnoConfig,
  PaperAccountData,
  UnifiedPaperPosition,
  UnifiedPaperTrade,
} from '../context/PaperContext';

const ID_RE = /^[a-zA-Z0-9_-]+$/;
const VALID_SEGMENTS = new Set(['EQUITY', 'INDEX', 'MCX_ENERGY', 'MCX_BULLION', 'MCX_METAL']);

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned && ID_RE.test(cleaned) ? cleaned : `id_${Date.now().toString(36)}`;
}

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function finiteOrNull(val: unknown): number | null {
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function safeSegment(seg: unknown): 'EQUITY' | 'INDEX' | 'MCX_ENERGY' | 'MCX_BULLION' | 'MCX_METAL' {
  const s = String(seg || 'EQUITY');
  return (VALID_SEGMENTS.has(s) ? s : 'EQUITY') as 'EQUITY' | 'INDEX' | 'MCX_ENERGY' | 'MCX_BULLION' | 'MCX_METAL';
}

function sanitizeAlgoForCloud(algo: AlgoFnoConfig): Record<string, unknown> {
  const symbols = Array.isArray(algo.symbols)
    ? algo.symbols.map((s) => clampStr(s, 32)).filter(Boolean).slice(0, 20)
    : [];
  return {
    algoSchemaVersion: 2,
    mode: algo.mode === 'equity' ? 'equity' : 'fno_ai',
    enabled: Boolean(algo.enabled),
    intervalMinutes: Math.max(1, Math.min(240, Math.round(Number(algo.intervalMinutes) || 30))),
    symbols,
    lotsPerTrade: Math.max(1, Math.min(25, Math.round(Number(algo.lotsPerTrade) || 1))),
    maxOpenPositions: Math.max(1, Math.min(6, Math.round(Number(algo.maxOpenPositions) || 2))),
    minConfidencePct: Math.max(50, Math.min(90, Math.round(Number(algo.minConfidencePct) || 65))),
    maxSlPct: Math.max(6, Math.min(25, Number(algo.maxSlPct) || 15)),
    targetPct: Math.max(12, Math.min(60, Number(algo.targetPct) || 28)),
    maxHoldMinutes: Math.max(15, Math.min(360, Math.round(Number(algo.maxHoldMinutes) || 90))),
    allowAutoEntry: Boolean(algo.allowAutoEntry),
    allowAutoExit: Boolean(algo.allowAutoExit),
    rollExpiryUnder2Dte: Boolean(algo.rollExpiryUnder2Dte),
    chimePreset: clampStr(algo.chimePreset || 'chime', 24),
    chimeVolume: Math.max(0.1, Math.min(1, Number(algo.chimeVolume) || 0.55)),
    notifyOnEntry: Boolean(algo.notifyOnEntry),
    notifyOnExit: Boolean(algo.notifyOnExit),
    browserNotifyAlgo: Boolean(algo.browserNotifyAlgo),
    equityUniverse: clampStr(algo.equityUniverse || 'n50', 20),
    equityStrategy: clampStr(algo.equityStrategy || 'signal_engine', 30),
    riskPct: Math.max(0.1, Math.min(10, Number(algo.riskPct) || 1)),
    rrRatio: Math.max(0.5, Math.min(10, Number(algo.rrRatio) || 2)),
    allowShorts: Boolean(algo.allowShorts),
    slippagePctPerSide: clampSlippagePct(algo.slippagePctPerSide, DEFAULT_SLIPPAGE_PCT_PER_SIDE),
  };
}

function sanitizeGuardrailMemory(mem: PaperAccountData['guardrailMemory']): Record<string, unknown> {
  const safeMap = (m: unknown, cap = 40) => {
    const out: Record<string, unknown> = {};
    if (m && typeof m === 'object') {
      for (const [k, v] of Object.entries(m as Record<string, unknown>).slice(0, cap)) {
        out[clampStr(k, 80)] = v;
      }
    }
    return out;
  };
  return {
    lastStopOutBySide: safeMap(mem?.lastStopOutBySide),
    strikeLosses: safeMap(mem?.strikeLosses),
    lastOppositeFlip: safeMap(mem?.lastOppositeFlip),
  };
}

function sanitizePositionForCloud(uid: string, pos: UnifiedPaperPosition, isCreate: boolean): Record<string, unknown> {
  const id = sanitizeFirestoreId(pos.id);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    id,
    symbol: clampStr(pos.symbol, 40) || 'UNKNOWN',
    side: pos.side === 'SELL' ? 'SELL' : 'BUY',
    qty: Math.max(1, Math.min(1_000_000, Number(pos.qty) || 1)),
    entryPrice: Math.max(0.01, Math.min(100_000_000, Number(pos.entryPrice) || 0.01)),
    openedAt: clampStr(pos.openedAt || new Date().toISOString(), 40),
    strategy: clampStr(pos.strategy || 'Manual', 80),
    segment: safeSegment(pos.segment),
    sl: finiteOrNull(pos.sl),
    target: finiteOrNull(pos.target),
    maxHoldMin: finiteOrNull(pos.maxHoldMin),
    note: pos.note != null ? clampStr(pos.note, 300) : null,
    updatedAt: serverTimestamp(),
  };

  if (pos.contractSymbol) payload.contractSymbol = clampStr(pos.contractSymbol, 80);
  if (pos.lots != null && Number.isFinite(pos.lots)) payload.lots = pos.lots;
  if (pos.lotSize != null && Number.isFinite(pos.lotSize)) payload.lotSize = pos.lotSize;
  if (pos.isOption !== undefined) payload.isOption = Boolean(pos.isOption);
  if (pos.optionType === 'CE' || pos.optionType === 'PE') payload.optionType = pos.optionType;
  if (pos.strike != null && Number.isFinite(pos.strike)) payload.strike = pos.strike;
  if (pos.expiryIso != null) payload.expiryIso = clampStr(pos.expiryIso, 40);
  if (pos.dteAtEntry != null && Number.isFinite(pos.dteAtEntry)) payload.dteAtEntry = pos.dteAtEntry;
  if (pos.entrySpot != null && Number.isFinite(pos.entrySpot)) payload.entrySpot = pos.entrySpot;
  if (pos.directionNote != null) payload.directionNote = clampStr(pos.directionNote, 400);
  if (pos.entryLogic != null) payload.entryLogic = clampStr(pos.entryLogic, 500);
  if (pos.rawEntryPrice != null && Number.isFinite(pos.rawEntryPrice)) payload.rawEntryPrice = pos.rawEntryPrice;
  if (pos.entrySlippagePct != null && Number.isFinite(pos.entrySlippagePct)) payload.entrySlippagePct = pos.entrySlippagePct;
  if (pos.entrySlippageAmt != null && Number.isFinite(pos.entrySlippageAmt)) payload.entrySlippageAmt = pos.entrySlippageAmt;
  if (isCreate) payload.createdAt = serverTimestamp();

  return payload;
}

function sanitizeTradeForCloud(uid: string, trade: UnifiedPaperTrade): Record<string, unknown> {
  const id = sanitizeFirestoreId(trade.id);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    id,
    symbol: clampStr(trade.symbol, 40) || 'UNKNOWN',
    side: trade.side === 'SELL' ? 'SELL' : 'BUY',
    qty: Math.max(1, Math.min(1_000_000, Number(trade.qty) || 1)),
    entryPrice: Math.max(0, Number(trade.entryPrice) || 0),
    exitPrice: Math.max(0, Number(trade.exitPrice) || 0),
    grossPnl: Number.isFinite(trade.grossPnl) ? trade.grossPnl : 0,
    charges: Math.max(0, Number.isFinite(trade.charges) ? trade.charges : 0),
    pnl: Number.isFinite(trade.pnl) ? trade.pnl : 0,
    pnlPct: Number.isFinite(trade.pnlPct) ? trade.pnlPct : 0,
    openedAt: clampStr(trade.openedAt || new Date().toISOString(), 40),
    closedAt: clampStr(trade.closedAt || new Date().toISOString(), 40),
    strategy: clampStr(trade.strategy || 'Manual', 80),
    reason: clampStr(trade.reason || 'Closed', 200),
    segment: safeSegment(trade.segment),
    createdAt: serverTimestamp(),
  };

  if (trade.positionId) payload.positionId = clampStr(trade.positionId, 128);
  if (trade.contractSymbol) payload.contractSymbol = clampStr(trade.contractSymbol, 80);
  if (trade.lots != null && Number.isFinite(trade.lots)) payload.lots = trade.lots;
  if (trade.isOption !== undefined) payload.isOption = Boolean(trade.isOption);
  if (trade.optionType === 'CE' || trade.optionType === 'PE') payload.optionType = trade.optionType;
  if (trade.strike != null && Number.isFinite(trade.strike)) payload.strike = trade.strike;
  if (trade.entrySpot != null && Number.isFinite(trade.entrySpot)) payload.entrySpot = trade.entrySpot;
  if (trade.exitSpot != null && Number.isFinite(trade.exitSpot)) payload.exitSpot = trade.exitSpot;
  if (trade.sl !== undefined) payload.sl = finiteOrNull(trade.sl);
  if (trade.target !== undefined) payload.target = finiteOrNull(trade.target);
  if (trade.exitTrigger != null) payload.exitTrigger = clampStr(trade.exitTrigger, 120);
  if (trade.dteAtEntry != null && Number.isFinite(trade.dteAtEntry)) payload.dteAtEntry = trade.dteAtEntry;
  if (trade.directionNote != null) payload.directionNote = clampStr(trade.directionNote, 400);
  if (trade.entryLogic != null) payload.entryLogic = clampStr(trade.entryLogic, 500);
  if (trade.exitLogic != null) payload.exitLogic = clampStr(trade.exitLogic, 500);
  if (trade.guardrailNote != null) payload.guardrailNote = clampStr(trade.guardrailNote, 400);
  if (trade.rawEntryPrice != null && Number.isFinite(trade.rawEntryPrice)) payload.rawEntryPrice = trade.rawEntryPrice;
  if (trade.entrySlippagePct != null && Number.isFinite(trade.entrySlippagePct)) payload.entrySlippagePct = trade.entrySlippagePct;
  if (trade.entrySlippageAmt != null && Number.isFinite(trade.entrySlippageAmt)) payload.entrySlippageAmt = trade.entrySlippageAmt;
  if (trade.rawExitPrice != null && Number.isFinite(trade.rawExitPrice)) payload.rawExitPrice = trade.rawExitPrice;
  if (trade.exitSlippagePct != null && Number.isFinite(trade.exitSlippagePct)) payload.exitSlippagePct = trade.exitSlippagePct;
  if (trade.exitSlippageAmt != null && Number.isFinite(trade.exitSlippageAmt)) payload.exitSlippageAmt = trade.exitSlippageAmt;

  return payload;
}

export function buildAccountSyncHash(account: PaperAccountData): string {
  return JSON.stringify({
    ic: account.initialCapital,
    c: Number(account.cash.toFixed(2)),
    a: sanitizeAlgoForCloud(account.algo),
    g: sanitizeGuardrailMemory(account.guardrailMemory),
    tc: account.totalCyclesRun || 0,
    lc: account.lastCycleAt || null,
    nc: account.nextCycleAt || null,
  });
}

export function buildPositionBracketHash(pos: UnifiedPaperPosition): string {
  return JSON.stringify({
    sl: finiteOrNull(pos.sl),
    target: finiteOrNull(pos.target),
    maxHoldMin: finiteOrNull(pos.maxHoldMin),
    note: pos.note != null ? clampStr(pos.note, 300) : null,
  });
}

export async function ensureCloudUserDoc(uid: string, displayName?: string | null): Promise<void> {
  const userPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (displayName) payload.displayName = clampStr(displayName, 80);
      await setDoc(ref, payload);
    } else {
      const existingData = snap.data() as { ownerId?: unknown } | undefined;
      if (existingData?.ownerId !== uid) {
        console.warn(`[TradeDesk Sync] Parent user doc ${userPath} missing matching ownerId.`);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export async function syncAccountSummaryToCloud(
  uid: string,
  account: PaperAccountData,
  isCreate: boolean
): Promise<void> {
  const accPath = `users/${uid}/paper/account`;
  const ref = doc(db, 'users', uid, 'paper', 'account');
  try {
    const basePayload: Record<string, unknown> = {
      initialCapital: Math.max(1000, Math.min(1_000_000_000, Number(account.initialCapital) || 500_000)),
      cash: Math.max(-1_000_000_000, Math.min(1_000_000_000, Number(account.cash.toFixed(2)) || 0)),
      algo: sanitizeAlgoForCloud(account.algo),
      guardrailMemory: sanitizeGuardrailMemory(account.guardrailMemory),
      totalCyclesRun: Math.max(0, Math.round(Number(account.totalCyclesRun) || 0)),
      lastCycleAt: account.lastCycleAt ? clampStr(account.lastCycleAt, 40) : null,
      nextCycleAt: account.nextCycleAt ? clampStr(account.nextCycleAt, 40) : null,
      updatedAt: serverTimestamp(),
    };
    if (isCreate) {
      await setDoc(ref, {
        ownerId: uid,
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, basePayload);
    }
  } catch (err) {
    handleFirestoreError(err, isCreate ? OperationType.CREATE : OperationType.UPDATE, accPath);
  }
}

const SLIPPAGE_POSITION_KEYS = ['rawEntryPrice', 'entrySlippagePct', 'entrySlippageAmt'] as const;
const SLIPPAGE_TRADE_KEYS = [
  'rawEntryPrice',
  'entrySlippagePct',
  'entrySlippageAmt',
  'rawExitPrice',
  'exitSlippagePct',
  'exitSlippageAmt',
] as const;

function stripKeys(payload: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const copy = { ...payload };
  for (const k of keys) delete copy[k];
  return copy;
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err);
  return code === 'permission-denied' || msg.toLowerCase().includes('insufficient permissions');
}

export async function upsertCloudPosition(
  uid: string,
  pos: UnifiedPaperPosition,
  isCreate: boolean
): Promise<void> {
  const safeId = sanitizeFirestoreId(pos.id);
  const posPath = `users/${uid}/positions/${safeId}`;
  const ref = doc(db, 'users', uid, 'positions', safeId);
  try {
    if (isCreate) {
      const payload = sanitizePositionForCloud(uid, pos, true);
      try {
        await setDoc(ref, payload);
      } catch (innerErr) {
        if (isPermissionDeniedError(innerErr)) {
          await setDoc(ref, stripKeys(payload, SLIPPAGE_POSITION_KEYS));
          console.info(`[TradeDesk Sync] Synced ${posPath} without slippage fields (older deployed Firestore rules).`);
          return;
        }
        throw innerErr;
      }
    } else {
      await updateDoc(ref, {
        sl: finiteOrNull(pos.sl),
        target: finiteOrNull(pos.target),
        maxHoldMin: finiteOrNull(pos.maxHoldMin),
        note: pos.note != null ? clampStr(pos.note, 300) : null,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isCreate ? OperationType.CREATE : OperationType.UPDATE, posPath);
  }
}

export async function deleteCloudPosition(uid: string, positionId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(positionId);
  const posPath = `users/${uid}/positions/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'positions', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, posPath);
  }
}

export async function createCloudTrade(uid: string, trade: UnifiedPaperTrade): Promise<void> {
  const safeId = sanitizeFirestoreId(trade.id);
  const tradePath = `users/${uid}/trades/${safeId}`;
  const ref = doc(db, 'users', uid, 'trades', safeId);
  const payload = sanitizeTradeForCloud(uid, trade);
  try {
    await setDoc(ref, payload);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      // 1. Closed trades are immutable (allow update: if false). If another tab/session
      // already created this exact trade ID, treat the duplicate write as a no-op.
      try {
        const existingSnap = await getDoc(ref);
        if (existingSnap.exists()) return;
      } catch {
        // Continue to legacy schema retry & diagnostics
      }

      // 2. If the active database still runs pre-slippage rules (strict hasOnly whitelist),
      // retry once without the 6 slippage fields so the trade ledger still syncs cleanly.
      const legacyPayload = stripKeys(payload, SLIPPAGE_TRADE_KEYS);
      try {
        await setDoc(ref, legacyPayload);
        console.info(`[TradeDesk Sync] Synced ${tradePath} without slippage fields (older deployed Firestore rules).`);
        return;
      } catch {
        // Fall through to report original error with non-PII diagnostics
      }

      // Log non-PII structural metadata so any genuine schema rejection is diagnosable
      let parentExists: boolean | string = 'unknown';
      try {
        const pSnap = await getDoc(doc(db, 'users', uid));
        parentExists = pSnap.exists() ? Boolean((pSnap.data() as { ownerId?: unknown })?.ownerId === uid) : false;
      } catch {
        parentExists = 'check_failed';
      }
      const fieldMeta = Object.fromEntries(
        Object.entries(payload).map(([k, v]) => [
          k,
          v === null ? 'null' : typeof v === 'string' ? `str(${v.length})` : typeof v === 'number' ? (Number.isFinite(v) ? 'num' : 'nonfinite') : typeof v,
        ])
      );
      console.warn('[TradeDesk Sync] Trade create rejected:', {
        tradePath,
        parentHasOwner: parentExists,
        fieldMeta,
      });
    }
    handleFirestoreError(err, OperationType.CREATE, tradePath);
  }
}

export async function deleteCloudTrade(uid: string, tradeId: string): Promise<void> {
  const safeId = sanitizeFirestoreId(tradeId);
  const tradePath = `users/${uid}/trades/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'trades', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, tradePath);
  }
}

export async function loadCloudPaperExists(uid: string): Promise<boolean> {
  const accPath = `users/${uid}/paper/account`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'paper', 'account'));
    return snap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, accPath);
  }
}

export async function seedCloudFromLocal(uid: string, account: PaperAccountData): Promise<void> {
  await syncAccountSummaryToCloud(uid, account, true);
  // Upload ALL open positions and ALL closed trades (never truncate to first 100)
  for (const pos of account.positions) {
    await upsertCloudPosition(uid, pos, true);
  }
  for (const trade of account.trades) {
    await createCloudTrade(uid, trade);
  }
}

export interface CloudAccountDocData {
  initialCapital: number;
  cash: number;
  algo: Partial<AlgoFnoConfig>;
  guardrailMemory?: PaperAccountData['guardrailMemory'];
  totalCyclesRun: number;
  lastCycleAt: string | null;
  nextCycleAt: string | null;
}

export function subscribeCloudPaperState(
  uid: string,
  callbacks: {
    onAccount: (data: CloudAccountDocData) => void;
    onPositions: (positions: UnifiedPaperPosition[]) => void;
    onTrades: (trades: UnifiedPaperTrade[]) => void;
    onError: (err: unknown) => void;
  }
): () => void {
  const unsubAcc = onSnapshot(
    doc(db, 'users', uid, 'paper', 'account'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      callbacks.onAccount({
        initialCapital: Number(d.initialCapital) || 500_000,
        cash: Number(d.cash) || 0,
        algo: (d.algo && typeof d.algo === 'object' ? d.algo : {}) as Partial<AlgoFnoConfig>,
        guardrailMemory:
          d.guardrailMemory && typeof d.guardrailMemory === 'object'
            ? (d.guardrailMemory as PaperAccountData['guardrailMemory'])
            : undefined,
        totalCyclesRun: Number(d.totalCyclesRun) || 0,
        lastCycleAt: typeof d.lastCycleAt === 'string' ? d.lastCycleAt : null,
        nextCycleAt: typeof d.nextCycleAt === 'string' ? d.nextCycleAt : null,
      });
    },
    (error) => {
      callbacks.onError(error);
      handleFirestoreError(error, OperationType.GET, `users/${uid}/paper/account`);
    }
  );

  const posQuery = query(
    collection(db, 'users', uid, 'positions'),
    where('ownerId', '==', uid)
  );
  const unsubPos = onSnapshot(
    posQuery,
    (snap) => {
      const list: UnifiedPaperPosition[] = snap.docs.map((d) => {
        const raw = d.data();
        return {
          ...(raw as unknown as UnifiedPaperPosition),
          id: String(raw.id || d.id),
          sl: raw.sl != null ? Number(raw.sl) : null,
          target: raw.target != null ? Number(raw.target) : null,
          maxHoldMin: raw.maxHoldMin != null ? Number(raw.maxHoldMin) : undefined,
        };
      });
      callbacks.onPositions(list);
    },
    (error) => {
      callbacks.onError(error);
      handleFirestoreError(error, OperationType.LIST, `users/${uid}/positions`);
    }
  );

  // No artificial limit so cloud sync never drops historical trades
  const tradesQuery = query(
    collection(db, 'users', uid, 'trades'),
    where('ownerId', '==', uid)
  );
  const unsubTrades = onSnapshot(
    tradesQuery,
    (snap) => {
      const list: UnifiedPaperTrade[] = snap.docs
        .map((d) => {
          const raw = d.data();
          return {
            ...(raw as unknown as UnifiedPaperTrade),
            id: String(raw.id || d.id),
          };
        })
        .sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')));
      callbacks.onTrades(list);
    },
    (error) => {
      callbacks.onError(error);
      handleFirestoreError(error, OperationType.LIST, `users/${uid}/trades`);
    }
  );

  return () => {
    unsubAcc();
    unsubPos();
    unsubTrades();
  };
}

export async function clearAllCloudTrades(uid: string): Promise<void> {
  const pathStr = `users/${uid}/trades`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'trades'), where('ownerId', '==', uid))
    );
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, pathStr);
  }
}

/**
 * Acquires or renews an expiring cross-device scheduler lease in Firestore.
 * Uses a transaction so two devices racing at the same second cannot both win.
 */
let lastLoggedLeaseErrorKey = '';

export async function acquireOrRenewSchedulerLease(
  uid: string,
  ownerToken: string,
  ttlMs = SCHEDULER_LEASE_TTL_MS
): Promise<SchedulerLeaseAcquireResult> {
  const leaseRef = doc(db, 'users', uid, 'paper', 'schedulerLease');
  const nowMs = Date.now();
  const nextExpiry = nowMs + Math.max(15_000, ttlMs);
  try {
    const res = await runTransaction(db, async (tx) => {
      const snap = await tx.get(leaseRef);
      if (snap.exists()) {
        const d = snap.data() as { holder?: unknown; expiresAtMs?: unknown };
        const holder = typeof d.holder === 'string' ? d.holder : null;
        const expiresAtMs = Number(d.expiresAtMs) || 0;
        if (holder && holder !== ownerToken && expiresAtMs > nowMs) {
          return { acquired: false, holder, expiresAt: expiresAtMs };
        }
      }
      tx.set(leaseRef, {
        ownerId: uid,
        holder: clampStr(ownerToken, 80),
        expiresAtMs: nextExpiry,
        updatedAt: serverTimestamp(),
      });
      return { acquired: true, holder: ownerToken, expiresAt: nextExpiry };
    });
    if (res.acquired) {
      lastLoggedLeaseErrorKey = '';
    }
    return res;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
    const msg = err instanceof Error ? err.message : String(err || 'Unknown lease error');
    const summary = code ? `${code}: ${msg}` : msg;
    if (summary !== lastLoggedLeaseErrorKey) {
      lastLoggedLeaseErrorKey = summary;
      console.warn('[TradeDesk Scheduler] Cross-device lease transaction failed; using browser-tab lock only:', summary);
    }
    return { acquired: false, holder: null, expiresAt: null, unavailable: true, error: summary };
  }
}

export async function releaseSchedulerLease(uid: string, ownerToken: string): Promise<void> {
  const leaseRef = doc(db, 'users', uid, 'paper', 'schedulerLease');
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(leaseRef);
      if (!snap.exists()) return;
      const d = snap.data() as { holder?: unknown };
      if (d.holder === ownerToken) {
        tx.set(leaseRef, {
          ownerId: uid,
          holder: clampStr(ownerToken, 80),
          expiresAtMs: 0,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch {
    // Lease naturally expires via expiresAtMs
  }
}
