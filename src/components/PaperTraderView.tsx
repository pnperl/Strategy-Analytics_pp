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
import { getAuthHeaders } from '../lib/authClient';
import {
  FNO_SYMBOLS,
  QUOTE_MAX_AGE_MS,
  computeVerifiedMultiTfSr,
  diagnoseLosingTrade,
  estimateIndianCharges,
  evaluateEntryGuardrails,
  formatCompactINR,
  formatOptPx,
  getChargeRateTableMeta,
  getFnoSpec,
  getMarketSession,
  isQuoteFresh,
  scoreMultiFactorDirection,
  selectActiveExpiry,
  type OptionChainSnapshot,
  type OptionLeg,
} from '../lib/fnoCore';
import {
  DEFAULT_PAPER_CAPITAL,
  type PaperOrderSide,
  type PaperOrderType,
  usePaper,
} from '../context/PaperContext';
import { exportJson } from '../lib/exportUtils';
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

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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
    liveSpotPrices,
    getPositionQuote,
    getUnderlyingSpot,
    refreshContractLiveQuote,
    placeOrder,
    editBracket,
    cancelPendingOrder,
    closePosition,
    squareOffAll,
    clearTradeLog,
    clearScanAudits,
    clearLogs,
    resetAccount,
    updateAlgo,
    addLog,
    addScanAudit,
    orderDraft,
    setOrderDraft,
    serverSafetyStatus,
    rulesLoaded,
    rulesStatus,
    rulesError,
    metrics,
  } = usePaper();

  const [openAlgo, setOpenAlgo] = useState(true);
  const [openTicket, setOpenTicket] = useState(true);
  const [openWatch, setOpenWatch] = useState(false);
  const [openPositions, setOpenPositions] = useState(true);
  const [openPending, setOpenPending] = useState(false);
  const [openAudits, setOpenAudits] = useState(false);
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

  // Run Autonomous AI Algo-F&O Trader (or legacy Equity scan)
  const runAlgoScan = useCallback(async () => {
    setScanning(true);
    try {
      const cfg = account.algo;

      if (cfg.mode === 'equity') {
        const TD = window.TD;
        if (!TD?.data?.S) return;
        const symbols =
          cfg.equityUniverse === 'cmdty'
            ? Object.keys(TD.data.S.s).filter((k) => TD.data.S!.s[k]?.k === 'cmdty')
            : TD.app.universe(cfg.equityUniverse).slice(0, 60);
        const openSet = new Set(account.positions.map((p) => p.symbol));
        const slots = Math.max(0, cfg.maxOpen - account.positions.length);
        let entered = 0;

        for (const sym of symbols) {
          if (entered >= slots || openSet.has(sym)) continue;
          const plan = TD.signals?.evaluate?.(sym, '1D');
          if (!plan || plan.confidence < cfg.minConfidence) continue;
          if (plan.action !== 'BUY' && !(cfg.allowShorts && plan.action === 'SELL')) continue;
          const px = getUnderlyingSpot(sym);
          if (!px) continue;
          const slFrac = Math.max(0.005, cfg.maxSlPct / 100);
          const sl = plan.action === 'BUY' ? (plan.stop && plan.stop < px ? plan.stop : px * (1 - slFrac)) : (plan.stop && plan.stop > px ? plan.stop : px * (1 + slFrac));
          const tg = plan.action === 'BUY' ? px * (1 + slFrac * cfg.rrRatio) : px * (1 - slFrac * cfg.rrRatio);
          const riskAmt = metrics.equity * (cfg.riskPct / 100);
          const qty = Math.max(1, Math.min(Math.floor(account.cash / px), Math.floor(riskAmt / Math.max(Math.abs(px - sl), px * 0.005))));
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
        return;
      }

      // Autonomous AI F&O / MCX Mode
      const watch = cfg.watchlist.length ? cfg.watchlist : ['NIFTY'];
      const openSlots = Math.max(0, cfg.maxOpen - account.positions.length);
      let entered = 0;
      let skipped = 0;
      let pausedMarkets = 0;

      // Step 1: Auto-Exit review on open option positions with 12m early-churn hold hysteresis
      if (cfg.autoExit) {
        for (const pos of [...account.positions]) {
          if (!pos.isOption) continue;
          const spec = getFnoSpec(pos.symbol);
          const sess = getMarketSession(spec.marketGroup);
          const holdMin = (Date.now() - new Date(pos.openedAt).getTime()) / 60_000;
          const posQuote = getPositionQuote(pos);
          const ltp = posQuote.ltp;

          if (sess.isEodSquareOff) {
            const freshExit = await refreshContractLiveQuote({
              symbol: pos.symbol,
              expiry: pos.expiryIso,
              strike: pos.strike,
              type: pos.optionType,
              contractSymbol: pos.contractSymbol,
            });
            const exitPx = freshExit?.ltp ?? (!posQuote.stale ? ltp : null);
            if (!exitPx || exitPx <= 0) {
              addLog('warn', `EOD exit skipped for ${pos.contractSymbol || pos.symbol}: no fresh quote (marked STALE; kept open).`);
              continue;
            }
            closePosition(
              pos.id,
              'EOD Square-Off (final 15m)',
              exitPx,
              `Mandatory EOD risk exit (${freshExit?.sourceLabel || 'fresh quote'})`,
              'Protects capital from overnight gap risk'
            );
            continue;
          }

          if (!ltp || ltp <= 0 || posQuote.stale) continue;
          const drawPct = ((ltp - pos.entryPrice) / Math.max(pos.entryPrice, 0.01)) * 100;

          // Reversal check uses real live chain & candles only (no synthetic fallback)
          try {
            const [cResp, bResp] = await Promise.all([
              fetch(`/api/option-chain?symbol=${encodeURIComponent(spec.id)}&count=8&mode=groww`, { cache: 'no-store' }),
              fetch(`/api/candles?symbol=${encodeURIComponent(spec.id)}&interval=15m&mode=groww`, { cache: 'no-store' }),
            ]);
            const cd = await cResp.json().catch(() => null);
            const bd = await bResp.json().catch(() => null);
            if (!cResp.ok || !cd?.ok || cd.synthetic || !Array.isArray(cd.rows) || !cd.rows.length) continue;
            if (sess.isOpen && !isQuoteFresh(cd.updatedAt, QUOTE_MAX_AGE_MS)) continue;
            const totalCeOiChg = cd.rows.reduce((s: number, r: { ce: { oiChg: number } }) => s + (r.ce.oiChg || 0), 0);
            const totalPeOiChg = cd.rows.reduce((s: number, r: { pe: { oiChg: number } }) => s + (r.pe.oiChg || 0), 0);
            const ch: OptionChainSnapshot = {
              symbol: cd.symbol,
              spec: { ...spec, lotSize: Number(cd.lotSize) || spec.lotSize },
              spot: Number(cd.spot),
              prevClose: Number(cd.spotPrevClose) || Number(cd.spot),
              dayChgPct: Number(cd.dayChgPct) || 0,
              expiry: { dateIso: cd.expiry, label: cd.expiryLabel || cd.expiry, shortLabel: cd.expiryLabel || cd.expiry, dte: Number(cd.dteDays) || 0, isLowDte: Number(cd.dteDays) <= 2 },
              source: cd.sourceLabel || 'Groww Live',
              synthetic: false,
              updatedAt: cd.updatedAt,
              atmStrike: Number(cd.atm),
              rows: cd.rows,
              totalCeOi: Number(cd.totalCeOi) || 0,
              totalPeOi: Number(cd.totalPeOi) || 0,
              totalCeOiChg,
              totalPeOiChg,
              pcr: Number(cd.pcr) || 0,
              oiChgPcr: Math.abs(totalCeOiChg) > 0 ? Number((totalPeOiChg / Math.abs(totalCeOiChg)).toFixed(2)) : 0,
              netPeMinusCeOiChg: Number(cd.netPeMinusCeOiChg) || 0,
              maxPainStrike: Number(cd.maxPainStrike) || 0,
              callWallStrike: Number(cd.callWallStrike) || 0,
              putWallStrike: Number(cd.putWallStrike) || 0,
              maxCeOi: Number(cd.maxCeOi) || 0,
              maxPeOi: Number(cd.maxPeOi) || 0,
              freshCallWriteStrikes: [],
              freshPutWriteStrikes: [],
            };
            const c15 = bd?.ok && !bd?.synthetic && Array.isArray(bd.candles) ? bd.candles : [];
            const dir = scoreMultiFactorDirection(ch, c15);
            const fullOpposite =
              (pos.optionType === 'CE' && dir.bias === 'BEAR' && Math.abs(dir.score) >= 3) ||
              (pos.optionType === 'PE' && dir.bias === 'BULL' && Math.abs(dir.score) >= 3);

            if (fullOpposite && (holdMin >= 12 || drawPct <= -6)) {
              const freshExit = await refreshContractLiveQuote({
                symbol: pos.symbol,
                expiry: pos.expiryIso,
                strike: pos.strike,
                type: pos.optionType,
                contractSymbol: pos.contractSymbol,
              });
              if (!freshExit?.ltp || freshExit.ltp <= 0) {
                addLog('warn', `Opposite-trend exit skipped for ${pos.contractSymbol || pos.symbol}: no fresh quote (kept open).`);
                continue;
              }
              closePosition(
                pos.id,
                'AI Opposite-Trend Exit',
                freshExit.ltp,
                `Full opposite trend (${dir.directionNote})`,
                holdMin < 12 ? 'Drawdown ≤ -6% bypassed 12m grace' : 'After 12m hysteresis window'
              );
            }
          } catch {
            // Keep position open on feed failure
          }
        }
      }

      // Step 2: Evaluate each F&O/MCX watchlist symbol (real fresh live data only)
      for (const sym of watch) {
        const spec = getFnoSpec(sym);
        const sess = getMarketSession(spec.marketGroup);
        if (!sess.isOpen) {
          pausedMarkets++;
          addScanAudit({
            symbol: sym,
            spot: getUnderlyingSpot(sym) || 0,
            pcr: 0,
            expiry: '-',
            dte: 0,
            directionNote: 'Market closed',
            action: 'PAUSED',
            guardrailNote: sess.detail,
            checklist: [],
            aiModel: 'deterministic-fast-path',
          });
          continue;
        }

        const exp = selectActiveExpiry(spec, null, cfg.autoRollLowDte);
        let ch: OptionChainSnapshot | null = null;
        let c15: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }> = [];
        let c5: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }> = [];
        try {
          const [cResp, b15Resp, b5Resp] = await Promise.all([
            fetch(`/api/option-chain?symbol=${encodeURIComponent(spec.id)}&count=10&mode=groww&forceFresh=1`, { cache: 'no-store' }),
            fetch(`/api/candles?symbol=${encodeURIComponent(spec.id)}&interval=15m&mode=groww`, { cache: 'no-store' }),
            fetch(`/api/candles?symbol=${encodeURIComponent(spec.id)}&interval=5m&mode=groww`, { cache: 'no-store' }),
          ]);
          const cd = await cResp.json().catch(() => null);
          const b15 = await b15Resp.json().catch(() => null);
          const b5 = await b5Resp.json().catch(() => null);
          if (!cResp.ok || !cd?.ok || cd.synthetic || !Array.isArray(cd.rows) || !cd.rows.length || !isQuoteFresh(cd.updatedAt, QUOTE_MAX_AGE_MS)) {
            skipped++;
            addScanAudit({
              symbol: sym,
              spot: 0,
              pcr: 0,
              expiry: '-',
              dte: 0,
              directionNote: 'Feed unavailable / stale',
              action: 'WAIT',
              guardrailNote: cd?.reason || cd?.error || 'Live quote missing or older than 60s',
              checklist: [],
              aiModel: 'deterministic-fast-path',
            });
            continue;
          }
          const totalCeOiChg = cd.rows.reduce((s: number, r: { ce: { oiChg: number } }) => s + (r.ce.oiChg || 0), 0);
          const totalPeOiChg = cd.rows.reduce((s: number, r: { pe: { oiChg: number } }) => s + (r.pe.oiChg || 0), 0);
          ch = {
            symbol: cd.symbol,
            spec: { ...spec, lotSize: Number(cd.lotSize) || spec.lotSize },
            spot: Number(cd.spot),
            prevClose: Number(cd.spotPrevClose) || Number(cd.spot),
            dayChgPct: Number(cd.dayChgPct) || 0,
            expiry: { dateIso: cd.expiry, label: cd.expiryLabel || cd.expiry, shortLabel: cd.expiryLabel || cd.expiry, dte: Number(cd.dteDays) || exp.dte, isLowDte: Number(cd.dteDays) <= 2 },
            source: cd.sourceLabel || 'Groww Live',
            synthetic: false,
            updatedAt: cd.updatedAt,
            atmStrike: Number(cd.atm),
            rows: cd.rows as Array<{ strike: number; isAtm: boolean; ce: OptionLeg; pe: OptionLeg }>,
            totalCeOi: Number(cd.totalCeOi) || 0,
            totalPeOi: Number(cd.totalPeOi) || 0,
            totalCeOiChg,
            totalPeOiChg,
            pcr: Number(cd.pcr) || 0,
            oiChgPcr: Math.abs(totalCeOiChg) > 0 ? Number((totalPeOiChg / Math.abs(totalCeOiChg)).toFixed(2)) : 0,
            netPeMinusCeOiChg: Number(cd.netPeMinusCeOiChg) || 0,
            maxPainStrike: Number(cd.maxPainStrike) || 0,
            callWallStrike: Number(cd.callWallStrike) || 0,
            putWallStrike: Number(cd.putWallStrike) || 0,
            maxCeOi: Number(cd.maxCeOi) || 0,
            maxPeOi: Number(cd.maxPeOi) || 0,
            freshCallWriteStrikes: [],
            freshPutWriteStrikes: [],
          };
          c15 = b15?.ok && !b15?.synthetic && Array.isArray(b15.candles) ? b15.candles : [];
          c5 = b5?.ok && !b5?.synthetic && Array.isArray(b5.candles) ? b5.candles : [];
        } catch {
          skipped++;
          continue;
        }
        const spot = ch.spot;
        const sr = computeVerifiedMultiTfSr(spot, spec, { '5m': c5, '15m': c15 }, { callWall: ch.callWallStrike, putWall: ch.putWallStrike });
        const dir = scoreMultiFactorDirection(ch, c15);
        const gr = evaluateEntryGuardrails({
          chain: ch,
          direction: dir,
          sr,
          session: sess,
          memory: account.guardrailMemory,
          configuredSlPct: cfg.maxSlPct,
          configuredTargetPct: cfg.targetPct,
          configuredMaxHoldMin: cfg.maxHoldMin,
          minConfidence: cfg.minConfidence,
        });

        const alreadyOpen = account.positions.some((p) => p.symbol === sym);
        if (alreadyOpen || !gr.canEnter || !cfg.autoEntry || entered >= openSlots) {
          skipped++;
          addScanAudit({
            symbol: sym,
            spot,
            pcr: ch.pcr,
            expiry: ch.expiry.shortLabel,
            dte: ch.expiry.dte,
            directionNote: dir.directionNote,
            action: gr.canEnter ? 'SKIP' : 'WAIT',
            guardrailNote: alreadyOpen
              ? 'Position already open on symbol'
              : entered >= openSlots
              ? `Max open positions (${cfg.maxOpen}) reached`
              : !cfg.autoEntry
              ? 'Auto-Entry disabled'
              : gr.guardrailNote,
            checklist: gr.checklist,
            aiModel: 'deterministic-fast-path',
          });
          continue;
        }

        let aiModel = 'deterministic-clear';
        let aiRationale = dir.directionNote;
        if (cfg.useAiVerification && gr.suggestedLeg) {
          try {
            const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
            const resp = await fetch('/api/ai/trade-plan', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                symbol: sym,
                spot,
                dayChgPct: ch.dayChgPct,
                pcr: ch.pcr,
                maxPain: ch.maxPainStrike,
                expiry: ch.expiry.shortLabel,
                dte: ch.expiry.dte,
                bias: dir.bias,
                score: dir.score,
                confidence: dir.confidence,
                rsi14: dir.rsi14,
                ema9: dir.ema9,
                ema21: dir.ema21,
                oiFlow: dir.oiFlowLabel,
                nearestS1: sr.nearestSupport?.level ?? null,
                nearestR1: sr.nearestResistance?.level ?? null,
                suggestedContract: gr.suggestedLeg.contractSymbol,
                suggestedLtp: gr.suggestedLeg.ltp,
                suggestedDelta: gr.suggestedLeg.delta,
                slPct: gr.effectiveSlPct,
                targetPct: gr.effectiveTargetPct,
                synthetic: false,
                quoteTs: ch.updatedAt,
              }),
            });
            if (resp.ok) {
              const data = await resp.json();
              aiModel = data?.plan?.modelUsed || 'gemini';
              if (data?.plan?.action === 'WAIT') {
                skipped++;
                addScanAudit({
                  symbol: sym,
                  spot,
                  pcr: ch.pcr,
                  expiry: ch.expiry.shortLabel,
                  dte: ch.expiry.dte,
                  directionNote: dir.directionNote,
                  action: 'WAIT',
                  guardrailNote: `AI vetoed entry (${aiModel}): ${data.plan.rationale?.[0] || 'weak conviction'}`,
                  checklist: gr.checklist,
                  aiModel,
                });
                continue;
              }
              aiRationale = data?.plan?.rationale?.[0] || dir.directionNote;
            }
          } catch {
            // Proceed with deterministic guardrails if AI unreachable
          }
        }

        const leg = gr.suggestedLeg!;
        const freshEntry = await refreshContractLiveQuote({
          symbol: sym,
          expiry: ch.expiry.dateIso,
          strike: leg.strike,
          type: leg.type,
          contractSymbol: leg.contractSymbol,
        });
        if (!freshEntry || !Number.isFinite(freshEntry.ltp) || freshEntry.ltp <= 0) {
          skipped++;
          addLog('warn', `Entry skipped for ${leg.contractSymbol}: uncached live quote unavailable.`);
          continue;
        }
        const entryPx = freshEntry.ltp;
        const entrySpotPx = freshEntry.spot || spot;
        const lotSize = ch.spec.lotSize;
        if (!rulesLoaded || !lotSize || lotSize <= 0) {
          skipped++;
          addLog('warn', `Entry skipped for ${leg.contractSymbol}: market rules / lot size unavailable.`);
          continue;
        }
        const qty = lotSize * cfg.lotsPerTrade;
        const sl = Number((entryPx * (1 - gr.effectiveSlPct / 100)).toFixed(2));
        const tg = Number((entryPx * (1 + gr.effectiveTargetPct / 100)).toFixed(2));
        const placed = placeOrder({
          symbol: sym,
          contractSymbol: leg.contractSymbol,
          side: 'BUY',
          orderType: 'MARKET',
          qty,
          lots: cfg.lotsPerTrade,
          lotSize,
          isOption: true,
          optionType: leg.type,
          strike: leg.strike,
          expiryIso: ch.expiry.dateIso,
          dteAtEntry: ch.expiry.dte,
          price: entryPx,
          entrySpot: entrySpotPx,
          sl,
          target: tg,
          strategy: 'AI Algo-F&O',
          maxHoldMin: gr.effectiveMaxHoldMin,
          segment: spec.segment,
          directionNote: dir.directionNote,
          entryLogic: aiRationale,
          checklist: gr.checklist,
          synthetic: false,
          quoteTs: Date.now(),
        });

        if (placed.ok) {
          entered++;
          addScanAudit({
            symbol: sym,
            spot,
            pcr: ch.pcr,
            expiry: ch.expiry.shortLabel,
            dte: ch.expiry.dte,
            directionNote: dir.directionNote,
            action: 'ENTER',
            entryLogic: `BUY ${leg.contractSymbol} @ ₹${formatOptPx(entryPx)} · SL ₹${formatOptPx(sl)} · TG ₹${formatOptPx(tg)}`,
            guardrailNote: gr.guardrailNote,
            checklist: gr.checklist,
            aiModel,
          });
        } else {
          skipped++;
        }
      }

      const summary = `F&O AI Scan (${watch.length} symbols): ${entered} entered · ${skipped} skipped/wait · ${pausedMarkets} market-closed.`;
      setLastScanText(summary);
      addLog('info', summary);
    } finally {
      setScanning(false);
    }
  }, [account, liveSpotPrices, metrics.equity, getPositionQuote, getUnderlyingSpot, refreshContractLiveQuote, placeOrder, closePosition, addLog, addScanAudit]);

  // Variable auto-run scan interval (1–240m)
  useEffect(() => {
    if (!account.algo.autoRun) return;
    const ms = Math.max(1, Math.min(240, account.algo.scanIntervalMin)) * 60_000;
    const timer = setInterval(() => {
      runAlgoScan();
    }, ms);
    return () => clearInterval(timer);
  }, [account.algo.autoRun, account.algo.scanIntervalMin, runAlgoScan]);

  const losingTrades = useMemo(() => account.trades.filter((t) => t.pnl < 0), [account.trades]);

  const toggleWatchSymbol = (sym: string) => {
    const exists = account.algo.watchlist.includes(sym);
    const next = exists ? account.algo.watchlist.filter((s) => s !== sym) : [...account.algo.watchlist, sym];
    updateAlgo('watchlist', next);
  };

  return (
    <div className="max-w-[1540px] mx-auto space-y-4">
      {rulesStatus === 'error' && (
        <div className="rounded-lg border border-rose-500/60 bg-rose-600/15 px-4 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-200">
          Market rules not loaded — paper order entry and F&amp;O quantity calculations are disabled. ({rulesError || 'API error'})
        </div>
      )}
      {serverSafetyStatus.isTemporary && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
          Storage is temporary: paper positions and stops will be lost on restart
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
            {serverSafetyStatus.lastCheckAt ? ` (${serverSafetyStatus.trackedCount} tracked server-side)` : ''}.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={!account.trades.length}
            onClick={() =>
              downloadCsv(
                `tradedesk_trades_${new Date().toISOString().slice(0, 10)}.csv`,
                ['Symbol', 'Contract', 'Side', 'Qty', 'Entry', 'Exit', 'GrossPnL', 'Charges', 'NetPnL', 'PnLPct', 'Strategy', 'Reason', 'DirectionNote', 'OpenedAt', 'ClosedAt'],
                account.trades.map((t) => [
                  t.symbol, t.contractSymbol || '', t.side, t.qty, t.entryPrice.toFixed(2), t.exitPrice.toFixed(2),
                  (t.grossPnl ?? t.pnl).toFixed(2), (t.charges ?? 0).toFixed(2), t.pnl.toFixed(2), t.pnlPct.toFixed(2),
                  t.strategy, t.reason, t.directionNote || '', t.openedAt, t.closedAt,
                ])
              )
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Trade CSV
          </button>
          <button
            type="button"
            disabled={!account.scanAudits.length}
            onClick={() =>
              downloadCsv(
                `tradedesk_scans_${new Date().toISOString().slice(0, 10)}.csv`,
                ['Time', 'Symbol', 'Spot', 'PCR', 'Expiry', 'DTE', 'Action', 'DirectionNote', 'GuardrailNote', 'AIModel'],
                account.scanAudits.map((a) => [a.ts, a.symbol, a.spot, a.pcr, a.expiry, a.dte, a.action, a.directionNote, a.guardrailNote, a.aiModel || ''])
              )
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Scan CSV
          </button>
          <button
            type="button"
            disabled={!account.positions.length}
            onClick={() =>
              downloadCsv(
                `tradedesk_positions_${new Date().toISOString().slice(0, 10)}.csv`,
                ['Symbol', 'Contract', 'Side', 'Qty', 'Entry', 'SL', 'Target', 'Segment', 'OpenedAt'],
                account.positions.map((p) => [p.symbol, p.contractSymbol || '', p.side, p.qty, p.entryPrice.toFixed(2), p.sl ?? '', p.target ?? '', p.segment, p.openedAt])
              )
            }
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
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={runAlgoScan}
                disabled={scanning}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5" />
                {scanning ? 'Scanning…' : 'Run Scan Cycle'}
              </button>
              <button
                type="button"
                onClick={() => updateAlgo('autoRun', !account.algo.autoRun)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                  account.algo.autoRun
                    ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-[#19253b] border-slate-300 dark:border-[#23314c] text-slate-700 dark:text-slate-200'
                }`}
              >
                {account.algo.autoRun ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {account.algo.autoRun ? `Auto ON (${account.algo.scanIntervalMin}m)` : 'Auto OFF'}
              </button>
            </div>
          </div>

          {openAlgo && (
            <div className="p-4 space-y-3">
              {/* Mode switcher */}
              <div className="flex items-center gap-2 text-xs">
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

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Scan Interval (m)</label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      min={1}
                      max={240}
                      value={account.algo.scanIntervalMin}
                      onChange={(e) => updateAlgo('scanIntervalMin', Math.max(1, Math.min(240, Number(e.target.value) || 15)))}
                      className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num"
                    />
                  </div>
                  <div className="flex gap-1 mt-1">
                    {[5, 15, 30, 45, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateAlgo('scanIntervalMin', m)}
                        className={`text-[10px] px-1.5 py-0.5 rounded cursor-pointer ${account.algo.scanIntervalMin === m ? 'bg-amber-500 text-slate-950 font-bold' : 'bg-slate-100 dark:bg-[#19253b] text-slate-500'}`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Lots / Trade</label>
                  <input type="number" min={1} max={25} value={account.algo.lotsPerTrade} onChange={(e) => updateAlgo('lotsPerTrade', Math.max(1, Number(e.target.value) || 1))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Max Open Pos.</label>
                  <input type="number" min={1} max={15} value={account.algo.maxOpen} onChange={(e) => updateAlgo('maxOpen', Math.max(1, Number(e.target.value) || 4))} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Min Confidence %</label>
                  <input type="number" min={40} max={95} value={account.algo.minConfidence} onChange={(e) => updateAlgo('minConfidence', Number(e.target.value) || 65)} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Max SL %</label>
                  <input type="number" min={2} max={50} value={account.algo.maxSlPct} onChange={(e) => updateAlgo('maxSlPct', Number(e.target.value) || 18)} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Target %</label>
                  <input type="number" min={5} max={150} value={account.algo.targetPct} onChange={(e) => updateAlgo('targetPct', Number(e.target.value) || 32)} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Max Hold (min)</label>
                  <input type="number" min={10} max={360} value={account.algo.maxHoldMin} onChange={(e) => updateAlgo('maxHoldMin', Number(e.target.value) || 90)} className="w-full h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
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

              <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-700 dark:text-slate-200">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={account.algo.autoEntry} onChange={(e) => updateAlgo('autoEntry', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Auto-Entry
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={account.algo.autoExit} onChange={(e) => updateAlgo('autoExit', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Auto-Exit (12m grace)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={account.algo.autoRollLowDte} onChange={(e) => updateAlgo('autoRollLowDte', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> Auto-Roll &lt;2 DTE
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={account.algo.useAiVerification} onChange={(e) => updateAlgo('useAiVerification', e.target.checked)} className="w-3.5 h-3.5 accent-amber-500" /> AI Verification (Fast-Path)
                </label>
              </div>

              {/* Collapsible 14-symbol Watchlist Selector */}
              {account.algo.mode === 'fno_ai' && (
                <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-slate-50 dark:bg-[#0f1623] overflow-hidden">
                  <div onClick={() => setOpenWatch((v) => !v)} className="flex items-center justify-between px-3 py-2 cursor-pointer select-none">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openWatch ? '' : '-rotate-90'}`} />
                      Algo Watchlist ({account.algo.watchlist.length}/14 selected)
                    </span>
                    <div className="flex gap-2 text-[10px]" onClick={(e) => e.stopPropagation()}>
                      <button type="button" onClick={() => updateAlgo('watchlist', FNO_SYMBOLS.map((s) => s.id))} className="text-amber-600 dark:text-amber-400 cursor-pointer">All 14</button>
                      <button type="button" onClick={() => updateAlgo('watchlist', ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'SENSEX'])} className="text-slate-500 cursor-pointer">Indices</button>
                    </div>
                  </div>
                  {openWatch && (
                    <div className="px-3 pb-2.5 flex flex-wrap gap-1.5 border-t border-slate-200 dark:border-[#23314c] pt-2">
                      {FNO_SYMBOLS.map((s) => {
                        const on = account.algo.watchlist.includes(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => toggleWatchSymbol(s.id)}
                            className={`px-2 py-1 rounded border text-[11px] font-mono-num cursor-pointer ${on ? 'bg-amber-500/20 border-amber-500/60 text-amber-800 dark:text-amber-200 font-semibold' : 'bg-white dark:bg-[#131c2e] border-slate-200 dark:border-[#23314c] text-slate-500'}`}
                          >
                            {s.id}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {lastScanText && (
                <div className="text-[11px] font-mono-num px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] text-amber-700 dark:text-amber-300">
                  {lastScanText}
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
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); squareOffAll('Manual Square Off All'); }}
              className="px-2.5 py-1 rounded-md bg-rose-500/15 border border-rose-500/35 text-[11px] font-semibold text-rose-600 dark:text-rose-300 cursor-pointer"
            >
              Square Off All
            </button>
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

      {/* Full Audit Trail & Transparent Decision Cards */}
      <section className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl overflow-hidden">
        <div onClick={() => setOpenAudits((v) => !v)} className="flex items-center justify-between px-4 py-3 cursor-pointer select-none">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
            <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${openAudits ? '' : '-rotate-90 text-slate-400'}`} />
            Scan Cycle Audit Trail ({account.scanAudits.length})
            <span title="Risk exits (Time-Stop, SL, Target, EOD) protect capital and do not define script direction." className="text-slate-400 cursor-help">
              <HelpCircle className="w-3.5 h-3.5" />
            </span>
          </div>
          {account.scanAudits.length > 0 && (
            <button type="button" onClick={(e) => { e.stopPropagation(); clearScanAudits(); }} className="text-[11px] text-slate-500 hover:text-slate-700 cursor-pointer">
              Clear
            </button>
          )}
        </div>
        {openAudits && (
          <div className="border-t border-slate-200 dark:border-[#23314c] p-3 space-y-2 max-h-[380px] overflow-y-auto">
            {account.scanAudits.length === 0 ? (
              <div className="text-xs text-slate-500 text-center py-4">Run a scan cycle to inspect transparent PASS/WARN/FAIL decision cards.</div>
            ) : (
              account.scanAudits.slice(0, 30).map((a) => (
                <div key={a.id} className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3 space-y-1.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono-num">
                    <span>
                      <strong>{a.symbol}</strong> · Spot ₹{formatOptPx(a.spot)} · PCR {a.pcr.toFixed(2)} · {a.expiry} ({a.dte}d)
                    </span>
                    <span className={a.action === 'ENTER' ? 'text-emerald-600 dark:text-emerald-400 font-bold' : a.action === 'WAIT' || a.action === 'SKIP' ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-slate-500'}>
                      {a.action} · {formatTime(a.ts)}
                    </span>
                  </div>
                  <div className="text-slate-700 dark:text-slate-300" title="Risk exits (Time-Stop, SL, Target, EOD) protect capital and do not define script direction.">
                    <strong>Direction:</strong> {a.directionNote}
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">{a.guardrailNote}{a.aiModel ? ` · [${a.aiModel}]` : ''}</div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {a.checklist.map((c, idx) => (
                      <span
                        key={idx}
                        title={c.detail}
                        className={`text-[10px] font-mono-num ${c.status === 'PASS' ? 'text-emerald-600 dark:text-emerald-400' : c.status === 'WARN' ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600 dark:text-rose-400'}`}
                      >
                        [{c.status}] {c.rule}
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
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
            <span className="font-mono-num text-xs text-slate-500">Net {formatCompactINR(metrics.realisedNet, true)}</span>
          </div>
          {openLedger && (
            <div className="border-t border-slate-200 dark:border-[#23314c] overflow-x-auto max-h-72">
              {account.trades.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">No closed trades yet.</div>
              ) : (
                <table className="w-full text-[11px] font-mono-num border-collapse">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c] sticky top-0">
                      <th className="px-2.5 py-1.5 text-left">Instrument</th>
                      <th className="px-2.5 py-1.5 text-right">Entry→Exit</th>
                      <th className="px-2.5 py-1.5 text-right">Charges</th>
                      <th className="px-2.5 py-1.5 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                    {account.trades.slice(0, 60).map((t) => (
                      <tr key={t.id}>
                        <td className="px-2.5 py-1.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{t.contractSymbol || t.symbol}</div>
                          <div className="text-[10px] font-sans text-slate-500">{t.reason} · {formatTime(t.closedAt)}</div>
                        </td>
                        <td className="px-2.5 py-1.5 text-right">{formatOptPx(t.entryPrice)} → {formatOptPx(t.exitPrice)}</td>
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
            <button type="button" onClick={(e) => { e.stopPropagation(); clearLogs(); }} className="text-[11px] text-slate-500 hover:text-slate-700 cursor-pointer">
              Clear
            </button>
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
