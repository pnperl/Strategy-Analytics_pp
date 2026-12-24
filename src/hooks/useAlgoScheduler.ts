// App-level autonomous AI Algo-F&O scheduler hook.
// Keeps interval/countdown timer completely stable via refs so price or account updates
// NEVER reset the timer. Persists nextCycleAt across reloads via PaperContext.

import { useCallback, useEffect, useRef, useState } from 'react';
import { authFetch } from '../lib/authClient';
import {
  getFnoSpec,
  getIstParts,
  getMarketSession,
  type AlgoCycleLog,
  type AlgoExitTrigger,
  type AlgoRecentLossSnapshot,
} from '../lib/fnoCore';
import { triggerAlert, type SoundSettings } from '../lib/soundAlerts';
import type {
  PaperAccountData,
  UnifiedPaperPosition,
} from '../context/PaperContext';
import {
  acquireOrRenewSchedulerLease,
  releaseSchedulerLease,
} from '../lib/paperCloudSync';
import {
  SCHEDULER_LEASE_TTL_MS,
  runWithSingleSchedulerLock,
  type WebLocksLike,
} from '../lib/paperSyncHelpers';

export const ALGO_SYMBOL_SPACING_MS = 1300; // 1.2–1.5s sequential spacing
export const ALGO_LOCK_SKIP_BACKOFF_MS = 30_000; // Avoid hammering Firestore every 1s when skipped

export function shouldSkipHttpRetry(status: number): boolean {
  return status === 429 || status === 503;
}

export function computeCountdownSec(nextCycleAtIso: string | null, nowMs = Date.now()): number | null {
  if (!nextCycleAtIso) return null;
  const target = Date.parse(nextCycleAtIso);
  if (!Number.isFinite(target)) return null;
  return Math.max(0, Math.ceil((target - nowMs) / 1000));
}

