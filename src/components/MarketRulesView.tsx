import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  type MarketRuleRow,
  type MarketRulesApiResponse,
  type MarketRulesConfig,
  applyMarketRulesToRuntime,
  fetchAndApplyMarketRules,
} from '../lib/marketRulesClient';
import { exportCsv, exportJson } from '../lib/exportUtils';

const GROUP_LABELS: Record<string, string> = {
  indexLots: 'Index Lot Sizes',
  indexStrikeSteps: 'Index Strike Steps',
  mcxContracts: 'MCX Lots, Steps & Conversion Factors',
  charges: 'Statutory Charges, STT, CTT & Slippage',
  riskDefaults: 'Risk & Sizing Defaults',
  tradingSchedule: 'Expiry Weekdays & Market Hours',
  sessionsAndAuctions: 'Sessions, CAS & Settlement Rules',
  tickSizes: 'Tick Sizes',
  priceBandsAndFreeze: 'Price Bands & Freeze Quantity',
};

function formatRuleValue(val: MarketRuleRow['value']): string {
  if (val === null || val === undefined) return '— (unpopulated)';
  if (typeof val === 'object') {
    return Object.entries(val)
      .map(([k, v]) => `${k}=${v ?? 'null'}`)
      .join(', ');
  }
  return String(val);
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIso(s: string): boolean {
  if (!ISO_RE.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

export const MarketRulesView: React.FC = () => {
  const [meta, setMeta] = useState<MarketRulesApiResponse | null>(null);
  const [draft, setDraft] = useState<MarketRulesConfig | null>(null);
  const [activeGroup, setActiveGroup] = useState<string>('indexLots');
  const [adminToken, setAdminToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newValue, setNewValue] = useState('');
  const [newUnit, setNewUnit] = useState('');
  const [newEffFrom, setNewEffFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [newSource, setNewSource] = useState('');
  const [newVerified, setNewVerified] = useState(() => new Date().toISOString().slice(0, 10));
  const [newReviewTrigger, setNewReviewTrigger] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadRules = async () => {
    const res = await fetchAndApplyMarketRules();
    if (res) {
      setMeta(res);
      setDraft(JSON.parse(JSON.stringify(res.rules)));
    }
  };

  useEffect(() => {
    loadRules();
  }, []);

  const stockDatasetMeta = useMemo(() => {
    const td = (window as unknown as { TD?: { data?: { S?: { meta?: { built?: string; asof?: string }; s?: Record<string, { k?: string; lot?: number; n?: string }> } } } }).TD;
    const built = td?.data?.S?.meta?.built || 'unknown';
    const asof = td?.data?.S?.meta?.asof || 'unknown';
    const stocks = td?.data?.S?.s || {};
    const fnoStocks = Object.entries(stocks)
      .filter(([, info]) => info.k === 'eq' && info.lot && info.lot > 0)
      .map(([id, info]) => ({ id, name: info.n || id, lot: info.lot! }))
      .sort((a, b) => a.id.localeCompare(b.id));
    return { built, asof, fnoStocks };
  }, [meta]);

  const rows: MarketRuleRow[] = draft?.groups?.[activeGroup] || [];

  const handleAddRow = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setMsg(null);
    const key = newKey.trim();
    const val = Number(newValue);
    const eff = newEffFrom.trim();
    const ver = newVerified.trim();
    if (!key) {
      setMsg({ kind: 'err', text: 'Rule key is required (e.g. SENSEX or stt.futuresSell).' });
      return;
    }
    if (!Number.isFinite(val) || val <= 0) {
      setMsg({ kind: 'err', text: 'Value must be a positive number.' });
      return;
    }
    if (!isValidIso(eff) || !isValidIso(ver)) {
      setMsg({ kind: 'err', text: 'Dates must use valid YYYY-MM-DD format.' });
      return;
    }
    if (rows.some((r) => r.key === key && r.effectiveFrom === eff)) {
      setMsg({ kind: 'err', text: `Overlapping period: "${key}" already has a row effective ${eff}. Add a newer date instead.` });
      return;
    }
    const nextRow: MarketRuleRow = {
      key,
      label: newLabel.trim() || key,
      value: val,
      unit: newUnit.trim() || undefined,
      effectiveFrom: eff,
      source: newSource.trim() || 'unverified',
      lastVerified: ver,
      reviewTrigger: newReviewTrigger,
    };
    const nextDraft: MarketRulesConfig = {
      ...draft,
      groups: {
        ...draft.groups,
        [activeGroup]: [...rows, nextRow].sort(
          (a, b) => a.key.localeCompare(b.key) || a.effectiveFrom.localeCompare(b.effectiveFrom)
        ),
      },
    };
    setDraft(nextDraft);
    applyMarketRulesToRuntime(nextDraft);
    setNewKey('');
    setNewLabel('');
    setNewValue('');
    setNewSource('');
    setMsg({ kind: 'ok', text: `Added dated row ${key} = ${val} effective ${eff}. Click "Save Override" to persist on server or "Export JSON" to commit.` });
  };

  const handleSaveServer = async () => {
    if (!draft) return;
    if (!adminToken.trim()) {
      setMsg({ kind: 'err', text: 'Enter ADMIN_TOKEN to save rules override to the server.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const resp = await fetch('/api/config/rules', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken.trim(),
        },
        body: JSON.stringify(draft),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setMeta(data);
      setDraft(JSON.parse(JSON.stringify(data.rules)));
      applyMarketRulesToRuntime(data.rules);
      setMsg({ kind: 'ok', text: 'Saved override to data/rules.override.json on server.' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleResetDefaults = async () => {
    if (!meta) return;
    setBusy(true);
    setMsg(null);
    try {
      if (meta.hasOverride && adminToken.trim()) {
        const resp = await fetch('/api/config/rules/override', {
          method: 'DELETE',
          headers: { 'X-Admin-Token': adminToken.trim() },
        });
        if (!resp.ok) {
          const data = await resp.json();
          throw new Error(data.error || `HTTP ${resp.status}`);
        }
      }
      const fresh = JSON.parse(JSON.stringify(meta.defaults)) as MarketRulesConfig;
      setDraft(fresh);
      applyMarketRulesToRuntime(fresh);
      setMsg({ kind: 'ok', text: 'Reset draft to committed config/market-rules.json defaults.' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Reset failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as MarketRulesConfig;
      if (!parsed || typeof parsed !== 'object' || !parsed.groups) {
        throw new Error('File must contain a valid market-rules.json object with a "groups" field.');
      }
      setDraft(parsed);
      applyMarketRulesToRuntime(parsed);
      setMsg({ kind: 'ok', text: `Imported ${file.name}. Review rows and save or export when ready.` });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Invalid JSON file.' });
    } finally {
      e.target.value = '';
    }
  };

  const badgeClass = (badge: 'ok' | 'amber' | 'red') => {
    if (badge === 'red') return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
    if (badge === 'amber') return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40';
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">Market Rules</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Editable dated rules table shared by charges, lot sizes, strike steps, risk defaults, and market hours. Always add a new dated row instead of overwriting history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!draft}
            onClick={() => {
              if (!draft) return;
              const allRows = Object.entries(draft.groups).flatMap(([group, list]) =>
                list.map((r) => [
                  group,
                  r.key,
                  r.label,
                  formatRuleValue(r.value),
                  r.unit || '',
                  r.effectiveFrom,
                  r.source,
                  r.lastVerified,
                  r.reviewTrigger ? 'true' : 'false',
                ])
              );
              exportCsv('market-rules.csv', [
                ['Group', 'Key', 'Label', 'Value', 'Unit', 'EffectiveFrom', 'Source', 'LastVerified', 'ReviewTrigger'],
                ...allRows,
              ]);
            }}
            className="h-8 px-3 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#131c2e] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => draft && exportJson('market-rules.json', draft)}
            className="h-8 px-3 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#131c2e] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export JSON
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-8 px-3 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#131c2e] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import JSON
          </button>
          <input ref={fileInputRef} type="file" accept="application/json" onChange={handleImportFile} className="hidden" />
          <button
            type="button"
            disabled={busy}
            onClick={handleResetDefaults}
            className="h-8 px-3 rounded-lg border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#131c2e] text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Defaults
          </button>
        </div>
      </div>

      {/* Persistence notice banner (required) */}
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0" />
        <span>
          Hosting storage may reset; export and commit <span className="font-mono-num font-semibold">config/market-rules.json</span> to keep changes.
          {meta?.hasOverride && ' (Server override currently active: data/rules.override.json)'}
        </span>
      </div>

      {/* Admin save bar */}
      <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-3 flex flex-wrap items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
        <input
          type="password"
          value={adminToken}
          onChange={(e) => setAdminToken(e.target.value)}
          placeholder="ADMIN_TOKEN (in memory only)"
          autoComplete="off"
          className="flex-1 min-w-[200px] h-8 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] text-xs font-mono-num text-slate-900 dark:text-slate-100"
        />
        <button
          type="button"
          disabled={busy || !draft}
          onClick={handleSaveServer}
          className="h-8 px-3 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" /> Save Override
        </button>
      </div>

      {msg && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            msg.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Group Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {Object.keys(draft?.groups || {}).map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setActiveGroup(g)}
            className={`h-8 px-3 rounded-lg text-xs font-medium border cursor-pointer ${
              activeGroup === g
                ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-transparent font-semibold'
                : 'bg-white dark:bg-[#131c2e] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#23314c]'
            }`}
          >
            {GROUP_LABELS[g] || g}
          </button>
        ))}
      </div>

      {/* Rules Table */}
      <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 dark:bg-[#0f1623] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c]">
            <tr>
              <th className="py-2 px-3">Key</th>
              <th className="py-2 px-3">Label</th>
              <th className="py-2 px-3 text-right">Value</th>
              <th className="py-2 px-3">Effective From</th>
              <th className="py-2 px-3">Source</th>
              <th className="py-2 px-3">Last Verified</th>
              <th className="py-2 px-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-[#23314c]/70">
            {rows.map((r) => {
              const stKey = `${activeGroup}:${r.key}:${r.effectiveFrom}`;
              const st = meta?.staleness?.[stKey] || {
                badge: r.source.toLowerCase() === 'unverified' ? 'amber' : 'ok',
                reason: r.source.toLowerCase() === 'unverified' ? 'Source unverified' : null,
              };
              return (
                <tr key={stKey} className="hover:bg-slate-50/70 dark:hover:bg-[#19253b]/40">
                  <td className="py-2 px-3 font-mono-num font-semibold text-slate-900 dark:text-slate-100">{r.key}</td>
                  <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{r.label}</td>
                  <td className="py-2 px-3 text-right font-mono-num font-semibold max-w-[260px] break-words">
                    {formatRuleValue(r.value)} {r.unit ? <span className="text-[10px] text-slate-500">{r.unit}</span> : null}
                  </td>
                  <td className="py-2 px-3 font-mono-num">{r.effectiveFrom}{r.effectiveTo ? ` → ${r.effectiveTo}` : ''}</td>
                  <td className="py-2 px-3 max-w-[220px] truncate text-slate-600 dark:text-slate-300" title={r.source}>{r.source}</td>
                  <td className="py-2 px-3 font-mono-num">{r.lastVerified}</td>
                  <td className="py-2 px-3">
                    <span
                      title={st.reason || 'Within 90-day verification window'}
                      className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${badgeClass(st.badge)}`}
                    >
                      {st.badge === 'red' ? 'REVIEW DUE' : st.badge === 'amber' ? (r.source === 'unverified' ? 'UNVERIFIED' : 'STALE >90d') : 'VERIFIED'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Add new dated row */}
      <form onSubmit={handleAddRow} className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-3">
        <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5 text-amber-500" />
          Add New Dated Row to {GROUP_LABELS[activeGroup] || activeGroup}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
          <input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder="Key (e.g. SENSEX)" className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
          <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Label" className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]" />
          <input type="number" step="any" value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder="Positive value" className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
          <input value={newUnit} onChange={(e) => setNewUnit(e.target.value)} placeholder="Unit (qty/decimal/bps)" className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]" />
          <input type="date" value={newEffFrom} onChange={(e) => setNewEffFrom(e.target.value)} className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
          <input value={newSource} onChange={(e) => setNewSource(e.target.value)} placeholder="Official source URL or circular" className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]" />
          <input type="date" value={newVerified} onChange={(e) => setNewVerified(e.target.value)} className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={newReviewTrigger} onChange={(e) => setNewReviewTrigger(e.target.checked)} />
              Review trigger
            </label>
            <button type="submit" className="h-8 px-3 rounded bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-semibold cursor-pointer">
              Add Row
            </button>
          </div>
        </div>
      </form>

      {/* Read-only Stock F&O Lots from dataset */}
      <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-900 dark:text-slate-100">Stock F&amp;O Lot Sizes (Read-Only from Dataset)</span>
          <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
            Dataset built: {stockDatasetMeta.built} · as of {stockDatasetMeta.asof} · {stockDatasetMeta.fnoStocks.length} F&amp;O stocks
          </span>
        </div>
        <div className="max-h-48 overflow-y-auto grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-1.5 text-[11px] font-mono-num">
          {stockDatasetMeta.fnoStocks.slice(0, 60).map((s) => (
            <div key={s.id} className="rounded border border-slate-200/70 dark:border-[#23314c]/70 px-2 py-1 flex items-center justify-between">
              <span className="truncate font-semibold">{s.id}</span>
              <span className="text-slate-500">{s.lot}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Backtest Rule Completeness Dates */}
      {draft?.completeness && Object.keys(draft.completeness).length > 0 && (
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-900 dark:text-slate-100">Rule Store Completeness Dates (for Backtests)</span>
            <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
              Rules version: {draft.rulesVersion || '—'} · Schema v{draft.schemaVersion}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
            {Object.entries(draft.completeness).map(([k, info]) => (
              <div key={k} className="rounded border border-slate-200/70 dark:border-[#23314c]/70 p-2 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{k}</span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${info.verified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'}`}>
                    {info.earliestCompleteDate || 'UNPOPULATED'}
                  </span>
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">{info.note}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
