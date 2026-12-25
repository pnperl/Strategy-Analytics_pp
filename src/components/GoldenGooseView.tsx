import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { InfoTip } from './GoldenGooseTooltip';
import { HfOptionsVaultPanel } from './HfOptionsVaultPanel';
import { authFetch } from '../lib/authClient';
import {
  goldenGooseTradesToCsv,
  normalizeVaultRows,
  parseCsvToObjects,
  runGoldenGooseBacktest,
} from '../lib/goldenGooseEngine';
import type {
  DailySpotBar,
  DriveParquetRef,
  GoldenGooseConfig,
  GoldenGooseDataMode,
  GoldenGooseRange,
  GoldenGooseTrade,
  VaultOptionBar,
  VaultVerificationReport,
} from '../lib/goldenGooseTypes';
import type { LoadAndVerifyOutput } from '../lib/hfOptionsSources';
import {
  downloadDriveFileBytes,
  getCachedDriveToken,
  initDriveAuthListener,
  openDriveParquetPicker,
  parseParquetBuffer,
  signInForDriveAccess,
  signOutDriveUser,
  validateVaultFileRef,
} from '../lib/googleDrivePicker';

const TIPS = {
  bb21: 'Daily 21-period median checked at 3:15 PM; above = sell Put, below = sell Call.',
  leaps: 'Uses Mar/Jun/Sep/Dec expiries; skips current expiry month to next quarter.',
  hedge: 'Buys ~2% OTM monthly cover and rolls it every 18th to limit tail risk.',
  sizing: 'Keeps strike sub-band and lot count fixed so backtests stay rule-based.',
  costs: 'Deducts brokerage, STT/taxes, and rollover leg charges in ₹.',
  dataStatus: 'Shows Yahoo/Groww source, free/open vault data, or explicit Black-Scholes simulation.',
  drivePicker: 'Pick a Parquet, CSV, or JSON historical vault file from Google Drive and save its path in config.',
  localPath: 'Optional vault folder or file path stored in config/golden-goose.json for reference.',
  symbol: 'Underlying index whose daily close and India VIX come from Yahoo Finance.',
  range: 'Number of years of daily candles loaded for the Golden Goose backtest.',
  blackout: 'Blocks new entries on high-impact event dates without blocking risk exits.',
  lotSize: 'Contract quantity per lot; default NIFTY 50 lot size is 65.',
  premiumBand: 'Fixed target option premium band used to pick 500-multiple LEAPS strikes.',
  otmPct: 'Distance of the mandatory monthly hedge strike from the short LEAPS strike.',
  rollDay: 'Day of each month to roll the expiring monthly hedge to the next month.',
  totalTrades: 'Count of completed Golden Goose regime trades including End of Data close.',
  winRate: 'Percentage of completed trades with positive net P&L after all costs.',
  netPoints: 'Total option spread points captured after slippage, taxes, and rollovers.',
  netPnl: 'Cumulative rupee profit or loss after brokerage, STT, taxes, and rollovers.',
  maxDrawdown: 'Largest peak-to-trough equity decline in ₹ during the backtest period.',
  avgHold: 'Average calendar days held per trade between BB21 regime flips.',
};

interface CalendarBlackoutSeed {
  date: string;
  title: string;
  region: string;
}

type SortKey = 'entryDate' | 'exitDate' | 'holdDays' | 'rolloverCount' | 'costsRs' | 'netPnlRs';

function fmtINR(n: number): string {
  const abs = Math.abs(Math.round(n));
  return `${n < 0 ? '-' : ''}₹${abs.toLocaleString('en-IN')}`;
}

function fmtBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function GoogleSignInButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white hover:bg-slate-50 text-slate-800 px-3.5 py-2 text-xs font-semibold shadow-sm transition cursor-pointer disabled:opacity-50"
    >
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
      </svg>
      <span>Sign in with Google</span>
    </button>
  );
}

