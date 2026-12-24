import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  type EmergencyClosureOverride,
  type MarketRuleRow,
  type MarketRulesApiResponse,
  type MarketRulesConfig,
  type RulesSyncSourceReport,
  applyMarketRulesToRuntime,
  fetchAndApplyMarketRules,
} from '../lib/marketRulesClient';
import { exportCsv, exportJson } from '../lib/exportUtils';

type CsvDatasetType = 'holidays' | 'contracts' | 'corporateActions' | 'foBan';

const CSV_TEMPLATES: Record<CsvDatasetType, { label: string; sample: string }> = {
  holidays: {
    label: 'Exchange Holidays',
    sample: 'date,name,exchange,morningClosed,eveningClosed,sourceUrl\n2026-10-20,Sample Holiday,NSE,true,true,https://www.nseindia.com/resources/exchange-communication-holidays\n',
  },
  contracts: {
    label: 'Contract Calendar (Expiries & Lots)',
    sample: 'instrument,exchange,expiry,contractType,lotSize,effectiveFrom,sourceUrl\nNIFTY,NSE,2026-12-29,MONTHLY,65,2026-12-01,https://www.nseindia.com/products-services/equity-derivatives-nifty50\n',
  },
  corporateActions: {
    label: 'Corporate Actions',
    sample: 'id,symbol,exchange,type,exDate,ratioNum,ratioDen,dividendPerShare,foAdjusted,sourceUrl\nca_sample_div,INFY,NSE,DIVIDEND,2026-11-15,,,20,false,https://www.nseindia.com/companies-listing/corporate-filings-actions\n',
  },
  foBan: {
    label: 'F&O Ban List',
    sample: 'date,symbols,sourceUrl\n2026-12-23,SAIL;PNB,https://www.nseindia.com/market-data/securities-available-for-trading\n',
  },
};

function safeHttpHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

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
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  // Manual emergency closure override state
  const [ovrDate, setOvrDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [ovrExchange, setOvrExchange] = useState<'NSE' | 'BSE' | 'MCX' | 'ALL'>('ALL');
  const [ovrName, setOvrName] = useState('');
  const [ovrUrl, setOvrUrl] = useState('');
  const [ovrReason, setOvrReason] = useState('');
  const [ovrMorningClosed, setOvrMorningClosed] = useState(true);
  const [ovrEveningClosed, setOvrEveningClosed] = useState(true);

  // CSV upload fallback state
  const [csvType, setCsvType] = useState<CsvDatasetType>('holidays');
  const [csvText, setCsvText] = useState('');
  const [csvResult, setCsvResult] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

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

  const handleAddEmergencyOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken.trim()) {
      setMsg({ kind: 'err', text: 'Enter ADMIN_TOKEN to apply a manual emergency closure override.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const resp = await fetch('/api/config/emergency-override', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken.trim(),
        },
        body: JSON.stringify({
          date: ovrDate,
          exchange: ovrExchange,
          name: ovrName.trim() || 'Emergency Exchange Closure',
          sourceUrl: ovrUrl.trim(),
          reason: ovrReason.trim(),
          morningClosed: ovrMorningClosed,
          eveningClosed: ovrEveningClosed,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setOvrName('');
      setOvrUrl('');
      setOvrReason('');
      await loadRules();
      setMsg({ kind: 'ok', text: `Applied emergency closure override for ${ovrDate} (${ovrExchange}).` });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Emergency override failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveEmergencyOverride = async (id: string) => {
    if (!adminToken.trim()) {
      setMsg({ kind: 'err', text: 'Enter ADMIN_TOKEN to remove an emergency closure override.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const resp = await fetch(`/api/config/emergency-override/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'X-Admin-Token': adminToken.trim() },
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      await loadRules();
      setMsg({ kind: 'ok', text: 'Removed emergency closure override.' });
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to remove override.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
      setCsvResult({ kind: 'ok', text: `Loaded ${file.name} (${text.split(/\r?\n/).filter(Boolean).length} lines). Click Upload & Validate CSV.` });
    } catch {
      setCsvResult({ kind: 'err', text: 'Unable to read selected CSV file.' });
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken.trim()) {
      setCsvResult({ kind: 'err', text: 'Enter ADMIN_TOKEN above before uploading CSV data.' });
      return;
    }
    if (!csvText.trim()) {
      setCsvResult({ kind: 'err', text: 'Paste CSV content or select a CSV file first.' });
      return;
    }
    setBusy(true);
    setCsvResult(null);
    try {
      const resp = await fetch('/api/config/upload-csv', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken.trim(),
        },
        body: JSON.stringify({ datasetType: csvType, csvText }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      await loadRules();
      setCsvResult({
        kind: 'ok',
        text: `Imported ${data.addedCount} new ${csvType} row(s) (${data.skippedDuplicates} duplicate/updated). Exchanges refreshed: ${(data.exchangesCovered || []).join(', ')}.`,
      });
      setCsvText('');
    } catch (err) {
      setCsvResult({ kind: 'err', text: err instanceof Error ? err.message : 'CSV upload failed.' });
    } finally {
      setBusy(false);
    }
  };

  const badgeClass = (badge: 'ok' | 'amber' | 'red') => {
    if (badge === 'red') return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
    if (badge === 'amber') return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40';
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
  };

  const syncBadgeClass = (status: RulesSyncSourceReport['status']) => {
    if (status === 'ok') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
    if (status === 'blocked' || status === 'failed') return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
    return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40';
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

      {/* Daily Sync Status ("Rules last updated") */}
      <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
            Rules last updated:{' '}
            <span className="font-mono-num">
              {meta?.freshness?.lastUpdated || 'Not yet synced'}
            </span>
            {meta?.freshness?.tradingDaysOld !== null && meta?.freshness?.tradingDaysOld !== undefined && (
              <span className="ml-1.5 font-normal text-slate-500 dark:text-slate-400">
                ({meta.freshness.tradingDaysOld} trading day{meta.freshness.tradingDaysOld === 1 ? '' : 's'} old · max {meta.freshness.maxTradingDays})
              </span>
            )}
          </div>
          <span
            className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
              meta?.freshness?.entriesBlocked
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
            }`}
          >
            {meta?.freshness?.entriesBlocked ? 'Entries Blocked (Exits Active)' : 'Sync Fresh'}
          </span>
        </div>

        {meta?.freshness?.reason && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-800 dark:text-rose-200">
            {meta.freshness.reason}
          </div>
        )}

        {meta?.syncStatus?.sources && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
            {(['NSE', 'BSE', 'MCX'] as const).map((ex) => {
              const s = meta.syncStatus!.sources[ex];
              const href = safeHttpHref(s?.sourceUrl);
              return (
                <div key={ex} className="rounded border border-slate-200/70 dark:border-[#23314c]/70 p-2 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">{ex}</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase ${syncBadgeClass(s.status)}`}>
                      {s.status}{s.httpStatus ? ` (${s.httpStatus})` : ''}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-slate-600 dark:text-slate-300">{s.message}</div>
                  <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                    <span>Updated: {s.lastUpdated || 'never'}</span>
                    {href && (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="underline hover:text-amber-500">
                        Source
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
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

      {/* Manual Emergency Closure Override (with mandatory source link) */}
      <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-3">
        <div>
          <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
            Manual Emergency Closure Override
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Live rules never change without a merged PR. For urgent unscheduled closures, add an admin override with an official http/https source link.
          </p>
        </div>
        <form onSubmit={handleAddEmergencyOverride} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
          <input type="date" value={ovrDate} onChange={(e) => setOvrDate(e.target.value)} required className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] font-mono-num" />
          <select value={ovrExchange} onChange={(e) => setOvrExchange(e.target.value as 'NSE' | 'BSE' | 'MCX' | 'ALL')} className="h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]">
            <option value="ALL">ALL (NSE + BSE + MCX)</option>
            <option value="NSE">NSE only</option>
            <option value="BSE">BSE only</option>
            <option value="MCX">MCX only</option>
          </select>
          <input value={ovrName} onChange={(e) => setOvrName(e.target.value)} placeholder="Closure name" required className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]" />
          <input type="url" value={ovrUrl} onChange={(e) => setOvrUrl(e.target.value)} placeholder="https:// official circular link" required className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]" />
          <input value={ovrReason} onChange={(e) => setOvrReason(e.target.value)} placeholder="Reason (min 5 chars)" required className="sm:col-span-2 h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]" />
          {(ovrExchange === 'MCX' || ovrExchange === 'ALL') && (
            <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={ovrMorningClosed} onChange={(e) => setOvrMorningClosed(e.target.checked)} /> MCX AM
              </label>
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={ovrEveningClosed} onChange={(e) => setOvrEveningClosed(e.target.checked)} /> MCX PM
              </label>
            </div>
          )}
          <div className="flex items-center justify-end">
            <button type="submit" disabled={busy} className="h-8 px-3 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold cursor-pointer">
              Apply Override
            </button>
          </div>
        </form>

        {(meta?.emergencyOverrides || []).length > 0 && (
          <div className="space-y-1.5 pt-1">
            {(meta?.emergencyOverrides || []).map((ov: EmergencyClosureOverride) => {
              const href = safeHttpHref(ov.sourceUrl);
              return (
                <div key={ov.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-rose-500/30 bg-rose-500/5 px-2.5 py-1.5 text-[11px]">
                  <div className="space-y-0.5">
                    <span className="font-mono-num font-bold">{ov.date}</span> · <span className="font-semibold">{ov.exchange}</span> · {ov.name} — {ov.reason}{' '}
                    {href && (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="underline text-amber-600 dark:text-amber-400">
                        source
                      </a>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRemoveEmergencyOverride(ov.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-500/40 text-rose-600 dark:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" /> Remove
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* CSV Upload Fallback Screen (when exchange sites block automated access) */}
      <form onSubmit={handleUploadCsv} className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
              Official Exchange CSV Upload (Fallback)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              If NSE, BSE, or MCX blocks automated checks, download the official CSV manually and upload it here. Automated workarounds are never used.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={csvType}
              onChange={(e) => setCsvType(e.target.value as CsvDatasetType)}
              className="h-8 px-2 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] text-xs"
            >
              {(Object.keys(CSV_TEMPLATES) as CsvDatasetType[]).map((k) => (
                <option key={k} value={k}>{CSV_TEMPLATES[k].label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const tpl = CSV_TEMPLATES[csvType];
                const rows = tpl.sample.trim().split('\n').map((line) => line.split(','));
                exportCsv(`sample-${csvType}.csv`, rows);
              }}
              className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" /> Sample CSV
            </button>
            <button
              type="button"
              onClick={() => csvFileInputRef.current?.click()}
              className="h-8 px-2.5 rounded border border-slate-300 dark:border-[#23314c] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-3 h-3" /> Choose CSV
            </button>
            <input ref={csvFileInputRef} type="file" accept=".csv,text/csv" onChange={handleCsvFileSelect} className="hidden" />
          </div>
        </div>
        <textarea
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          rows={4}
          placeholder={CSV_TEMPLATES[csvType].sample.trim()}
          className="w-full p-2.5 rounded border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] text-[11px] font-mono-num"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px]">
            {csvResult && (
              <span className={csvResult.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
                {csvResult.text}
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-8 px-3 rounded bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            Upload &amp; Validate CSV
          </button>
        </div>
      </form>
    </div>
  );
};
