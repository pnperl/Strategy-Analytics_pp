import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react';
import {
  HF_OPTIONS_SOURCES,
  getHfSourceYearBounds,
  listTrademarkkExpiries,
  loadAndVerifyHfSources,
  normalizeIndexSymbol,
  type LoadAndVerifyOutput,
} from '../lib/hfOptionsSources';
import type { HfSourceId, VaultVerificationReport, VerificationOverallStatus } from '../lib/goldenGooseTypes';

interface HfOptionsVaultPanelProps {
  symbol: string;
  onLoaded: (output: LoadAndVerifyOutput) => void;
  report: VaultVerificationReport | null;
  onClearReport: () => void;
}

const STATUS_UI: Record<
  VerificationOverallStatus,
  { label: string; tone: string; icon: React.ReactNode }
> = {
  verified_independent: {
    label: 'Independently Cross-Verified',
    tone: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200',
    icon: <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />,
  },
  mirror_match_only: {
    label: 'Mirror Match Only (Not Independent)',
    tone: 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200',
    icon: <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />,
  },
  divergence_detected: {
    label: 'Price Divergence Detected',
    tone: 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200',
    icon: <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />,
  },
  insufficient_overlap: {
    label: 'Insufficient Contract Overlap',
    tone: 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200',
    icon: <ShieldQuestion className="w-4 h-4 text-amber-500 shrink-0" />,
  },
  single_source: {
    label: 'Single Source (Unverified)',
    tone: 'border-slate-300 dark:border-[#2e4063] bg-slate-100/80 dark:bg-[#0f172a]/70 text-slate-700 dark:text-slate-200',
    icon: <ShieldQuestion className="w-4 h-4 text-slate-400 shrink-0" />,
  },
};