export const GoldenGooseView: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Config & Market Data
  const [config, setConfig] = useState<GoldenGooseConfig | null>(null);
  const [calendarBlackouts, setCalendarBlackouts] = useState<CalendarBlackoutSeed[]>([]);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configNotice, setConfigNotice] = useState<string | null>(null);

  const [symbol, setSymbol] = useState('^NSEI');
  const [range, setRange] = useState<GoldenGooseRange>('5y');
  const [lotSize, setLotSize] = useState(65);
  const [lots, setLots] = useState(1);
  const [premiumMin, setPremiumMin] = useState(200);
  const [premiumMax, setPremiumMax] = useState(400);
  const [hedgeOtmPct, setHedgeOtmPct] = useState(2);
  const [rollDayOfMonth, setRollDayOfMonth] = useState(18);
  const [brokeragePerLegRs, setBrokeragePerLegRs] = useState(20);
  const [slippagePtsPerLeg, setSlippagePtsPerLeg] = useState(1);
  const [sttSellPct, setSttSellPct] = useState(0.1);
  const [otherChargesPct, setOtherChargesPct] = useState(0.05);
  const [useBlackoutDates, setUseBlackoutDates] = useState(true);
  const [customBlackoutDates, setCustomBlackoutDates] = useState<string[]>([]);
  const [newBlackoutInput, setNewBlackoutInput] = useState('');
  const [localVaultPath, setLocalVaultPath] = useState('');

  // Spot/VIX bars from existing Yahoo connector
  const [spotBars, setSpotBars] = useState<DailySpotBar[]>([]);
  const [spotSource, setSpotSource] = useState('Loading…');
  const [vixSource, setVixSource] = useState('Loading…');
  const [loadingMarket, setLoadingMarket] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);

  // Google Drive Auth & Vault State (in-memory token only)
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [vaultBars, setVaultBars] = useState<VaultOptionBar[]>([]);
  const [vaultMeta, setVaultMeta] = useState<{
    name: string;
    source: string;
    rows: number;
    symbols: string[];
    dateRange: [string, string] | null;
  } | null>(null);
  const [verificationReport, setVerificationReport] = useState<VaultVerificationReport | null>(null);

  // STRICT opt-in flag: NEVER silently default to simulated fills!
  const [optedInSimulation, setOptedInSimulation] = useState(false);

  // Charts & Table Controls
  const [chartView, setChartView] = useState<'equity' | 'spot'>('equity');
  const [pnlPeriod, setPnlPeriod] = useState<'quarterly' | 'yearly'>('quarterly');
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | 'SELL_PE' | 'SELL_CE'>('ALL');
  const [searchText, setSearchText] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('entryDate');
  const [sortAsc, setSortAsc] = useState(false);

  // Confirm clearing saved Drive path
  const [confirmClearDrive, setConfirmClearDrive] = useState(false);

  // Subscribe to Firebase auth state for Drive token cleanup on sign-out
  useEffect(() => {
    return initDriveAuthListener(({ user, hasDriveToken: ok }) => {
      setDriveUser(user);
      setHasDriveToken(ok);
    });
  }, []);

  // Load saved config from config/golden-goose.json
  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const resp = await fetch('/api/golden-goose/config');
      const data = await resp.json();
      if (data?.ok && data.config) {
        const c = data.config as GoldenGooseConfig;
        setConfig(c);
        setLocalVaultPath(c.localVaultPath || '');
        setSymbol(c.defaults.symbol || '^NSEI');
        setRange(c.defaults.range || '5y');
        setLotSize(c.defaults.lotSize || 65);
        setLots(c.defaults.lots || 1);
        setPremiumMin(c.defaults.premiumMin || 200);
        setPremiumMax(c.defaults.premiumMax || 400);
        setHedgeOtmPct(c.defaults.hedgeOtmPct || 2);
        setRollDayOfMonth(c.defaults.rollDayOfMonth || 18);
        setBrokeragePerLegRs(c.defaults.brokeragePerLegRs ?? 20);
        setSlippagePtsPerLeg(c.defaults.slippagePtsPerLeg ?? 1);
        setUseBlackoutDates(c.defaults.useBlackoutDates !== false);
        setCustomBlackoutDates(c.defaults.customBlackoutDates || []);
        setCalendarBlackouts(Array.isArray(data.calendarBlackouts) ? data.calendarBlackouts : []);
      }
    } catch {
      setConfigNotice('Could not load config/golden-goose.json.');
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  // Fetch daily spot + India VIX from Yahoo connector
  const loadMarketData = useCallback(async (sym: string, rng: GoldenGooseRange, force = false) => {
    setLoadingMarket(true);
    setMarketError(null);
    try {
      const resp = await fetch(
        `/api/golden-goose/market-data?symbol=${encodeURIComponent(sym)}&range=${encodeURIComponent(rng)}${force ? '&force=1' : ''}`
      );
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }
      setSpotBars(data.bars || []);
      setSpotSource(data.spotSource || `Yahoo (${sym})`);
      setVixSource(data.vixSource || 'Unavailable');
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : 'Unable to fetch Yahoo daily data.');
      setSpotSource('Unavailable');
      setVixSource('Unavailable');
    } finally {
      setLoadingMarket(false);
    }
  }, []);

  useEffect(() => {
    if (!loadingConfig) {
      void loadMarketData(symbol, range);
    }
  }, [loadingConfig, symbol, range, loadMarketData]);

  // Save config patch to config/golden-goose.json
  const persistConfig = useCallback(async (patch: Record<string, unknown>, successMsg: string) => {
    setSavingConfig(true);
    setConfigNotice(null);
    try {
      const resp = await authFetch('/api/golden-goose/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }
      setConfig(data.config);
      setConfigNotice(successMsg);
    } catch (err) {
      setConfigNotice(`Save failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setSavingConfig(false);
    }
  }, []);

  // Parse bytes from Parquet / CSV / JSON vault file
  const ingestVaultBytes = useCallback(
    async (fileName: string, buffer: ArrayBuffer, sourceLabel: string) => {
      const lower = fileName.toLowerCase();
      let rawRows: Record<string, unknown>[] = [];
      if (lower.endsWith('.parquet') || lower.endsWith('.pq')) {
        rawRows = await parseParquetBuffer(buffer);
      } else if (lower.endsWith('.csv')) {
        rawRows = parseCsvToObjects(new TextDecoder().decode(buffer));
      } else if (lower.endsWith('.json')) {
        const parsed = JSON.parse(new TextDecoder().decode(buffer));
        rawRows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : [];
      } else {
        throw new Error('Unsupported file format. Please select a .parquet, .csv, or .json file.');
      }

      const normSym =
        symbol === '^NSEBANK' ? 'BANKNIFTY' : symbol === '^BSESN' ? 'SENSEX' : symbol === 'NIFTY_FIN_SERVICE.NS' ? 'FINNIFTY' : 'NIFTY';
      const normalized = normalizeVaultRows(rawRows, normSym);
      if (!normalized.bars.length) {
        const sampleSyms = normalized.detectedSymbols.slice(0, 6).join(', ');
        throw new Error(
          sampleSyms
            ? `No rows matched ${normSym}. Detected symbols in file: ${sampleSyms}.`
            : 'File parsed, but no valid option rows (date, expiry, strike, option_type, close) were found.'
        );
      }
      setVaultBars(normalized.bars);
      setVaultMeta({
        name: fileName,
        source: sourceLabel,
        rows: normalized.bars.length,
        symbols: normalized.detectedSymbols,
        dateRange: normalized.dateRange,
      });
      setVerificationReport(null);
      setOptedInSimulation(false);
    },
    [symbol]
  );

  const handleHfLoaded = useCallback((output: LoadAndVerifyOutput) => {
    const r = output.report;
    const statusTag =
      r.overallStatus === 'verified_independent'
        ? 'Independently Cross-Verified'
        : r.overallStatus === 'mirror_match_only'
          ? 'Mirror Match Only'
          : r.overallStatus === 'divergence_detected'
            ? 'Divergence Detected'
            : r.overallStatus === 'insufficient_overlap'
              ? 'Insufficient Overlap'
              : 'Single Source';
    setDriveError(null);
    setVaultBars(output.bars);
    setVaultMeta({
      name: output.primarySourceLabel,
      source: `Hugging Face Public (${statusTag})`,
      rows: output.bars.length,
      symbols: Array.from(new Set(output.bars.map((b) => b.symbol))).sort(),
      dateRange: output.dateRange,
    });
    setVerificationReport(r);
    setOptedInSimulation(false);
  }, []);

  // Google Drive Sign-In + Picker
  const handleDriveSignIn = useCallback(async () => {
    setDriveError(null);
    setDriveBusy(true);
    try {
      const res = await signInForDriveAccess();
      setDriveUser(res.user);
      setHasDriveToken(true);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.');
    } finally {
      setDriveBusy(false);
    }
  }, []);

  const handleDriveSignOut = useCallback(async () => {
    await signOutDriveUser();
    setDriveUser(null);
    setHasDriveToken(false);
  }, []);

  const handlePickFromDrive = useCallback(async () => {
    setDriveError(null);
    setDriveBusy(true);
    try {
      let token = getCachedDriveToken();
      if (!token) {
        const res = await signInForDriveAccess();
        setDriveUser(res.user);
        setHasDriveToken(true);
        token = res.accessToken;
      }
      const picked: DriveParquetRef | null = await openDriveParquetPicker(token);
      if (!picked) {
        setDriveBusy(false);
        return;
      }
      const check = validateVaultFileRef(picked.fileName, picked.sizeBytes);
      if (!check.ok) {
        setDriveError(check.error);
        setDriveBusy(false);
        return;
      }
      await persistConfig(
        { driveParquet: picked },
        `Saved Drive path to config/golden-goose.json: ${picked.drivePath}`
      );
      const { buffer } = await downloadDriveFileBytes(picked.fileId, token, {
        fileName: picked.fileName,
        sizeBytes: picked.sizeBytes,
      });
      await ingestVaultBytes(picked.fileName, buffer, `Google Drive (${picked.drivePath})`);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        setHasDriveToken(false);
      }
      setDriveError(err instanceof Error ? err.message : 'Failed to pick or read file from Google Drive.');
    } finally {
      setDriveBusy(false);
    }
  }, [ingestVaultBytes, persistConfig]);

  const handleLoadSavedDriveFile = useCallback(async () => {
    const ref = config?.driveParquet;
    if (!ref) return;
    setDriveError(null);
    const check = validateVaultFileRef(ref.fileName, ref.sizeBytes);
    if (!check.ok) {
      setDriveError(check.error);
      return;
    }
    setDriveBusy(true);
    try {
      let token = getCachedDriveToken();
      if (!token) {
        const res = await signInForDriveAccess();
        setDriveUser(res.user);
        setHasDriveToken(true);
        token = res.accessToken;
      }
      const { buffer } = await downloadDriveFileBytes(ref.fileId, token, {
        fileName: ref.fileName,
        sizeBytes: ref.sizeBytes,
      });
      await ingestVaultBytes(ref.fileName, buffer, `Google Drive (${ref.drivePath})`);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) setHasDriveToken(false);
      setDriveError(err instanceof Error ? err.message : 'Failed to load saved Drive file.');
    } finally {
      setDriveBusy(false);
    }
  }, [config?.driveParquet, ingestVaultBytes]);

  const handleLocalFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setDriveError(null);
      const check = validateVaultFileRef(file.name, file.size);
      if (!check.ok) {
        setDriveError(check.error);
        return;
      }
      setDriveBusy(true);
      try {
        const buf = await file.arrayBuffer();
        await ingestVaultBytes(file.name, buf, `Local Upload (${file.name})`);
        await persistConfig({ localVaultPath: file.name }, `Saved local vault filename in config: ${file.name}`);
        setLocalVaultPath(file.name);
      } catch (err) {
        setDriveError(err instanceof Error ? err.message : 'Failed to parse uploaded file.');
      } finally {
        setDriveBusy(false);
      }
    },
    [ingestVaultBytes, persistConfig]
  );

  const handleSaveDefaults = useCallback(() => {
    void persistConfig(
      {
        localVaultPath,
        defaults: {
          symbol,
          range,
          lotSize,
          lots,
          premiumMin,
          premiumMax,
          hedgeOtmPct,
          rollDayOfMonth,
          brokeragePerLegRs,
          slippagePtsPerLeg,
          useBlackoutDates,
          customBlackoutDates,
        },
      },
      'Saved Golden Goose settings to config/golden-goose.json.'
    );
  }, [
    brokeragePerLegRs,
    customBlackoutDates,
    hedgeOtmPct,
    localVaultPath,
    lotSize,
    lots,
    persistConfig,
    premiumMax,
    premiumMin,
    range,
    rollDayOfMonth,
    slippagePtsPerLeg,
    symbol,
    useBlackoutDates,
  ]);

  // Determine effective data mode (NEVER silently simulate!)
  const hasRealVault = vaultBars.length > 0;
  const activeDataMode: GoldenGooseDataMode | null = hasRealVault
    ? 'vault_real'
    : optedInSimulation
      ? 'simulated_bs'
      : null;

  const allBlackoutDates = useMemo(() => {
    const s = new Set<string>(customBlackoutDates);
    for (const ev of calendarBlackouts) s.add(ev.date);
    return Array.from(s).sort();
  }, [calendarBlackouts, customBlackoutDates]);

  const result = useMemo(() => {
    if (!activeDataMode || spotBars.length < 22) return null;
    return runGoldenGooseBacktest(
      spotBars,
      {
        lotSize,
        lots,
        premiumMin,
        premiumMax,
        hedgeOtmPct,
        rollDayOfMonth,
        brokeragePerLegRs,
        slippagePtsPerLeg,
        sttSellPct,
        otherChargesPct,
        riskFreeRate: 0.065,
        defaultVixPct: 14,
        useBlackoutDates,
        blackoutDates: allBlackoutDates,
        dataMode: activeDataMode,
        symbol,
      },
      vaultBars
    );
  }, [
    activeDataMode,
    allBlackoutDates,
    brokeragePerLegRs,
    hedgeOtmPct,
    lotSize,
    lots,
    otherChargesPct,
    premiumMax,
    premiumMin,
    rollDayOfMonth,
    slippagePtsPerLeg,
    spotBars,
    sttSellPct,
    symbol,
    useBlackoutDates,
    vaultBars,
  ]);

  // Filtered & sorted trades
  const filteredTrades = useMemo(() => {
    if (!result) return [];
    const q = searchText.trim().toLowerCase();
    return result.trades
      .filter((t) => (regimeFilter === 'ALL' ? true : t.regime === regimeFilter))
      .filter((t) => {
        if (!q) return true;
        return (
          t.entryDate.includes(q) ||
          t.exitDate.includes(q) ||
          String(t.shortStrike).includes(q) ||
          String(t.hedgeStrike).includes(q) ||
          t.shortExpiry.includes(q)
        );
      })
      .sort((a: GoldenGooseTrade, b: GoldenGooseTrade) => {
        const av = a[sortKey];
        const bv = b[sortKey];
        const cmp =
          typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv));
        return sortAsc ? cmp : -cmp;
      });
  }, [regimeFilter, result, searchText, sortAsc, sortKey]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc((v) => !v);
    else {
      setSortKey(k);
      setSortAsc(false);
    }
  };

  const handleExportCsv = () => {
    if (!result || !result.trades.length) return;
    const csv = goldenGooseTradesToCsv(result.trades);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `golden_goose_${symbol.replace(/[^A-Z0-9]/gi, '')}_${activeDataMode || 'data'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddBlackout = () => {
    const d = newBlackoutInput.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    if (!customBlackoutDates.includes(d)) {
      setCustomBlackoutDates((prev) => [...prev, d].sort());
    }
    setNewBlackoutInput('');
  };

  // SVG Chart Geometry
  const equitySvg = useMemo(() => {
    const pts = result?.equityCurve || [];
    if (pts.length < 2) return null;
    const W = 900;
    const H = 240;
    const padL = 62;
    const padR = 16;
    const padT = 16;
    const padB = 26;
    const iw = W - padL - padR;
    const ih = H - padT - padB;
    const vals =
      chartView === 'equity'
        ? pts.map((p) => p.equityRs)
        : pts.flatMap((p) => (p.bb21 !== null ? [p.spot, p.bb21] : [p.spot]));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(1, maxV - minV);
    const xAt = (i: number) => padL + (i / (pts.length - 1)) * iw;
    const yAt = (v: number) => padT + ih - ((v - minV) / span) * ih;

    const mainPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(chartView === 'equity' ? p.equityRs : p.spot).toFixed(1)}`)
      .join(' ');
    const bbPath =
      chartView === 'spot'
        ? pts
            .map((p, i) => (p.bb21 !== null ? `${i === 0 || pts[i - 1]?.bb21 === null ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.bb21).toFixed(1)}` : ''))
            .filter(Boolean)
            .join(' ')
        : '';

    // Regime background bands
    const bands: Array<{ x1: number; x2: number; regime: 'SELL_PE' | 'SELL_CE' }> = [];
    let bandStart = 0;
    let bandRegime = pts[0].regime;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].regime !== bandRegime) {
        if (bandRegime === 'SELL_PE' || bandRegime === 'SELL_CE') {
          bands.push({ x1: xAt(bandStart), x2: xAt(i), regime: bandRegime });
        }
        bandStart = i;
        bandRegime = pts[i].regime;
      }
    }
    if (bandRegime === 'SELL_PE' || bandRegime === 'SELL_CE') {
      bands.push({ x1: xAt(bandStart), x2: xAt(pts.length - 1), regime: bandRegime });
    }

    const markers = pts
      .map((p, i) => ({ p, x: xAt(i), y: yAt(chartView === 'equity' ? p.equityRs : p.spot) }))
      .filter((m) => m.p.event && m.p.event !== 'ROLL');

    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const v = minV + span * t;
      return { y: yAt(v), label: chartView === 'equity' ? fmtINR(v) : Math.round(v).toLocaleString('en-IN') };
    });

    const zeroY = chartView === 'equity' && minV < 0 && maxV > 0 ? yAt(0) : null;

    return { W, H, padL, padR, padT, padB, iw, ih, mainPath, bbPath, bands, markers, ticks, zeroY, firstDate: pts[0].date, lastDate: pts[pts.length - 1].date };
  }, [chartView, result]);

  const pnlBars = pnlPeriod === 'quarterly' ? result?.quarterlyPnl || [] : result?.yearlyPnl || [];

  return (
    <div className="max-w-[1540px] mx-auto space-y-4">
      {/* Header & Data Status */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
              Golden Goose
            </h1>
            <InfoTip text={TIPS.bb21} label="Golden Goose overview" />
            {activeDataMode === 'vault_real' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Real Vault Data
              </span>
            ) : activeDataMode === 'simulated_bs' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/40 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5" />
                Simulated (Black-Scholes)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <Database className="w-3.5 h-3.5" />
                Awaiting Option Vault
              </span>
            )}
            <InfoTip text={TIPS.dataStatus} label="Data Status" />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Daily 3:15 PM close · BB21 median regime · Quarterly LEAPS ({symbol}) + Mandatory 2% OTM Monthly Hedge (rolled every {rollDayOfMonth}th)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num">
          <span className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] px-2.5 py-1 text-slate-600 dark:text-slate-300">
            Spot: {spotSource}
          </span>
          <span className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] px-2.5 py-1 text-slate-600 dark:text-slate-300">
            VIX: {vixSource}
          </span>
          <button
            type="button"
            onClick={() => void loadMarketData(symbol, range, true)}
            disabled={loadingMarket}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] hover:border-amber-500/50 px-2.5 py-1 font-sans text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingMarket ? 'animate-spin' : ''}`} />
            Refresh Yahoo
          </button>
        </div>
      </div>

      {/* Google Drive Parquet Vault Picker & Config Storage */}
      <section className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
            <HardDrive className="w-4 h-4 text-amber-500" />
            Historical Option Vault (Hugging Face Public · Google Drive · Local)
            <InfoTip text={TIPS.drivePicker} label="Historical Option Vault" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {driveUser ? (
              <div className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <span>{driveUser.email || 'Google Connected'}</span>
                <button
                  type="button"
                  onClick={() => void handleDriveSignOut()}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-[#2e4063] px-2 py-1 text-[11px] hover:border-rose-400 cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  Sign out
                </button>
              </div>
            ) : (
              <GoogleSignInButton onClick={() => void handleDriveSignIn()} disabled={driveBusy} />
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handlePickFromDrive()}
            disabled={driveBusy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs px-3.5 py-2 cursor-pointer disabled:opacity-50"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            {driveBusy ? 'Loading…' : 'Pick Parquet from Google Drive'}
          </button>

          {config?.driveParquet && (
            <button
              type="button"
              onClick={() => void handleLoadSavedDriveFile()}
              disabled={driveBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold text-xs px-3 py-2 cursor-pointer disabled:opacity-50"
            >
              <Database className="w-3.5 h-3.5" />
              Load Saved Drive File
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={driveBusy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#19253b] hover:border-amber-500/50 text-slate-700 dark:text-slate-200 font-semibold text-xs px-3 py-2 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Local Parquet / CSV / JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".parquet,.pq,.csv,.json"
            onChange={(e) => void handleLocalFileChange(e)}
            className="hidden"
          />

          {!hasRealVault && !optedInSimulation && (
            <button
              type="button"
              onClick={() => setOptedInSimulation(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 font-semibold text-xs px-3 py-2 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              Use Simulated (Black-Scholes) Preview
            </button>
          )}
          {!hasRealVault && optedInSimulation && (
            <button
              type="button"
              onClick={() => setOptedInSimulation(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-[#2e4063] px-3 py-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Exit Simulation Preview
            </button>
          )}
        </div>

        {/* Saved Config Path Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f172a]/60 px-3 py-2 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Saved Drive Path (<span className="font-mono-num">config/golden-goose.json</span>)
              </span>
              {config?.driveParquet && !confirmClearDrive && (
                <button
                  type="button"
                  onClick={() => setConfirmClearDrive(true)}
                  className="text-rose-500 hover:text-rose-400 cursor-pointer"
                  title="Clear saved Drive file reference"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              {confirmClearDrive && (
                <span className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmClearDrive(false);
                      void persistConfig({ driveParquet: null }, 'Cleared saved Google Drive file reference.');
                    }}
                    className="rounded bg-rose-600 text-white px-2 py-0.5 text-[10px] font-bold cursor-pointer"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearDrive(false)}
                    className="text-slate-500 text-[10px] cursor-pointer"
                  >
                    Cancel
                  </button>
                </span>
              )}
            </div>
            {config?.driveParquet ? (
              <div className="font-mono-num text-slate-600 dark:text-slate-300 break-all space-y-0.5">
                <div>{config.driveParquet.drivePath}</div>
                <div className="text-[10px] text-slate-400">
                  ID: {config.driveParquet.fileId}
                  {config.driveParquet.sizeBytes ? ` · ${fmtBytes(config.driveParquet.sizeBytes)}` : ''}
                </div>
              </div>
            ) : (
              <div className="text-slate-500">No Google Drive Parquet file saved yet. Click “Pick Parquet from Google Drive” to select one.</div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f172a]/60 px-3 py-2 flex flex-col justify-between gap-1.5">
            <label className="font-semibold text-slate-700 dark:text-slate-200 flex items-center">
              Vault Reference Path
              <InfoTip text={TIPS.localPath} label="Local vault path" />
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={localVaultPath}
                onChange={(e) => setLocalVaultPath(e.target.value)}
                placeholder="e.g. /drive/nse_vault/nifty_options.parquet"
                className="flex-1 rounded border border-slate-300 dark:border-[#2e4063] bg-white dark:bg-[#131c2e] px-2 py-1 text-[11px] font-mono-num text-slate-800 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleSaveDefaults}
                disabled={savingConfig}
                className="rounded border border-slate-300 dark:border-[#2e4063] bg-white dark:bg-[#131c2e] hover:border-amber-500/60 px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingConfig ? 'Saving…' : 'Save Config'}
              </button>
            </div>
          </div>
        </div>

        <HfOptionsVaultPanel
          symbol={symbol}
          onLoaded={handleHfLoaded}
          report={verificationReport}
          onClearReport={() => setVerificationReport(null)}
        />

        {vaultMeta && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-800 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Loaded Option Vault ({vaultMeta.source}):</strong> {vaultMeta.name} ({vaultMeta.rows.toLocaleString('en-IN')} daily option bars
              {vaultMeta.dateRange ? ` · ${vaultMeta.dateRange[0]} → ${vaultMeta.dateRange[1]}` : ''})
            </span>
            <button
              type="button"
              onClick={() => {
                setVaultBars([]);
                setVaultMeta(null);
                setVerificationReport(null);
              }}
              className="text-[11px] underline cursor-pointer"
            >
              Unload
            </button>
          </div>
        )}

        {driveError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {driveError}
            {!hasDriveToken && config?.driveParquet && (
              <span className="ml-2 text-[11px]">Use “Sign in with Google” to re-authenticate.</span>
            )}
          </div>
        )}
        {marketError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            Yahoo daily feed error: {marketError}
          </div>
        )}
        {configNotice && (
          <div className="text-[11px] text-emerald-600 dark:text-emerald-400">{configNotice}</div>
        )}
      </section>

      {/* Strategy Controls (with 1-line tooltips) */}
      <section className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
            <ShieldCheck className="w-4 h-4 text-amber-500" />
            Golden Goose Rules &amp; Sizing
            <InfoTip text={TIPS.sizing} label="Constant Sizing" />
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Margin reference: <strong>10 lots ≈ ₹12L buffer</strong> · Active qty:{' '}
            <span className="font-mono-num font-bold text-slate-800 dark:text-slate-100">
              {lotSize * lots}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Index <InfoTip text={TIPS.symbol} />
            </span>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-semibold"
            >
              <option value="^NSEI">NIFTY 50 (^NSEI)</option>
              <option value="^NSEBANK">BANKNIFTY (^NSEBANK)</option>
              <option value="^BSESN">SENSEX (^BSESN)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Range <InfoTip text={TIPS.range} />
            </span>
            <select
              value={range}
              onChange={(e) => setRange(e.target.value as GoldenGooseRange)}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-semibold"
            >
              <option value="1y">1 Year</option>
              <option value="2y">2 Years</option>
              <option value="5y">5 Years</option>
              <option value="10y">10 Years</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Lot Size <InfoTip text={TIPS.lotSize} />
            </span>
            <input
              type="number"
              min={1}
              value={lotSize}
              onChange={(e) => setLotSize(Math.max(1, Number(e.target.value) || 65))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Lots (Fixed) <InfoTip text={TIPS.sizing} />
            </span>
            <input
              type="number"
              min={1}
              max={500}
              value={lots}
              onChange={(e) => setLots(Math.max(1, Number(e.target.value) || 1))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Min Prem ₹ <InfoTip text={TIPS.premiumBand} />
            </span>
            <input
              type="number"
              min={10}
              value={premiumMin}
              onChange={(e) => setPremiumMin(Math.max(10, Number(e.target.value) || 200))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Max Prem ₹ <InfoTip text={TIPS.leaps} />
            </span>
            <input
              type="number"
              min={20}
              value={premiumMax}
              onChange={(e) => setPremiumMax(Math.max(20, Number(e.target.value) || 400))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Hedge OTM % <InfoTip text={TIPS.hedge} />
            </span>
            <input
              type="number"
              step={0.5}
              min={0.5}
              max={10}
              value={hedgeOtmPct}
              onChange={(e) => setHedgeOtmPct(Math.max(0.5, Number(e.target.value) || 2))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Roll Day <InfoTip text={TIPS.rollDay} />
            </span>
            <input
              type="number"
              min={1}
              max={28}
              value={rollDayOfMonth}
              onChange={(e) => setRollDayOfMonth(Math.min(28, Math.max(1, Number(e.target.value) || 18)))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Brok/Leg ₹ <InfoTip text={TIPS.costs} />
            </span>
            <input
              type="number"
              min={0}
              value={brokeragePerLegRs}
              onChange={(e) => setBrokeragePerLegRs(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Slippage pts <InfoTip text={TIPS.costs} />
            </span>
            <input
              type="number"
              step={0.5}
              min={0}
              value={slippagePtsPerLeg}
              onChange={(e) => setSlippagePtsPerLeg(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              STT Sell % <InfoTip text={TIPS.costs} />
            </span>
            <input
              type="number"
              step={0.01}
              min={0}
              value={sttSellPct}
              onChange={(e) => setSttSellPct(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">
              Other Chg % <InfoTip text={TIPS.costs} />
            </span>
            <input
              type="number"
              step={0.01}
              min={0}
              value={otherChargesPct}
              onChange={(e) => setOtherChargesPct(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1.5 text-xs font-mono-num"
            />
          </label>
        </div>

        {/* Toggleable No-Trade / Blackout Gate */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200/70 dark:border-[#23314c] text-[11px]">
          <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={useBlackoutDates}
              onChange={(e) => setUseBlackoutDates(e.target.checked)}
              className="accent-amber-500"
            />
            <Calendar className="w-3.5 h-3.5 text-amber-500" />
            Blackout Gate ({allBlackoutDates.length} dates)
            <InfoTip text={TIPS.blackout} label="Blackout Gate" />
          </label>
          <input
            type="date"
            value={newBlackoutInput}
            onChange={(e) => setNewBlackoutInput(e.target.value)}
            className="rounded border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1 text-[11px] font-mono-num"
          />
          <button
            type="button"
            onClick={handleAddBlackout}
            className="rounded border border-slate-300 dark:border-[#2e4063] px-2 py-1 text-[11px] font-semibold hover:border-amber-500/60 cursor-pointer"
          >
            + Add Date
          </button>
          {customBlackoutDates.slice(0, 6).map((d) => (
            <span
              key={d}
              className="inline-flex items-center gap-1 rounded bg-slate-100 dark:bg-[#19253b] px-2 py-0.5 font-mono-num"
            >
              {d}
              <button
                type="button"
                onClick={() => setCustomBlackoutDates((prev) => prev.filter((x) => x !== d))}
                className="text-rose-500 cursor-pointer"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </section>

      {/* STOP Gate when no real vault loaded & user has not opted into Simulation */}
      {!activeDataMode && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-6 text-center space-y-3">
          <div className="inline-flex items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4" />
            Real Historical Option Premiums Required
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            Yahoo and Groww provide daily spot ({spotBars.length} bars) and India VIX history, but not expired historical option chains.
            Pick your <strong>.parquet</strong> (or CSV/JSON) file from Google Drive above, upload a local vault file, or explicitly opt into the{' '}
            <strong>Simulated (Black-Scholes)</strong> preview. Simulated prices are never shown silently as real fills.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void handlePickFromDrive()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs px-4 py-2 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              Pick Parquet from Google Drive
            </button>
            <button
              type="button"
              onClick={() => setOptedInSimulation(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-white dark:bg-[#131c2e] hover:bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold text-xs px-4 py-2 cursor-pointer"
            >
              Run Simulated (Black-Scholes) Preview
            </button>
          </div>
        </section>
      )}

      {/* Results: KPIs, Charts, Table */}
      {result && (
        <>
          {result.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200 space-y-0.5">
              {result.warnings.map((w, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {(result.rulesVersion || result.reliedOnRules) && (
            <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] px-3.5 py-2 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                Rules version: <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{result.rulesVersion || '—'}</span>
              </span>
              {result.completeness && (
                <span className={result.completeness.complete ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}>
                  Completeness: {result.completeness.complete ? 'OK' : `Incomplete (${result.completeness.incomplete.length} rule group(s))`}
                </span>
              )}
              {result.reliedOnRules && (
                <span>
                  Relied on: <span className="font-mono-num">{result.reliedOnRules.unverified.length}</span> unverified rule(s) ·{' '}
                  <span className="font-mono-num">{result.reliedOnRules.estimatedExpiries.length}</span> estimated expiry date(s)
                </span>
              )}
            </div>
          )}

          {/* 6 KPIs */}
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Total Trades', value: String(result.kpis.totalTrades), sub: `${result.kpis.totalRollovers} rolls · ${result.kpis.blockedEntries} blocked`, tip: TIPS.totalTrades, tone: '' },
              { label: 'Win Rate', value: `${result.kpis.winRatePct.toFixed(1)}%`, sub: `${result.kpis.winningTrades} wins`, tip: TIPS.winRate, tone: result.kpis.winRatePct >= 50 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400' },
              { label: 'Net Points', value: `${result.kpis.netPoints >= 0 ? '+' : ''}${result.kpis.netPoints.toFixed(1)}`, sub: `${result.dataSourceLabel}`, tip: TIPS.netPoints, tone: result.kpis.netPoints >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400' },
              { label: 'Net P&L ₹', value: fmtINR(result.kpis.netPnlRs), sub: `Costs ${fmtINR(result.kpis.totalCostsRs)}`, tip: TIPS.netPnl, tone: result.kpis.netPnlRs >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400' },
              { label: 'Max Drawdown ₹', value: fmtINR(result.kpis.maxDrawdownRs), sub: 'Peak-to-trough', tip: TIPS.maxDrawdown, tone: 'text-rose-600 dark:text-rose-400' },
              { label: 'Avg Hold Days', value: `${result.kpis.avgHoldDays.toFixed(1)}d`, sub: `${lots} lot(s) × ${lotSize}`, tip: TIPS.avgHold, tone: '' },
            ].map((k) => (
              <div key={k.label} className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-3">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center">
                  {k.label}
                  <InfoTip text={k.tip} label={k.label} />
                </div>
                <div className={`text-lg font-extrabold font-mono-num mt-0.5 ${k.tone || 'text-slate-900 dark:text-slate-50'}`}>
                  {k.value}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{k.sub}</div>
              </div>
            ))}
          </section>

          {/* Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* Equity Curve / BB21 Regime Chart */}
            <section className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center">
                  {chartView === 'equity' ? 'Equity Curve & BB21 Regimes' : 'Daily Spot & BB21 Median'}
                  <InfoTip text={TIPS.bb21} label="BB21 chart" />
                </div>
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setChartView('equity')}
                    className={`rounded px-2.5 py-1 font-semibold cursor-pointer ${chartView === 'equity' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-300'}`}
                  >
                    Equity
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartView('spot')}
                    className={`rounded px-2.5 py-1 font-semibold cursor-pointer ${chartView === 'spot' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-300'}`}
                  >
                    Spot + BB21
                  </button>
                </div>
              </div>
              {equitySvg && (
                <svg viewBox={`0 0 ${equitySvg.W} ${equitySvg.H}`} className="w-full h-56 overflow-visible">
                  {equitySvg.bands.map((b, i) => (
                    <rect
                      key={i}
                      x={b.x1}
                      y={equitySvg.padT}
                      width={Math.max(1, b.x2 - b.x1)}
                      height={equitySvg.ih}
                      fill={b.regime === 'SELL_PE' ? 'rgba(16,185,129,0.08)' : 'rgba(244,63,94,0.08)'}
                    />
                  ))}
                  {equitySvg.ticks.map((t, i) => (
                    <g key={i}>
                      <line x1={equitySvg.padL} x2={equitySvg.W - equitySvg.padR} y1={t.y} y2={t.y} stroke="currentColor" className="text-slate-200 dark:text-[#23314c]" strokeDasharray="2 3" />
                      <text x={equitySvg.padL - 6} y={t.y + 3} textAnchor="end" className="fill-slate-400 text-[9px] font-mono-num">
                        {t.label}
                      </text>
                    </g>
                  ))}
                  {equitySvg.zeroY !== null && (
                    <line x1={equitySvg.padL} x2={equitySvg.W - equitySvg.padR} y1={equitySvg.zeroY} y2={equitySvg.zeroY} stroke="#64748b" strokeWidth="1" />
                  )}
                  <path d={equitySvg.mainPath} fill="none" stroke="#f59e0b" strokeWidth="2" />
                  {equitySvg.bbPath && (
                    <path d={equitySvg.bbPath} fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="4 2" />
                  )}
                  {equitySvg.markers.map((m, i) => (
                    <circle
                      key={i}
                      cx={m.x}
                      cy={m.y}
                      r={2.8}
                      fill={m.p.event?.includes('PE') ? '#10b981' : m.p.event === 'BLACKOUT' ? '#94a3b8' : '#f43f5e'}
                    />
                  ))}
                  <text x={equitySvg.padL} y={equitySvg.H - 6} className="fill-slate-400 text-[9px] font-mono-num">{equitySvg.firstDate}</text>
                  <text x={equitySvg.W - equitySvg.padR} y={equitySvg.H - 6} textAnchor="end" className="fill-slate-400 text-[9px] font-mono-num">{equitySvg.lastDate}</text>
                </svg>
              )}
              <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/30 inline-block" /> SELL PE (Close &gt; BB21)</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500/30 inline-block" /> SELL CE (Close &lt; BB21)</span>
                {chartView === 'spot' && <span className="inline-flex items-center gap-1"><span className="w-3 h-0.5 bg-sky-400 inline-block" /> BB21 Median (bands hidden)</span>}
              </div>
            </section>

            {/* Quarterly / Yearly P&L Bars */}
            <section className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-50">
                  {pnlPeriod === 'quarterly' ? 'Quarterly P&L' : 'Yearly P&L'}
                </div>
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPnlPeriod('quarterly')}
                    className={`rounded px-2 py-1 font-semibold cursor-pointer ${pnlPeriod === 'quarterly' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-300'}`}
                  >
                    Quarterly
                  </button>
                  <button
                    type="button"
                    onClick={() => setPnlPeriod('yearly')}
                    className={`rounded px-2 py-1 font-semibold cursor-pointer ${pnlPeriod === 'yearly' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-300'}`}
                  >
                    Yearly
                  </button>
                </div>
              </div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {pnlBars.length === 0 ? (
                  <div className="text-xs text-slate-500 text-center py-8">No trades in period.</div>
                ) : (
                  (() => {
                    const maxAbs = Math.max(1, ...pnlBars.map((b) => Math.abs(b.pnlRs)));
                    return pnlBars.map((b) => (
                      <div key={b.period} className="grid grid-cols-[58px_1fr_76px] items-center gap-2 text-[11px] font-mono-num">
                        <span className="text-slate-500">{b.period}</span>
                        <div className="h-3 rounded bg-slate-100 dark:bg-[#19253b] overflow-hidden">
                          <div
                            className={`h-full rounded ${b.pnlRs >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
                            style={{ width: `${Math.max(4, (Math.abs(b.pnlRs) / maxAbs) * 100)}%` }}
                          />
                        </div>
                        <span className={`text-right font-semibold ${b.pnlRs >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {fmtINR(b.pnlRs)}
                        </span>
                      </div>
                    ));
                  })()
                )}
              </div>
            </section>
          </div>

          {/* Sortable/Filterable Trade Log Table + CSV Export */}
          <section className="rounded-xl border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-[#23314c]">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-50">
                Trade Log ({filteredTrades.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={regimeFilter}
                  onChange={(e) => setRegimeFilter(e.target.value as 'ALL' | 'SELL_PE' | 'SELL_CE')}
                  className="rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2 py-1 text-[11px] font-semibold"
                >
                  <option value="ALL">All Regimes</option>
                  <option value="SELL_PE">SELL PE Only</option>
                  <option value="SELL_CE">SELL CE Only</option>
                </select>
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Filter date / strike…"
                  className="rounded-lg border border-slate-300 dark:border-[#2e4063] bg-slate-50 dark:bg-[#0f172a] px-2.5 py-1 text-[11px] w-40"
                />
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={!result.trades.length}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] px-3 py-1 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-[11px] font-mono-num border-collapse min-w-[880px]">
                <thead className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c] sticky top-0">
                  <tr>
                    <th className="px-2.5 py-2 text-left cursor-pointer" onClick={() => toggleSort('entryDate')}>
                      <span className="inline-flex items-center gap-1">Entry <ArrowUpDown className="w-3 h-3" /></span>
                    </th>
                    <th className="px-2.5 py-2 text-left cursor-pointer" onClick={() => toggleSort('exitDate')}>
                      <span className="inline-flex items-center gap-1">Exit <ArrowUpDown className="w-3 h-3" /></span>
                    </th>
                    <th className="px-2.5 py-2 text-right cursor-pointer" onClick={() => toggleSort('holdDays')}>
                      Hold <ArrowUpDown className="w-3 h-3 inline" />
                    </th>
                    <th className="px-2.5 py-2 text-left">Side</th>
                    <th className="px-2.5 py-2 text-left">Short LEAPS (Exp / Strike)</th>
                    <th className="px-2.5 py-2 text-left">Hedge (Strike / Exp)</th>
                    <th className="px-2.5 py-2 text-right cursor-pointer" onClick={() => toggleSort('rolloverCount')}>
                      Rolls <ArrowUpDown className="w-3 h-3 inline" />
                    </th>
                    <th className="px-2.5 py-2 text-right cursor-pointer" onClick={() => toggleSort('costsRs')}>
                      Costs ₹ <ArrowUpDown className="w-3 h-3 inline" />
                    </th>
                    <th className="px-2.5 py-2 text-right cursor-pointer" onClick={() => toggleSort('netPnlRs')}>
                      Net P&amp;L ₹ <ArrowUpDown className="w-3 h-3 inline" />
                    </th>
                    <th className="px-2.5 py-2 text-left">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                  {filteredTrades.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-[#19253b]/40">
                      <td className="px-2.5 py-1.5 whitespace-nowrap">{t.entryDate}</td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">{t.exitDate}</td>
                      <td className="px-2.5 py-1.5 text-right">{t.holdDays}d</td>
                      <td className={`px-2.5 py-1.5 font-bold whitespace-nowrap ${t.regime === 'SELL_PE' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {t.regime === 'SELL_PE' ? 'SELL PE' : 'SELL CE'}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {t.shortStrike} {t.optionType} ({t.shortExpiry}) · {t.shortEntryPrem}→{t.shortExitPrem}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {t.hedgeStrike} {t.optionType} ({t.hedgeInitialExpiry.slice(5)}→{t.hedgeFinalExpiry.slice(5)})
                      </td>
                      <td className="px-2.5 py-1.5 text-right">{t.rolloverCount}</td>
                      <td className="px-2.5 py-1.5 text-right text-slate-500">{fmtINR(t.costsRs)}</td>
                      <td className={`px-2.5 py-1.5 text-right font-bold whitespace-nowrap ${t.netPnlRs >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {fmtINR(t.netPnlRs)}
                      </td>
                      <td className="px-2.5 py-1.5 font-sans text-[10px] whitespace-nowrap">
                        <span className={t.dataSource === 'Real Vault' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                          {t.dataSource}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
