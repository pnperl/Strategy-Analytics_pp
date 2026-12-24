import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  HelpCircle,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  FNO_SYMBOLS,
  diagnoseLosingTrade,
  estimateIndianCharges,
  formatCompactINR,
  formatOptPx,
  getChargeRateTableMeta,
} from '../lib/fnoCore';
import {
  requestDesktopNotificationPermission,
  type SoundPreset,
} from '../lib/soundAlerts';
import {
  DEFAULT_PAPER_CAPITAL,
  type PaperOrderSide,
  type PaperOrderType,
  usePaper,
} from '../context/PaperContext';
import { exportCsv, exportJson } from '../lib/exportUtils';
import type { TDSearchResult } from '../types/tradedesk';

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

interface PaperTraderViewProps {
  defaultSymbol?: string | null;
  quoteTickVersion: number;
  onOpenChart: (symbol: string) => void;
}

export const PaperTraderView: React.FC<PaperTraderViewProps> = ({
  defaultSymbol,
  quoteTickVersion,
  onOpenChart,
}) => {
  const {
    account,
    getPositionQuote,
    getUnderlyingSpot,
    placeOrder,
    editBracket,
    cancelPendingOrder,
    closePosition,
    squareOffAll,
    clearTradeLog,
    clearCycleLogs,
    clearLogs,
    resetAccount,
    updateAlgo,
    addLog,
    orderDraft,
    setOrderDraft,
    serverSafetyStatus,
    algoSchedulerState,
    runAlgoCycleNow,
    rulesLoaded,
    rulesStatus,
    rulesError,
    rulesFreshness,
    rulesLastUpdated,
    metrics,
    cloudSync,
    signInForCloudSync,
    signOutCloudSync,
  } = usePaper();

  const [openAlgo, setOpenAlgo] = useState(false);
  const [openTicket, setOpenTicket] = useState(false);
  const [openWatch, setOpenWatch] = useState(false);
  const [openPositions, setOpenPositions] = useState(false);
  const [openPending, setOpenPending] = useState(false);
  const [openAudits, setOpenAudits] = useState(false);
  const [openCurrentLogic, setOpenCurrentLogic] = useState(false);
  const [expandedCycleIds, setExpandedCycleIds] = useState<Record<string, boolean>>({});
  const [openLedger, setOpenLedger] = useState(false);
  const [openLosses, setOpenLosses] = useState(false);
  const [openLogs, setOpenLogs] = useState(false);

  const [confirmReset, setConfirmReset] = useState(false);
  const [resetCapInput, setResetCapInput] = useState(String(account.initialCapital || DEFAULT_PAPER_CAPITAL));
  const [editingPosId, setEditingPosId] = useState<string | null>(null);
  const [editSl, setEditSl] = useState('');
  const [editTg, setEditTg] = useState('');

  // Order ticket state
  const [orderSymbol, setOrderSymbol] = useState<string>(() => (defaultSymbol || 'RELIANCE').toUpperCase());
  const [contractSymbol, setContractSymbol] = useState<string>('');
  const [isOptionOrder, setIsOptionOrder] = useState(false);
  const [optionMeta, setOptionMeta] = useState<{
    optionType?: 'CE' | 'PE';
    strike?: number;
    expiryIso?: string;
    dte?: number;
    lotSize?: number;
    lots?: number;
    segment?: 'EQUITY' | 'INDEX' | 'MCX_ENERGY' | 'MCX_BULLION' | 'MCX_METAL';
  }>({});
  const [symbolQuery, setSymbolQuery] = useState('');
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const [acIdx, setAcIdx] = useState(-1);
  const [orderSide, setOrderSide] = useState<PaperOrderSide>('BUY');
  const [orderType, setOrderType] = useState<PaperOrderType>('MARKET');
  const [limitPrice, setLimitPrice] = useState('');
  const [qtyInput, setQtyInput] = useState('10');
  const [slInput, setSlInput] = useState('');
  const [targetInput, setTargetInput] = useState('');
  const [orderError, setOrderError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [lastScanText, setLastScanText] = useState<string | null>(null);
  const [newWatchSym, setNewWatchSym] = useState('');

  const symWrapRef = useRef<HTMLDivElement | null>(null);

  // Consume order draft sent from Option Chain / AI Advisor
  useEffect(() => {
    if (!orderDraft) return;
    setOrderSymbol(orderDraft.symbol);
    setOrderSide(orderDraft.side);
    setOrderType('MARKET');
    setIsOptionOrder(Boolean(orderDraft.isOption));
    setContractSymbol(orderDraft.contractSymbol || '');
    setOptionMeta({
      optionType: orderDraft.optionType,
      strike: orderDraft.strike,
      expiryIso: orderDraft.expiryIso,
      dte: orderDraft.dte,
      lotSize: orderDraft.lotSize,
      lots: orderDraft.lots,
      segment: orderDraft.segment,
    });
    setQtyInput(String(orderDraft.qty || 1));
    setLimitPrice(orderDraft.price.toFixed(2));
    setSlInput(orderDraft.sl ? orderDraft.sl.toFixed(2) : '');
    setTargetInput(orderDraft.target ? orderDraft.target.toFixed(2) : '');
    setOpenTicket(true);
    setOrderDraft(null);
  }, [orderDraft, setOrderDraft]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (symWrapRef.current && !symWrapRef.current.contains(e.target as Node)) {
        setSymbolMenuOpen(false);
      }
    };
    document.addEventListener('click', onDoc);
    return () => document.removeEventListener('click', onDoc);
  }, []);

  const symbolResults: TDSearchResult[] = useMemo(() => {
    const TD = window.TD;
    if (!TD?.data?.S) return [];
    const q = symbolQuery.trim();
    if (!q) {
      return ['NIFTY50', 'NIFTYBANK', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'GOLD', 'WTI', 'USDINR']
        .filter((id) => TD.data.S?.s?.[id])
        .map((id) => ({ id, s: TD.data.S!.s[id], score: 0 }));
    }
    return TD.data.search(q, 10);
  }, [symbolQuery]);

  const orderQuote = useMemo(() => {
    void quoteTickVersion;
    if (isOptionOrder) return null;
    return window.TD?.data?.quote?.(orderSymbol) || null;
  }, [orderSymbol, isOptionOrder, quoteTickVersion]);

  const effectivePrice = useMemo(() => {
    if (isOptionOrder) {
      const p = Number(limitPrice);
      return Number.isFinite(p) && p > 0 ? p : 0;
    }
    if (orderType === 'LIMIT') {
      const p = Number(limitPrice);
      return Number.isFinite(p) && p > 0 ? p : orderQuote?.c || 0;
    }
    return orderQuote?.c || 0;
  }, [isOptionOrder, orderType, limitPrice, orderQuote]);

  const parsedQty = Math.max(0, Math.floor(Number(qtyInput) || 0));
  const orderNotional = parsedQty * effectivePrice;
  const estChargeBreakdown = useMemo(
    () =>
      estimateIndianCharges(
        optionMeta.segment || (isOptionOrder ? 'INDEX' : 'EQUITY'),
        orderNotional,
        orderNotional,
        isOptionOrder
      ),
    [optionMeta.segment, orderNotional, isOptionOrder]
  );
  const estCharges = estChargeBreakdown.total;
  const chargeMeta = useMemo(() => getChargeRateTableMeta(), []);

  const handlePickSymbol = (sym: string) => {
    setOrderSymbol(sym);
    setIsOptionOrder(false);
    setContractSymbol('');
    setOptionMeta({});
    setSymbolQuery('');
    setSymbolMenuOpen(false);
    setOrderError(null);
    const px = getUnderlyingSpot(sym);
    if (px) {
      setLimitPrice(px.toFixed(2));
      setSlInput((orderSide === 'BUY' ? px * 0.975 : px * 1.025).toFixed(2));
      setTargetInput((orderSide === 'BUY' ? px * 1.05 : px * 0.95).toFixed(2));
    }
  };

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError(null);
    if (!rulesLoaded) {
      setOrderError('Market rules not loaded — paper order entry is disabled.');
      return;
    }
    const slVal = slInput.trim() ? Number(slInput) : null;
    const tgVal = targetInput.trim() ? Number(targetInput) : null;
    const res = placeOrder({
      symbol: orderSymbol,
      contractSymbol: isOptionOrder ? contractSymbol : undefined,
      side: orderSide,
      orderType,
      qty: parsedQty,
      lots: optionMeta.lots,
      lotSize: optionMeta.lotSize,
      isOption: isOptionOrder,
      optionType: optionMeta.optionType,
      strike: optionMeta.strike,
      expiryIso: optionMeta.expiryIso,
      dteAtEntry: optionMeta.dte,
      price: effectivePrice,
      sl: slVal && Number.isFinite(slVal) && slVal > 0 ? slVal : null,
      target: tgVal && Number.isFinite(tgVal) && tgVal > 0 ? tgVal : null,
      strategy: isOptionOrder ? 'Manual Option' : 'Manual',
      note: orderType,
      segment: optionMeta.segment || (isOptionOrder ? 'INDEX' : 'EQUITY'),
    });
    if (!res.ok) setOrderError(res.error);
  };

  // Run Autonomous AI Algo-F&O Trader (delegated to app-level useAlgoScheduler) or Equity scan
  const runAlgoScan = useCallback(async () => {
    const cfg = account.algo;
    if (cfg.mode !== 'equity') {
      await runAlgoCycleNow();
      return;
    }

    setScanning(true);
    try {
      const TD = window.TD;
      if (!TD?.data?.S) return;
      const symbols =
        cfg.equityUniverse === 'cmdty'
          ? Object.keys(TD.data.S.s).filter((k) => TD.data.S!.s[k]?.k === 'cmdty')
          : TD.app.universe(cfg.equityUniverse).slice(0, 60);
      const openSet = new Set(account.positions.map((p) => p.symbol));
      const slots = Math.max(0, cfg.maxOpenPositions - account.positions.length);
      let entered = 0;

      for (const sym of symbols) {
        if (entered >= slots || openSet.has(sym)) continue;
        const plan = TD.signals?.evaluate?.(sym, '1D');
        if (!plan || plan.confidence < cfg.minConfidencePct) continue;
        if (plan.action !== 'BUY' && !(cfg.allowShorts && plan.action === 'SELL')) continue;
        const px = getUnderlyingSpot(sym);
        if (!px) continue;
        const slFrac = Math.max(0.005, cfg.maxSlPct / 100);
        const sl =
          plan.action === 'BUY'
            ? plan.stop && plan.stop < px
              ? plan.stop
              : px * (1 - slFrac)
            : plan.stop && plan.stop > px
            ? plan.stop
            : px * (1 + slFrac);
        const tg = plan.action === 'BUY' ? px * (1 + slFrac * cfg.rrRatio) : px * (1 - slFrac * cfg.rrRatio);
        const riskAmt = metrics.equity * (cfg.riskPct / 100);
        const qty = Math.max(
          1,
          Math.min(Math.floor(account.cash / px), Math.floor(riskAmt / Math.max(Math.abs(px - sl), px * 0.005)))
        );
        if (qty < 1) continue;
        const res = placeOrder({
          symbol: sym,
          side: plan.action,
          orderType: 'MARKET',
          qty,
          price: px,
          sl: Number(sl.toFixed(2)),
          target: Number(tg.toFixed(2)),
          strategy: `Equity Algo (${cfg.equityStrategy})`,
          segment: 'EQUITY',
        });
        if (res.ok) entered++;
      }
      const msg = `Equity scan checked ${symbols.length} symbols — entered ${entered} trade(s).`;
      setLastScanText(msg);
      addLog('info', msg);
    } finally {
      setScanning(false);
    }
  }, [account, metrics.equity, getUnderlyingSpot, placeOrder, addLog, runAlgoCycleNow]);

  const isAlgoBusy = scanning || algoSchedulerState.running;

  const countdownText = useMemo(() => {
    const sec = algoSchedulerState.countdownSec;
    if (sec === null || !Number.isFinite(sec) || sec < 0) return null;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}m ${String(s).padStart(2, '0')}s`;
  }, [algoSchedulerState.countdownSec]);

  const losingTrades = useMemo(() => account.trades.filter((t) => t.pnl < 0), [account.trades]);

  const dateTag = () => new Date().toISOString().slice(0, 10);

  const exportTradesCsv = () => {
    if (!account.trades.length) return;
    exportCsv(`tradedesk_trades_${dateTag()}.csv`, [
      ['Symbol', 'Contract', 'Side', 'Lots', 'Qty', 'Entry', 'Exit', 'EntrySpot', 'ExitSpot', 'SL', 'Target', 'ExitTrigger', 'EntryDelta', 'EntryIV', 'ExitIV', 'EntryBid', 'EntryAsk', 'EntryTrend', 'NearestS1', 'DistS1Pct', 'NearestR1', 'DistR1Pct', 'GrossPnL', 'Charges', 'NetPnL', 'PnLPct', 'Strategy', 'OpenedAt', 'ClosedAt'],
      ...account.trades.map((t) => [
        t.symbol, t.contractSymbol || '', t.side, t.lots ?? '', t.qty, t.entryPrice.toFixed(2), t.exitPrice.toFixed(2),
        t.entrySpot ?? '', t.exitSpot ?? '', t.sl ?? '', t.target ?? '', t.exitTrigger || t.reason,
        t.entryDelta ?? '', t.entryIv ?? '', t.exitIv ?? '', t.entryBid ?? '', t.entryAsk ?? '',
        t.entryTrend || '', t.entryNearestSupport ?? '', t.entryNearestSupportDistPct ?? '',
        t.entryNearestResistance ?? '', t.entryNearestResistanceDistPct ?? '',
        (t.grossPnl ?? t.pnl).toFixed(2), (t.charges ?? 0).toFixed(2), t.pnl.toFixed(2), t.pnlPct.toFixed(2),
        t.strategy, t.openedAt, t.closedAt,
      ]),
    ]);
  };

  const exportCycleLogsCsv = () => {
    const logs = account.cycleLogs || [];
    if (!logs.length) return;
    exportCsv(`tradedesk_cycle_logs_${dateTag()}.csv`, [
      [
        'Time', 'Symbol', 'Spot', 'PCR', 'Expiry', 'DTE', 'Decision', 'Confidence',
        'GuardrailReason', 'Model', 'TokenFree', 'DirectionNote', 'SessionIST', 'SessionLabel',
        'Trend', 'DayPct', 'Move3hPct', 'Ema9', 'Ema21', 'EmaGapPct', 'Rsi14',
        'Bias', 'Score', 'EngineConfPct', 'AiConfPct', 'MaxPain', 'S1', 'R1',
        'CandidateContract', 'FeedSource', 'Synthetic', 'LogicSummary', 'Checklist',
      ],
      ...logs.map((c) => {
        const d = c.details;
        return [
          c.time, c.symbol, c.spot, c.pcr, c.expiry, c.dte, c.decision, c.confidence,
          c.guardrailReason, c.model, c.tokenFree ? 'true' : 'false', c.directionNote || '',
          d?.istTime || '', d?.sessionLabel || d?.sessionPhase || '',
          d?.trend || '', d?.dayPct ?? '', d?.move3hPct ?? '', d?.ema9 ?? '', d?.ema21 ?? '',
          d?.emaGapPct ?? '', d?.rsi14 ?? '', d?.bias || '', d?.score ?? '',
          d?.engineConfidencePct ?? '', d?.aiConfidencePct ?? '', d?.maxPain ?? '',
          d?.s1 ?? '', d?.r1 ?? '', d?.candidateContract || '', d?.sourceLabel || '',
          d?.synthetic != null ? String(d.synthetic) : '',
          d?.logicSummary?.join(' | ') || '',
          c.checklist?.map((it) => `[${it.status}] ${it.rule}: ${it.detail}`).join(' | ') || '',
        ];
      }),
    ]);
  };

  const exportPositionsCsv = () => {
    if (!account.positions.length) return;
    exportCsv(`tradedesk_positions_${dateTag()}.csv`, [
      ['Symbol', 'Contract', 'Side', 'Qty', 'Entry', 'LTP', 'MTM_PnL', 'SL', 'Target', 'Segment', 'Strategy', 'Stale', 'OpenedAt'],
      ...account.positions.map((p) => {
        const q = getPositionQuote(p);
        const ltp = q.ltp;
        const pnl = ltp !== null ? (p.side === 'BUY' ? (ltp - p.entryPrice) * p.qty : (p.entryPrice - ltp) * p.qty) : null;
        return [
          p.symbol, p.contractSymbol || '', p.side, p.qty, p.entryPrice.toFixed(2),
          ltp !== null ? ltp.toFixed(2) : '', pnl !== null ? pnl.toFixed(2) : '',
          p.sl ?? '', p.target ?? '', p.segment, p.strategy, q.stale || ltp === null ? 'true' : 'false', p.openedAt,
        ];
      }),
    ]);
  };

  const exportPendingOrdersCsv = () => {
    if (!account.pendingOrders.length) return;
    exportCsv(`tradedesk_pending_orders_${dateTag()}.csv`, [
      ['Symbol', 'Contract', 'Side', 'Qty', 'LimitPrice', 'SL', 'Target', 'Segment', 'CreatedAt'],
      ...account.pendingOrders.map((o) => [
        o.symbol, o.contractSymbol || '', o.side, o.qty, o.limitPrice.toFixed(2),
        o.sl ?? '', o.target ?? '', o.segment, o.createdAt,
      ]),
    ]);
  };

  const exportLossDiagnosisCsv = () => {
    if (!losingTrades.length) return;
    exportCsv(`tradedesk_loss_diagnosis_${dateTag()}.csv`, [
      ['ClosedAt', 'Symbol', 'Contract', 'Category', 'NetPnL', 'PnLPct', 'HoldMinutes', 'SpotDelta', 'ExitTrigger', 'Summary'],
      ...losingTrades.map((t) => {
        const diag = diagnoseLosingTrade(t);
        return [
          t.closedAt, t.symbol, t.contractSymbol || '', diag.category,
          t.pnl.toFixed(2), t.pnlPct.toFixed(2), diag.holdMinutes, diag.spotDeltaText,
          t.exitTrigger || t.reason, diag.summary,
        ];
      }),
    ]);
  };

  const exportExecutionLogsCsv = () => {
    if (!account.logs.length) return;
    exportCsv(`tradedesk_execution_logs_${dateTag()}.csv`, [
      ['Timestamp', 'Level', 'Message'],
      ...account.logs.map((l) => [l.ts, l.level, l.message]),
    ]);
  };

  const toggleWatchSymbol = (sym: string) => {
    const exists = account.algo.symbols.includes(sym);
    const next = exists ? account.algo.symbols.filter((s) => s !== sym) : [...account.algo.symbols, sym];
    updateAlgo('symbols', Array.from(new Set(next)));
  };

  const addCustomWatchSymbol = () => {
    const raw = newWatchSym.trim().toUpperCase().replace(/\s+/g, '_');
    if (!raw) return;
    if (!account.algo.symbols.includes(raw)) {
      updateAlgo('symbols', [...account.algo.symbols, raw]);
    }
    setNewWatchSym('');
  };

  return (
    <div className="max-w-[1540px] mx-auto space-y-4">
      {rulesStatus === 'error' && (
        <div className="rounded-lg border border-rose-500/60 bg-rose-600/15 px-4 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-200">
          Market rules not loaded — paper order entry and F&amp;O quantity calculations are disabled. ({rulesError || 'API error'})
        </div>
      )}
      {rulesLoaded && rulesFreshness?.entriesBlocked && (
        <div className="rounded-lg border border-rose-500/50 bg-rose-500/10 px-4 py-2 text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="font-bold">New algo entries blocked (exits keep working):</strong>{' '}
            {rulesFreshness.reason?.replace(/\s*—\s*new algo entries blocked \(exits keep working\)\.?$/i, '')}{' '}
            Go to <strong>Market Rules → Official Exchange CSV Upload</strong> to refresh.
          </span>
          <span className="font-mono-num text-[11px] opacity-85">
            Rules last updated: {rulesLastUpdated || 'never'}
          </span>
        </div>
      )}
      {cloudSync.status === 'synced' ? (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200">
          <span className="font-semibold">
            Cloud sync active{cloudSync.email ? ` (${cloudSync.email})` : ''} — paper positions, stops, trades &amp; settings sync across all devices.
          </span>
          <button
            type="button"
            onClick={() => { void signOutCloudSync(); }}
            className="px-2.5 py-1 rounded-md border border-emerald-500/40 hover:bg-emerald-500/20 text-[11px] font-semibold cursor-pointer"
          >
            Sign out
          </button>
        </div>
      ) : serverSafetyStatus.isTemporary && serverSafetyStatus.storageWarning ? (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
          <span>
            {serverSafetyStatus.storageWarning}
            {cloudSync.error ? ` — ${cloudSync.error}` : ''}
          </span>
          <button
            type="button"
            disabled={cloudSync.status === 'connecting'}
            onClick={() => { void signInForCloudSync(); }}
            className="px-3 py-1 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-[11px] font-bold cursor-pointer"
          >
            {cloudSync.status === 'connecting' ? 'Connecting...' : 'Sign in with Google to Sync'}
          </button>
        </div>
      ) : null}
      {serverSafetyStatus.storageMode === 'database' && serverSafetyStatus.storageWarning && (
        <div className="rounded-lg border border-rose-500/60 bg-rose-600/15 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200">
          Database warning: {serverSafetyStatus.storageWarning}
        </div>
      )}
      {serverSafetyStatus.missingBracketIds.length > 0 && (
        <div className="rounded-lg border border-rose-500/50 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200">
          Post-restart reconciliation: {serverSafetyStatus.missingBracketIds.length} open position(s) have no saved server bracket. Review and set SL/Target immediately.
        </div>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight flex items-center gap-2">
            <Activity className="w-5 h-5 text-amber-500" />
            Algo Paper Trader
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Simulated F&amp;O/MCX &amp; equity brokerage with realistic Indian charges, autonomous guardrails, audit trail, loss diagnosis, and server-side bracket safety net
            {serverSafetyStatus.lastCheckAt ? ` (${serverSafetyStatus.trackedCount} tracked server-side)` : ''}.{' '}
            <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
              Rules last updated: {rulesLastUpdated || 'not yet synced'}
              {rulesFreshness?.tradingDaysOld !== null && rulesFreshness?.tradingDaysOld !== undefined
                ? ` (${rulesFreshness.tradingDaysOld}d old)`
                : ''}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={!account.trades.length}
            onClick={exportTradesCsv}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Trade CSV
          </button>
          <button
            type="button"
            disabled={!account.cycleLogs?.length}
            onClick={exportCycleLogsCsv}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Cycle CSV
          </button>
          <button
            type="button"
            disabled={!account.positions.length}
            onClick={exportPositionsCsv}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Positions CSV
          </button>
          <button
            type="button"
            onClick={() => exportJson(`tradedesk_paper_account_${new Date().toISOString().slice(0, 10)}.json`, account)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Account JSON
          </button>
          <button
            type="button"
            disabled={!account.trades.length}
            onClick={clearTradeLog}
            title="Clears closed trade history while keeping all open positions untouched"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear Log
          </button>
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-xs font-medium text-rose-600 dark:text-rose-300 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Account
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
        <div className="bg-white dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] rounded-lg p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Equity</div>
          <div className="font-mono-num text-lg font-bold text-slate-900 dark:text-slate-50 mt-0.5">{formatCompactINR(metrics.equity)}</div>
          <div className={`font-mono-num text-[11px] ${metrics.totalReturnPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {metrics.totalReturnPct >= 0 ? '+' : ''}{metrics.totalReturnPct.toFixed(2)}% vs start
          </div>
        </div>
        <div className="bg-white dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] rounded-lg p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Available Cash</div>
          <div className="font-mono-num text-lg font-bold text-slate-900 dark:text-slate-50 mt-0.5">{formatCompactINR(account.cash)}</div>
          <div className="text-[11px] text-slate-500">Start {formatCompactINR(account.initialCapital)}</div>
        </div>
        <div className="bg-white dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] rounded-lg p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Margin Utilization</div>
          <div className="font-mono-num text-lg font-bold text-slate-900 dark:text-slate-50 mt-0.5">{metrics.marginUtilPct.toFixed(1)}%</div>
          <div className="text-[11px] text-slate-500">{formatCompactINR(metrics.deployed)} deployed</div>
        </div>
        <div className="bg-white dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] rounded-lg p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Unrealised P&amp;L</div>
          <div className={`font-mono-num text-lg font-bold mt-0.5 ${metrics.unrealised >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {formatCompactINR(metrics.unrealised, true)}
          </div>
          <div className="text-[11px] text-slate-500">{account.positions.length} open</div>
        </div>
        <div className="bg-white dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] rounded-lg p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Realised Net P&amp;L</div>
          <div className={`font-mono-num text-lg font-bold mt-0.5 ${metrics.realisedNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {formatCompactINR(metrics.realisedNet, true)}
          </div>
          <div className="text-[11px] text-slate-500">Charges {formatCompactINR(metrics.totalCharges)}</div>
        </div>
        <div className="bg-white dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] rounded-lg p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Win Rate</div>
          <div className="font-mono-num text-lg font-bold text-slate-900 dark:text-slate-50 mt-0.5">
            {account.trades.length ? `${metrics.winRate.toFixed(0)}%` : '–'}
          </div>
          <div className="text-[11px] text-slate-500">{account.trades.length} closed</div>
        </div>
      </div>

      {/* Main Split: Autonomous AI Algo-F&O Engine + Manual Order Ticket */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-7 bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
          <div
            onClick={() => setOpenAlgo((v) => !v)}
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-white/[0.02] border-b border-slate-200/70 dark:border-[#23314c]/70"
          >
            <div className="flex items-center gap-2">
              <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${openAlgo ? '' : '-rotate-90 text-slate-400'}`} />
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  Autonomous AI Algo-F&amp;O Trader
                </h2>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap" onClick={(e) => e.stopPropagation()}>
              {countdownText && (
                <span className="font-mono-num text-[11px] px-2 py-1 rounded bg-slate-100 dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] text-emerald-600 dark:text-emerald-400">
                  Next: {countdownText}
                </span>
              )}
              <button
                type="button"
                onClick={runAlgoScan}
                disabled={isAlgoBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5" />
                {isAlgoBusy ? 'Running…' : 'Run Cycle'}
              </button>
              <button
                type="button"
                onClick={() => updateAlgo('enabled', !account.algo.enabled)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                  account.algo.enabled
                    ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-[#19253b] border-slate-300 dark:border-[#23314c] text-slate-700 dark:text-slate-200'
                }`}
              >
                {account.algo.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {account.algo.enabled ? `Auto ON (${account.algo.intervalMinutes}m)` : 'Auto OFF'}
              </button>
            </div>
          </div>

          {openAlgo && (
            <div className="p-4 space-y-3">
              {/* Mode switcher & cycle counter */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateAlgo('mode', 'fno_ai')}
                    className={`px-3 py-1.5 rounded-md font-semibold border cursor-pointer ${account.algo.mode === 'fno_ai' ? 'bg-amber-500 text-slate-950 border-amber-500' : 'bg-slate-50 dark:bg-[#0f1623] border-slate-200 dark:border-[#23314c] text-slate-600 dark:text-slate-300'}`}
                  >
                    F&amp;O / MCX AI Options
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAlgo('mode', 'equity')}
                    className={`px-3 py-1.5 rounded-md font-semibold border cursor-pointer ${account.algo.mode === 'equity' ? 'bg-amber-500 text-slate-950 border-amber-500' : 'bg-slate-50 dark:bg-[#0f1623] border-slate-200 dark:border-[#23314c] text-slate-600 dark:text-slate-300'}`}
                  >
                    Equity / Spot Engine
                  </button>
                </div>
                <span className="font-mono-num text-[10px] text-slate-500">
                  Cycles run: {account.totalCyclesRun || 0}{account.lastCycleAt ? ` · Last: ${formatTime(account.lastCycleAt)}` : ''}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Interval (m)</label>
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={account.algo.intervalMinutes}
                    onChange={(e) => updateAlgo('intervalMinutes', Math.max(1, Math.min(240, Number(e.target.value) || 30)))}
                    className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num"
                  />
                  <div className="flex flex-wrap gap-1 mt-1">
                    {[5, 15, 30, 45, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateAlgo('intervalMinutes', m)}
                        className={`text-[10px] px-1.5 py-0.5 rounded cursor-pointer ${account.algo.intervalMinutes === m ? 'bg-amber-500 text-slate-950 font-bold' : 'bg-slate-100 dark:bg-[#19253b] text-slate-500'}`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Lots / Trade</label>
                  <input type="number" min={1} max={25} value={account.algo.lotsPerTrade} onChange={(e) => updateAlgo('lotsPerTrade', Math.max(1, Math.min(25, Number(e.target.value) || 1)))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Max Open Pos.</label>
                  <input type="number" min={1} max={6} value={account.algo.maxOpenPositions} onChange={(e) => updateAlgo('maxOpenPositions', Math.max(1, Math.min(6, Number(e.target.value) || 2)))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Min Confidence %</label>
                  <input type="number" min={50} max={90} value={account.algo.minConfidencePct} onChange={(e) => updateAlgo('minConfidencePct', Math.max(50, Math.min(90, Number(e.target.value) || 65)))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Max SL % (floor 8%)</label>
                  <input type="number" min={6} max={25} value={account.algo.maxSlPct} onChange={(e) => updateAlgo('maxSlPct', Math.max(6, Math.min(25, Number(e.target.value) || 15)))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Target %</label>
                  <input type="number" min={12} max={60} value={account.algo.targetPct} onChange={(e) => updateAlgo('targetPct', Math.max(12, Math.min(60, Number(e.target.value) || 28)))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Max Hold (min)</label>
                  <input type="number" min={15} max={360} value={account.algo.maxHoldMinutes} onChange={(e) => updateAlgo('maxHoldMinutes', Math.max(15, Math.min(360, Number(e.target.value) || 90)))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1" title="Assumed adverse slippage applied on both paper market entry and exit">
                    Slippage % / side <span className="text-[10px] text-amber-600 dark:text-amber-400">(assumed)</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.05}
                    value={account.algo.slippagePctPerSide ?? 0.5}
                    onChange={(e) => updateAlgo('slippagePctPerSide', Math.max(0, Math.min(5, Number(e.target.value) || 0)))}
                    className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num"
                  />
                </div>
                {account.algo.mode === 'equity' && (
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Equity Universe</label>
                    <select value={account.algo.equityUniverse} onChange={(e) => updateAlgo('equityUniverse', e.target.value as 'n50' | 'fno' | 'cmdty' | 'watch')} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]">
                      <option value="n50">NIFTY 50</option>
                      <option value="fno">F&amp;O Top 60</option>
                      <option value="cmdty">Commodities</option>
                      <option value="watch">Watchlist</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Risk toggles */}
              <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-700 dark:text-slate-200">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={account.algo.allowAutoEntry} onChange={(e) => updateAlgo('allowAutoEntry', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Auto-Entry
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={account.algo.allowAutoExit} onChange={(e) => updateAlgo('allowAutoExit', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Auto-Exit (12m grace)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={account.algo.rollExpiryUnder2Dte} onChange={(e) => updateAlgo('rollExpiryUnder2Dte', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Roll Expiry &lt;2 DTE
                </label>
              </div>

              {/* Alert settings */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200/70 dark:border-[#23314c]/70 text-xs">
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Chime Preset</label>
                  <select
                    value={account.algo.chimePreset}
                    onChange={(e) => updateAlgo('chimePreset', e.target.value as SoundPreset)}
                    className="w-full h-7 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] text-[11px]"
                  >
                    {(['classic', 'bell', 'pulse', 'radar', 'chime', 'off'] as SoundPreset[]).map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Volume ({Math.round(account.algo.chimeVolume * 100)}%)</label>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={account.algo.chimeVolume}
                    onChange={(e) => updateAlgo('chimeVolume', Number(e.target.value))}
                    className="w-full accent-amber-500 mt-1"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer pt-3">
                  <input type="checkbox" checked={account.algo.notifyOnEntry} onChange={(e) => updateAlgo('notifyOnEntry', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Notify Entry
                </label>
                <div className="flex flex-col gap-1 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input type="checkbox" checked={account.algo.notifyOnExit} onChange={(e) => updateAlgo('notifyOnExit', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Notify Exit
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={account.algo.browserNotifyAlgo}
                      onChange={async (e) => {
                        if (e.target.checked) await requestDesktopNotificationPermission();
                        updateAlgo('browserNotifyAlgo', e.target.checked);
                      }}
                      className="w-3.5 h-3.5 accent-amber-500"
                    /> Browser Alerts
                  </label>
                </div>
              </div>

              {/* Watchlist Editor */}
              {account.algo.mode === 'fno_ai' && (
                <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-slate-50 dark:bg-[#0f1623] overflow-hidden">
                  <div onClick={() => setOpenWatch((v) => !v)} className="flex items-center justify-between px-3 py-2 cursor-pointer select-none">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openWatch ? '' : '-rotate-90'}`} />
                      Algo Watchlist ({account.algo.symbols.length} selected)
                    </span>
                    <div className="flex gap-2 text-[10px]" onClick={(e) => e.stopPropagation()}>
                      <button type="button" onClick={() => updateAlgo('symbols', FNO_SYMBOLS.map((s) => s.id))} className="text-amber-600 dark:text-amber-400 cursor-pointer">All {FNO_SYMBOLS.length}</button>
                      <button type="button" onClick={() => updateAlgo('symbols', ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX'])} className="text-slate-500 cursor-pointer">Indices</button>
                      <button type="button" onClick={() => updateAlgo('symbols', [])} className="text-rose-500 cursor-pointer">Clear</button>
                    </div>
                  </div>
                  {openWatch && (
                    <div className="px-3 pb-2.5 space-y-2 border-t border-slate-200 dark:border-[#23314c] pt-2">
                      <div className="flex flex-wrap gap-1.5">
                        {Array.from(new Set([...FNO_SYMBOLS.map((s) => s.id), ...account.algo.symbols])).map((symId) => {
                          const on = account.algo.symbols.includes(symId);
                          return (
                            <button
                              key={symId}
                              type="button"
                              onClick={() => toggleWatchSymbol(symId)}
                              className={`px-2 py-1 rounded border text-[11px] font-mono-num cursor-pointer ${on ? 'bg-amber-500/20 border-amber-500/60 text-amber-800 dark:text-amber-200 font-semibold' : 'bg-white dark:bg-[#131c2e] border-slate-200 dark:border-[#23314c] text-slate-500'}`}
                            >
                              {symId}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={newWatchSym}
                          onChange={(e) => setNewWatchSym(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomWatchSymbol(); } }}
                          placeholder="Add symbol (e.g. MCX_GOLDM)"
                          className="flex-1 h-7 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#131c2e] text-[11px] font-mono-num"
                        />
                        <button type="button" onClick={addCustomWatchSymbol} className="px-2.5 h-7 rounded bg-amber-500 text-slate-950 text-[11px] font-bold cursor-pointer">Add</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {(algoSchedulerState.lastStatusText || lastScanText) && (
                <div className="text-[11px] font-mono-num px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] text-amber-700 dark:text-amber-300">
                  {account.algo.mode === 'fno_ai' ? algoSchedulerState.lastStatusText : lastScanText}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Manual Order Ticket */}
        <section className="xl:col-span-5 bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
          <div
            onClick={() => setOpenTicket((v) => !v)}
            className="flex items-center justify-between px-4 py-3 cursor-pointer select-none border-b border-slate-200/70 dark:border-[#23314c]/70"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 inline-flex items-center gap-2">
              <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${openTicket ? '' : '-rotate-90 text-slate-400'}`} />
              Manual Order Ticket
            </h2>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onOpenChart(orderSymbol); }}
              className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 cursor-pointer"
            >
              <CandlestickChart className="w-3.5 h-3.5" /> Open Chart
            </button>
          </div>
          {openTicket && (
            <form onSubmit={handleSubmitOrder} className="p-4 space-y-3 text-xs">
              <div ref={symWrapRef} className="relative">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-slate-500 dark:text-slate-400">Instrument</label>
                  <span className="font-mono-num text-[11px] text-slate-700 dark:text-slate-200">
                    {isOptionOrder ? contractSymbol : orderSymbol} · LTP ₹{formatOptPx(effectivePrice)}
                  </span>
                </div>
                <input
                  type="search"
                  value={symbolQuery}
                  onChange={(e) => { setSymbolQuery(e.target.value); setSymbolMenuOpen(true); setAcIdx(-1); }}
                  onFocus={() => setSymbolMenuOpen(true)}
                  onKeyDown={(e) => {
                    if (!symbolMenuOpen || !symbolResults.length) return;
                    if (e.key === 'ArrowDown') { e.preventDefault(); setAcIdx((i) => (i + 1) % symbolResults.length); }
                    else if (e.key === 'ArrowUp') { e.preventDefault(); setAcIdx((i) => (i <= 0 ? symbolResults.length - 1 : i - 1)); }
                    else if (e.key === 'Enter' && acIdx >= 0 && symbolResults[acIdx]) { e.preventDefault(); handlePickSymbol(symbolResults[acIdx].id); }
                    else if (e.key === 'Escape') setSymbolMenuOpen(false);
                  }}
                  placeholder={isOptionOrder ? `${contractSymbol} (type to switch to equity)` : `Search 561 symbols (${orderSymbol})`}
                  className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c] text-xs"
                />
                {symbolMenuOpen && symbolResults.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-1 z-30 bg-white dark:bg-[#131c2e] border border-slate-300 dark:border-[#334567] rounded-lg shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-200/70 dark:divide-[#1e2c45]">
                    {symbolResults.map((it, idx) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => handlePickSymbol(it.id)}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between text-xs cursor-pointer ${idx === acIdx ? 'bg-amber-500/15' : 'hover:bg-slate-50 dark:hover:bg-[#1b2740]'}`}
                      >
                        <span className="truncate"><strong className="font-mono-num">{it.id}</strong> <span className="text-slate-500 ml-1">{it.s.n}</span></span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['BUY', 'SELL'] as PaperOrderSide[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setOrderSide(s)}
                    className={`h-9 rounded-lg font-bold border cursor-pointer ${
                      orderSide === s
                        ? s === 'BUY'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-rose-600 text-white border-rose-600'
                        : 'bg-slate-50 dark:bg-[#0f1623] border-slate-300 dark:border-[#23314c] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Order Type</label>
                  <select value={orderType} onChange={(e) => setOrderType(e.target.value as PaperOrderType)} className="w-full h-9 px-2 rounded-lg bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c]">
                    <option value="MARKET">Market</option>
                    <option value="LIMIT">Limit</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">{orderType === 'LIMIT' ? 'Limit Price (₹)' : 'Price (₹)'}</label>
                  <input type="number" step="0.05" value={orderType === 'LIMIT' || isOptionOrder ? limitPrice : effectivePrice.toFixed(2)} disabled={orderType === 'MARKET' && !isOptionOrder} onChange={(e) => setLimitPrice(e.target.value)} className="w-full h-9 px-2 rounded-lg bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c] font-mono-num disabled:opacity-65" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Quantity {rulesLoaded && optionMeta.lotSize ? `(lot ${optionMeta.lotSize})` : isOptionOrder ? '(lot unavailable)' : ''}
                  </label>
                  <input type="number" min={1} value={qtyInput} disabled={!rulesLoaded && isOptionOrder} onChange={(e) => setQtyInput(e.target.value)} className="w-full h-9 px-2 rounded-lg bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c] font-mono-num disabled:opacity-50" />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">SL ₹</label>
                    <input type="number" step="0.05" value={slInput} onChange={(e) => setSlInput(e.target.value)} className="w-full h-9 px-2 rounded-lg bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c] font-mono-num" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Target ₹</label>
                    <input type="number" step="0.05" value={targetInput} onChange={(e) => setTargetInput(e.target.value)} className="w-full h-9 px-2 rounded-lg bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c] font-mono-num" />
                  </div>
                </div>
              </div>

              <div className="space-y-1 text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                <div className="flex items-center justify-between">
                  <span>Notional: {formatCompactINR(orderNotional)}</span>
                  <span>
                    Est. charges: ₹{estCharges.toFixed(2)} ({estChargeBreakdown.ctt > 0 ? `CTT ₹${estChargeBreakdown.ctt.toFixed(2)}` : `STT ₹${estChargeBreakdown.stt.toFixed(2)}`})
                  </span>
                </div>
                <div
                  className="text-[10px] font-sans text-slate-400 dark:text-slate-500"
                  title={chargeMeta.sources.map((s) => `${s.label} (${s.effectiveFrom})`).join(' · ')}
                >
                  Schedule: {estChargeBreakdown.scheduleLabel} · Rates as of {chargeMeta.asOfDate} (Union Budget 2026 / SEBI / BSE / MCX circulars)
                  {orderType === 'MARKET' && (
                    <span className="ml-1 text-amber-600 dark:text-amber-400">
                      · Slippage: {account.algo.slippagePctPerSide ?? 0.5}%/side (assumption)
                    </span>
                  )}
                </div>
              </div>

              {orderError && <div className="text-[11px] text-rose-600 dark:text-rose-300">{orderError}</div>}

              <button type="submit" disabled={!rulesLoaded} className={`w-full h-10 rounded-lg font-bold text-white cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${orderSide === 'BUY' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'}`}>
                {rulesLoaded ? `Place ${orderType} ${orderSide} Paper Order` : 'Market rules not loaded — disabled'}
              </button>
            </form>
          )}
        </section>
      </div>

      {/* Open Positions */}
      <section className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
        <div onClick={() => setOpenPositions((v) => !v)} className="flex items-center justify-between px-4 py-3 cursor-pointer select-none border-b border-slate-200/70 dark:border-[#23314c]/70">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
            <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${openPositions ? '' : '-rotate-90 text-slate-400'}`} />
            Open Positions ({account.positions.length})
          </div>
          {account.positions.length > 0 && (
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={exportPositionsCsv}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#22324f] cursor-pointer"
              >
                <Download className="w-3 h-3" /> Export CSV
              </button>
              <button
                type="button"
                onClick={() => squareOffAll('Manual Square Off All')}
                className="px-2.5 py-1 rounded-md bg-rose-500/15 border border-rose-500/35 text-[11px] font-semibold text-rose-600 dark:text-rose-300 cursor-pointer"
              >
                Square Off All
              </button>
            </div>
          )}
        </div>
        {openPositions && (
          <div className="overflow-x-auto">
            {account.positions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No open positions. Click a row in the F&amp;O Option Chain, run an AI Scan, or submit a manual order.</div>
            ) : (
              <table className="w-full text-[11px] font-mono-num border-collapse">
                <thead>
                  <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c]">
                    <th className="px-3 py-2 text-left">Instrument</th>
                    <th className="px-3 py-2 text-left">Side / Qty</th>
                    <th className="px-3 py-2 text-right">Entry</th>
                    <th className="px-3 py-2 text-right">LTP</th>
                    <th className="px-3 py-2 text-right">SL / Target</th>
                    <th className="px-3 py-2 text-right">MTM P&amp;L</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                  {account.positions.map((pos) => {
                    const q = getPositionQuote(pos);
                    const ltp = q.ltp;
                    const isStale = ltp === null || q.stale;
                    const pnl =
                      ltp !== null
                        ? pos.side === 'BUY'
                          ? (ltp - pos.entryPrice) * pos.qty
                          : (pos.entryPrice - ltp) * pos.qty
                        : null;
                    const editing = editingPosId === pos.id;
                    return (
                      <tr key={pos.id}>
                        <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                          {pos.contractSymbol || pos.symbol}
                          {serverSafetyStatus.missingBracketIds.includes(pos.id) && (
                            <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-600 dark:text-rose-300 text-[9px] font-bold">
                              NO BRACKET
                            </span>
                          )}
                          <div className="text-[10px] font-sans font-normal text-slate-500">
                            {pos.strategy}
                            {isStale ? ' · STALE (no fresh quote)' : ''}
                          </div>
                        </td>
                        <td className={`px-3 py-2 ${pos.side === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {pos.side} {pos.qty}
                        </td>
                        <td className="px-3 py-2 text-right">₹{formatOptPx(pos.entryPrice)}</td>
                        <td className="px-3 py-2 text-right">
                          {isStale ? (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">STALE</span>
                          ) : (
                            `₹${formatOptPx(ltp as number)}`
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {editing ? (
                            <div className="inline-flex items-center gap-1">
                              <input type="number" step="0.05" value={editSl} onChange={(e) => setEditSl(e.target.value)} placeholder="SL" className="w-16 h-6 px-1 rounded border border-slate-300 dark:border-[#334567] bg-slate-50 dark:bg-[#0f1623] text-[10px]" />
                              <input type="number" step="0.05" value={editTg} onChange={(e) => setEditTg(e.target.value)} placeholder="TG" className="w-16 h-6 px-1 rounded border border-slate-300 dark:border-[#334567] bg-slate-50 dark:bg-[#0f1623] text-[10px]" />
                              <button
                                type="button"
                                onClick={() => {
                                  editBracket(pos.id, editSl.trim() ? Number(editSl) : null, editTg.trim() ? Number(editTg) : null);
                                  setEditingPosId(null);
                                }}
                                className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <span>{pos.sl ? `₹${formatOptPx(pos.sl)}` : '–'} / {pos.target ? `₹${formatOptPx(pos.target)}` : '–'}</span>
                          )}
                        </td>
                        <td className={`px-3 py-2 text-right font-bold ${isStale ? 'text-amber-600 dark:text-amber-400' : pnl !== null && pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {isStale ? 'STALE' : pnl !== null ? formatCompactINR(pnl, true) : '–'}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPosId(editing ? null : pos.id);
                              setEditSl(pos.sl ? String(pos.sl) : '');
                              setEditTg(pos.target ? String(pos.target) : '');
                            }}
                            title="Edit SL/Target bracket"
                            className="p-1 rounded border border-slate-300 dark:border-[#23314c] text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={isStale}
                            title={isStale ? 'Cannot exit without fresh quote (kept open)' : 'Manual exit'}
                            onClick={() => closePosition(pos.id, 'Manual exit')}
                            className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-rose-600 dark:text-rose-300 font-sans cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            Exit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>

      {/* Pending Limit Orders */}
      {account.pendingOrders.length > 0 && (
        <section className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
          <div onClick={() => setOpenPending((v) => !v)} className="flex items-center justify-between px-4 py-2.5 cursor-pointer select-none">
            <span className="text-sm font-bold inline-flex items-center gap-2">
              <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${openPending ? '' : '-rotate-90'}`} />
              Pending Limit Orders ({account.pendingOrders.length})
            </span>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); exportPendingOrdersCsv(); }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#22324f] cursor-pointer"
            >
              <Download className="w-3 h-3" /> Export CSV
            </button>
          </div>
          {openPending && (
            <div className="border-t border-slate-200 dark:border-[#23314c] divide-y divide-slate-200/70 dark:divide-[#1c2840]">
              {account.pendingOrders.map((o) => (
                <div key={o.id} className="px-4 py-2 flex items-center justify-between text-xs font-mono-num">
                  <span>{o.side} {o.qty} <strong>{o.contractSymbol || o.symbol}</strong> @ ₹{formatOptPx(o.limitPrice)}</span>
                  <button type="button" onClick={() => cancelPendingOrder(o.id)} className="text-rose-600 dark:text-rose-400 hover:underline font-sans cursor-pointer">
                    Cancel
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Algo Cycle Log (latest 500) */}
      <section className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
        <div onClick={() => setOpenAudits((v) => !v)} className="flex items-center justify-between px-4 py-3 cursor-pointer select-none">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
            <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${openAudits ? '' : '-rotate-90 text-slate-400'}`} />
            Algo Cycle Log ({(account.cycleLogs || []).length}/500)
            <span title="Risk exits (Time-Stop, SL, Target, EOD) protect capital and do not define script direction." className="text-slate-400 cursor-help">
              <HelpCircle className="w-3.5 h-3.5" />
            </span>
          </div>
          {(account.cycleLogs || []).length > 0 && (
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={exportCycleLogsCsv}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#22324f] cursor-pointer"
              >
                <Download className="w-3 h-3" /> Export CSV
              </button>
              <button type="button" onClick={clearCycleLogs} className="text-[11px] text-slate-500 hover:text-slate-700 cursor-pointer">
                Clear
              </button>
            </div>
          )}
        </div>
        {openAudits && (
          <div className="border-t border-slate-200 dark:border-[#23314c] divide-y divide-slate-200/70 dark:divide-[#1c2840]">
            {/* Collapsible Current Algo Logic Reference (collapsed by default) */}
            <div className="bg-slate-50/70 dark:bg-[#0f172a]/50">
              <button
                type="button"
                onClick={() => setOpenCurrentLogic((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-2 text-left text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-[#19253b]/60 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openCurrentLogic ? 'text-amber-500' : '-rotate-90 text-slate-400'}`} />
                  Current Algo Logic &amp; Active Thresholds (12-Step Pipeline)
                </span>
                <span className="text-[10px] font-mono-num text-slate-500">
                  Min Conf {account.algo.minConfidencePct}% · SL 8%–{account.algo.maxSlPct}% · Target {account.algo.targetPct}% · Hold ≤{account.algo.maxHoldMinutes}m
                </span>
              </button>
              {openCurrentLogic && (
                <div className="px-4 pb-3 pt-1 text-[11px] text-slate-700 dark:text-slate-300 space-y-2.5">
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-2.5 space-y-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100">Session Windows (IST)</div>
                      <ul className="space-y-0.5 text-[10.5px] font-mono-num text-slate-600 dark:text-slate-400">
                        <li>INDEX: derived from dated rulesAsOf (from 7 Dec 2026: cash 15:30, CAS 15:30–15:40, F&amp;O 15:45, expiring index 15:30)</li>
                        <li>MCX: 09:00–23:30 (EDT) / 23:55 (EST) · Chop 09:00–09:20</li>
                        <li>Late-entry cutoff: final 25m of contract close · EOD square-off: final 15m</li>
                        <li>Weekends &amp; NSE/BSE/MCX holidays: blocked</li>
                      </ul>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-2.5 space-y-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100">Trend Order (15m Candles, ≥30 bars)</div>
                      <ol className="list-decimal list-inside space-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
                        <li>3h move ≤ −strong3h → Bearish</li>
                        <li>3h move ≥ +strong3h → Bullish</li>
                        <li>EMA9/21 gap ≥ emaMin &amp; 3h ≥ chg3hMin (same sign)</li>
                        <li>Day move ≥ dayMin only if 3h has same sign</li>
                        <li>Otherwise → Sideways</li>
                      </ol>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-2.5 space-y-1">
                      <div className="font-bold text-slate-900 dark:text-slate-100">Scoring &amp; Confidence Formula</div>
                      <ul className="space-y-0.5 text-[10.5px] font-mono-num text-slate-600 dark:text-slate-400">
                        <li>Trend Bull/Bear ±26 (else Day ±0.25%: ±10)</li>
                        <li>3h move ≥ ±0.25%: ±10 · EMA gap ±0.05%: ±14</li>
                        <li>Net PE−CE OI chg &gt; max(1k, 1.5% totOI): ±18</li>
                        <li>Chain bias: BULL if PCR ≥1.12 or (≥1.02 &amp; net OI&gt;0); BEAR if ≤0.85 or (≤0.96 &amp; net OI&lt;0); else NEUTRAL</li>
                        <li>Bias: ≥+20 BULL, ≤−20 BEAR, else NEUTRAL</li>
                        <li>Conf = clamp(35, 92, round(45 + |score|×0.6))</li>
                      </ul>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#23314c]">
                    <table className="w-full text-[10.5px] font-mono-num bg-white dark:bg-[#131c2e]">
                      <thead className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400">
                        <tr>
                          <th className="px-2 py-1 text-left">Segment</th>
                          <th className="px-2 py-1 text-right">emaMin</th>
                          <th className="px-2 py-1 text-right">chg3hMin</th>
                          <th className="px-2 py-1 text-right">dayMin</th>
                          <th className="px-2 py-1 text-right">strong3h</th>
                          <th className="px-2 py-1 text-right">minSrBuf</th>
                          <th className="px-2 py-1 text-right">crossFlip</th>
                          <th className="px-2 py-1 text-right">pcrWt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                        <tr><td className="px-2 py-1 font-semibold">INDEX</td><td className="px-2 py-1 text-right">0.12%</td><td className="px-2 py-1 text-right">0.18%</td><td className="px-2 py-1 text-right">0.65%</td><td className="px-2 py-1 text-right">0.55%</td><td className="px-2 py-1 text-right">0.20%</td><td className="px-2 py-1 text-right">0.35%</td><td className="px-2 py-1 text-right">18</td></tr>
                        <tr><td className="px-2 py-1 font-semibold">MCX_OTHER</td><td className="px-2 py-1 text-right">0.18%</td><td className="px-2 py-1 text-right">0.30%</td><td className="px-2 py-1 text-right">0.85%</td><td className="px-2 py-1 text-right">0.75%</td><td className="px-2 py-1 text-right">0.25%</td><td className="px-2 py-1 text-right">0.45%</td><td className="px-2 py-1 text-right">12</td></tr>
                        <tr><td className="px-2 py-1 font-semibold">MCX_ENERGY</td><td className="px-2 py-1 text-right">0.25%</td><td className="px-2 py-1 text-right">0.45%</td><td className="px-2 py-1 text-right">1.15%</td><td className="px-2 py-1 text-right">1.00%</td><td className="px-2 py-1 text-right">0.35%</td><td className="px-2 py-1 text-right">0.60%</td><td className="px-2 py-1 text-right">12</td></tr>
                      </tbody>
                    </table>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[10.5px] text-slate-600 dark:text-slate-400">
                    <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-2.5">
                      <span className="font-bold text-slate-900 dark:text-slate-100">Hard Entry Guards (0-tok fast-path):</span>{' '}
                      Rules loaded · Live fresh quote (&le;60s, non-synthetic) · Active session (no chop/late cutoff) · Auto-entry ON · Max open ({account.algo.maxOpenPositions}) · Bullion cap 1 · 3% daily loss limit · Bias ≠ Neutral &amp; Conf ≥ {account.algo.minConfidencePct}% · OI flow aligned (2% totOI) · 90m same-side &amp; 35m cross-flip cooldown · 8h strike lock (≥2 losses) · Strike writer-wall (OI chg ≥50% confirmed / ≥20% &amp; ≥8% unconfirmed, auto-skips to next clean strike) · RSI band 28–72 · S&amp;R buffer &gt; minSrBuf.
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-2.5">
                      <span className="font-bold text-slate-900 dark:text-slate-100">Exits, Low-DTE &amp; AI Gate:</span>{' '}
                      Low-DTE (≤1.5d on position&apos;s own expiryIso): hold ≤30m, SL cap ≤10%, Δ target ~0.63 (normal ~0.56). Priority exits: Target, SL (floor 8%), EOD (final 15m), Time-Stop (only if P&amp;L ≤+5%). Hold fast-path skips AI when held &lt;12m (no opposite trend) or away from bracket edge. AI (flash-lite ↔ helium, 120s cache) must match bias &amp; trend and pass both AI &amp; engine min confidence ({account.algo.minConfidencePct}%). Uncached live quote refresh required before execution.
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Expandable Cycle Log Rows (all collapsed by default) */}
            <div className="overflow-x-auto max-h-[420px]">
              {(account.cycleLogs || []).length === 0 ? (
                <div className="text-xs text-slate-500 text-center py-4">Run a cycle to inspect autonomous decisions, token-free fast-paths, and guardrails.</div>
              ) : (
                <table className="w-full text-[11px] font-mono-num border-collapse min-w-[700px]">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c] sticky top-0 z-10">
                      <th className="w-7 px-2 py-1.5" />
                      <th className="px-2 py-1.5 text-left">Time</th>
                      <th className="px-2 py-1.5 text-left">Symbol</th>
                      <th className="px-2 py-1.5 text-right">Spot</th>
                      <th className="px-2 py-1.5 text-right">PCR</th>
                      <th className="px-2 py-1.5 text-left">Exp (DTE)</th>
                      <th className="px-2 py-1.5 text-left">Decision</th>
                      <th className="px-2 py-1.5 text-right">Conf</th>
                      <th className="px-2 py-1.5 text-left">Guardrail / Model</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                    {(account.cycleLogs || []).slice(0, 100).map((c) => {
                      const isExp = Boolean(expandedCycleIds[c.id]);
                      const d = c.details;
                      return (
                        <React.Fragment key={c.id}>
                          <tr
                            onClick={() => setExpandedCycleIds((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-[#19253b]/50"
                          >
                            <td className="px-2 py-1.5 text-slate-400">
                              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExp ? 'text-amber-500' : '-rotate-90'}`} />
                            </td>
                            <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{formatTime(c.time)}</td>
                            <td className="px-2 py-1.5 font-semibold">{c.symbol}</td>
                            <td className="px-2 py-1.5 text-right">{c.spot > 0 ? `₹${formatOptPx(c.spot)}` : '–'}</td>
                            <td className="px-2 py-1.5 text-right">{c.pcr > 0 ? c.pcr.toFixed(2) : '–'}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">{c.expiry} ({c.dte}d)</td>
                            <td className={`px-2 py-1.5 font-bold whitespace-nowrap ${c.decision.startsWith('ENTER') ? 'text-emerald-600 dark:text-emerald-400' : c.decision === 'EXIT_POSITION' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}>
                              {c.decision}
                            </td>
                            <td className="px-2 py-1.5 text-right">{c.confidence}%</td>
                            <td className="px-2 py-1.5 font-sans text-slate-600 dark:text-slate-300 max-w-[320px] truncate" title={`${c.guardrailReason} [${c.model}]`}>
                              {c.guardrailReason} <span className="font-mono-num text-[10px] text-slate-400">[{c.tokenFree ? '0-tok' : c.model}]</span>
                            </td>
                          </tr>
                          {isExp && (
                            <tr className="bg-slate-50/90 dark:bg-[#0f172a]/80 font-sans">
                              <td colSpan={9} className="px-4 py-3 space-y-2.5 text-[11px] text-slate-700 dark:text-slate-300">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                                    {c.guardrailReason}
                                    <span className="ml-2 font-mono-num text-[10px] text-slate-500">
                                      [{c.tokenFree ? '0-tok deterministic-fast-path' : c.model}]
                                      {d?.sourceLabel ? ` · Feed: ${d.sourceLabel}` : ''}
                                      {d?.synthetic ? ' · SYNTHETIC' : ''}
                                    </span>
                                  </div>
                                  {d?.istTime && (
                                    <span className="font-mono-num text-[10px] text-slate-500">
                                      {d.istTime} IST · {d.sessionLabel || d.sessionPhase}
                                    </span>
                                  )}
                                </div>

                                {c.directionNote && (
                                  <div className="rounded-md bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] px-2.5 py-1.5 text-[10.5px]">
                                    <span className="font-semibold text-slate-900 dark:text-slate-100">Direction Note:</span> {c.directionNote}
                                  </div>
                                )}

                                {d ? (
                                  <>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 font-mono-num text-[10.5px]">
                                      <div className="rounded bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-1.5">
                                        <div className="text-[9.5px] font-sans text-slate-500">
                                          Trend / Day{(d.isProxyCandles || String(c.symbol).toUpperCase().startsWith('MCX_')) ? ' (proxy candles)' : ''}
                                        </div>
                                        <div className="font-semibold">{d.trend ?? '–'} {d.isStrongTrend ? '(Strong)' : ''}</div>
                                        <div className="text-[10px] text-slate-500">Day {d.dayPct != null ? `${d.dayPct >= 0 ? '+' : ''}${d.dayPct}%` : '–'} · 3h {d.move3hPct != null ? `${d.move3hPct >= 0 ? '+' : ''}${d.move3hPct}%` : '–'}</div>
                                      </div>
                                      <div className="rounded bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-1.5">
                                        <div className="text-[9.5px] font-sans text-slate-500">
                                          EMAs / RSI (15m{(d.isProxyCandles || String(c.symbol).toUpperCase().startsWith('MCX_')) ? ' proxy candles' : ''})
                                        </div>
                                        <div className="font-semibold">Gap {d.emaGapPct != null ? `${d.emaGapPct >= 0 ? '+' : ''}${d.emaGapPct}%` : '–'}</div>
                                        <div className="text-[10px] text-slate-500">E9 {d.ema9 ?? '–'} · E21 {d.ema21 ?? '–'} · RSI {d.rsi14 ?? '–'} ({d.candle15mCount ?? 0}b)</div>
                                      </div>
                                      <div className="rounded bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-1.5">
                                        <div className="text-[9.5px] font-sans text-slate-500">Score / Conf</div>
                                        <div className="font-semibold">{d.bias ?? '–'} ({d.score != null ? `${d.score >= 0 ? '+' : ''}${d.score}` : '–'})</div>
                                        <div className="text-[10px] text-slate-500">Eng {d.engineConfidencePct ?? '–'}%{d.aiConfidencePct != null ? ` · AI ${d.aiConfidencePct}%` : ''} · Min {d.minConfidencePct ?? '–'}%</div>
                                      </div>
                                      <div className="rounded bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-1.5">
                                        <div className="text-[9.5px] font-sans text-slate-500">OI / Max Pain</div>
                                        <div className="font-semibold">PCR {c.pcr.toFixed(2)} · MP {d.maxPain ?? '–'}</div>
                                        <div className="text-[10px] text-slate-500">Net Δ {d.netPutCallOiChg != null ? Math.round(d.netPutCallOiChg).toLocaleString('en-IN') : '–'}</div>
                                      </div>
                                      <div className="rounded bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-1.5">
                                        <div className="text-[9.5px] font-sans text-slate-500">
                                          S&amp;R Levels{(d.isProxyCandles || String(c.symbol).toUpperCase().startsWith('MCX_')) ? ' (proxy candles)' : ''}
                                        </div>
                                        <div className="font-semibold">S1 {d.s1 ?? '–'} ({d.s1DistPct != null ? `${d.s1DistPct.toFixed(2)}%` : '–'})</div>
                                        <div className="text-[10px] text-slate-500">R1 {d.r1 ?? '–'} ({d.r1DistPct != null ? `${d.r1DistPct.toFixed(2)}%` : '–'})</div>
                                      </div>
                                      <div className="rounded bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-1.5">
                                        <div className="text-[9.5px] font-sans text-slate-500">Candidate / Limits</div>
                                        <div className="font-semibold truncate" title={d.candidateContract || 'None'}>{d.candidateStrike ? `${d.candidateStrike} ${d.candidateType} Δ${d.candidateDelta?.toFixed(2) ?? '–'}` : 'None'}</div>
                                        <div className="text-[10px] text-slate-500">SL≤{d.effectiveSlCap ?? '–'}% · Hold≤{d.effectiveMaxHoldMin ?? '–'}m {d.isLowDte ? '(LowDTE)' : ''}</div>
                                      </div>
                                    </div>

                                    {d.logicSummary && d.logicSummary.length > 0 && (
                                      <div className="rounded-md bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-2 space-y-0.5">
                                        <div className="font-semibold text-[10.5px] text-slate-900 dark:text-slate-100">Evaluated Logic &amp; Values</div>
                                        <ul className="list-disc list-inside space-y-0.5 text-[10.5px] font-mono-num text-slate-600 dark:text-slate-400">
                                          {d.logicSummary.map((line, i) => (
                                            <li key={i}>{line}</li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <div className="text-[10.5px] text-slate-500 italic">
                                    Legacy log entry (captured before detailed snapshot logging). New cycles will record full indicator, threshold, OI, S&amp;R, and candidate values here.
                                  </div>
                                )}

                                {c.checklist && c.checklist.length > 0 && (
                                  <div className="rounded-md bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] p-2">
                                    <div className="font-semibold text-[10.5px] text-slate-900 dark:text-slate-100 mb-1">Guardrail Checklist ({c.checklist.length})</div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1 text-[10.5px]">
                                      {c.checklist.map((item, idx) => (
                                        <div key={idx} className="flex items-start gap-1.5">
                                          <span className={`font-mono-num font-bold shrink-0 ${item.status === 'PASS' ? 'text-emerald-600 dark:text-emerald-400' : item.status === 'WARN' ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                            [{item.status}]
                                          </span>
                                          <span>
                                            <strong className="text-slate-800 dark:text-slate-200">{item.rule}:</strong>{' '}
                                            <span className="text-slate-600 dark:text-slate-400">{item.detail}</span>
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Closed Trade Ledger & Automated Loss Diagnosis */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
          <div onClick={() => setOpenLedger((v) => !v)} className="flex items-center justify-between px-4 py-3 cursor-pointer select-none">
            <span className="text-sm font-bold inline-flex items-center gap-2">
              <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${openLedger ? '' : '-rotate-90 text-slate-400'}`} />
              Closed Trade Ledger ({account.trades.length})
            </span>
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <span className="font-mono-num text-xs text-slate-500">Net {formatCompactINR(metrics.realisedNet, true)}</span>
              {account.trades.length > 0 && (
                <button
                  type="button"
                  onClick={exportTradesCsv}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#22324f] cursor-pointer"
                >
                  <Download className="w-3 h-3" /> Export CSV
                </button>
              )}
            </div>
          </div>
          {openLedger && (
            <div className="border-t border-slate-200 dark:border-[#23314c] overflow-x-auto max-h-72">
              {account.trades.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">No closed trades yet.</div>
              ) : (
                <table className="w-full text-[11px] font-mono-num border-collapse min-w-[600px]">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c] sticky top-0">
                      <th className="px-2.5 py-1.5 text-left">Instrument / Trigger</th>
                      <th className="px-2.5 py-1.5 text-right">Prem E→X</th>
                      <th className="px-2.5 py-1.5 text-right">Δ / IV E→X</th>
                      <th className="px-2.5 py-1.5 text-right">Chg</th>
                      <th className="px-2.5 py-1.5 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                    {account.trades.slice(0, 80).map((t) => (
                      <tr key={t.id}>
                        <td className="px-2.5 py-1.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{t.contractSymbol || t.symbol}</div>
                          <div className="text-[10px] font-sans text-slate-500">
                            {t.exitTrigger || t.reason} · {formatTime(t.closedAt)}
                            {t.entryTrend ? ` · ${t.entryTrend}` : ''}
                          </div>
                        </td>
                        <td className="px-2.5 py-1.5 text-right">{formatOptPx(t.entryPrice)} → {formatOptPx(t.exitPrice)}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-500">
                          {t.entryDelta != null ? `Δ${t.entryDelta.toFixed(2)}` : '–'}
                          {' · '}
                          {t.entryIv != null ? `${t.entryIv.toFixed(1)}%` : '–'}→{t.exitIv != null ? `${t.exitIv.toFixed(1)}%` : '–'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-slate-500">₹{(t.charges ?? 0).toFixed(0)}</td>
                        <td className={`px-2.5 py-1.5 text-right font-bold ${t.pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {formatCompactINR(t.pnl, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
          <div onClick={() => setOpenLosses((v) => !v)} className="flex items-center justify-between px-4 py-3 cursor-pointer select-none">
            <span className="text-sm font-bold inline-flex items-center gap-2">
              <ChevronDown className={`w-4 h-4 text-rose-500 transition-transform ${openLosses ? '' : '-rotate-90 text-slate-400'}`} />
              Automated Loss Diagnosis ({losingTrades.length})
            </span>
            {losingTrades.length > 0 && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); exportLossDiagnosisCsv(); }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#22324f] cursor-pointer"
              >
                <Download className="w-3 h-3" /> Export CSV
              </button>
            )}
          </div>
          {openLosses && (
            <div className="border-t border-slate-200 dark:border-[#23314c] p-3 space-y-2 max-h-72 overflow-y-auto">
              {losingTrades.length === 0 ? (
                <div className="text-xs text-slate-500 text-center py-4">No losing trades recorded yet.</div>
              ) : (
                losingTrades.slice(0, 20).map((t) => {
                  const diag = diagnoseLosingTrade(t);
                  return (
                    <div key={t.id} className="rounded-lg border border-rose-500/25 bg-rose-500/[0.04] p-2.5 text-[11px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-rose-600 dark:text-rose-300">{diag.category} · {t.contractSymbol || t.symbol}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(diag.reportText).catch(() => {});
                            window.TD?.util?.toast?.('Loss diagnosis copied to clipboard', 'green');
                          }}
                          className="inline-flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-300 hover:text-amber-500 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" /> Copy Report
                        </button>
                      </div>
                      <div className="font-mono-num text-[10px] text-slate-500">
                        {formatCompactINR(t.pnl, true)} ({t.pnlPct.toFixed(1)}%) · Hold {diag.holdMinutes}m · Spot {diag.spotDeltaText}
                      </div>
                      <div className="text-slate-600 dark:text-slate-300">{diag.summary}</div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>

      {/* Execution Activity Log */}
      <section className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
        <div onClick={() => setOpenLogs((v) => !v)} className="flex items-center justify-between px-4 py-2.5 cursor-pointer select-none">
          <span className="text-xs font-bold inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openLogs ? '' : '-rotate-90'}`} />
            Execution Log ({account.logs.length})
          </span>
          {account.logs.length > 0 && (
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={exportExecutionLogsCsv}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#22324f] cursor-pointer"
              >
                <Download className="w-3 h-3" /> Export CSV
              </button>
              <button type="button" onClick={clearLogs} className="text-[11px] text-slate-500 hover:text-slate-700 cursor-pointer">
                Clear
              </button>
            </div>
          )}
        </div>
        {openLogs && (
          <div className="border-t border-slate-200 dark:border-[#23314c] max-h-48 overflow-y-auto divide-y divide-slate-200/70 dark:divide-[#1c2840]">
            {account.logs.slice(0, 40).map((l) => (
              <div key={l.id} className="px-4 py-1.5 text-[11px] flex items-center justify-between gap-3">
                <span className={l.level === 'exec' ? 'text-emerald-600 dark:text-emerald-300' : l.level === 'exit' ? 'text-amber-600 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}>
                  {l.message}
                </span>
                <span className="font-mono-num text-[10px] text-slate-500 shrink-0">{formatTime(l.ts)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Reset Capital Confirmation Modal */}
      {confirmReset && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl max-w-sm w-full p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 dark:text-slate-50">Reset Paper Brokerage Account</h3>
              <button type="button" onClick={() => setConfirmReset(false)} className="text-slate-400 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">Clears all open positions, pending orders, and trade history. Set new starting capital:</p>
            <input
              type="number"
              min={50000}
              step={50000}
              value={resetCapInput}
              onChange={(e) => setResetCapInput(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num text-sm"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setConfirmReset(false)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] text-xs cursor-pointer">Cancel</button>
              <button
                type="button"
                onClick={() => {
                  const cap = Math.max(50_000, Number(resetCapInput) || DEFAULT_PAPER_CAPITAL);
                  resetAccount(cap);
                  setConfirmReset(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
