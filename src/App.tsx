import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Bot,
  Briefcase,
  Calculator,
  CandlestickChart,
  Coins,
  Database,
  Filter,
  Globe,
  HelpCircle,
  Layers,
  LayoutDashboard,
  LineChart,
  Menu,
  Moon,
  Radar,
  RefreshCw,
  Search,
  Server,
  Shield,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import { FeedMode, LiveFeedModal } from './components/LiveFeedModal';
import { GoldenGooseView } from './components/GoldenGooseView';
import { PaperTraderView } from './components/PaperTraderView';
import { MarketRulesView } from './components/MarketRulesView';
import { PositionSizeModal } from './components/PositionSizeModal';
import {
  fetchAndApplyMarketRules,
  getMarketRulesState,
  subscribeMarketRules,
  type MarketRulesRuntimeState,
} from './lib/marketRulesClient';
import {
  getAuthStatus,
  probeAuthStatus,
  submitAccessPasscode,
  subscribeAuthStatus,
  type AuthClientStatus,
} from './lib/authClient';
import { DataQualityBadge, deriveDataQualityLevel } from './components/DataQualityBadge';
import { FnoHubView } from './components/fno/FnoHubView';
import { PositionRail } from './components/fno/PositionRail';
import { ServiceStatusLeds } from './components/ServiceStatusLeds';
import { PaperProvider, usePaper } from './context/PaperContext';
import { useAlgoScheduler } from './hooks/useAlgoScheduler';
import type { TDSearchResult } from './types/tradedesk';

function AlgoSchedulerMount() {
  const paper = usePaper();
  const sched = useAlgoScheduler({
    account: paper.account,
    rulesLoaded: paper.rulesLoaded,
    equity: paper.metrics.equity,
    soundSettings: paper.soundSettings,
    updateLiveOptionPrice: paper.updateLiveOptionPrice,
    placeOrder: paper.placeOrder,
    closePosition: paper.closePosition,
    addCycleLog: paper.addCycleLog,
    addLog: paper.addLog,
    recordCycleTiming: paper.recordCycleTiming,
  });

  useEffect(() => {
    paper.registerAlgoRunner(() => sched.runCycleNow({ isAuto: false }));
    return () => paper.registerAlgoRunner(null);
  }, [paper.registerAlgoRunner, sched.runCycleNow]);

  useEffect(() => {
    paper.setAlgoSchedulerState({
      running: sched.running,
      countdownSec: sched.countdownSec,
      lastStatusText: sched.lastStatusText,
    });
  }, [sched.running, sched.countdownSec, sched.lastStatusText, paper.setAlgoSchedulerState]);

  return null;
}

interface TickerItem {
  id: string;
  label: string;
  price: number;
  chg: number;
  pct: number;
  live: boolean;
}

export interface GiftNiftyData {
  ok: true;
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  source: string;
  updatedAt: string;
}

const TICKER_DEFS = [
  { id: 'NIFTY50', label: 'NIFTY 50' },
  { id: 'NIFTYBANK', label: 'BANK NIFTY' },
  { id: 'SENSEX', label: 'SENSEX' },
  { id: 'INDIAVIX', label: 'INDIA VIX' },
  { id: 'NIFTYIT', label: 'NIFTY IT' },
  { id: 'USDINR', label: 'USD/INR' },
  { id: 'GOLD', label: 'GOLD' },
  { id: 'UST10Y', label: 'US 10Y' },
  { id: 'SP500', label: 'S&P 500' },
  { id: 'BRENT', label: 'BRENT' },
];

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    title: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'markets', label: 'Markets', icon: Globe },
      { id: 'charts', label: 'Charts', icon: CandlestickChart },
      { id: 'commodities', label: 'Commodities', icon: Coins },
    ],
  },
  {
    title: 'Analysis',
    items: [
      { id: 'fnodesk', label: 'F&O / MCX Desk', icon: Layers },
      { id: 'patterns', label: 'Patterns', icon: Radar },
      { id: 'screener', label: 'Screener', icon: Filter },
      { id: 'signals', label: 'Signals', icon: Activity },
      { id: 'derivatives', label: 'F&O Engine', icon: Layers },
      { id: 'fundamentals', label: 'Fundamentals', icon: BookOpen },
    ],
  },
  {
    title: 'Execution',
    items: [
      { id: 'paper', label: 'Algo Paper Trader', icon: Bot },
      { id: 'goldengoose', label: 'Golden Goose', icon: Shield },
      { id: 'backtest', label: 'Backtest', icon: LineChart },
      { id: 'portfolio', label: 'Portfolio', icon: Briefcase },
      { id: 'alerts', label: 'Alerts', icon: Bell },
    ],
  },
  {
    title: 'Workspace',
    items: [
      { id: 'research', label: 'Research', icon: TrendingUp },
      { id: 'data', label: 'Data & Reports', icon: Database },
      { id: 'rules', label: 'Market Rules', icon: Calculator },
      { id: 'help', label: 'Help', icon: HelpCircle },
    ],
  },
];

const STORAGE_FEED_MODE = 'td_live_feed_mode';
const STORAGE_FT_URL = 'td_flattrade_feed_url';

