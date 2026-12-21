import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, RefreshCw } from 'lucide-react';
import {
  type AnomalySensitivity,
  type Candle,
  type OiAnomalyEvent,
  type OptionChainSnapshot,
  type OptionLeg,
  FNO_SYMBOLS,
  buildOptionChain,
  computeVerifiedMultiTfSr,
  detectOiAnomalies,
  formatOptPx,
  formatStrike,
  generateSyntheticCandles,
  getAvailableExpiries,
  getFnoSpec,
  getMarketSession,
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
  onNavigatePaper: () => void;
}

export const FnoHubView: React.FC<FnoHubViewProps> = ({
  defaultSymbol,
  liveFeedEnabled,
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

  const spec = useMemo(() => getFnoSpec(selectedId), [selectedId]);
  const session = useMemo(() => getMarketSession(spec.marketGroup), [spec.marketGroup, tickSeed]);
  const fallbackExpiries = useMemo(() => getAvailableExpiries(spec), [spec]);
  const activeExpiry = useMemo(
    () => selectActiveExpiry(spec, preferredExpiry, account.algo.autoRollLowDte),
    [spec, preferredExpiry, account.algo.autoRollLowDte]
  );

  // Fetch real live Groww option chain & 15m candles from server
  useEffect(() => {
    let cancelled = false;
    const mode = liveFeedEnabled ? 'groww' : 'sample';
    setChainLoading(true);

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
        if (cResp.ok) {
          const d = await cResp.json();
          if (d?.ok && Array.isArray(d.rows) && d.rows.length > 0) {
            const totalCeOiChg = d.rows.reduce((s: number, r: { ce: { oiChg: number } }) => s + (r.ce.oiChg || 0), 0);
            const totalPeOiChg = d.rows.reduce((s: number, r: { pe: { oiChg: number } }) => s + (r.pe.oiChg || 0), 0);
            const snap: OptionChainSnapshot = {
              symbol: d.symbol,
              spec: { ...spec, lotSize: Number(d.lotSize) || spec.lotSize },
              spot: Number(d.spot) || spec.defaultSpot,
              prevClose: Number(d.spotPrevClose) || Number(d.spot) || spec.defaultSpot,
              dayChgPct: Number(d.dayChgPct) || 0,
              expiry: {
                dateIso: d.expiry,
                label: d.expiryLabel || d.expiry,
                shortLabel: d.expiryLabel || d.expiry,
                dte: Number(d.dteDays) || 5,
                isLowDte: Number(d.dteDays) <= 2,
              },
              source: d.sourceLabel || 'Groww Live',
              updatedAt: d.updatedAt || new Date().toISOString(),
              atmStrike: Number(d.atm) || Number(d.spot),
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
              pcr: Number(d.pcr) || 1,
              oiChgPcr: Math.abs(totalCeOiChg) > 0 ? Number((totalPeOiChg / Math.abs(totalCeOiChg)).toFixed(2)) : 1,
              netPeMinusCeOiChg: Number(d.netPeMinusCeOiChg) || 0,
              maxPainStrike: Number(d.maxPainStrike) || Number(d.atm),
              callWallStrike: Number(d.callWallStrike) || Number(d.atm),
              putWallStrike: Number(d.putWallStrike) || Number(d.atm),
              maxCeOi: Number(d.maxCeOi) || 0,
              maxPeOi: Number(d.maxPeOi) || 0,
              freshCallWriteStrikes: d.rows.filter((r: { ce: { buildup: string } }) => r.ce.buildup === 'Call Writing').slice(0, 3).map((r: { strike: number }) => r.strike),
              freshPutWriteStrikes: d.rows.filter((r: { pe: { buildup: string } }) => r.pe.buildup === 'Put Writing').slice(0, 3).map((r: { strike: number }) => r.strike),
            };
            setLiveChain(snap);
            if (Array.isArray(d.expiryDates)) setLiveExpiries(d.expiryDates);
            updateLiveSpotPrices(
              { [spec.id]: { ltp: snap.spot, pct: snap.dayChgPct, prev: snap.prevClose } },
              snap.source
            );
          }
        }
        if (bResp.ok) {
          const bd = await bResp.json();
          if (bd?.ok && Array.isArray(bd.candles) && bd.candles.length >= 20) {
            setLiveCandles15m(bd.candles);
          }
        }
      } catch {
        // graceful fallback to local BS snapshot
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
      return { ltp: liveChain.spot, pct: liveChain.dayChgPct, prev: liveChain.prevClose };
    }
    const live = liveSpotPrices[spec.id];
    if (live && live.ltp > 0) return live;
    const tdQ = window.TD?.data?.quote?.(spec.tdId);
    if (tdQ && tdQ.c > 0 && spec.marketGroup === 'INDEX') {
      return { ltp: tdQ.c, pct: tdQ.pct, prev: tdQ.prev };
    }
    return { ltp: spec.defaultSpot, pct: 0, prev: spec.defaultSpot };
  }, [liveChain, liveSpotPrices, spec]);

  const fallbackChain = useMemo(
    () => buildOptionChain(spec, spotInfo.ltp, spotInfo.pct, activeExpiry, liveFeedEnabled ? 'Groww Live' : 'Sample Simulation', tickSeed),
    [spec, spotInfo.ltp, spotInfo.pct, activeExpiry, liveFeedEnabled, tickSeed]
  );

  const chain = liveChain && liveChain.symbol === spec.id ? liveChain : fallbackChain;
  const expiries = liveExpiries.length
    ? liveExpiries.map((iso) => {
        const dte = Math.max(0.25, Number(((Date.parse(`${iso}T15:30:00+05:30`) - Date.now()) / 86_400_000).toFixed(1)));
        const lbl = new Date(`${iso}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });
        return { dateIso: iso, shortLabel: lbl, label: lbl, dte, isLowDte: dte <= 2 };
      })
    : fallbackExpiries;

  // Batch-publish live option LTPs into PaperContext so open positions update MTM in a single render
  useEffect(() => {
    const batch: Record<string, number> = {};
    for (const r of chain.rows) {
      batch[r.ce.contractSymbol] = r.ce.ltp;
      batch[r.pe.contractSymbol] = r.pe.ltp;
    }
    updateLiveOptionPrices(batch);
  }, [chain, updateLiveOptionPrices]);

  const candles15m = useMemo(() => {
    if (liveCandles15m && liveCandles15m.length >= 20) return liveCandles15m;
    const seed = spec.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
    return generateSyntheticCandles(
      spotInfo.ltp,
      '15m',
      64,
      seed,
      spec.segment === 'MCX_ENERGY' ? 0.004 : 0.0025,
      spotInfo.pct
    );
  }, [liveCandles15m, spec, spotInfo.ltp, spotInfo.pct]);

  const srReport = useMemo(() => {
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
  }, [spotInfo.ltp, spotInfo.pct, spec, candles15m, chain.callWallStrike, chain.putWallStrike]);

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
        configuredMaxHoldMin: account.algo.maxHoldMin,
        minConfidence: account.algo.minConfidence,
      }),
    [chain, direction, srReport, session, account.guardrailMemory, account.algo]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      if (liveFeedEnabled) {
        const resp = await fetch('/api/live/fno-quotes?force=1', { cache: 'no-store' });
        if (resp.ok) {
          const data = await resp.json();
          if (data?.quotes) updateLiveSpotPrices(data.quotes, data.source || 'Yahoo/Groww Alternate');
        }
      }
      setTickSeed((s) => s + 1);
    } finally {
      setRefreshing(false);
    }
  };

  const handleScanAnomalies = () => {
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
    const slPct = account.algo.maxSlPct;
    const tgPct = Math.max(account.algo.targetPct, Number((slPct * 1.6).toFixed(1)));
    setOrderDraft({
      symbol: spec.id,
      contractSymbol: leg.contractSymbol,
      side,
      qty: spec.lotSize * account.algo.lotsPerTrade,
      lots: account.algo.lotsPerTrade,
      lotSize: spec.lotSize,
      isOption: true,
      optionType: leg.type,
      strike: leg.strike,
      expiryIso: activeExpiry.dateIso,
      dte: activeExpiry.dte,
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
              · {spec.id} ({spec.exchange}, lot {chain.spec.lotSize}) · {chain.source}
            </span>
          </div>
          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={account.algo.autoRollLowDte}
                onChange={(e) => updateAlgo('autoRollLowDte', e.target.checked)}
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
              {spec.id} ₹{formatOptPx(spotInfo.ltp)}
            </span>
            <span className={`font-mono-num font-semibold ${spotInfo.pct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {spotInfo.pct >= 0 ? '+' : ''}
              {spotInfo.pct.toFixed(2)}%
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className={`font-mono-num font-bold ${direction.bias === 'BULL' ? 'text-emerald-600 dark:text-emerald-400' : direction.bias === 'BEAR' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {direction.bias} ({direction.score >= 0 ? '+' : ''}{direction.score}/5)
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300 font-mono-num">
              PCR {chain.pcr.toFixed(2)}
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300 font-mono-num">
              Max Pain {formatStrike(chain.maxPainStrike)}
            </span>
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
              autoRollLowDte={account.algo.autoRollLowDte}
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
