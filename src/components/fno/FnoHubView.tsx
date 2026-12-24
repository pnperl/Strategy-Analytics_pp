import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import {
  type AnomalySensitivity,
  type Candle,
  type OiAnomalyEvent,
  type OptionChainSnapshot,
  type OptionLeg,
  FNO_SYMBOLS,
  QUOTE_MAX_AGE_MS,
  buildOptionChain,
  computeVerifiedMultiTfSr,
  detectOiAnomalies,
  formatMinutesIst,
  formatOptPx,
  formatStrike,
  generateSyntheticCandles,
  getAvailableExpiries,
  getContractCloseMinutesIst,
  getFnoSpec,
  getMarketSession,
  isQuoteFresh,
  scoreMultiFactorDirection,
  selectActiveExpiry,
  evaluateEntryGuardrails,
} from '../../lib/fnoCore';
import { triggerAlert } from '../../lib/soundAlerts';
import { usePaper } from '../../context/PaperContext';
import { OptionChainPanel } from './OptionChainPanel';
import { GreeksLabPanel, OiAnalyticsPanel } from './GreeksAndOIPanel';
import { MultiTfChartPanel } from './MultiTfChartPanel';
import { AnomalyAlertsPanel } from './AnomalyAlertsPanel';
import { AiAdvisorPanel } from './AiAdvisorPanel';

type FnoTab = 'chain' | 'greeks' | 'oi' | 'charts' | 'anomalies' | 'ai';

interface FnoHubViewProps {
  defaultSymbol?: string | null;
  liveFeedEnabled: boolean;
  giftNifty?: {
    ltp: number;
    change: number | null;
    changePct: number | null;
    source: string;
    open: number | null;
    high: number | null;
    low: number | null;
    prevClose: number | null;
  } | null;
  onNavigatePaper: () => void;
}