export const HfOptionsVaultPanel: React.FC<HfOptionsVaultPanelProps> = ({
  symbol,
  onLoaded,
  report,
  onClearReport,
}) => {
  const indexSym = useMemo(() => normalizeIndexSymbol(symbol), [symbol]);
  const yearBounds = useMemo(() => getHfSourceYearBounds(indexSym), [indexSym]);

  // Select all 4 sources by default so NIFTY runs simultaneous mirror + independent verification out of the box
  const [selected, setSelected] = useState<Record<HfSourceId, boolean>>({
    pavan2pk_daily: true,
    rissin_daily: true,
    trademarkk_1m: true,
    optiondatashop_1m: true,
  });
  const [startYear, setStartYear] = useState(2026);
  const [endYear, setEndYear] = useState(2026);
  const [trademarkkExpiry, setTrademarkkExpiry] = useState('');
  const [availableExpiries, setAvailableExpiries] = useState<string[]>([]);
  const [loadingExpiries, setLoadingExpiries] = useState(false);

  const [busy, setBusy] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setStartYear((y) => Math.max(yearBounds.minYear, Math.min(y, yearBounds.maxYear)));
    setEndYear((y) => Math.max(yearBounds.minYear, Math.min(y, yearBounds.maxYear)));
    setAvailableExpiries([]);
    setTrademarkkExpiry('');
  }, [indexSym, yearBounds.maxYear, yearBounds.minYear]);

  const activeSelectedIds = useMemo(
    () =>
      HF_OPTIONS_SOURCES.filter((s) => selected[s.id] && s.symbols.includes(indexSym)).map((s) => s.id),
    [indexSym, selected]
  );

  const toggleSource = (id: HfSourceId) => {
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleLoadExpiries = useCallback(async () => {
    setLoadingExpiries(true);
    setErrorMsg(null);
    try {
      const list = await listTrademarkkExpiries(indexSym);
      setAvailableExpiries(list);
      if (list.length > 0 && !trademarkkExpiry) {
        setTrademarkkExpiry(list[0]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to list thetrademarkk expiries.');
    } finally {
      setLoadingExpiries(false);
    }
  }, [indexSym, trademarkkExpiry]);

  const handleLoadAndVerify = useCallback(async () => {
    if (activeSelectedIds.length === 0) {
      setErrorMsg(`Select at least one dataset supporting ${indexSym}.`);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setProgressMsg(`Starting simultaneous fetch of ${activeSelectedIds.length} source(s)…`);
    try {
      const output = await loadAndVerifyHfSources({
        symbol: indexSym,
        selectedSources: activeSelectedIds,
        startYear,
        endYear,
        trademarkkExpiry: trademarkkExpiry.trim() || null,
        onProgress: setProgressMsg,
      });
      onLoaded(output);
      setProgressMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to fetch Hugging Face option datasets.');
      setProgressMsg(null);
    } finally {
      setBusy(false);
    }
  }, [activeSelectedIds, endYear, indexSym, onLoaded, startYear, trademarkkExpiry]);

  const yearOptions = useMemo(() => {
    const out: number[] = [];
    for (let y = yearBounds.maxYear; y >= yearBounds.minYear; y--) out.push(y);
    return out;
  }, [yearBounds.maxYear, yearBounds.minYear]);

  const statusMeta = report ? STATUS_UI[report.overallStatus] : null;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50/70 dark:bg-[#0f172a]/50 p-3 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
            <Layers className="w-3.5 h-3.5 text-amber-500" />
            Public Hugging Face Historical Option Datasets
            <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300 border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 rounded">
              Community / Third-Party · No Login
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Not an official NSE/BSE exchange feed. Selected sources fetch simultaneously and cross-check matching (date, expiry, strike, type) contracts for authenticity.
          </p>
        </div>
      </div>

      {/* 4 Source Selector Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {HF_OPTIONS_SOURCES.map((src) => {
          const supported = src.symbols.includes(indexSym);
          const isChecked = supported && selected[src.id];
          return (
            <label
              key={src.id}
              className={`rounded-lg border p-2.5 text-[11px] transition flex items-start gap-2.5 ${
                !supported
                  ? 'border-slate-200 dark:border-[#1e293b] bg-slate-100/60 dark:bg-[#0f172a]/30 opacity-60 cursor-not-allowed'
                  : isChecked
                    ? 'border-amber-500/60 bg-white dark:bg-[#131c2e] cursor-pointer'
                    : 'border-slate-200 dark:border-[#23314c] bg-white/70 dark:bg-[#131c2e]/60 hover:border-slate-400 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={isChecked}
                disabled={!supported || busy}
                onChange={() => toggleSource(src.id)}
                className="mt-0.5 accent-amber-500"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold text-slate-800 dark:text-slate-100">{src.shortName}</span>
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                      src.independenceGroup === 'nse_bhavcopy_mirror'
                        ? src.id === 'rissin_daily'
                          ? 'border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10'
                          : 'border-slate-300 dark:border-[#2e4063] text-slate-600 dark:text-slate-300'
                        : 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                    }`}
                  >
                    {src.roleLabel}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                  <a
                    href={src.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    {src.repoId}
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <span>· {src.granularity}</span>
                  <span>· {src.license}</span>
                  <span>· OI: {src.hasOi ? 'Yes' : 'No'}</span>
                </div>
                <div className="text-[10px] text-slate-600 dark:text-slate-300">{src.coverageNote}</div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">{src.caveat}</div>
                {!supported && (
                  <div className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                    Not available for {indexSym} (supports {src.symbols.join(', ')}).
                  </div>
                )}
              </div>
            </label>
          );
        })}
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-end gap-2 pt-1">
        {indexSym !== 'SENSEX' && (
          <>
            <label className="space-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
              <span>From Year</span>
              <select
                value={startYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  setStartYear(y);
                  if (y > endYear) setEndYear(y);
                }}
                disabled={busy}
                className="block rounded border border-slate-300 dark:border-[#2e4063] bg-white dark:bg-[#131c2e] px-2 py-1.5 text-xs font-mono-num text-slate-800 dark:text-slate-100"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
              <span>To Year</span>
              <select
                value={endYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  setEndYear(y);
                  if (y < startYear) setStartYear(y);
                }}
                disabled={busy}
                className="block rounded border border-slate-300 dark:border-[#2e4063] bg-white dark:bg-[#131c2e] px-2 py-1.5 text-xs font-mono-num text-slate-800 dark:text-slate-100"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}

        {selected.trademarkk_1m && (
          <div className="space-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
            <span>thetrademarkk Expiry (optional)</span>
            <div className="flex items-center gap-1">
              {availableExpiries.length > 0 ? (
                <select
                  value={trademarkkExpiry}
                  onChange={(e) => setTrademarkkExpiry(e.target.value)}
                  disabled={busy}
                  className="rounded border border-slate-300 dark:border-[#2e4063] bg-white dark:bg-[#131c2e] px-2 py-1.5 text-xs font-mono-num text-slate-800 dark:text-slate-100"
                >
                  <option value="">Auto (latest matching)</option>
                  {availableExpiries.slice(0, 80).map((exp) => (
                    <option key={exp} value={exp}>
                      {exp}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={trademarkkExpiry}
                  onChange={(e) => setTrademarkkExpiry(e.target.value)}
                  placeholder="Auto (e.g. 2026-08-04)"
                  disabled={busy}
                  className="w-36 rounded border border-slate-300 dark:border-[#2e4063] bg-white dark:bg-[#131c2e] px-2 py-1.5 text-xs font-mono-num text-slate-800 dark:text-slate-100"
                />
              )}
              <button
                type="button"
                onClick={() => void handleLoadExpiries()}
                disabled={busy || loadingExpiries}
                className="rounded border border-slate-300 dark:border-[#2e4063] bg-white dark:bg-[#131c2e] hover:border-amber-500/60 px-2 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {loadingExpiries ? 'Listing…' : 'List expiries'}
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleLoadAndVerify()}
          disabled={busy || activeSelectedIds.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs px-3.5 py-2 cursor-pointer disabled:opacity-50 ml-auto"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
          {busy
            ? 'Loading & Verifying…'
            : `Load & Cross-Verify ${activeSelectedIds.length} Source${activeSelectedIds.length === 1 ? '' : 's'} (${indexSym})`}
        </button>
      </div>

      {progressMsg && (
        <div className="text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
          <Loader2 className="w-3 h-3 animate-spin" />
          {progressMsg}
        </div>
      )}

      {errorMsg && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Multi-Source Authenticity & Verification Report */}
      {report && statusMeta && (
        <div className={`rounded-lg border p-3 space-y-2.5 ${statusMeta.tone}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              {statusMeta.icon}
              <div>
                <div className="text-xs font-bold">{statusMeta.label}</div>
                <div className="text-[11px] opacity-90">{report.summaryNote}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClearReport}
              className="text-[10px] underline opacity-80 hover:opacity-100 cursor-pointer"
            >
              Hide report
            </button>
          </div>

          {/* Per-Source Load Status Table */}
          <div className="overflow-x-auto rounded border border-current/15 bg-white/75 dark:bg-[#0b1220]/70">
            <table className="w-full text-[11px] text-slate-800 dark:text-slate-200">
              <thead className="border-b border-slate-200 dark:border-[#23314c] text-[10px] uppercase text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left px-2 py-1.5">Source</th>
                  <th className="text-left px-2 py-1.5">Status</th>
                  <th className="text-right px-2 py-1.5">Rows → EOD Bars</th>
                  <th className="text-left px-2 py-1.5">Date Range</th>
                  <th className="text-left px-2 py-1.5">OI</th>
                  <th className="text-right px-2 py-1.5">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1e293b]">
                {report.sources.map((src) => (
                  <tr key={src.id}>
                    <td className="px-2 py-1.5 font-semibold">
                      {src.label}
                      {src.id === report.primaryId && (
                        <span className="ml-1.5 text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300 border border-amber-500/40 rounded px-1 py-0.5">
                          Primary
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {src.ok ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Loaded ({src.filesLoaded.length} file{src.filesLoaded.length === 1 ? '' : 's'})
                        </span>
                      ) : (
                        <span className="text-rose-600 dark:text-rose-400">{src.error || 'Failed'}</span>
                      )}
                      {src.ok && src.error && (
                        <div className="text-[10px] text-amber-600 dark:text-amber-400">{src.error}</div>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono-num">
                      {src.ok ? `${src.rawRows.toLocaleString('en-IN')} → ${src.dailyBars.toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td className="px-2 py-1.5 font-mono-num">
                      {src.dateRange ? `${src.dateRange[0]} → ${src.dateRange[1]}` : '—'}
                    </td>
                    <td className="px-2 py-1.5">{src.ok ? (src.hasOi ? 'Yes' : 'Zero/Missing') : '—'}</td>
                    <td className="px-2 py-1.5 text-right font-mono-num">{(src.elapsedMs / 1000).toFixed(1)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pairwise Comparisons vs Primary */}
          {report.comparisons.length > 0 && (
            <div className="space-y-1.5">
              {report.comparisons.map((cmp) => {
                const isOpen = !!expandedDiffs[cmp.secondaryId];
                return (
                  <div
                    key={cmp.secondaryId}
                    className="rounded border border-current/15 bg-white/80 dark:bg-[#0b1220]/75 px-2.5 py-2 text-[11px] text-slate-800 dark:text-slate-200 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold">
                          {report.primaryLabel} ↔ {cmp.secondaryLabel}
                        </span>
                        <span
                          className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border ${
                            cmp.independence === 'independent'
                              ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                              : 'border-amber-500/40 text-amber-700 dark:text-amber-300 bg-amber-500/10'
                          }`}
                        >
                          {cmp.independence === 'independent' ? 'Independent Source' : 'Mirror Copy Only'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 font-mono-num text-[10px]">
                        <span>Overlap: <strong>{cmp.overlapCount.toLocaleString('en-IN')}</strong></span>
                        <span>Within ±₹{report.absToleranceRs}/±{report.pctTolerancePct}%: <strong>{cmp.matchPct}%</strong></span>
                        <span>Exact: <strong>{cmp.exactMatchPct}%</strong></span>
                        <span>
                          Med diff:{' '}
                          <strong>
                            {cmp.medianAbsDiff !== null ? `₹${cmp.medianAbsDiff.toFixed(2)} (${cmp.medianPctDiff?.toFixed(2)}%)` : '—'}
                          </strong>
                        </span>
                        <span>
                          Max: <strong>{cmp.maxAbsDiff !== null ? `₹${cmp.maxAbsDiff.toFixed(2)}` : '—'}</strong>
                        </span>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400">{cmp.note}</div>

                    {cmp.sampleDiffs.length > 0 && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDiffs((prev) => ({ ...prev, [cmp.secondaryId]: !prev[cmp.secondaryId] }))
                          }
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-600 dark:text-sky-400 cursor-pointer"
                        >
                          {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          {isOpen ? 'Hide' : 'Show'} top {cmp.sampleDiffs.length} price difference(s)
                        </button>
                        {isOpen && (
                          <div className="mt-1.5 overflow-x-auto">
                            <table className="w-full text-[10px] font-mono-num">
                              <thead className="border-b border-slate-200 dark:border-[#23314c] text-slate-500">
                                <tr>
                                  <th className="text-left py-1 pr-2">Date</th>
                                  <th className="text-left py-1 pr-2">Contract</th>
                                  <th className="text-right py-1 px-2">Primary ₹</th>
                                  <th className="text-right py-1 px-2">Secondary ₹</th>
                                  <th className="text-right py-1 px-2">Diff ₹</th>
                                  <th className="text-right py-1 pl-2">Diff %</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/50 dark:divide-[#1e293b]">
                                {cmp.sampleDiffs.map((d, idx) => (
                                  <tr key={`${d.date}-${d.expiry}-${d.strike}-${d.optionType}-${idx}`}>
                                    <td className="py-1 pr-2">{d.date}</td>
                                    <td className="py-1 pr-2">
                                      {d.symbol} {d.expiry} {d.strike} {d.optionType}
                                    </td>
                                    <td className="py-1 px-2 text-right">{d.primaryClose.toFixed(2)}</td>
                                    <td className="py-1 px-2 text-right">{d.secondaryClose.toFixed(2)}</td>
                                    <td className="py-1 px-2 text-right text-amber-600 dark:text-amber-400">
                                      {d.absDiff.toFixed(2)}
                                    </td>
                                    <td className="py-1 pl-2 text-right">{d.pctDiff.toFixed(2)}%</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