async function loadTradeDeskDataset(): Promise<unknown> {
  const resp = await fetch('/api/td-data', { cache: 'default' });
  if (!resp.ok) {
    throw new Error(`Failed to load market data (HTTP ${resp.status})`);
  }
  const contentType = resp.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return resp.json();
  }
  const rawBuf = new Uint8Array(await resp.arrayBuffer());
  // If server returned gzip bytes without Content-Encoding: gzip, decompress in browser
  if (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b) {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([rawBuf]).stream().pipeThrough(ds);
      const text = await new Response(stream).text();
      return JSON.parse(text);
    }
    if (window.fflate?.gunzipSync) {
      const text = new TextDecoder().decode(window.fflate.gunzipSync(rawBuf));
      return JSON.parse(text);
    }
  }
  return JSON.parse(new TextDecoder().decode(rawBuf));
}

export default function App() {
  const viewRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLElement | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  const [ready, setReady] = useState(false);
  const [loadMsg, setLoadMsg] = useState('Loading 561 Indian & global instruments...');
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activePage, setActivePage] = useState('dashboard');
  const [activeArg, setActiveArg] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<TDSearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchActiveIdx, setSearchActiveIdx] = useState(-1);

  const [istTime, setIstTime] = useState('');
  const [tickers, setTickers] = useState<TickerItem[]>([]);
  const [giftNifty, setGiftNifty] = useState<GiftNiftyData | null>(null);

  const [feedModalOpen, setFeedModalOpen] = useState(false);
  const [posModalOpen, setPosModalOpen] = useState(false);

  const [feedMode, setFeedMode] = useState<FeedMode>(() => {
    const saved = localStorage.getItem(STORAGE_FEED_MODE);
    return saved === 'flattrade' || saved === 'groww' || saved === 'sample' || saved === 'eod' ? saved : 'yahoo';
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('td_theme');
    return saved !== 'light';
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('td_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);
  const [flattradeUrl, setFlattradeUrl] = useState<string>(() => localStorage.getItem(STORAGE_FT_URL) || '');
  const [activeSource, setActiveSource] = useState('EOD Dataset');
  const [asofDate, setAsofDate] = useState('–');
  const [liveCount, setLiveCount] = useState(0);
  const [totalSymbols, setTotalSymbols] = useState(561);
  const [lastUpdateAt, setLastUpdateAt] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [quoteTickVersion, setQuoteTickVersion] = useState(0);
  const [rulesRuntime, setRulesRuntime] = useState<MarketRulesRuntimeState>(() => getMarketRulesState());
  const [authState, setAuthState] = useState<AuthClientStatus>(() => getAuthStatus());
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeSubmitting, setPasscodeSubmitting] = useState(false);

  const syncTickersFromEngine = useCallback(() => {
    const TD = window.TD;
    if (!TD?.data?.S) return;
    const next: TickerItem[] = [];
    for (const def of TICKER_DEFS) {
      const q = TD.data.quote(def.id);
      if (q) {
        next.push({
          id: def.id,
          label: def.label,
          price: q.c,
          chg: q.chg,
          pct: q.pct,
          live: Boolean(q.live),
        });
      }
    }
    setTickers(next);
    setQuoteTickVersion((v) => v + 1);
  }, []);

  const fetchLiveUpdates = useCallback(
    async (
      modeOverride?: FeedMode,
      urlOverride?: string,
      opts?: { reroute?: boolean; force?: boolean; notify?: boolean }
    ) => {
      const TD = window.TD;
      if (!TD?.data?.S) return;
      const mode = modeOverride ?? feedMode;
      const reroute = opts?.reroute ?? true;
      const force = opts?.force ?? false;
      const notify = opts?.notify ?? false;

      if (mode === 'eod' || mode === 'sample') {
        TD.data.clearLiveQuotes();
        setLiveCount(0);
        setAsofDate(TD.data.asof());
        setActiveSource(mode === 'sample' ? 'Sample Sim' : `EOD · ${TD.data.asof()}`);
        setLastUpdateAt(null);
        setFeedError(null);
        syncTickersFromEngine();
        if (reroute) TD.app.route();
        return;
      }

      setRefreshing(true);
      try {
        if (mode === 'flattrade') {
          const resp = await fetch('/api/live/flattrade', { cache: 'no-store' });
          const data = await resp.json();
          if (!resp.ok) {
            throw new Error(data.error || `Flattrade feed returned HTTP ${resp.status}`);
          }
          const applied = TD.data.applyLiveQuotes(data.ticks, data.source, data.updated_at);
          setLiveCount(applied);
          setAsofDate(TD.data.asof());
          setActiveSource(data.source || 'Flattrade Oracle');
          setLastUpdateAt(data.updated_at || new Date().toISOString());
          setFeedError(null);
          syncTickersFromEngine();
          TD.app.checkAlerts(true);
          if (applied > 0) {
            if (force) TD.app.route();
            else if (reroute) TD.app.softRefresh();
            if (notify) TD.util.toast(`Updated ${applied} live quotes (${data.source})`, 'green');
          }
          return;
        }

        if (mode === 'groww') {
          const resp = await fetch('/api/live/groww', { cache: 'no-store' });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || 'Groww alternate feed unavailable');
          if (data.count > 0) {
            const applied = TD.data.applyLiveQuotes(data.ticks, data.source, data.updated_at);
            setLiveCount(applied);
            setAsofDate(TD.data.asof());
            setActiveSource(data.source || 'Groww / Yahoo Alternate');
            setLastUpdateAt(data.updated_at || new Date().toISOString());
            setFeedError(null);
            syncTickersFromEngine();
            if (notify) TD.util.toast(`Updated ${applied} quotes (${data.source})`, 'green');
            return;
          }
        }

        // Default: Yahoo Finance live quote bridge covering ALL 561 symbols (full NIFTY 500 + indices/FX/commodities)
        const qs = `scope=all${force ? '&force=1' : ''}`;
        const resp = await fetch(`/api/live/quotes?${qs}`, { cache: 'no-store' });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || `Live quotes returned HTTP ${resp.status}`);
        }
        const total = Number(data.totalSymbols) || Number(data.requested) || 561;
        setTotalSymbols(total);
        if (data.count > 0) {
          TD.data.applyLiveQuotes(data.ticks, data.source, data.updated_at, data.asof);
          const mergedCount = Math.min(total, Number(data.count) || TD.data.liveMeta?.count || 0);
          setLiveCount(mergedCount);
          setAsofDate(TD.data.asof());
          setActiveSource('Yahoo Live');
          setLastUpdateAt(data.updated_at || new Date().toISOString());
          setFeedError(
            data.failedCount > 0 && mergedCount < Math.floor(total * 0.5) && !data.sweeping
              ? `Partial live update (${mergedCount}/${total} symbols). Showing EOD for missing symbols.`
              : null
          );
          syncTickersFromEngine();
          TD.app.checkAlerts(true);
          if (mergedCount > 0) {
            if (force) TD.app.route();
            else if (reroute) TD.app.softRefresh();
            if (notify) {
              TD.util.toast(
                `Updated ${mergedCount}/${total} live quotes (as of ${TD.data.asof()})`,
                'green'
              );
            }
          }
          // If server is still finishing a background sweep, follow up once shortly
          if (data.sweeping && mergedCount < Math.floor(total * 0.95) && !force) {
            setTimeout(() => {
              fetchLiveUpdates('yahoo', undefined, { reroute: true, force: false, notify: false }).catch(() => {});
            }, 4000);
          }
        } else {
          setFeedError('Live quote service returned no quotes. Showing embedded EOD data.');
          setActiveSource(`EOD · ${TD.data.asof()}`);
          syncTickersFromEngine();
          if (notify) TD.util.toast('Live quotes unavailable — showing EOD data', 'red');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to refresh live feed';
        setFeedError(msg);
        if (notify) TD.util.toast(`Live update failed: ${msg}`, 'red');
        if (mode === 'flattrade') {
          throw err;
        }
      } finally {
        setRefreshing(false);
      }
    },
    [feedMode, flattradeUrl, syncTickersFromEngine]
  );

  // Fast initial priority ticker pull so header & indices update immediately while full universe warms
  const fetchPriorityTickers = useCallback(async () => {
    const TD = window.TD;
    if (!TD?.data?.S) return;
    try {
      const watch = TD.app?.state?.watch || [];
      const holdings = (TD.app?.state?.holdings || [])
        .map((h) => (h.id || h.symbol || '').toUpperCase())
        .filter(Boolean);
      const syms = Array.from(new Set([...TICKER_DEFS.map((d) => d.id), ...watch, ...holdings]));
      const resp = await fetch(`/api/live/quotes?symbols=${encodeURIComponent(syms.join(','))}`, {
        cache: 'no-store',
      });
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.count > 0) {
        TD.data.applyLiveQuotes(data.ticks, data.source, data.updated_at, data.asof);
        setLiveCount(TD.data.liveMeta?.count || data.count);
        setAsofDate(TD.data.asof());
        setActiveSource('Yahoo Live');
        setLastUpdateAt(data.updated_at || new Date().toISOString());
        syncTickersFromEngine();
      }
    } catch {
      // Full-universe fetch handles error reporting
    }
  }, [syncTickersFromEngine]);

  // Boot TradeDesk Engine + load real 561-symbol dataset
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        if (!window.TD?.app?.bootInto) {
          throw new Error('TradeDesk calculation engine failed to load.');
        }
        setLoadMsg('Downloading compressed market dataset...');
        const dataObj = await loadTradeDeskDataset();
        if (cancelled) return;

        setLoadMsg('Initializing pattern recognition & backtest engines...');
        await new Promise((r) => setTimeout(r, 20));
        if (cancelled || !viewRef.current) return;

        window.TD.app.bootInto({
          viewEl: viewRef.current,
          scrollEl: scrollRef.current,
          data: dataObj,
          onRoute: (page, arg) => {
            setActivePage(page);
            setActiveArg(arg);
          },
          onStatus: (info) => {
            setAsofDate(info.asof);
          },
        });

        setAsofDate(window.TD.data.asof());
        setActiveSource(`EOD · ${window.TD.data.asof()}`);
        syncTickersFromEngine();
        setReady(true);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Initialization failed');
        }
      }
    };

    boot();
    return () => {
      cancelled = true;
    };
  }, [syncTickersFromEngine]);

  // Live IST clock
  useEffect(() => {
    const updateClock = () => {
      setIstTime(
        new Date().toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }) + ' IST'
      );
    };
    updateClock();
    const t = setInterval(updateClock, 1000);
    return () => clearInterval(t);
  }, []);

  // Load dated market rules once on startup and react to state changes
  useEffect(() => {
    const unsub = subscribeMarketRules(setRulesRuntime);
    fetchAndApplyMarketRules().catch(() => {});
    return unsub;
  }, []);

  // Check whether server requires APP_ACCESS_TOKEN for sessions
  useEffect(() => {
    const unsub = subscribeAuthStatus(setAuthState);
    probeAuthStatus().catch(() => {});
    return unsub;
  }, []);

  // Poll live GIFT NIFTY quote every 30s when tab is visible
  useEffect(() => {
    let cancelled = false;
    const loadGift = async () => {
      if (document.hidden) return;
      try {
        const resp = await fetch('/api/gift-nifty', { cache: 'no-store' });
        if (!resp.ok) return;
        const d = await resp.json();
        if (!cancelled && d?.ok && Number.isFinite(Number(d.ltp)) && Number(d.ltp) > 0) {
          setGiftNifty(d as GiftNiftyData);
        }
      } catch {
        // Keep previous live quote or leave null; never invent a price
      }
    };
    loadGift();
    const id = setInterval(loadGift, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  // Poll live feeds once engine is ready
  useEffect(() => {
    if (!ready || feedMode === 'eod') return;
    if (feedMode === 'yahoo') {
      fetchPriorityTickers()
        .finally(() => fetchLiveUpdates('yahoo', undefined, { reroute: true, force: false, notify: false }).catch(() => {}));
    } else {
      fetchLiveUpdates(feedMode, flattradeUrl, { reroute: true, force: false, notify: false }).catch(() => {});
    }
    const intervalMs = feedMode === 'flattrade' ? 10_000 : 60_000;
    const timer = setInterval(() => {
      if (document.hidden) return;
      fetchLiveUpdates(feedMode, flattradeUrl, { reroute: true, force: false, notify: false }).catch(() => {});
    }, intervalMs);
    return () => clearInterval(timer);
  }, [ready, feedMode, flattradeUrl, fetchLiveUpdates, fetchPriorityTickers]);

  // Close search dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  const getPopularSymbols = useCallback((): TDSearchResult[] => {
    const map = window.TD?.data?.S?.s;
    if (!map) return [];
    return ['NIFTY50', 'NIFTYBANK', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'GOLD', 'WTI', 'USDINR']
      .filter((id) => map[id])
      .map((id) => ({ id, s: map[id], score: 0 }));
  }, []);

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setSearchActiveIdx(-1);
    if (!window.TD?.data?.S) {
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }
    if (!value.trim()) {
      const pop = getPopularSymbols();
      setSearchResults(pop);
      setSearchOpen(pop.length > 0);
      return;
    }
    const found = window.TD.data.search(value, 10);
    setSearchResults(found);
    setSearchOpen(found.length > 0);
  };

  const handleSelectSymbol = (id: string) => {
    setSearchQuery('');
    setSearchResults([]);
    setSearchOpen(false);
    setSearchActiveIdx(-1);
    window.TD?.app?.go('charts', id);
  };

  const handleNav = (pageId: string) => {
    setMobileMenuOpen(false);
    if (pageId === 'fnodesk' || pageId === 'rules' || pageId === 'goldengoose') {
      setActivePage(pageId);
      setActiveArg(null);
      return;
    }
    window.TD?.app?.go(pageId);
  };

  const handleSwitchFeedMode = async (mode: FeedMode, customUrl?: string, adminToken?: string) => {
    if (mode === 'flattrade' && customUrl) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (adminToken?.trim()) headers['X-Admin-Token'] = adminToken.trim();
      const cfgResp = await fetch('/api/live/flattrade/config', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: customUrl }),
      });
      const cfg = await cfgResp.json();
      if (!cfgResp.ok) {
        throw new Error(cfg.error || 'Invalid feed URL or unauthorized admin token');
      }
      await fetchLiveUpdates('flattrade', undefined, { reroute: true, force: true, notify: true });
      setFlattradeUrl(customUrl);
      localStorage.setItem(STORAGE_FT_URL, customUrl);
      setFeedMode('flattrade');
      localStorage.setItem(STORAGE_FEED_MODE, 'flattrade');
      return;
    }

    setFeedMode(mode);
    localStorage.setItem(STORAGE_FEED_MODE, mode);
    await fetchLiveUpdates(mode, undefined, { reroute: true, force: true, notify: true });
  };

  const pageTitle = useMemo(() => {
    if (activePage === 'goldengoose') return 'Golden Goose';
    return window.TD?.app?.titles?.[activePage] || activePage.charAt(0).toUpperCase() + activePage.slice(1);
  }, [activePage, ready]);

  const lastUpdateFormatted = useMemo(() => {
    if (!lastUpdateAt) return `As of ${asofDate}`;
    try {
      return (
        new Date(lastUpdateAt).toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }) + ' IST'
      );
    } catch {
      return lastUpdateAt;
    }
  }, [lastUpdateAt, asofDate]);

  const defaultPosSymbol = useMemo(() => {
    if ((activePage === 'charts' || activePage === 'paper') && activeArg) return activeArg;
    return 'RELIANCE';
  }, [activePage, activeArg]);

  const mobileQuickTabs = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'fnodesk', label: 'F&O', icon: Layers },
    { id: 'charts', label: 'Charts', icon: CandlestickChart },
    { id: 'paper', label: 'Paper', icon: Bot },
    { id: 'commodities', label: 'Cmdty', icon: Coins },
  ];

  const isLive = liveCount > 0 && feedMode !== 'eod' && feedMode !== 'sample';

  return (
    <PaperProvider quoteTickVersion={quoteTickVersion}>
    <AlgoSchedulerMount />
    <div className="h-screen flex flex-col bg-slate-100 dark:bg-[#0a0e17] text-slate-900 dark:text-slate-100 overflow-hidden selection:bg-amber-500/30">
      {/* Top Bar */}
      <header className="shrink-0 z-40 bg-white dark:bg-[#0d1320] border-b border-slate-200 dark:border-[#23314c]">
        <div className="flex items-center justify-between gap-3 px-3 sm:px-4 h-12">
          {/* Zone 1: Brand */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded-md text-slate-300 hover:bg-slate-800/80 transition"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="hidden lg:flex p-1.5 rounded-md text-slate-300 hover:bg-slate-800/80 transition"
              aria-label="Toggle sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              className="flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="w-6 h-6 rounded-md bg-gradient-to-br from-amber-400 to-amber-600 grid place-items-center text-[11px] font-black text-slate-950">
                TD
              </span>
              <span className="text-[15px] font-extrabold tracking-tight text-slate-900 dark:text-slate-50">TradeDesk</span>
            </button>
          </div>

          {/* Zone 2: Global Symbol Search (561 instruments) */}
          <div ref={searchWrapRef} className="relative flex-1 max-w-md min-w-0 hidden sm:block">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              onFocus={() => {
                if (!searchQuery.trim()) {
                  const pop = getPopularSymbols();
                  setSearchResults(pop);
                  setSearchOpen(pop.length > 0);
                } else if (searchResults.length > 0) {
                  setSearchOpen(true);
                }
              }}
              onKeyDown={(e) => {
                if (!searchResults.length) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSearchOpen(true);
                  setSearchActiveIdx((i) => (i + 1) % searchResults.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSearchOpen(true);
                  setSearchActiveIdx((i) => (i <= 0 ? searchResults.length - 1 : i - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const pick = searchResults[searchActiveIdx >= 0 ? searchActiveIdx : 0];
                  if (pick) handleSelectSymbol(pick.id);
                } else if (e.key === 'Escape') {
                  setSearchOpen(false);
                }
              }}
              placeholder="Search symbol or name (e.g. Reliance, Nifty, Gold)…"
              aria-label="Search symbol"
              className="w-full h-8 pl-8 pr-3 rounded-lg bg-[#0f1623] border border-[#23314c] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
            {searchOpen && (
              <div className="absolute top-full left-0 right-0 mt-1.5 bg-[#131c2e] border border-[#334567] rounded-lg shadow-2xl max-h-72 overflow-y-auto z-50 divide-y divide-[#1e2c45]">
                {!searchQuery.trim() && (
                  <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-slate-500 bg-[#0f1623]">
                    Popular instruments — type name or ticker
                  </div>
                )}
                {searchResults.map((it, idx) => {
                  const q = window.TD?.data?.quote?.(it.id);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      onMouseEnter={() => setSearchActiveIdx(idx)}
                      onClick={() => handleSelectSymbol(it.id)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-left transition cursor-pointer ${
                        idx === searchActiveIdx ? 'bg-[#1c2a46]' : 'hover:bg-[#1a263e]'
                      }`}
                    >
                      <span className="truncate">
                        <span className="font-bold text-xs text-slate-50 font-mono-num">{it.id}</span>
                        <span className="text-xs text-slate-400 ml-2">{it.s.n}</span>
                      </span>
                      <span className="font-mono-num text-[11px] shrink-0 flex items-center gap-2">
                        <span className="text-[10px] font-sans text-slate-500 hidden sm:inline truncate max-w-[96px]">
                          {it.s.k === 'eq' ? it.s.i || 'Equity' : it.s.k === 'cmdty' ? 'Commodity' : 'Market'}
                        </span>
                        {q && <span className="text-slate-200">{q.c.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>}
                        {q && (
                          <span className={q.chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {q.chg >= 0 ? '+' : ''}
                            {q.pct.toFixed(2)}%
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Zone 3: Actions & Live Status */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPosModalOpen(true)}
              disabled={!ready}
              title="Position Size Calculator"
              className="hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#131c2e] hover:bg-[#1c2840] border border-[#23314c] text-xs font-medium text-slate-200 disabled:opacity-45 whitespace-nowrap shrink-0 transition"
            >
              <Calculator className="w-3.5 h-3.5 text-amber-400" />
              <span>Size Calc</span>
            </button>

            <button
              type="button"
              onClick={() => fetchLiveUpdates(undefined, undefined, { reroute: true, force: true, notify: true }).catch(() => {})}
              disabled={!ready || refreshing || feedMode === 'eod'}
              title="Refresh Live Quotes"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#131c2e] hover:bg-[#1c2840] border border-[#23314c] text-slate-300 disabled:opacity-40 transition shrink-0"
              aria-label="Refresh live quotes"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-amber-400' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label="Toggle light or dark theme"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-100 dark:bg-[#131c2e] hover:bg-slate-200 dark:hover:bg-[#1c2840] border border-slate-200 dark:border-[#23314c] text-slate-700 dark:text-slate-300 transition shrink-0 cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
            </button>

            <ServiceStatusLeds />

            <button
              type="button"
              onClick={() => setFeedModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-100 dark:bg-[#131c2e] hover:bg-slate-200 dark:hover:bg-[#1c2840] border border-slate-200 dark:border-[#23314c] text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0 transition cursor-pointer"
            >
              <Server className={`w-3.5 h-3.5 shrink-0 ${isLive ? 'text-emerald-500 dark:text-emerald-400' : 'text-amber-500 dark:text-amber-400'}`} />
              <span className="font-mono-num">
                {isLive ? activeSource : feedMode === 'sample' ? 'Sample Sim' : `EOD · ${asofDate}`}
              </span>
            </button>

            <span className="hidden xl:inline font-mono-num text-[11px] text-slate-500 dark:text-slate-400 pl-1 whitespace-nowrap">
              {istTime}
            </span>
          </div>
        </div>

        {/* Live Market Ticker Strip */}
        <div className="flex items-center overflow-x-auto no-scrollbar gap-5 px-3 sm:px-4 h-8 bg-[#090d15] border-t border-[#1b273e]">
          {giftNifty && (
            <button
              type="button"
              onClick={() => handleNav('fnodesk')}
              title={`GIFT NIFTY · ${giftNifty.source}${giftNifty.open !== null ? ` · O ${giftNifty.open}` : ''}${giftNifty.high !== null ? ` H ${giftNifty.high}` : ''}${giftNifty.low !== null ? ` L ${giftNifty.low}` : ''}${giftNifty.prevClose !== null ? ` Prev ${giftNifty.prevClose}` : ''}`}
              className="flex items-center gap-2 shrink-0 text-[11px] font-mono-num hover:opacity-80 transition cursor-pointer pr-3 border-r border-[#23314c]"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              <span className="text-amber-300 font-semibold">GIFT NIFTY</span>
              <span className="text-slate-100 font-medium">
                {giftNifty.ltp.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
              </span>
              {giftNifty.changePct !== null && (
                <span className={giftNifty.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {giftNifty.changePct >= 0 ? '+' : ''}
                  {giftNifty.changePct.toFixed(2)}%
                </span>
              )}
            </button>
          )}
          {tickers.length === 0 && !giftNifty ? (
            <span className="text-[11px] text-slate-500 font-mono-num">Loading market ticker...</span>
          ) : (
            tickers.map((t) => {
              const up = t.chg >= 0;
              const digits = t.id === 'USDINR' || t.id === 'UST10Y' || t.id === 'INDIAVIX' ? 2 : t.price >= 1000 ? 1 : 2;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectSymbol(t.id)}
                  className="flex items-center gap-2 shrink-0 text-[11px] font-mono-num hover:opacity-80 transition cursor-pointer"
                >
                  <span className="text-slate-400 font-semibold">{t.label}</span>
                  <span className="text-slate-100 font-medium">
                    {t.price.toLocaleString('en-IN', {
                      minimumFractionDigits: digits,
                      maximumFractionDigits: digits,
                    })}
                  </span>
                  <span className={up ? 'text-emerald-400' : 'text-rose-400'}>
                    {up ? '+' : ''}
                    {t.pct.toFixed(2)}%
                  </span>
                </button>
              );
            })
          )}
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden lg:flex flex-col shrink-0 bg-white dark:bg-[#0d1320] border-r border-slate-200 dark:border-[#23314c] overflow-y-auto transition-[width] duration-200 ${
            sidebarOpen ? 'w-52' : 'w-14'
          }`}
        >
          <nav className="flex-1 p-2 space-y-4" aria-label="TradeDesk modules">
            {NAV_GROUPS.map((group) => (
              <div key={group.title} className="space-y-0.5">
                {sidebarOpen && (
                  <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-500">
                    {group.title}
                  </div>
                )}
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      onClick={() => handleNav(item.id)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] transition whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/50 font-medium'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {sidebarOpen && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {sidebarOpen && (
            <div className="p-3 m-2 rounded-lg bg-[#0f1623] border border-[#23314c] text-[11px] text-slate-400 space-y-1">
              <div className="text-slate-200 font-semibold">Live Data Feeds</div>
              <p className="leading-snug">
                Yahoo Finance bridge active. Oracle Cloud (<span className="font-mono-num text-slate-300">140.245.0.246</span>) ready.
              </p>
              <button
                type="button"
                onClick={() => setFeedModalOpen(true)}
                className="text-amber-400 hover:text-amber-300 font-medium pt-0.5 cursor-pointer"
              >
                Configure feed
              </button>
            </div>
          )}
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-64 max-w-[82vw] bg-[#0d1320] border-r border-[#23314c] p-3 flex flex-col overflow-y-auto">
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-[#23314c]">
                <span className="font-bold text-slate-50">TradeDesk</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-100"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="mb-3">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchResults.length > 0) {
                      handleSelectSymbol(searchResults[0].id);
                      setMobileMenuOpen(false);
                    }
                  }}
                  placeholder="Search 561 symbols..."
                  className="w-full h-9 px-3 rounded-lg bg-[#0f1623] border border-[#23314c] text-xs text-slate-100"
                />
                {searchOpen && searchResults.length > 0 && (
                  <div className="mt-1 bg-[#131c2e] border border-[#23314c] rounded-lg max-h-48 overflow-y-auto divide-y divide-[#1e2c45]">
                    {searchResults.slice(0, 6).map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          handleSelectSymbol(it.id);
                          setMobileMenuOpen(false);
                        }}
                        className="w-full px-3 py-2 text-left text-xs hover:bg-[#1a263e]"
                      >
                        <span className="font-bold font-mono-num text-slate-50">{it.id}</span>
                        <span className="text-slate-400 ml-2">{it.s.n}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <nav className="space-y-4 flex-1">
                {NAV_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-0.5">
                    <div className="px-2 pb-1 text-[11px] font-medium text-slate-500">{group.title}</div>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNav(item.id)}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] ${
                            isActive
                              ? 'bg-amber-500/15 text-amber-300 font-semibold'
                              : 'text-slate-300 hover:bg-slate-800/60'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </nav>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setPosModalOpen(true);
                }}
                className="mt-3 flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#19253b] border border-[#23314c] text-xs font-semibold text-slate-100"
              >
                <Calculator className="w-4 h-4 text-amber-400" />
                Position Size Calculator
              </button>
            </div>
          </div>
        )}

        {/* Active Analytical View Viewport */}
        <main
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-3 sm:px-5 lg:px-6 py-4 pb-20 lg:pb-8 min-w-0"
        >
          {/* Subtle Contextual Breadcrumb */}
          {ready && (
            <div className="max-w-[1540px] mx-auto flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-[#1c2840] text-xs text-slate-400">
              <div className="flex items-center gap-1.5">
                <span>TradeDesk</span>
                <span aria-hidden="true">/</span>
                <span className="text-slate-900 dark:text-slate-100 font-semibold">{pageTitle}</span>
                {activeArg && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span className="font-mono-num text-amber-600 dark:text-amber-400 font-semibold">{activeArg}</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 font-mono-num text-[11px] flex-wrap">
                {activePage !== 'paper' && activePage !== 'fnodesk' && (
                  <span className="inline-flex items-center gap-1 font-sans mr-1">
                    <button
                      type="button"
                      onClick={() => window.TD?.ui?.setAllSections(false)}
                      title="Expand all collapsible sections on this page"
                      className="px-2 py-0.5 rounded bg-[#131c2e] hover:bg-[#1c2840] border border-[#23314c] text-[10px] text-slate-300 transition cursor-pointer"
                    >
                      Expand all
                    </button>
                    <button
                      type="button"
                      onClick={() => window.TD?.ui?.setAllSections(true)}
                      title="Collapse all collapsible sections to maximize chart & table space"
                      className="px-2 py-0.5 rounded bg-[#131c2e] hover:bg-[#1c2840] border border-[#23314c] text-[10px] text-slate-300 transition cursor-pointer"
                    >
                      Collapse all
                    </button>
                  </span>
                )}
                <DataQualityBadge
                  source={isLive ? activeSource : `EOD ${asofDate}`}
                  timestamp={lastUpdateAt}
                  level={deriveDataQualityLevel(feedMode, lastUpdateAt, true)}
                />
                <span>{isLive ? `${activeSource} (${liveCount}/${totalSymbols} live)` : `EOD ${asofDate}`}</span>
                <span aria-hidden="true">·</span>
                <span>{lastUpdateFormatted}</span>
              </div>
            </div>
          )}

          {/* Non-blocking Live Feed Error Strip */}
          {ready && feedError && (
            <div className="max-w-[1540px] mx-auto mb-3 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200">
              <span>{feedError}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fetchLiveUpdates(undefined, undefined, { reroute: true, force: true, notify: true }).catch(() => {})}
                  className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium transition"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setFeedModalOpen(true)}
                  className="px-2.5 py-1 rounded bg-[#19253b] hover:bg-[#22324f] text-slate-200 font-medium transition"
                >
                  Feed Settings
                </button>
              </div>
            </div>
          )}

          {/* Loading Screen */}
          {!ready && !loadError && (
            <div className="h-[65vh] flex flex-col items-center justify-center text-center px-4">
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 grid place-items-center text-base font-black text-slate-950 mb-4">
                TD
              </div>
              <h1 className="text-lg font-bold text-slate-50">Starting TradeDesk</h1>
              <p className="text-xs text-slate-400 mt-1">{loadMsg}</p>
              <div className="w-60 h-1.5 bg-[#131c2e] border border-[#23314c] rounded-full overflow-hidden mt-4">
                <div className="h-full w-2/5 bg-amber-400 animate-pulse rounded-full" />
              </div>
            </div>
          )}

          {/* Error State */}
          {loadError && (
            <div className="max-w-lg mx-auto mt-16 bg-[#131c2e] border border-rose-500/40 rounded-xl p-6 text-center space-y-3">
              <h2 className="text-base font-bold text-rose-300">Unable to load TradeDesk</h2>
              <p className="text-xs text-slate-300">{loadError}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold"
              >
                Retry
              </button>
            </div>
          )}

          {/* Market Rules Not Loaded Red Banner */}
          {rulesRuntime.status === 'error' && (
            <div className="max-w-[1540px] mx-auto mb-3 rounded-lg border border-rose-500/60 bg-rose-600/15 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-rose-700 dark:text-rose-200">
              <span>Market rules not loaded — paper order entry and F&amp;O quantity calculations are disabled. ({rulesRuntime.error || 'Unable to reach /api/config/rules'})</span>
              <button
                type="button"
                onClick={() => { void fetchAndApplyMarketRules(); }}
                className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* Stale Config Warning Banner (>90 days) */}
          {rulesRuntime.loaded && rulesRuntime.warnings.some((w) => w.type === 'stale_verified') && (
            <div className="max-w-[1540px] mx-auto mb-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-200">
              Config audit warning: {rulesRuntime.warnings.filter((w) => w.type === 'stale_verified').length} rule/calendar value(s) have not been verified in over 90 days. Review on the Market Rules page.
            </div>
          )}

          {/* Optional Access Passcode Prompt (only when APP_ACCESS_TOKEN is set on server) */}
          {authState.requiresAccessToken && !authState.authenticated && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setPasscodeSubmitting(true);
                const r = await submitAccessPasscode(passcodeInput);
                if (r.ok) setPasscodeInput('');
                setPasscodeSubmitting(false);
              }}
              className="max-w-[1540px] mx-auto mb-3 rounded-lg border border-amber-500/60 bg-amber-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-100"
            >
              <span className="font-semibold">
                Access passcode required for AI Advisor, Algo &amp; Paper Bracket Sync
                {authState.error ? ` — ${authState.error}` : ''}
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter access passcode"
                  autoComplete="off"
                  className="px-2.5 py-1 rounded-md border border-amber-500/40 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 outline-none"
                />
                <button
                  type="submit"
                  disabled={passcodeSubmitting || !passcodeInput.trim()}
                  className="px-3 py-1 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-[11px] font-bold cursor-pointer"
                >
                  {passcodeSubmitting ? 'Checking...' : 'Unlock'}
                </button>
              </div>
            </form>
          )}

          {/* React-owned F&O / MCX Desk Hub */}
          {ready && activePage === 'fnodesk' && (
            <FnoHubView
              defaultSymbol={activeArg}
              liveFeedEnabled={feedMode !== 'sample' && feedMode !== 'eod'}
              giftNifty={giftNifty}
              onNavigatePaper={() => handleNav('paper')}
            />
          )}

          {/* React-owned Algo Paper Trader View */}
          {ready && activePage === 'paper' && (
            <PaperTraderView
              defaultSymbol={activeArg}
              quoteTickVersion={quoteTickVersion}
              onOpenChart={(sym) => handleSelectSymbol(sym)}
            />
          )}

          {/* React-owned Golden Goose Historical Strategy Tab */}
          {ready && activePage === 'goldengoose' && <GoldenGooseView />}

          {/* React-owned Market Rules Config View */}
          {ready && activePage === 'rules' && <MarketRulesView />}

          {/* Engine Mount Point (all 15 modules render here cleanly) */}
          <div
            ref={viewRef}
            id="view"
            className={`td-view max-w-[1540px] mx-auto ${ready && activePage !== 'paper' && activePage !== 'fnodesk' && activePage !== 'rules' && activePage !== 'goldengoose' ? 'block' : 'hidden'}`}
          />
        </main>
      </div>

      {/* Persistent Live Position Rail */}
      {ready && <PositionRail onOpenPaper={() => handleNav('paper')} />}

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden shrink-0 z-30 bg-[#0d1320] border-t border-[#23314c] flex items-center justify-around px-1 py-1.5">
        {mobileQuickTabs.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] ${
                isActive ? 'text-amber-400 font-semibold' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] text-slate-400"
        >
          <Menu className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Modals */}
      <div id="modal-root" />

      <LiveFeedModal
        open={feedModalOpen}
        onClose={() => setFeedModalOpen(false)}
        feedMode={feedMode}
        flattradeUrl={flattradeUrl}
        lastUpdateText={lastUpdateFormatted}
        liveCount={liveCount}
        activeSource={activeSource}
        lastError={feedError}
        onSwitchMode={handleSwitchFeedMode}
        onRefreshNow={() => fetchLiveUpdates(undefined, undefined, { reroute: true, force: true, notify: true })}
      />

      <PositionSizeModal
        open={posModalOpen}
        onClose={() => setPosModalOpen(false)}
        defaultSymbol={defaultPosSymbol}
      />
    </div>
    </PaperProvider>
  );
}