export const FnoHubView: React.FC<FnoHubViewProps> = ({
  defaultSymbol,
  liveFeedEnabled,
  giftNifty,
  onNavigatePaper,
}) => {
  const {
    account,
    liveSpotPrices,
    fnoSource,
    soundSettings,
    setSoundSettings,
    updateLiveSpotPrices,
    updateLiveOptionPrices,
    setOrderDraft,
    updateAlgo,
  } = usePaper();

  const [selectedId, setSelectedId] = useState<string>(() => {
    const up = (defaultSymbol || 'NIFTY').toUpperCase();
    return FNO_SYMBOLS.some((s) => s.id === up) ? up : 'NIFTY';
  });
  const [preferredExpiry, setPreferredExpiry] = useState<string | null>(null);
  const [tab, setTab] = useState<FnoTab>('chain');
  const [watchlistOpen, setWatchlistOpen] = useState(true);
  const [metricsOpen, setMetricsOpen] = useState(true);
  const [activeOptionLeg, setActiveOptionLeg] = useState<OptionLeg | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tickSeed, setTickSeed] = useState(0);
  const [sensitivity, setSensitivity] = useState<AnomalySensitivity>('medium');
  const [anomalies, setAnomalies] = useState<OiAnomalyEvent[]>([]);

  const [liveChain, setLiveChain] = useState<OptionChainSnapshot | null>(null);
  const [liveExpiries, setLiveExpiries] = useState<string[]>([]);
  const [liveCandles15m, setLiveCandles15m] = useState<Candle[] | null>(null);
  const [chainLoading, setChainLoading] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  const spec = useMemo(() => getFnoSpec(selectedId), [selectedId]);
  const session = useMemo(() => getMarketSession(spec.marketGroup), [spec.marketGroup, tickSeed]);
  const fallbackExpiries = useMemo(() => getAvailableExpiries(spec), [spec]);
  const activeExpiry = useMemo(
    () => selectActiveExpiry(spec, preferredExpiry, account.algo.rollExpiryUnder2Dte),
    [spec, preferredExpiry, account.algo.rollExpiryUnder2Dte]
  );

  // Fetch live Groww option chain & 15m candles from server (never fakes live data on failure)
  useEffect(() => {
    let cancelled = false;
    const mode = liveFeedEnabled ? 'groww' : 'sample';
    setChainLoading(true);
    setFeedError(null);
    if (liveFeedEnabled) {
      setLiveChain(null);
      setLiveExpiries([]);
      setLiveCandles15m(null);
    }

    const fetchChainAndCandles = async () => {
      try {
        const qs = new URLSearchParams({ symbol: spec.id, count: '12', mode });
        if (preferredExpiry) qs.set('expiry', preferredExpiry);
        if (tickSeed > 0) qs.set('forceFresh', '1');
        const [cResp, bResp] = await Promise.all([
          fetch(`/api/option-chain?${qs.toString()}`, { cache: 'no-store' }),
          fetch(`/api/candles?symbol=${encodeURIComponent(spec.id)}&interval=15m&mode=${mode}`, { cache: 'no-store' }),
        ]);
        if (cancelled) return;
        const d = await cResp.json().catch(() => null);
        if (cResp.ok && d?.ok && Array.isArray(d.rows) && d.rows.length > 0) {
          const isSynth = Boolean(d.synthetic) || mode === 'sample';
          const totalCeOiChg = d.rows.reduce((s: number, r: { ce: { oiChg: number } }) => s + (r.ce.oiChg || 0), 0);
          const totalPeOiChg = d.rows.reduce((s: number, r: { pe: { oiChg: number } }) => s + (r.pe.oiChg || 0), 0);
          const spotNum = Number(d.spot);
          if (!Number.isFinite(spotNum) || spotNum <= 0) {
            setFeedError(`Invalid spot price returned for ${spec.id}`);
            return;
          }
          const snap: OptionChainSnapshot = {
            symbol: d.symbol,
            spec: { ...spec, lotSize: Number(d.lotSize) || spec.lotSize },
            spot: spotNum,
            prevClose: Number(d.spotPrevClose) || spotNum,
            dayChgPct: Number(d.dayChgPct) || 0,
            expiry: {
              dateIso: d.expiry,
              label: d.expiryLabel || d.expiry,
              shortLabel: d.expiryLabel || d.expiry,
              dte: Number(d.dteDays) || 0,
              isLowDte: Number(d.dteDays) <= 2,
            },
            source: isSynth ? 'SAMPLE Simulation (Synthetic)' : d.sourceLabel || 'Groww Live',
            synthetic: isSynth,
            updatedAt: d.updatedAt || new Date().toISOString(),
            atmStrike: Number(d.atm) || spotNum,
            rows: d.rows.map((r: { strike: number; isAtm: boolean; ce: OptionLeg; pe: OptionLeg }) => ({
              strike: r.strike,
              isAtm: r.isAtm,
              ce: r.ce,
              pe: r.pe,
            })),
            totalCeOi: Number(d.totalCeOi) || 0,
            totalPeOi: Number(d.totalPeOi) || 0,
            totalCeOiChg,
            totalPeOiChg,
            pcr: Number(d.pcr) || 0,
            oiChgPcr: Math.abs(totalCeOiChg) > 0 ? Number((totalPeOiChg / Math.abs(totalCeOiChg)).toFixed(2)) : 0,
            netPeMinusCeOiChg: Number(d.netPeMinusCeOiChg) || 0,
            maxPainStrike: Number(d.maxPainStrike) || 0,
            callWallStrike: Number(d.callWallStrike) || 0,
            putWallStrike: Number(d.putWallStrike) || 0,
            maxCeOi: Number(d.maxCeOi) || 0,
            maxPeOi: Number(d.maxPeOi) || 0,
            freshCallWriteStrikes: d.rows.filter((r: { ce: { buildup: string } }) => r.ce.buildup === 'Call Writing').slice(0, 3).map((r: { strike: number }) => r.strike),
            freshPutWriteStrikes: d.rows.filter((r: { pe: { buildup: string } }) => r.pe.buildup === 'Put Writing').slice(0, 3).map((r: { strike: number }) => r.strike),
          };
          setLiveChain(snap);
          setFeedError(null);
          if (Array.isArray(d.expiryDates)) setLiveExpiries(d.expiryDates);
          if (!isSynth) {
            updateLiveSpotPrices(
              { [spec.id]: { ltp: snap.spot, pct: snap.dayChgPct, prev: snap.prevClose, t: Date.parse(snap.updatedAt) || Date.now() } },
              snap.source
            );
          }
        } else if (liveFeedEnabled) {
          setLiveChain(null);
          setFeedError(d?.reason || d?.error || `Live option chain unavailable for ${spec.id}`);
        }
        if (bResp.ok) {
          const bd = await bResp.json().catch(() => null);
          if (bd?.ok && !bd?.synthetic && Array.isArray(bd.candles) && bd.candles.length >= 20) {
            setLiveCandles15m(bd.candles);
          } else if (liveFeedEnabled) {
            setLiveCandles15m(null);
          }
        }
      } catch (err) {
        if (!cancelled && liveFeedEnabled) {
          setLiveChain(null);
          setLiveCandles15m(null);
          setFeedError(err instanceof Error ? err.message : `Failed to reach live feed for ${spec.id}`);
        }
      } finally {
        if (!cancelled) setChainLoading(false);
      }
    };

    fetchChainAndCandles();
    return () => {
      cancelled = true;
    };
  }, [spec.id, preferredExpiry, liveFeedEnabled, tickSeed, updateLiveSpotPrices]);

  const spotInfo = useMemo(() => {
    if (liveChain && liveChain.symbol === spec.id) {
      return { ltp: liveChain.spot, pct: liveChain.dayChgPct, prev: liveChain.prevClose, hasQuote: true };
    }
    if (!liveFeedEnabled) {
      return { ltp: spec.defaultSpot, pct: 0, prev: spec.defaultSpot, hasQuote: true };
    }
    const live = liveSpotPrices[spec.id];
    if (live && live.ltp > 0) return { ...live, hasQuote: true };
    if (spec.marketGroup === 'INDEX' && spec.tdId) {
      const tdQ = window.TD?.data?.quote?.(spec.tdId);
      if (tdQ && tdQ.c > 0) {
        return { ltp: tdQ.c, pct: tdQ.pct, prev: tdQ.prev, hasQuote: true };
      }
    }
    return { ltp: 0, pct: 0, prev: 0, hasQuote: false };
  }, [liveChain, liveSpotPrices, spec, liveFeedEnabled]);

  const sampleChain = useMemo(
    () =>
      !liveFeedEnabled
        ? buildOptionChain(spec, spec.defaultSpot, 0, activeExpiry, 'SAMPLE Simulation (Synthetic)', tickSeed)
        : null,
    [liveFeedEnabled, spec, activeExpiry, tickSeed]
  );

  const emptyLiveChain: OptionChainSnapshot = useMemo(
    () => ({
      symbol: spec.id,
      spec,
      spot: spotInfo.ltp,
      prevClose: spotInfo.prev,
      dayChgPct: spotInfo.pct,
      expiry: { dateIso: '', label: 'Unavailable', shortLabel: 'Unavailable', dte: 0, isLowDte: false },
      source: 'Unavailable',
      synthetic: false,
      reason: feedError || 'Live feed unavailable',
      updatedAt: '',
      atmStrike: 0,
      rows: [],
      totalCeOi: 0,
      totalPeOi: 0,
      totalCeOiChg: 0,
      totalPeOiChg: 0,
      pcr: 0,
      oiChgPcr: 0,
      netPeMinusCeOiChg: 0,
      maxPainStrike: 0,
      callWallStrike: 0,
      putWallStrike: 0,
      maxCeOi: 0,
      maxPeOi: 0,
      freshCallWriteStrikes: [],
      freshPutWriteStrikes: [],
    }),
    [spec, spotInfo, feedError]
  );

  const chain =
    liveChain && liveChain.symbol === spec.id
      ? liveChain
      : !liveFeedEnabled && sampleChain
      ? sampleChain
      : emptyLiveChain;

  const isSynthetic = Boolean(chain.synthetic) || !liveFeedEnabled;
  const isQuoteStale = !isSynthetic && session.isOpen && !isQuoteFresh(chain.updatedAt, QUOTE_MAX_AGE_MS);
  const tradeDisabledReason = isSynthetic
    ? 'Disabled in SAMPLE mode (synthetic data).'
    : !chain.rows.length || chain.spot <= 0
    ? feedError || 'No live option chain data available.'
    : isQuoteStale
    ? 'Disabled: live quote is older than 60s during market hours.'
    : null;

  const expiries = liveExpiries.length
    ? liveExpiries.map((iso) => {
        const timing = getContractCloseMinutesIst(spec.marketGroup, iso, { symbol: spec.id, isExpiringContract: spec.marketGroup === 'INDEX' });
        const dte = Math.max(0.25, Number(((Date.parse(`${iso}T${formatMinutesIst(timing.closeMin)}:00+05:30`) - Date.now()) / 86_400_000).toFixed(1)));
        const lbl = new Date(`${iso}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });
        return { dateIso: iso, shortLabel: lbl, label: lbl, dte, isLowDte: dte <= 2 };
      })
    : !liveFeedEnabled
    ? fallbackExpiries
    : [];

  // Batch-publish ONLY real live option LTPs into PaperContext so synthetic SAMPLE prices never overwrite live MTM
  useEffect(() => {
    if (chain.synthetic || !chain.rows.length) return;
    const batch: Record<string, number> = {};
    for (const r of chain.rows) {
      if (r.ce.ltp > 0) batch[r.ce.contractSymbol] = r.ce.ltp;
      if (r.pe.ltp > 0) batch[r.pe.contractSymbol] = r.pe.ltp;
    }
    if (Object.keys(batch).length) {
      updateLiveOptionPrices(batch, Date.parse(chain.updatedAt) || Date.now());
    }
  }, [chain, updateLiveOptionPrices]);

  const candles15m = useMemo(() => {
    if (liveCandles15m && liveCandles15m.length >= 20) return liveCandles15m;
    if (!liveFeedEnabled) {
      const seed = spec.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
      return generateSyntheticCandles(
        spec.defaultSpot,
        '15m',
        64,
        seed,
        spec.segment === 'MCX_ENERGY' ? 0.004 : 0.0025,
        0
      );
    }
    return [];
  }, [liveCandles15m, liveFeedEnabled, spec]);

  const srReport = useMemo(() => {
    const emptySr = {
      spot: spotInfo.ltp,
      supports: [],
      resistances: [],
      nearestSupport: null,
      nearestResistance: null,
      distToS1Pct: null,
      distToR1Pct: null,
      warning: null,
    };
    if (spotInfo.ltp <= 0 || !candles15m.length) return emptySr;
    if (!liveFeedEnabled) {
      const seed = spec.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
      const c5 = generateSyntheticCandles(spotInfo.ltp, '5m', 64, seed + 1, 0.0022, spotInfo.pct);
      const c60 = generateSyntheticCandles(spotInfo.ltp, '60m', 48, seed + 2, 0.004, spotInfo.pct);
      const c1d = generateSyntheticCandles(spotInfo.ltp, '60m', 40, seed + 3, 0.007, spotInfo.pct);
      return computeVerifiedMultiTfSr(
        spotInfo.ltp,
        spec,
        { '5m': c5, '15m': candles15m, '60m': c60, '1D': c1d },
        { callWall: chain.callWallStrike, putWall: chain.putWallStrike }
      );
    }
    return computeVerifiedMultiTfSr(
      spotInfo.ltp,
      spec,
      { '15m': candles15m },
      { callWall: chain.callWallStrike, putWall: chain.putWallStrike }
    );
  }, [spotInfo.ltp, spotInfo.pct, spec, candles15m, chain.callWallStrike, chain.putWallStrike, liveFeedEnabled]);

  const direction = useMemo(() => scoreMultiFactorDirection(chain, candles15m), [chain, candles15m]);

  const guardrail = useMemo(
    () =>
      evaluateEntryGuardrails({
        chain,
        direction,
        sr: srReport,
        session,
        memory: account.guardrailMemory,
        configuredSlPct: account.algo.maxSlPct,
        configuredTargetPct: account.algo.targetPct,
        configuredMaxHoldMin: account.algo.maxHoldMinutes,
        minConfidence: account.algo.minConfidencePct,
      }),
    [chain, direction, srReport, session, account.guardrailMemory, account.algo]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      if (liveFeedEnabled) {
        const resp = await fetch('/api/live/fno-quotes?force=1', { cache: 'no-store' });
        const data = await resp.json().catch(() => null);
        if (resp.ok && data?.ok && data?.quotes && Object.keys(data.quotes).length > 0) {
          updateLiveSpotPrices(data.quotes, data.source || 'Groww/Yahoo Live');
          setFeedError(null);
        } else {
          setFeedError(data?.reason || 'All live feeds failed; no live quotes returned.');
        }
      }
      setTickSeed((s) => s + 1);
    } finally {
      setRefreshing(false);
    }
  };

  const handleScanAnomalies = () => {
    if (tradeDisabledReason) {
      window.TD?.util?.toast?.(tradeDisabledReason, 'amber');
      return;
    }
    const found = detectOiAnomalies(chain, sensitivity);
    if (found.length) {
      setAnomalies((prev) => [...found, ...prev].slice(0, 60));
      triggerAlert('anomaly', `OI Anomaly (${chain.symbol})`, found[0].message, soundSettings);
      window.TD?.util?.toast?.(`Detected ${found.length} OI velocity spike(s) on ${chain.symbol}`, 'green');
    } else {
      window.TD?.util?.toast?.(`No OI spikes above threshold on ${chain.symbol}`, 'amber');
    }
  };

  const handleTradeLeg = (leg: OptionLeg, side: 'BUY' | 'SELL') => {
    if (tradeDisabledReason) {
      window.TD?.util?.toast?.(tradeDisabledReason, 'amber');
      return;
    }
    if (!chain.spec.lotSize || chain.spec.lotSize <= 0) {
      window.TD?.util?.toast?.('Market rules not loaded — lot size unavailable.', 'amber');
      return;
    }
    const slPct = account.algo.maxSlPct;
    const tgPct = Math.max(account.algo.targetPct, Number((slPct * 1.6).toFixed(1)));
    setOrderDraft({
      symbol: spec.id,
      contractSymbol: leg.contractSymbol,
      side,
      qty: chain.spec.lotSize * account.algo.lotsPerTrade,
      lots: account.algo.lotsPerTrade,
      lotSize: chain.spec.lotSize,
      isOption: true,
      optionType: leg.type,
      strike: leg.strike,
      expiryIso: chain.expiry.dateIso,
      dte: chain.expiry.dte,
      price: leg.ltp,
      sl: side === 'BUY' ? Number((leg.ltp * (1 - slPct / 100)).toFixed(2)) : Number((leg.ltp * (1 + slPct / 100)).toFixed(2)),
      target: side === 'BUY' ? Number((leg.ltp * (1 + tgPct / 100)).toFixed(2)) : Number((leg.ltp * (1 - tgPct / 100)).toFixed(2)),
      segment: spec.segment,
      note: 'Option Chain click-to-trade',
    });
    onNavigatePaper();
  };

  const groupedSymbols = [
    { label: 'Index F&O', items: FNO_SYMBOLS.filter((s) => s.segment === 'INDEX') },
    { label: 'MCX Energy', items: FNO_SYMBOLS.filter((s) => s.segment === 'MCX_ENERGY') },
    { label: 'MCX Bullion', items: FNO_SYMBOLS.filter((s) => s.segment === 'MCX_BULLION') },
    { label: 'MCX Base Metals', items: FNO_SYMBOLS.filter((s) => s.segment === 'MCX_METAL') },
  ];

  const TABS: Array<{ id: FnoTab; label: string }> = [
    { id: 'chain', label: 'Option Chain' },
    { id: 'greeks', label: 'Greeks Lab' },
    { id: 'oi', label: 'OI Analytics' },
    { id: 'charts', label: 'Multi-TF Charts & S&R' },
    { id: 'anomalies', label: `OI Anomalies (${anomalies.length})` },
    { id: 'ai', label: 'AI Trade Advisor' },
  ];

  return (
    <div className="max-w-[1540px] mx-auto space-y-3">
      {isSynthetic && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
          SAMPLE — Synthetic simulation data active. Signals, AI advice, and paper orders are disabled.
        </div>
      )}
      {!isSynthetic && feedError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-800 dark:text-rose-200">
          Live feed unavailable: {feedError}. No fabricated prices or OI are shown as live; signals, AI advice, and paper orders are disabled.
        </div>
      )}
      {/* Collapsible 14-Symbol Watchlist Bar */}
      <section className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] overflow-hidden">
        <div
          onClick={() => setWatchlistOpen((v) => !v)}
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-white/[0.02]"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
            <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform duration-200 ${watchlistOpen ? '' : '-rotate-90 text-slate-400'}`} />
            <span className={`w-2 h-2 rounded-full ${chainLoading ? 'bg-amber-400 animate-ping' : chain.source.includes('Groww') ? 'bg-emerald-500 td-pulse-dot' : 'bg-slate-400'}`} />
            <span>14 F&amp;O &amp; MCX Instruments</span>
            <span className="font-mono-num font-normal text-slate-500 dark:text-slate-400">
              · {spec.id} ({spec.exchange}{chain.spec.lotSize ? `, lot ${chain.spec.lotSize}` : ', lot —'}) · {chain.source}
            </span>
          </div>
          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={account.algo.rollExpiryUnder2Dte}
                onChange={(e) => updateAlgo('rollExpiryUnder2Dte', e.target.checked)}
                className="w-3.5 h-3.5 accent-amber-500"
              />
              Auto-roll &lt;2 DTE
            </label>
            <select
              value={preferredExpiry || chain.expiry.dateIso}
              onChange={(e) => setPreferredExpiry(e.target.value)}
              aria-label="Select expiry"
              className="h-7 px-2 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] text-[11px] font-mono-num text-slate-800 dark:text-slate-200"
            >
              {expiries.map((e) => (
                <option key={e.dateIso} value={e.dateIso}>
                  {e.shortLabel} ({e.dte}d{e.isLowDte ? ' low-DTE' : ''})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="h-7 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {watchlistOpen && (
          <div className="px-4 pb-3 pt-1 border-t border-slate-200/70 dark:border-[#23314c]/70 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {groupedSymbols.map((grp) => (
              <div key={grp.label} className="space-y-1.5">
                <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">{grp.label}</div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.items.map((item) => {
                    const active = item.id === selectedId;
                    const q = liveSpotPrices[item.id];
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(item.id);
                          setPreferredExpiry(null);
                          setActiveOptionLeg(null);
                        }}
                        className={`px-2 py-1 rounded-md border text-[11px] font-mono-num transition cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950 border-amber-500 font-bold'
                            : 'bg-slate-50 dark:bg-[#0f1623] border-slate-200 dark:border-[#23314c] text-slate-700 dark:text-slate-200 hover:border-amber-500/60'
                        }`}
                      >
                        {item.id}
                        {q && (
                          <span className={`ml-1 text-[10px] ${active ? 'text-slate-900' : q.pct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {q.pct >= 0 ? '+' : ''}
                            {q.pct.toFixed(1)}%
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Real-Time Direction Bar & Collapsible Metrics Bar */}
      <section className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] overflow-hidden">
        <div
          onClick={() => setMetricsOpen((v) => !v)}
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-white/[0.02]"
        >
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <ChevronDown className={`w-4 h-4 text-amber-500 transition-transform ${metricsOpen ? '' : '-rotate-90 text-slate-400'}`} />
            <span className="font-bold text-slate-900 dark:text-slate-50 text-sm font-mono-num">
              {spec.id} {spotInfo.ltp > 0 ? `₹${formatOptPx(spotInfo.ltp)}` : '–'}
            </span>
            <span className={`font-mono-num font-semibold ${spotInfo.pct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {spotInfo.ltp > 0 ? `${spotInfo.pct >= 0 ? '+' : ''}${spotInfo.pct.toFixed(2)}%` : '–'}
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className={`font-mono-num font-bold ${tradeDisabledReason ? 'text-slate-500' : direction.bias === 'BULL' ? 'text-emerald-600 dark:text-emerald-400' : direction.bias === 'BEAR' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {tradeDisabledReason ? 'SIGNALS OFF' : `${direction.bias} (${direction.score >= 0 ? '+' : ''}${direction.score}/5)`}
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300 font-mono-num">
              PCR {chain.rows.length ? chain.pcr.toFixed(2) : '–'}
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300 font-mono-num">
              Max Pain {chain.maxPainStrike > 0 ? formatStrike(chain.maxPainStrike) : '–'}
            </span>
            {giftNifty && giftNifty.ltp > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span
                  className="font-mono-num text-amber-600 dark:text-amber-300 font-semibold"
                  title={`${giftNifty.source}${giftNifty.open !== null ? ` · O ${giftNifty.open}` : ''}${giftNifty.high !== null ? ` H ${giftNifty.high}` : ''}${giftNifty.low !== null ? ` L ${giftNifty.low}` : ''}`}
                >
                  GIFT {giftNifty.ltp.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                  {giftNifty.changePct !== null && (
                    <span className={`ml-1 ${giftNifty.changePct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      ({giftNifty.changePct >= 0 ? '+' : ''}{giftNifty.changePct.toFixed(2)}%)
                    </span>
                  )}
                  {spec.id === 'NIFTY' && spotInfo.ltp > 0 && (
                    <span className="ml-1 text-[10px] text-slate-500 dark:text-slate-400">
                      gap {giftNifty.ltp - spotInfo.ltp >= 0 ? '+' : ''}{(giftNifty.ltp - spotInfo.ltp).toFixed(1)}
                    </span>
                  )}
                </span>
              </>
            )}
          </div>

          <div className="text-[11px] font-mono-num flex items-center gap-2 text-slate-600 dark:text-slate-300">
            <span className={session.isOpen ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-500'}>
              {spec.marketGroup} · {session.label}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              DTE {activeExpiry.dte}d{activeExpiry.rolledFrom ? ` (rolled from ${activeExpiry.rolledFrom})` : ''}
            </span>
          </div>
        </div>

        {metricsOpen && (
          <div className="px-4 py-3 border-t border-slate-200/70 dark:border-[#23314c]/70 grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
            <div className="lg:col-span-7 flex flex-wrap gap-2">
              {direction.factors.map((f) => (
                <div
                  key={f.name}
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] text-[11px]"
                >
                  <span className="font-semibold text-slate-800 dark:text-slate-100">{f.name}</span>{' '}
                  <span className={`font-mono-num font-bold ${f.score > 0 ? 'text-emerald-600 dark:text-emerald-400' : f.score < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500'}`}>
                    {f.score > 0 ? '+1' : f.score < 0 ? '-1' : '0'}
                  </span>
                  <div className="text-[10px] text-slate-500 font-mono-num">{f.detail}</div>
                </div>
              ))}
            </div>
            <div className="lg:col-span-5 rounded-md border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-2.5 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Guardrail Gate</span>
                <span className={`font-mono-num font-bold ${guardrail.canEnter ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                  {guardrail.canEnter ? 'CLEAR TO ENTER' : 'FAST-PATH WAIT'}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-300">{guardrail.guardrailNote}</div>
              <div className="text-[10px] text-slate-500">
                {session.detail} · {activeExpiry.isLowDte ? 'Low-DTE gamma regime (≤30m hold, Δ~0.63)' : 'Normal DTE regime (Δ~0.56)'}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Main Tab Bar + Active Panel */}
      <section className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-4">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-slate-200 dark:border-[#23314c] pb-2.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition ${
                tab === t.id
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1b2740]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div key={`${tab}_${spec.id}`} className="td-fade-in">
          {tab === 'chain' && (
            <OptionChainPanel
              chain={chain}
              tradeDisabledReason={tradeDisabledReason}
              onChartLeg={(leg) => {
                setActiveOptionLeg(leg);
                setTab('charts');
              }}
              onTradeLeg={handleTradeLeg}
            />
          )}
          {tab === 'greeks' && <GreeksLabPanel chain={chain} />}
          {tab === 'oi' && <OiAnalyticsPanel chain={chain} />}
          {tab === 'charts' && (
            <MultiTfChartPanel
              spec={spec}
              spot={spotInfo.ltp}
              dayChgPct={spotInfo.pct}
              activeOptionLeg={activeOptionLeg}
              onClearOptionLeg={() => setActiveOptionLeg(null)}
              srReport={srReport}
              liveFeedEnabled={liveFeedEnabled}
            />
          )}
          {tab === 'anomalies' && (
            <AnomalyAlertsPanel
              anomalies={anomalies}
              sensitivity={sensitivity}
              onSensitivityChange={setSensitivity}
              onScanNow={handleScanAnomalies}
              onClearAnomalies={() => setAnomalies([])}
              soundSettings={soundSettings}
              onSoundChange={setSoundSettings}
            />
          )}
          {tab === 'ai' && (
            <AiAdvisorPanel
              chain={chain}
              direction={direction}
              srReport={srReport}
              guardrail={guardrail}
              liveSpotPrices={liveSpotPrices}
              autoRollLowDte={account.algo.rollExpiryUnder2Dte}
              slPct={account.algo.maxSlPct}
              targetPct={account.algo.targetPct}
              onSendToPaper={(draft) => {
                setOrderDraft(draft);
                onNavigatePaper();
              }}
            />
          )}
        </div>
      </section>
    </div>
  );
};