export interface AlgoSchedulerBridge {
  account: PaperAccountData;
  rulesLoaded: boolean;
  cloudUid?: string | null;
  equity: number;
  soundSettings: SoundSettings;
  updateLiveOptionPrice: (contractSymbol: string, ltp: number, ts?: number) => void;
  placeOrder: (draft: {
    symbol: string;
    contractSymbol?: string;
    side: 'BUY' | 'SELL';
    orderType: 'MARKET' | 'LIMIT';
    qty: number;
    lots?: number;
    lotSize?: number;
    isOption?: boolean;
    optionType?: 'CE' | 'PE';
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
    segment: 'EQUITY' | 'INDEX' | 'MCX_ENERGY' | 'MCX_BULLION' | 'MCX_METAL';
    directionNote?: string;
    entryLogic?: string;
    checklist?: AlgoCycleLog['checklist'];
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
  closePosition: (
    posId: string,
    reason?: AlgoExitTrigger | string,
    exitOverride?: number,
    exitLogic?: string,
    guardrailNote?: string,
    exitMeta?: { exitSpot?: number; exitIv?: number | null; exitTrigger?: AlgoExitTrigger }
  ) => void;
  addCycleLog: (log: Omit<AlgoCycleLog, 'id'>) => void;
  addLog: (level: 'info' | 'exec' | 'exit' | 'skip' | 'warn', message: string) => void;
  recordCycleTiming: (patch: {
    lastCycleAt?: string;
    nextCycleAt?: string | null;
    incrementCycles?: boolean;
  }) => void;
}

/**
 * Pure controller for headless tests so we can assert a ticking timer fires
 * even while state refs (prices/account) update continuously.
 */
export function createStableTimerController(params: {
  getIntervalMs: () => number;
  isEnabled: () => boolean;
  getNextCycleAt: () => number;
  setNextCycleAt: (ms: number) => void;
  onFire: () => void;
  now?: () => number;
}) {
  const nowFn = params.now || (() => Date.now());
  return {
    tick() {
      if (!params.isEnabled()) return false;
      const now = nowFn();
      const target = params.getNextCycleAt();
      if (!Number.isFinite(target) || target <= 0) {
        params.setNextCycleAt(now + params.getIntervalMs());
        return false;
      }
      if (now >= target) {
        params.setNextCycleAt(now + params.getIntervalMs());
        params.onFire();
        return true;
      }
      return false;
    },
  };
}

export function useAlgoScheduler(bridge: AlgoSchedulerBridge) {
  const [running, setRunning] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [lastStatusText, setLastStatusText] = useState<string | null>(null);

  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;

  const inFlightRef = useRef(false);
  const skipBackoffUntilRef = useRef(0);
  const leaseWarnedRef = useRef(false);
  const ownerTokenRef = useRef<string>('');
  if (!ownerTokenRef.current) {
    ownerTokenRef.current = `sched_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const runCycleNow = useCallback(async (opts?: { isAuto?: boolean }) => {
    if (inFlightRef.current) return;
    const b = bridgeRef.current;
    const cfg = b.account.algo;
    if (cfg.mode !== 'fno_ai') return;

    const uid = b.cloudUid || null;
    const webLocks =
      typeof navigator !== 'undefined' && 'locks' in navigator
        ? ((navigator as unknown as { locks?: WebLocksLike }).locks ?? null)
        : null;

    const guardRes = await runWithSingleSchedulerLock(
      {
        scope: uid || 'local',
        ownerToken: ownerTokenRef.current,
        locks: webLocks,
        ttlMs: SCHEDULER_LEASE_TTL_MS,
        acquireLease: uid ? (token, ttl) => acquireOrRenewSchedulerLease(uid, token, ttl) : undefined,
        releaseLease: uid ? (token) => releaseSchedulerLease(uid, token) : undefined,
      },
      async () => {
        if (inFlightRef.current) return;
        inFlightRef.current = true;
        if (mountedRef.current) setRunning(true);

        const nowIso = new Date().toISOString();
        const intervalMs = Math.max(1, Math.min(240, cfg.intervalMinutes || 30)) * 60_000;
        const nextIso = new Date(Date.now() + intervalMs).toISOString();
        b.recordCycleTiming({ lastCycleAt: nowIso, nextCycleAt: nextIso, incrementCycles: true });

    let entered = 0;
    let exited = 0;
    let waited = 0;
    let skippedClosed = 0;
    let rateLimited = false;

    try {
      const watch = Array.from(new Set((cfg.symbols || []).map((s) => s.toUpperCase()).filter(Boolean)));
      if (!watch.length) {
        const msg = 'Algo cycle skipped: watchlist is empty.';
        setLastStatusText(msg);
        b.addLog('warn', msg);
        return;
      }

      const todayIst = getIstParts().dateStr;
      const tradesNow = b.account.trades;
      const realizedTodayRs = tradesNow
        .filter((t) => getIstParts(new Date(t.closedAt)).dateStr === todayIst)
        .reduce((acc, t) => acc + (Number(t.pnl) || 0), 0);
      const lossesTodayCount = tradesNow.filter(
        (t) => Number(t.pnl) < 0 && getIstParts(new Date(t.closedAt)).dateStr === todayIst
      ).length;

      const recentLosses: AlgoRecentLossSnapshot[] = tradesNow
        .filter((t) => t.isOption && t.optionType && Number(t.pnl) < 0)
        .slice(0, 30)
        .map((t) => ({
          symbol: t.symbol,
          tsym: t.contractSymbol || t.symbol,
          optt: t.optionType as 'CE' | 'PE',
          exitAt: t.closedAt,
          netPnlRs: t.pnl,
          exitSpot: t.exitSpot ?? t.entrySpot ?? 0,
        }));

      const openOptionsSnapshot = () =>
        bridgeRef.current.account.positions
          .filter((p: UnifiedPaperPosition) => p.isOption && p.optionType && p.strike)
          .map((p) => ({
            id: p.id,
            symbol: p.symbol,
            contractSymbol: p.contractSymbol || p.symbol,
            side: p.side,
            qty: p.qty,
            lots: p.lots,
            optionType: p.optionType as 'CE' | 'PE',
            strike: p.strike as number,
            expiryIso: p.expiryIso,
            dteAtEntry: p.dteAtEntry,
            entryPrice: p.entryPrice,
            entrySpot: p.entrySpot,
            sl: p.sl,
            target: p.target,
            openedAt: p.openedAt,
            maxHoldMin: p.maxHoldMin,
          }));

      const feedMode = (() => {
        try {
          const saved = localStorage.getItem('td_live_feed_mode');
          // Yahoo only provides bulk equity/spot quotes (no option chain, OI, or expiries).
          // Match FnoHubView: always use live Groww option chains for the F&O/MCX algo unless explicitly in 'sample' mode.
          return saved === 'sample' ? 'sample' : 'groww';
        } catch {
          return 'groww';
        }
      })();

      for (let i = 0; i < watch.length; i++) {
        if (!mountedRef.current) break;
        const sym = watch[i];
        const spec = getFnoSpec(sym);
        const sess = getMarketSession(spec.marketGroup);

        // Skip closed markets unless user explicitly inspects manually in sample mode
        if (!sess.isOpen && (opts?.isAuto || feedMode !== 'sample')) {
          skippedClosed++;
          bridgeRef.current.addCycleLog({
            time: new Date().toISOString(),
            symbol: sym,
            spot: 0,
            pcr: 0,
            expiry: '-',
            dte: 0,
            decision: 'WAIT',
            confidence: 0,
            guardrailReason: `Market closed (${sess.openWindowText})`,
            model: 'deterministic-fast-path',
            tokenFree: true,
            details: {
              sessionPhase: sess.phase,
              sessionLabel: sess.label,
              sessionDetail: sess.detail,
              istTime: sess.istTimeStr,
              logicSummary: [
                `Session (${sess.istTimeStr} IST): ${sess.label} — ${sess.detail}`,
                `Window: ${sess.openWindowText} · auto-evaluation skipped (0 tokens)`,
              ],
            },
          });
          continue;
        }

        if (i > 0) {
          await sleep(ALGO_SYMBOL_SPACING_MS);
        }

        try {
          const resp = await authFetch('/api/algo/evaluate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              symbol: sym,
              mode: feedMode,
              config: {
                lotsPerTrade: cfg.lotsPerTrade,
                maxOpenPositions: cfg.maxOpenPositions,
                minConfidencePct: cfg.minConfidencePct,
                maxSlPct: cfg.maxSlPct,
                targetPct: cfg.targetPct,
                maxHoldMinutes: cfg.maxHoldMinutes,
                allowAutoEntry: cfg.allowAutoEntry,
                allowAutoExit: cfg.allowAutoExit,
                rollExpiryUnder2Dte: cfg.rollExpiryUnder2Dte,
              },
              openPositions: openOptionsSnapshot(),
              recentLosses,
              accountEquity: bridgeRef.current.equity,
              realizedPnlTodayRs: realizedTodayRs,
              lossesTodayCount,
              rulesLoaded: bridgeRef.current.rulesLoaded,
            }),
          });

          // Never auto-rePOST on HTTP 429 or 503
          if (shouldSkipHttpRetry(resp.status)) {
            rateLimited = true;
            const errData = await resp.json().catch(() => ({}));
            bridgeRef.current.addCycleLog({
              time: new Date().toISOString(),
              symbol: sym,
              spot: Number(errData.spot || 0),
              pcr: Number(errData.pcr || 0),
              expiry: String(errData.expiryLabel || '-'),
              dte: Number(errData.dte || 0),
              decision: 'WAIT',
              confidence: 0,
              guardrailReason: `HTTP ${resp.status} — skipped without retry (${errData.guardrailReason || errData.error || 'rate limit/unavailable'})`,
              model: String(errData.model || 'cooldown'),
              tokenFree: true,
            });
            waited++;
            continue;
          }

          const data = await resp.json().catch(() => null);
          if (!data) {
            waited++;
            continue;
          }

          // Update live option prices from returned chain snapshot
          if (data.positionUpdates && typeof data.positionUpdates === 'object') {
            const tsNow = Date.now();
            for (const [contractSym, q] of Object.entries(data.positionUpdates as Record<string, { ltp: number }>)) {
              if (q && Number.isFinite(q.ltp) && q.ltp > 0) {
                bridgeRef.current.updateLiveOptionPrice(contractSym, q.ltp, tsNow);
              }
            }
          }

          bridgeRef.current.addCycleLog({
            time: new Date().toISOString(),
            symbol: sym,
            spot: Number(data.spot || 0),
            pcr: Number(data.pcr || 0),
            expiry: String(data.expiryLabel || data.expiry || '-'),
            dte: Number(data.dte || 0),
            decision: data.decision || 'WAIT',
            confidence: Number(data.confidencePct || 0),
            guardrailReason: String(data.guardrailReason || data.marketSummary || ''),
            model: String(data.model || 'deterministic'),
            tokenFree: Boolean(data.tokenFree),
            directionNote: data.directionNote,
            checklist: Array.isArray(data.checklist) ? data.checklist : [],
            details: data.details,
          });

          if (data.decision === 'EXIT_POSITION' && data.exitPlan) {
            const ex = data.exitPlan;
            bridgeRef.current.closePosition(
              ex.positionId,
              ex.exitTrigger as AlgoExitTrigger,
              ex.exitPrice,
              ex.exitLogic,
              data.guardrailReason,
              {
                exitSpot: ex.exitSpot,
                exitIv: ex.exitIv ?? null,
                exitTrigger: ex.exitTrigger as AlgoExitTrigger,
              }
            );
            exited++;
            if (cfg.notifyOnExit) {
              triggerAlert(
                'profit',
                `Algo Exit: ${ex.contractSymbol}`,
                `${ex.exitTrigger} @ ₹${Number(ex.exitPrice).toFixed(2)}`,
                {
                  preset: cfg.chimePreset,
                  volume: Math.round((cfg.chimeVolume ?? 0.6) * 100),
                  desktopNotifications: cfg.browserNotifyAlgo,
                }
              );
            }
          } else if (
            (data.decision === 'ENTER_BUY_CE' || data.decision === 'ENTER_BUY_PE') &&
            data.entryPlan &&
            cfg.allowAutoEntry
          ) {
            const ep = data.entryPlan;
            const res = bridgeRef.current.placeOrder({
              symbol: ep.symbol,
              contractSymbol: ep.contractSymbol,
              side: 'BUY',
              orderType: 'MARKET',
              qty: ep.qty,
              lots: ep.lots,
              lotSize: ep.lotSize,
              isOption: true,
              optionType: ep.optionType,
              strike: ep.strike,
              expiryIso: ep.expiryIso,
              dteAtEntry: ep.dte,
              price: ep.ltp,
              entrySpot: ep.spot,
              sl: ep.slPrice,
              target: ep.targetPrice,
              strategy: 'AI Algo-F&O',
              maxHoldMin: ep.maxHoldMinutes,
              segment: spec.segment,
              directionNote: data.directionNote,
              entryLogic: ep.entryLogic,
              checklist: data.checklist,
              synthetic: false,
              quoteTs: ep.quoteTs || Date.now(),
              entryDelta: ep.delta,
              entryIv: ep.iv,
              entryBid: ep.bid,
              entryAsk: ep.ask,
              entryTrend: ep.trend,
              entryNearestSupport: ep.nearestSupport,
              entryNearestSupportDistPct: ep.nearestSupportDistPct,
              entryNearestResistance: ep.nearestResistance,
              entryNearestResistanceDistPct: ep.nearestResistanceDistPct,
            });
            if (res.ok) {
              entered++;
              if (cfg.notifyOnEntry) {
                triggerAlert(
                  'entry',
                  `Algo Entry: ${ep.contractSymbol}`,
                  `BUY ${ep.lots} lot(s) @ ₹${Number(ep.ltp).toFixed(2)} · SL ₹${Number(ep.slPrice).toFixed(2)}`,
                  {
                    preset: cfg.chimePreset,
                    volume: Math.round((cfg.chimeVolume ?? 0.6) * 100),
                    desktopNotifications: cfg.browserNotifyAlgo,
                  }
                );
              }
            } else {
              bridgeRef.current.addLog('warn', `Algo entry rejected for ${ep.contractSymbol}: ${res.error}`);
              waited++;
            }
          } else {
            waited++;
          }
        } catch (err) {
          bridgeRef.current.addLog('warn', `Algo evaluate error for ${sym}: ${err instanceof Error ? err.message : 'network error'}`);
          waited++;
        }
      }

      const summary = `Algo Cycle (${watch.length}): ${entered} entered · ${exited} exited · ${waited} wait · ${skippedClosed} closed${rateLimited ? ' · rate-limit pause' : ''}`;
      if (mountedRef.current) setLastStatusText(summary);
      bridgeRef.current.addLog('info', summary);
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setRunning(false);
    }
      }
    );

    if (!guardRes.ran) {
      skipBackoffUntilRef.current = Date.now() + ALGO_LOCK_SKIP_BACKOFF_MS;
      const reasonText =
        guardRes.skippedReason === 'device_lease_held'
          ? 'Scheduler skipped: another device holds the active lease (retrying in 30s).'
          : 'Scheduler skipped: another browser tab is running a cycle (retrying in 30s).';
      if (mountedRef.current) setLastStatusText(reasonText);
      if (opts?.isAuto) b.addLog('skip', reasonText);
    } else {
      skipBackoffUntilRef.current = 0;
      if (guardRes.leaseUnavailable) {
        if (!leaseWarnedRef.current) {
          leaseWarnedRef.current = true;
          const shortErr = (guardRes.leaseError || 'unavailable').slice(0, 140);
          b.addLog(
            'warn',
            `Cross-device lease unavailable — running with browser-tab lock only (${shortErr}).`
          );
        }
      } else {
        leaseWarnedRef.current = false;
      }
    }
  }, []);

  // Stable 1s ticker using refs — NEVER resets when prices or account update!
  const runCycleRef = useRef(runCycleNow);
  runCycleRef.current = runCycleNow;

  useEffect(() => {
    const timer = setInterval(() => {
      const b = bridgeRef.current;
      const cfg = b.account.algo;
      if (!cfg.enabled || cfg.mode !== 'fno_ai') {
        setCountdownSec(null);
        return;
      }
      const intervalMs = Math.max(1, Math.min(240, cfg.intervalMinutes || 30)) * 60_000;
      const nextIso = b.account.nextCycleAt;
      const nextMs = nextIso ? Date.parse(nextIso) : NaN;
      if (!Number.isFinite(nextMs)) {
        const initNext = new Date(Date.now() + intervalMs).toISOString();
        b.recordCycleTiming({ nextCycleAt: initNext });
        setCountdownSec(Math.round(intervalMs / 1000));
        return;
      }
      const remSec = Math.max(0, Math.ceil((nextMs - Date.now()) / 1000));
      setCountdownSec(remSec);
      if (remSec <= 0 && !inFlightRef.current && Date.now() >= skipBackoffUntilRef.current) {
        void runCycleRef.current({ isAuto: true });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []); // empty deps -> timer NEVER resets on price or account changes!

  return {
    running,
    countdownSec,
    lastStatusText,
    runCycleNow,
  };
}
