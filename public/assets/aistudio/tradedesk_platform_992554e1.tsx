import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Briefcase,
  Calendar,
  CandlestickChart,
  ChevronRight,
  Download,
  Filter,
  Globe,
  Layers,
  LayoutDashboard,
  LineChart,
  Menu,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
  CheckCircle2,
  AlertTriangle,
  Info,
  Calculator,
  BookOpen,
} from 'lucide-react';

/**
 * Utility: Format currency in INR
 */
const formatINR = (num, decimals = 2) => {
  if (num === undefined || num === null || isNaN(num)) return '₹0.00';
  return '₹' + Number(num).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

/**
 * Utility: Export array of objects to CSV
 */
const exportToCSV = (filename, rows) => {
  if (!rows || !rows.length) return;
  const headers = Object.keys(rows[0]);
  const csvContent = [
    headers.join(','),
    ...rows.map((row) =>
      headers
        .map((h) => {
          const val = row[h] === null || row[h] === undefined ? '' : String(row[h]);
          return `"${val.replace(/"/g, '""')}"`;
        })
        .join(',')
    ),
  ].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

/**
 * Demo Data: Ticker Bar
 */
const INITIAL_TICKERS = [
  { symbol: 'NIFTY 50', price: 24685.4, change: 142.8, pct: 0.58 },
  { symbol: 'BANK NIFTY', price: 52840.25, change: -118.5, pct: -0.22 },
  { symbol: 'SENSEX', price: 81420.1, change: 465.3, pct: 0.57 },
  { symbol: 'INDIA VIX', price: 13.42, change: -0.64, pct: -4.55 },
  { symbol: 'USD/INR', price: 84.88, change: 0.09, pct: 0.11 },
  { symbol: 'GOLD (MCX)', price: 76850, change: 320, pct: 0.42 },
  { symbol: 'US 10Y', price: 4.38, change: 0.03, pct: 0.69 },
];

/**
 * Demo Data: Stock Universe (Nifty 500 & F&O subset)
 */
const STOCK_UNIVERSE = [
  {
    symbol: 'RELIANCE',
    name: 'Reliance Industries Ltd',
    sector: 'Energy',
    universe: 'F&O',
    ltp: 1294.5,
    pct: 1.84,
    bid: 1294.2,
    ask: 1294.6,
    volume: 8450200,
    volSpike: 1.9,
    turnoverCr: 1094.2,
    rsi: 62.4,
    trend: 'Bullish',
    signal: 'Strong Buy',
    confidence: 88,
    pattern: 'Cup & Handle',
    entry: 1288,
    t1: 1345,
    t2: 1410,
    sl: 1255,
    rr: '1 : 3.7',
    pe: 24.8,
    pb: 2.1,
    roe: 9.8,
    roce: 10.6,
    divYield: 0.42,
    mcapCr: 1752000,
    beta: 1.08,
  },
  {
    symbol: 'TCS',
    name: 'Tata Consultancy Services',
    sector: 'IT',
    universe: 'F&O',
    ltp: 4215.0,
    pct: 2.12,
    bid: 4214.0,
    ask: 4215.5,
    volume: 3120400,
    volSpike: 2.3,
    turnoverCr: 1315.4,
    rsi: 66.1,
    trend: 'Bullish',
    signal: 'Buy',
    confidence: 81,
    pattern: 'Ascending Triangle',
    entry: 4195,
    t1: 4380,
    t2: 4520,
    sl: 4090,
    rr: '1 : 3.1',
    pe: 31.4,
    pb: 16.2,
    roe: 51.4,
    roce: 63.2,
    divYield: 1.38,
    mcapCr: 1524000,
    beta: 0.72,
  },
  {
    symbol: 'HDFCBANK',
    name: 'HDFC Bank Ltd',
    sector: 'Bank',
    universe: 'F&O',
    ltp: 1762.3,
    pct: -0.68,
    bid: 1762.0,
    ask: 1762.5,
    volume: 11240500,
    volSpike: 1.2,
    turnoverCr: 1980.8,
    rsi: 49.5,
    trend: 'Sideways',
    signal: 'Neutral',
    confidence: 61,
    pattern: 'Breakout Retest',
    entry: 1755,
    t1: 1830,
    t2: 1890,
    sl: 1715,
    rr: '1 : 3.4',
    pe: 19.2,
    pb: 2.7,
    roe: 16.5,
    roce: 7.4,
    divYield: 1.11,
    mcapCr: 1345000,
    beta: 1.12,
  },
  {
    symbol: 'INFY',
    name: 'Infosys Ltd',
    sector: 'IT',
    universe: 'F&O',
    ltp: 1948.75,
    pct: 1.45,
    bid: 1948.5,
    ask: 1949.0,
    volume: 6580100,
    volSpike: 1.7,
    turnoverCr: 1282.3,
    rsi: 64.2,
    trend: 'Bullish',
    signal: 'Buy',
    confidence: 79,
    pattern: 'Bull Flag',
    entry: 1940,
    t1: 2025,
    t2: 2110,
    sl: 1895,
    rr: '1 : 3.8',
    pe: 29.1,
    pb: 9.2,
    roe: 31.8,
    roce: 40.2,
    divYield: 2.15,
    mcapCr: 809000,
    beta: 0.85,
  },
  {
    symbol: 'TATAMOTORS',
    name: 'Tata Motors Ltd',
    sector: 'Auto',
    universe: 'F&O',
    ltp: 798.4,
    pct: -2.14,
    bid: 798.1,
    ask: 798.5,
    volume: 15890300,
    volSpike: 2.6,
    turnoverCr: 1268.7,
    rsi: 36.8,
    trend: 'Bearish',
    signal: 'Sell',
    confidence: 76,
    pattern: 'Head & Shoulders',
    entry: 802,
    t1: 760,
    t2: 725,
    sl: 824,
    rr: '1 : 3.5',
    pe: 9.6,
    pb: 3.1,
    roe: 36.2,
    roce: 21.4,
    divYield: 0.75,
    mcapCr: 293000,
    beta: 1.48,
  },
  {
    symbol: 'SUNPHARMA',
    name: 'Sun Pharmaceutical Ind',
    sector: 'Pharma',
    universe: 'F&O',
    ltp: 1865.2,
    pct: 0.94,
    bid: 1864.8,
    ask: 1865.5,
    volume: 2150400,
    volSpike: 1.4,
    turnoverCr: 401.1,
    rsi: 58.9,
    trend: 'Bullish',
    signal: 'Buy',
    confidence: 83,
    pattern: 'Double Bottom',
    entry: 1855,
    t1: 1940,
    t2: 2010,
    sl: 1810,
    rr: '1 : 3.4',
    pe: 38.6,
    pb: 6.4,
    roe: 16.9,
    roce: 19.5,
    divYield: 0.72,
    mcapCr: 447000,
    beta: 0.56,
  },
  {
    symbol: 'TATASTEEL',
    name: 'Tata Steel Ltd',
    sector: 'Metal',
    universe: 'F&O',
    ltp: 146.8,
    pct: -1.35,
    bid: 146.7,
    ask: 146.85,
    volume: 38450000,
    volSpike: 1.5,
    turnoverCr: 564.4,
    rsi: 41.2,
    trend: 'Bearish',
    signal: 'Strong Sell',
    confidence: 82,
    pattern: 'Descending Triangle',
    entry: 148,
    t1: 138,
    t2: 129,
    sl: 153,
    rr: '1 : 3.8',
    pe: 42.1,
    pb: 1.9,
    roe: 4.5,
    roce: 7.2,
    divYield: 2.45,
    mcapCr: 183000,
    beta: 1.62,
  },
  {
    symbol: 'ITC',
    name: 'ITC Ltd',
    sector: 'FMCG',
    universe: 'F&O',
    ltp: 472.6,
    pct: 0.32,
    bid: 472.5,
    ask: 472.7,
    volume: 9420000,
    volSpike: 0.9,
    turnoverCr: 445.2,
    rsi: 53.1,
    trend: 'Sideways',
    signal: 'Neutral',
    confidence: 58,
    pattern: 'Rectangle',
    entry: 470,
    t1: 492,
    t2: 510,
    sl: 458,
    rr: '1 : 3.3',
    pe: 28.4,
    pb: 8.1,
    roe: 28.9,
    roce: 37.8,
    divYield: 2.91,
    mcapCr: 591000,
    beta: 0.61,
  },
  {
    symbol: 'ICICIBANK',
    name: 'ICICI Bank Ltd',
    sector: 'Bank',
    universe: 'F&O',
    ltp: 1322.1,
    pct: 1.62,
    bid: 1321.8,
    ask: 1322.2,
    volume: 10320000,
    volSpike: 2.1,
    turnoverCr: 1364.4,
    rsi: 68.4,
    trend: 'Bullish',
    signal: 'Strong Buy',
    confidence: 90,
    pattern: 'Breakout Retest',
    entry: 1315,
    t1: 1380,
    t2: 1435,
    sl: 1282,
    rr: '1 : 3.6',
    pe: 18.9,
    pb: 3.4,
    roe: 18.8,
    roce: 8.1,
    divYield: 0.76,
    mcapCr: 932000,
    beta: 1.05,
  },
  {
    symbol: 'TRENT',
    name: 'Trent Ltd',
    sector: 'Retail',
    universe: 'Nifty 500',
    ltp: 6840.0,
    pct: 3.48,
    bid: 6838.0,
    ask: 6841.5,
    volume: 1420500,
    volSpike: 3.1,
    turnoverCr: 971.6,
    rsi: 72.1,
    trend: 'Bullish',
    signal: 'Strong Buy',
    confidence: 87,
    pattern: 'Cup & Handle',
    entry: 6780,
    t1: 7180,
    t2: 7520,
    sl: 6560,
    rr: '1 : 3.4',
    pe: 124.5,
    pb: 42.1,
    roe: 34.2,
    roce: 29.8,
    divYield: 0.05,
    mcapCr: 243000,
    beta: 1.24,
  },
];

/**
 * Demo Data: Sector Rotation Heatmap
 */
const SECTORS = [
  { name: 'IT', pct: 1.94, strength: 'Leading', adv: 8, dec: 2 },
  { name: 'Pharma', pct: 1.12, strength: 'Improving', adv: 7, dec: 3 },
  { name: 'Energy', pct: 0.85, strength: 'Leading', adv: 6, dec: 4 },
  { name: 'FMCG', pct: 0.28, strength: 'Weakening', adv: 6, dec: 9 },
  { name: 'Bank', pct: -0.34, strength: 'Weakening', adv: 4, dec: 8 },
  { name: 'Auto', pct: -1.42, strength: 'Lagging', adv: 2, dec: 8 },
  { name: 'Metal', pct: -1.78, strength: 'Lagging', adv: 1, dec: 9 },
];

/**
 * Demo Data: FII / DII Flows (₹ Cr)
 */
const FII_DII_FLOWS = [
  { date: '14 Dec', fii: -1420, dii: 1890 },
  { date: '15 Dec', fii: -860, dii: 1540 },
  { date: '16 Dec', fii: 1120, dii: 920 },
  { date: '17 Dec', fii: -2150, dii: 2680 },
  { date: '18 Dec', fii: 640, dii: 1310 },
];

/**
 * Demo Data: Economic Calendar
 */
const ECON_CALENDAR = [
  { date: '21 Dec', event: 'RBI MPC Minutes Release', region: 'IN', impact: 'High', forecast: '6.50% Hold', actual: 'Pending' },
  { date: '22 Dec', event: 'US Core PCE Price Index (MoM)', region: 'US', impact: 'High', forecast: '0.2%', actual: 'Pending' },
  { date: '24 Dec', event: 'India FX Reserves (Weekly)', region: 'IN', impact: 'Medium', forecast: '$654B', actual: 'Pending' },
  { date: '28 Dec', event: 'US Initial Jobless Claims', region: 'US', impact: 'Medium', forecast: '224K', actual: 'Pending' },
  { date: '02 Jan', event: 'India Manufacturing PMI', region: 'IN', impact: 'High', forecast: '56.8', actual: 'Pending' },
];

/**
 * Demo Data: Option Chain (NIFTY)
 */
const OPTION_CHAIN = [
  { strike: 24400, cOI: 1842000, cIV: 12.8, cDelta: 0.74, cTheta: -9.4, cLtp: 342.5, cBuildup: 'Short Covering', pOI: 5820000, pIV: 13.4, pDelta: -0.26, pTheta: -11.2, pLtp: 64.2, pBuildup: 'Long Buildup' },
  { strike: 24500, cOI: 3120000, cIV: 12.6, cDelta: 0.65, cTheta: -12.1, cLtp: 258.4, cBuildup: 'Short Covering', pOI: 8940000, pIV: 13.1, pDelta: -0.35, pTheta: -13.5, pLtp: 96.8, pBuildup: 'Long Buildup' },
  { strike: 24600, cOI: 4250000, cIV: 12.4, cDelta: 0.54, cTheta: -14.8, cLtp: 184.2, cBuildup: 'Long Unwinding', pOI: 7650000, pIV: 12.9, pDelta: -0.46, pTheta: -15.1, pLtp: 138.5, pBuildup: 'Long Buildup' },
  { strike: 24700, cOI: 6840000, cIV: 12.5, cDelta: 0.45, cTheta: -15.2, cLtp: 126.4, cBuildup: 'Short Buildup', pOI: 5120000, pIV: 12.8, pDelta: -0.55, pTheta: -14.4, pLtp: 192.6, pBuildup: 'Short Covering' },
  { strike: 24800, cOI: 9410000, cIV: 12.9, cDelta: 0.34, cTheta: -13.1, cLtp: 81.5, cBuildup: 'Short Buildup', pOI: 3420000, pIV: 13.2, pDelta: -0.66, pTheta: -12.6, pLtp: 259.1, pBuildup: 'Long Unwinding' },
  { strike: 24900, cOI: 7120000, cIV: 13.3, cDelta: 0.25, cTheta: -10.8, cLtp: 49.2, cBuildup: 'Short Buildup', pOI: 1950000, pIV: 13.7, pDelta: -0.75, pTheta: -9.8, pLtp: 338.4, pBuildup: 'Long Unwinding' },
];

/**
 * Deterministic Candlestick Generator for any symbol & timeframe
 */
function generateCandles(basePrice, count = 48, timeframe = '1D') {
  const seedBase = basePrice + timeframe.charCodeAt(0) * 13;
  const candles = [];
  let price = basePrice * 0.94;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin((i + seedBase) * 0.32) * 0.012 + Math.cos((i * 0.7) + seedBase) * 0.008;
    const drift = 0.0014;
    const open = price;
    const close = open * (1 + drift + wave);
    const high = Math.max(open, close) * (1 + 0.004 + Math.abs(Math.sin(i + seedBase)) * 0.006);
    const low = Math.min(open, close) * (1 - 0.004 - Math.abs(Math.cos(i + seedBase)) * 0.006);
    const volume = Math.round(500000 + Math.abs(Math.sin(i * 1.4 + seedBase)) * 900000);
    candles.push({ idx: i, open, high, low, close, volume });
    price = close;
  }
  return candles;
}

/**
 * Moving Average helper
 */
function calcSMA(data, period) {
  return data.map((_, i) => {
    if (i < period - 1) return null;
    const sum = data.slice(i - period + 1, i + 1).reduce((a, b) => a + b.close, 0);
    return sum / period;
  });
}

/**
 * Signal Badge Component
 */
const SignalBadge = ({ signal }) => {
  const styles = {
    'Strong Buy': 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    Buy: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
    Neutral: 'bg-slate-700/50 text-slate-300 border-slate-600',
    Sell: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
    'Strong Sell': 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${styles[signal] || styles.Neutral}`}>
      {signal}
    </span>
  );
};

/**
 * Main Application
 */
export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState('RELIANCE');
  const [tickers, setTickers] = useState(INITIAL_TICKERS);
  const [istTime, setIstTime] = useState('');
  const [feedModalOpen, setFeedModalOpen] = useState(false);

  // Watchlist & Position Size state
  const [watchSearch, setWatchSearch] = useState('');
  const [posCapital, setPosCapital] = useState(100000);
  const [posRiskPct, setPosRiskPct] = useState(1.5);

  // Chart state
  const [timeframe, setTimeframe] = useState('1D');
  const [indicators, setIndicators] = useState({
    sma20: true,
    sma50: true,
    sma200: false,
    ema: false,
    vwap: true,
    bb: false,
    supertrend: false,
    sr: true,
    pattern: true,
    rsi: true,
    macd: false,
  });

  // Screener state
  const [screenerUniverse, setScreenerUniverse] = useState('All');
  const [screenerTrend, setScreenerTrend] = useState('All');
  const [screenerPattern, setScreenerPattern] = useState('All');
  const [screenerMinRsi, setScreenerMinRsi] = useState(0);
  const [screenerMaxRsi, setScreenerMaxRsi] = useState(100);
  const [screenerMinVolSpike, setScreenerMinVolSpike] = useState(0);

  // Derivatives / Strategy Builder state
  const [optStrategy, setOptStrategy] = useState('Iron Condor');
  const [optLots, setOptLots] = useState(1);

  // Backtester state
  const [btStrategy, setBtStrategy] = useState('Breakout + Retest');
  const [btCapital, setBtCapital] = useState(500000);
  const [btIncludeCosts, setBtIncludeCosts] = useState(true);
  const [btResult, setBtResult] = useState(null);

  // Portfolio & Alerts state
  const [holdings] = useState([
    { symbol: 'RELIANCE', qty: 40, avg: 1210, ltp: 1294.5, sector: 'Energy' },
    { symbol: 'TCS', qty: 15, avg: 3980, ltp: 4215.0, sector: 'IT' },
    { symbol: 'ICICIBANK', qty: 50, avg: 1245, ltp: 1322.1, sector: 'Bank' },
    { symbol: 'SUNPHARMA', qty: 30, avg: 1790, ltp: 1865.2, sector: 'Pharma' },
    { symbol: 'TATAMOTORS', qty: 60, avg: 845, ltp: 798.4, sector: 'Auto' },
  ]);
  const [journal, setJournal] = useState([
    { id: 1, date: '2026-12-18', symbol: 'ICICIBANK', action: 'BUY', reason: 'Breakout Retest + High Volume', pnl: '+₹3,855' },
    { id: 2, date: '2026-12-15', symbol: 'TATAMOTORS', action: 'SELL', reason: 'H&S Neckline Breakdown', pnl: '-₹2,796' },
  ]);
  const [newJournal, setNewJournal] = useState({ symbol: 'RELIANCE', action: 'BUY', reason: '' });
  const [alerts, setAlerts] = useState([
    { id: 1, symbol: 'RELIANCE', type: 'Breakout', condition: 'Above ₹1,300 with Vol > 1.5x', active: true },
    { id: 2, symbol: 'NIFTY 50', type: 'Economic Event', condition: 'RBI MPC Minutes (21 Dec)', active: true },
    { id: 3, symbol: 'TATAMOTORS', type: 'Price', condition: 'Below ₹790 SL Zone', active: true },
  ]);
  const [newAlert, setNewAlert] = useState({ symbol: 'TCS', type: 'Price', condition: 'Crosses ₹4,250' });

  // Live IST clock + subtle demo ticker jitter
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setIstTime(
        now.toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }) + ' IST'
      );
    };
    updateClock();
    const timer = setInterval(() => {
      updateClock();
      setTickers((prev) =>
        prev.map((t) => {
          const jitter = (Math.random() - 0.5) * 0.0008;
          const nextPrice = Math.max(1, t.price * (1 + jitter));
          return { ...t, price: Number(nextPrice.toFixed(t.symbol === 'GOLD (MCX)' ? 0 : 2)) };
        })
      );
    }, 3000);
    return () => clearInterval(timer);
  }, []);

  const selectedStock = useMemo(
    () => STOCK_UNIVERSE.find((s) => s.symbol === selectedSymbol) || STOCK_UNIVERSE[0],
    [selectedSymbol]
  );

  // Filtered Watchlist
  const filteredWatchlist = useMemo(() => {
    return STOCK_UNIVERSE.filter(
      (s) =>
        s.symbol.toLowerCase().includes(watchSearch.toLowerCase()) ||
        s.name.toLowerCase().includes(watchSearch.toLowerCase()) ||
        s.sector.toLowerCase().includes(watchSearch.toLowerCase())
    );
  }, [watchSearch]);

  // Screener Results
  const screenerResults = useMemo(() => {
    return STOCK_UNIVERSE.filter((s) => {
      if (screenerUniverse !== 'All' && s.universe !== screenerUniverse) return false;
      if (screenerTrend !== 'All' && s.trend !== screenerTrend) return false;
      if (screenerPattern !== 'All' && s.pattern !== screenerPattern) return false;
      if (s.rsi < screenerMinRsi || s.rsi > screenerMaxRsi) return false;
      if (s.volSpike < screenerMinVolSpike) return false;
      return true;
    });
  }, [screenerUniverse, screenerTrend, screenerPattern, screenerMinRsi, screenerMaxRsi, screenerMinVolSpike]);

  // Candlestick & Indicator data
  const candles = useMemo(() => generateCandles(selectedStock.ltp, 48, timeframe), [selectedStock.ltp, timeframe]);
  const sma20 = useMemo(() => calcSMA(candles, 10), [candles]);
  const sma50 = useMemo(() => calcSMA(candles, 20), [candles]);

  // Position Size Calc
  const riskPerShare = Math.max(1, Math.abs(selectedStock.entry - selectedStock.sl));
  const riskAmount = (posCapital * posRiskPct) / 100;
  const calcQty = Math.floor(riskAmount / riskPerShare);

  // Run Backtest
  const runBacktest = useCallback(() => {
    const costMultiplier = btIncludeCosts ? 0.962 : 1;
    const baseMetrics = {
      'Breakout + Retest': { cagr: 24.8, totalReturn: 68.4, sharpe: 1.84, maxDD: -9.6, winRate: 58.2, pf: 2.31, trades: 42 },
      'SMA Crossover': { cagr: 14.2, totalReturn: 34.5, sharpe: 1.12, maxDD: -14.8, winRate: 44.5, pf: 1.54, trades: 68 },
      'RSI Pullback': { cagr: 18.6, totalReturn: 47.2, sharpe: 1.48, maxDD: -11.4, winRate: 61.4, pf: 1.92, trades: 55 },
      MACD: { cagr: 16.1, totalReturn: 39.8, sharpe: 1.29, maxDD: -13.2, winRate: 49.0, pf: 1.68, trades: 61 },
      'Pattern-based': { cagr: 27.4, totalReturn: 76.2, sharpe: 2.02, maxDD: -8.9, winRate: 62.5, pf: 2.58, trades: 36 },
    }[btStrategy];

    const finalReturn = Number((baseMetrics.totalReturn * costMultiplier).toFixed(1));
    const curve = [];
    let eq = btCapital;
    for (let i = 0; i <= 12; i++) {
      const step = (finalReturn / 100 / 12) + Math.sin(i * 1.1) * 0.014;
      eq = eq * (1 + (i === 0 ? 0 : step));
      curve.push(Math.round(eq));
    }

    const tradeLog = [
      { id: 1, date: '2026-10-04', symbol: 'RELIANCE', side: 'LONG', entry: 1218, exit: 1292, qty: 80, pnl: Math.round(5920 * costMultiplier) },
      { id: 2, date: '2026-10-19', symbol: 'TCS', side: 'LONG', entry: 3990, exit: 4180, qty: 25, pnl: Math.round(4750 * costMultiplier) },
      { id: 3, date: '2026-11-02', symbol: 'TATAMOTORS', side: 'SHORT', entry: 842, exit: 804, qty: 120, pnl: Math.round(4560 * costMultiplier) },
      { id: 4, date: '2026-11-18', symbol: 'HDFCBANK', side: 'LONG', entry: 1785, exit: 1742, qty: 50, pnl: Math.round(-2150 * (btIncludeCosts ? 1.06 : 1)) },
      { id: 5, date: '2026-12-03', symbol: 'ICICIBANK', side: 'LONG', entry: 1255, exit: 1320, qty: 75, pnl: Math.round(4875 * costMultiplier) },
    ];

    setBtResult({
      ...baseMetrics,
      totalReturn: finalReturn,
      cagr: Number((baseMetrics.cagr * costMultiplier).toFixed(1)),
      curve,
      tradeLog,
      barStats: [
        { horizon: '5 Bars', win: '61.2%', avgMove: '+1.8%' },
        { horizon: '10 Bars', win: '64.8%', avgMove: '+3.4%' },
        { horizon: '20 Bars', win: '59.5%', avgMove: '+5.7%' },
      ],
    });
  }, [btStrategy, btCapital, btIncludeCosts]);

  useEffect(() => {
    runBacktest();
  }, [runBacktest]);

  // Payoff Curve generator for Option Strategy Builder
  const payoffData = useMemo(() => {
    const spot = 24685;
    const lotSize = 25 * optLots;
    const points = [];
    for (let x = 24100; x <= 25300; x += 50) {
      let y = 0;
      if (optStrategy === 'Iron Condor') {
        if (x < 24400) y = -180 * lotSize;
        else if (x < 24500) y = (-180 + (x - 24400) * 3) * lotSize;
        else if (x <= 24900) y = 120 * lotSize;
        else if (x < 25000) y = (120 - (x - 24900) * 3) * lotSize;
        else y = -180 * lotSize;
      } else if (optStrategy === 'Bull Call Spread') {
        if (x <= 24600) y = -95 * lotSize;
        else if (x < 24800) y = (-95 + (x - 24600)) * lotSize;
        else y = 105 * lotSize;
      } else if (optStrategy === 'Bear Put Spread') {
        if (x >= 24800) y = -85 * lotSize;
        else if (x > 24600) y = (-85 + (24800 - x)) * lotSize;
        else y = 115 * lotSize;
      } else if (optStrategy === 'Short Straddle') {
        y = (280 - Math.abs(x - 24700)) * lotSize;
      } else {
        // Short Strangle
        if (x < 24500) y = (190 - (24500 - x)) * lotSize;
        else if (x <= 24900) y = 190 * lotSize;
        else y = (190 - (x - 24900)) * lotSize;
      }
      points.push({ spot: x, pnl: y });
    }
    const maxProfit = Math.max(...points.map((p) => p.pnl));
    const maxLoss = Math.min(...points.map((p) => p.pnl));
    const breakevens =
      optStrategy === 'Iron Condor'
        ? '24,460 / 24,940'
        : optStrategy === 'Bull Call Spread'
        ? '24,695'
        : optStrategy === 'Bear Put Spread'
        ? '24,715'
        : optStrategy === 'Short Straddle'
        ? '24,420 / 24,980'
        : '24,310 / 25,090';
    return { points, maxProfit, maxLoss, breakevens };
  }, [optStrategy, optLots]);

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, badge: 'M1·11·12' },
    { id: 'watchlist', label: 'Watch & Signals', icon: Activity, badge: 'M1·4·7' },
    { id: 'charts', label: 'Charts & Patterns', icon: CandlestickChart, badge: 'M2·3' },
    { id: 'screener', label: 'Screener', icon: Filter, badge: 'M4' },
    { id: 'fundamentals', label: 'Fundamentals', icon: BookOpen, badge: 'M5' },
    { id: 'derivatives', label: 'Derivatives F&O', icon: Layers, badge: 'M6' },
    { id: 'backtester', label: 'Backtester', icon: LineChart, badge: 'M8' },
    { id: 'portfolio', label: 'Portfolio & Alerts', icon: Briefcase, badge: 'M9·10' },
  ];

  const handleSelectStockForChart = (sym) => {
    setSelectedSymbol(sym);
    setActiveTab('charts');
  };

  return (
    <div className="min-h-screen bg-[#0a0e17] text-slate-200 font-sans flex flex-col selection:bg-emerald-500/30">
      {/* Persistent Top Ticker Bar */}
      <header className="sticky top-0 z-40 bg-[#0d1320]/95 backdrop-blur border-b border-slate-800/80">
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-800/60 gap-2">
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden p-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-300"
              aria-label="Toggle Menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="hidden lg:flex p-1.5 rounded bg-slate-800/60 hover:bg-slate-700 text-slate-300"
              aria-label="Toggle Sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5">
              <div className="w-6 h-6 rounded bg-gradient-to-br from-emerald-500 to-cyan-600 flex items-center justify-center font-bold text-slate-950 text-xs">
                TD
              </div>
              <span className="font-bold tracking-tight text-sm text-white">TradeDesk</span>
              <span className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-cyan-400 border border-slate-700 font-mono">
                TERMINAL
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-hidden">
            <button
              onClick={() => setFeedModalOpen(true)}
              className="flex items-center gap-1.5 px-2 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] sm:text-xs font-medium hover:bg-amber-500/20 transition whitespace-nowrap"
            >
              <Server className="w-3 h-3 shrink-0" />
              <span className="hidden md:inline">DATA: SIMULATED DEMO (Connect Flattrade Oracle Feed for Live)</span>
              <span className="md:hidden">DEMO FEED</span>
            </button>
            <div className="hidden sm:flex items-center gap-1 text-[11px] font-mono text-slate-400 bg-slate-900/90 px-2 py-1 rounded border border-slate-800">
              <RefreshCw className="w-3 h-3 text-emerald-400 animate-spin" style={{ animationDuration: '8s' }} />
              {istTime}
            </div>
          </div>
        </div>

        {/* Scrolling / Responsive Market Indices Ticker */}
        <div className="flex items-center overflow-x-auto no-scrollbar px-3 py-1.5 gap-5 text-xs bg-[#090d14]">
          {tickers.map((t) => {
            const pos = t.change >= 0;
            return (
              <div key={t.symbol} className="flex items-center gap-2 shrink-0 font-mono">
                <span className="text-slate-400 font-semibold">{t.symbol}</span>
                <span className="text-white tabular-nums">{t.price.toLocaleString('en-IN')}</span>
                <span className={`tabular-nums text-[11px] ${pos ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {pos ? '+' : ''}
                  {t.pct.toFixed(2)}%
                </span>
              </div>
            );
          })}
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Desktop Collapsible Sidebar */}
        <aside
          className={`hidden lg:flex flex-col bg-[#0d1320] border-r border-slate-800/80 transition-all duration-200 shrink-0 ${
            sidebarOpen ? 'w-56' : 'w-16'
          }`}
        >
          <nav className="flex-1 p-2 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-2.5 py-2.5 rounded-lg text-left transition ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent'
                  }`}
                  title={item.label}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {sidebarOpen && (
                    <div className="flex-1 flex items-center justify-between min-w-0">
                      <span className="text-xs font-medium truncate">{item.label}</span>
                      <span className="text-[9px] font-mono text-slate-500">{item.badge}</span>
                    </div>
                  )}
                </button>
              );
            })}
          </nav>
          {sidebarOpen && (
            <div className="p-3 m-2 rounded-lg bg-slate-900/80 border border-slate-800 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5 text-slate-200 font-semibold mb-1">
                <Server className="w-3.5 h-3.5 text-cyan-400" />
                Flattrade Oracle Ready
              </div>
              <p className="text-[10px] leading-relaxed">
                Static IP <span className="font-mono text-cyan-300">140.245.0.246</span> decoupled publisher supported.
              </p>
            </div>
          )}
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-64 max-w-[80vw] bg-[#0d1320] border-r border-slate-800 p-3 flex flex-col">
              <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-800">
                <span className="font-bold text-white">TradeDesk Menu</span>
                <button onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-400">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm ${
                        active ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <main className="flex-1 overflow-y-auto p-3 sm:p-4 lg:p-5 pb-20 lg:pb-6 max-w-[1600px] mx-auto w-full space-y-4">
          {/* ==================== 1. DASHBOARD & INTELLIGENCE ==================== */}
          {activeTab === 'dashboard' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-lg font-bold text-white flex items-center gap-2">
                    <Globe className="w-5 h-5 text-cyan-400" />
                    Market Intelligence Dashboard
                  </h1>
                  <p className="text-xs text-slate-400">Global snapshot, Indian breadth, sector rotation, FII/DII flows & macro calendar</p>
                </div>
                <button
                  onClick={() => exportToCSV('tradedesk_opportunities.csv', STOCK_UNIVERSE)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  Export Opportunities CSV
                </button>
              </div>

              {/* Global & Macro Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: 'S&P 500 Futures', val: '5,942.50', chg: '+0.41%', pos: true },
                  { label: 'NASDAQ 100', val: '21,412.25', chg: '+0.68%', pos: true },
                  { label: 'BRENT CRUDE', val: '$73.42', chg: '-0.84%', pos: false },
                  { label: 'INDIA 10Y YIELD', val: '6.76%', chg: '-0.02%', pos: false },
                ].map((m) => (
                  <div key={m.label} className="bg-[#111827] border border-slate-800 rounded-xl p-3">
                    <div className="text-[11px] text-slate-400">{m.label}</div>
                    <div className="flex items-baseline justify-between mt-1 font-mono">
                      <span className="text-base sm:text-lg font-bold text-white">{m.val}</span>
                      <span className={`text-xs font-semibold ${m.pos ? 'text-emerald-400' : 'text-rose-400'}`}>{m.chg}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Market Breadth + Sector Rotation */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-white">NSE Market Breadth</h2>
                    <span className="text-[10px] font-mono text-slate-400">NIFTY 500</span>
                  </div>
                  <div className="flex justify-between text-xs font-mono">
                    <span className="text-emerald-400 font-semibold">Advances: 312 (62%)</span>
                    <span className="text-rose-400 font-semibold">Declines: 174 (35%)</span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-slate-800 overflow-hidden flex">
                    <div className="bg-emerald-500 h-full" style={{ width: '62%' }} />
                    <div className="bg-slate-500 h-full" style={{ width: '3%' }} />
                    <div className="bg-rose-500 h-full" style={{ width: '35%' }} />
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
                    <div className="bg-slate-900/70 rounded p-2 border border-slate-800">
                      <div className="text-slate-400 text-[10px]">52W Highs</div>
                      <div className="font-mono font-bold text-emerald-400">48</div>
                    </div>
                    <div className="bg-slate-900/70 rounded p-2 border border-slate-800">
                      <div className="text-slate-400 text-[10px]">52W Lows</div>
                      <div className="font-mono font-bold text-rose-400">11</div>
                    </div>
                  </div>
                </div>

                {/* Sector Rotation Heatmap */}
                <div className="lg:col-span-2 bg-[#111827] border border-slate-800 rounded-xl p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-white">Sector Rotation Heatmap</h2>
                    <span className="text-[10px] text-slate-400">1D Performance</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
                    {SECTORS.map((sec) => {
                      const pos = sec.pct >= 0;
                      const bg =
                        sec.pct > 1
                          ? 'bg-emerald-500/25 border-emerald-500/50 text-emerald-200'
                          : sec.pct >= 0
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                          : sec.pct > -1
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                          : 'bg-rose-500/25 border-rose-500/50 text-rose-200';
                      return (
                        <div key={sec.name} className={`rounded-lg p-2.5 border text-center ${bg}`}>
                          <div className="text-xs font-bold">{sec.name}</div>
                          <div className="font-mono text-sm font-bold mt-0.5">
                            {pos ? '+' : ''}
                            {sec.pct}%
                          </div>
                          <div className="text-[10px] opacity-80 mt-0.5">{sec.strength}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* FII / DII Flows Chart + Economic Calendar */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-white">FII / DII Cash Flows (₹ Cr)</h2>
                    <div className="flex items-center gap-3 text-[11px]">
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> FII</span>
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> DII</span>
                    </div>
                  </div>
                  <div className="space-y-3">
                    {FII_DII_FLOWS.map((d) => (
                      <div key={d.date} className="grid grid-cols-12 items-center gap-2 text-xs font-mono">
                        <span className="col-span-2 text-slate-400">{d.date}</span>
                        <div className="col-span-5 flex items-center justify-end gap-1.5">
                          <span className={d.fii >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {d.fii > 0 ? '+' : ''}
                            {d.fii}
                          </span>
                          <div className="w-20 h-2.5 bg-slate-800 rounded overflow-hidden flex justify-end">
                            <div
                              className={d.fii >= 0 ? 'bg-emerald-500 h-full' : 'bg-rose-500 h-full'}
                              style={{ width: `${Math.min(100, Math.abs(d.fii) / 28)}%` }}
                            />
                          </div>
                        </div>
                        <div className="col-span-5 flex items-center gap-1.5">
                          <div className="w-20 h-2.5 bg-slate-800 rounded overflow-hidden">
                            <div className="bg-emerald-500 h-full" style={{ width: `${Math.min(100, Math.abs(d.dii) / 28)}%` }} />
                          </div>
                          <span className="text-emerald-400">+{d.dii}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Economic Calendar */}
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 overflow-x-auto">
                  <h2 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-cyan-400" />
                    Economic Calendar (RBI / FOMC / Macro)
                  </h2>
                  <table className="w-full text-xs text-left">
                    <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="pb-2">Date</th>
                        <th className="pb-2">Event</th>
                        <th className="pb-2">Impact</th>
                        <th className="pb-2 text-right">Forecast</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {ECON_CALENDAR.map((e) => (
                        <tr key={e.event} className="hover:bg-slate-800/30">
                          <td className="py-2 font-mono text-slate-300 whitespace-nowrap">{e.date}</td>
                          <td className="py-2 text-white font-medium">{e.event}</td>
                          <td className="py-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                e.impact === 'High' ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'
                              }`}
                            >
                              {e.impact}
                            </span>
                          </td>
                          <td className="py-2 text-right font-mono text-slate-300">{e.forecast}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== 2. LIVE WATCH & SIGNALS ==================== */}
          {activeTab === 'watchlist' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold text-white flex items-center gap-2">
                    <Activity className="w-5 h-5 text-emerald-400" />
                    Live Watch & Buy/Sell Signals
                  </h1>
                  <p className="text-xs text-slate-400">Multi-factor signals with Entry, Targets, Stop-Loss & Risk/Reward</p>
                </div>
                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={watchSearch}
                    onChange={(e) => setWatchSearch(e.target.value)}
                    placeholder="Search symbol or sector..."
                    className="w-full bg-[#111827] border border-slate-700 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Position Size Calculator Bar */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Calculator className="w-4 h-4 text-cyan-400" />
                    Position Size Calculator ({selectedStock.symbol})
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="flex items-center gap-1.5 text-slate-400">
                      Capital ₹
                      <input
                        type="number"
                        value={posCapital}
                        onChange={(e) => setPosCapital(Number(e.target.value) || 0)}
                        className="w-24 bg-slate-900 border border-slate-700 rounded px-2 py-1 font-mono text-white"
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-slate-400">
                      Risk %
                      <input
                        type="number"
                        step="0.1"
                        value={posRiskPct}
                        onChange={(e) => setPosRiskPct(Number(e.target.value) || 0)}
                        className="w-16 bg-slate-900 border border-slate-700 rounded px-2 py-1 font-mono text-white"
                      />
                    </label>
                    <div className="px-2.5 py-1 rounded bg-slate-900 border border-slate-700 font-mono">
                      Risk: <span className="text-amber-300 font-bold">{formatINR(riskAmount, 0)}</span>
                    </div>
                    <div className="px-3 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 font-mono text-emerald-300 font-bold">
                      Qty: {calcQty} shares
                    </div>
                  </div>
                </div>
              </div>

              {/* Watchlist Table */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-900/80 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="p-3">Symbol</th>
                      <th className="p-3 text-right">LTP</th>
                      <th className="p-3 text-right">% Chg</th>
                      <th className="p-3 text-right hidden md:table-cell">Bid / Ask</th>
                      <th className="p-3 text-right hidden sm:table-cell">Vol (Cr)</th>
                      <th className="p-3">Signal</th>
                      <th className="p-3 text-center">Conf.</th>
                      <th className="p-3 text-right">Entry / SL</th>
                      <th className="p-3 text-right hidden lg:table-cell">T1 / T2</th>
                      <th className="p-3 text-center">R:R</th>
                      <th className="p-3 text-center">Chart</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {filteredWatchlist.map((s) => {
                      const pos = s.pct >= 0;
                      const isSel = s.symbol === selectedSymbol;
                      return (
                        <tr
                          key={s.symbol}
                          onClick={() => setSelectedSymbol(s.symbol)}
                          className={`cursor-pointer transition ${isSel ? 'bg-emerald-500/10' : 'hover:bg-slate-800/40'}`}
                        >
                          <td className="p-3">
                            <div className="font-bold text-white">{s.symbol}</div>
                            <div className="text-[10px] text-slate-400">{s.sector} · {s.pattern}</div>
                          </td>
                          <td className="p-3 text-right font-mono font-semibold text-white">{formatINR(s.ltp)}</td>
                          <td className={`p-3 text-right font-mono font-semibold ${pos ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {pos ? '+' : ''}
                            {s.pct.toFixed(2)}%
                          </td>
                          <td className="p-3 text-right font-mono text-slate-400 hidden md:table-cell">
                            {s.bid} / {s.ask}
                          </td>
                          <td className="p-3 text-right font-mono text-slate-300 hidden sm:table-cell">{s.turnoverCr}</td>
                          <td className="p-3">
                            <SignalBadge signal={s.signal} />
                          </td>
                          <td className="p-3 text-center font-mono text-cyan-300 font-semibold">{s.confidence}%</td>
                          <td className="p-3 text-right font-mono">
                            <div className="text-slate-200">{s.entry}</div>
                            <div className="text-[10px] text-rose-400">SL {s.sl}</div>
                          </td>
                          <td className="p-3 text-right font-mono hidden lg:table-cell">
                            <div className="text-emerald-400">{s.t1}</div>
                            <div className="text-[10px] text-emerald-500">{s.t2}</div>
                          </td>
                          <td className="p-3 text-center font-mono text-amber-300">{s.rr}</td>
                          <td className="p-3 text-center">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectStockForChart(s.symbol);
                              }}
                              className="p-1.5 rounded bg-slate-800 hover:bg-cyan-500/20 text-cyan-400"
                              title="Open Chart"
                            >
                              <CandlestickChart className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ==================== 3. CHARTS & PATTERNS ==================== */}
          {activeTab === 'charts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <select
                    value={selectedSymbol}
                    onChange={(e) => setSelectedSymbol(e.target.value)}
                    className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-sm font-bold text-white"
                  >
                    {STOCK_UNIVERSE.map((s) => (
                      <option key={s.symbol} value={s.symbol}>
                        {s.symbol} — {formatINR(s.ltp)}
                      </option>
                    ))}
                  </select>
                  <SignalBadge signal={selectedStock.signal} />
                  <span className="hidden sm:inline text-xs font-mono text-cyan-300">
                    Pattern: {selectedStock.pattern} ({selectedStock.confidence}%)
                  </span>
                </div>
                <div className="flex items-center gap-1 bg-[#111827] p-1 rounded-lg border border-slate-800">
                  {['15m', '1H', '1D', '1W'].map((tf) => (
                    <button
                      key={tf}
                      onClick={() => setTimeframe(tf)}
                      className={`px-2.5 py-1 rounded text-xs font-mono font-semibold ${
                        timeframe === tf ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              </div>

              {/* Indicator Toggles */}
              <div className="flex flex-wrap gap-1.5">
                {[
                  ['sma20', 'SMA 20'],
                  ['sma50', 'SMA 50'],
                  ['vwap', 'VWAP'],
                  ['sr', 'Support/Res'],
                  ['pattern', 'Pattern Overlay'],
                  ['rsi', 'RSI (14)'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setIndicators((p) => ({ ...p, [key]: !p[key] }))}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border transition ${
                      indicators[key]
                        ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                        : 'bg-[#111827] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Interactive SVG Candlestick Chart */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-3 sm:p-4">
                {(() => {
                  const width = 900;
                  const height = 340;
                  const pad = 40;
                  const minP = Math.min(...candles.map((c) => c.low)) * 0.992;
                  const maxP = Math.max(...candles.map((c) => c.high)) * 1.008;
                  const scaleY = (p) => height - pad - ((p - minP) / (maxP - minP)) * (height - pad * 2);
                  const stepX = (width - pad * 2) / candles.length;
                  const resistance = maxP * 0.99;
                  const support = minP * 1.015;
                  return (
                    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto max-h-[380px] select-none">
                      {/* Grid */}
                      {[0, 0.25, 0.5, 0.75, 1].map((g) => {
                        const y = pad + g * (height - pad * 2);
                        const val = maxP - g * (maxP - minP);
                        return (
                          <g key={g}>
                            <line x1={pad} y1={y} x2={width - pad} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                            <text x={width - pad + 4} y={y + 3} fill="#64748b" fontSize="10" fontFamily="monospace">
                              {val.toFixed(0)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Support / Resistance */}
                      {indicators.sr && (
                        <>
                          <line x1={pad} y1={scaleY(resistance)} x2={width - pad} y2={scaleY(resistance)} stroke="#f43f5e" strokeWidth="1" strokeDasharray="6 4" />
                          <text x={pad + 4} y={scaleY(resistance) - 4} fill="#fda4af" fontSize="10" fontFamily="monospace">
                            RESISTANCE {resistance.toFixed(0)}
                          </text>
                          <line x1={pad} y1={scaleY(support)} x2={width - pad} y2={scaleY(support)} stroke="#10b981" strokeWidth="1" strokeDasharray="6 4" />
                          <text x={pad + 4} y={scaleY(support) + 12} fill="#6ee7b7" fontSize="10" fontFamily="monospace">
                            SUPPORT {support.toFixed(0)}
                          </text>
                        </>
                      )}

                      {/* Pattern Overlay Zone */}
                      {indicators.pattern && (
                        <g>
                          <rect
                            x={width - pad - stepX * 14}
                            y={scaleY(resistance)}
                            width={stepX * 13}
                            height={Math.max(12, scaleY(support * 1.01) - scaleY(resistance))}
                            fill="#06b6d4"
                            fillOpacity="0.08"
                            stroke="#06b6d4"
                            strokeWidth="1"
                            strokeDasharray="4 2"
                          />
                          <text
                            x={width - pad - stepX * 13.5}
                            y={scaleY(resistance) + 13}
                            fill="#67e8f9"
                            fontSize="10"
                            fontWeight="bold"
                          >
                            {selectedStock.pattern} Zone · Breakout {selectedStock.entry}
                          </text>
                        </g>
                      )}

                      {/* Candles */}
                      {candles.map((c, i) => {
                        const x = pad + i * stepX + stepX / 2;
                        const bull = c.close >= c.open;
                        const color = bull ? '#10b981' : '#f43f5e';
                        const bodyTop = scaleY(Math.max(c.open, c.close));
                        const bodyH = Math.max(2, Math.abs(scaleY(c.open) - scaleY(c.close)));
                        return (
                          <g key={i}>
                            <line x1={x} y1={scaleY(c.high)} x2={x} y2={scaleY(c.low)} stroke={color} strokeWidth="1.2" />
                            <rect x={x - stepX * 0.3} y={bodyTop} width={Math.max(2, stepX * 0.6)} height={bodyH} fill={color} rx="1" />
                          </g>
                        );
                      })}

                      {/* SMA 20 */}
                      {indicators.sma20 && (
                        <polyline
                          fill="none"
                          stroke="#fbbf24"
                          strokeWidth="1.5"
                          points={sma20
                            .map((v, i) => (v !== null ? `${pad + i * stepX + stepX / 2},${scaleY(v)}` : null))
                            .filter(Boolean)
                            .join(' ')}
                        />
                      )}

                      {/* SMA 50 */}
                      {indicators.sma50 && (
                        <polyline
                          fill="none"
                          stroke="#a78bfa"
                          strokeWidth="1.5"
                          points={sma50
                            .map((v, i) => (v !== null ? `${pad + i * stepX + stepX / 2},${scaleY(v)}` : null))
                            .filter(Boolean)
                            .join(' ')}
                        />
                      )}
                    </svg>
                  );
                })()}

                {/* RSI Strip */}
                {indicators.rsi && (
                  <div className="mt-3 pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                    <span className="text-slate-400">
                      RSI (14): <span className="text-cyan-300 font-bold">{selectedStock.rsi}</span>
                    </span>
                    <span className="text-slate-400">
                      Trend: <span className="text-white font-semibold">{selectedStock.trend}</span>
                    </span>
                    <span className="text-slate-400">
                      Invalidation SL: <span className="text-rose-400 font-bold">{formatINR(selectedStock.sl)}</span>
                    </span>
                  </div>
                )}
              </div>

              {/* Automatic Pattern Recognition Card */}
              <div className="bg-[#111827] border border-cyan-500/30 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <Sparkles className="w-4 h-4 text-cyan-400" />
                    Detected Pattern: {selectedStock.pattern} ({selectedStock.confidence}% Confidence)
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Confirmed on {timeframe} timeframe with volume spike {selectedStock.volSpike}x average. Entry trigger {formatINR(selectedStock.entry)}, Target 1 {formatINR(selectedStock.t1)}, Target 2 {formatINR(selectedStock.t2)}, Invalidation {formatINR(selectedStock.sl)}.
                  </p>
                </div>
                <span className="shrink-0 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-xs text-amber-300">
                  R:R {selectedStock.rr}
                </span>
              </div>
            </div>
          )}

          {/* ==================== 4. SCREENER & SCANNER ==================== */}
          {activeTab === 'screener' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-lg font-bold text-white flex items-center gap-2">
                    <Filter className="w-5 h-5 text-cyan-400" />
                    Stock Screener & Pattern Scanner
                  </h1>
                  <p className="text-xs text-slate-400">Multi-condition technical, volume & chart pattern rules</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => {
                      setScreenerTrend('Bullish');
                      setScreenerMinVolSpike(1.5);
                      setScreenerPattern('All');
                    }}
                    className="px-2.5 py-1 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs"
                  >
                    Bullish Momentum
                  </button>
                  <button
                    onClick={() => {
                      setScreenerTrend('All');
                      setScreenerPattern('Breakout Retest');
                      setScreenerMinVolSpike(0);
                    }}
                    className="px-2.5 py-1 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-xs"
                  >
                    Breakout Retests
                  </button>
                  <button
                    onClick={() => {
                      setScreenerUniverse('All');
                      setScreenerTrend('All');
                      setScreenerPattern('All');
                      setScreenerMinRsi(0);
                      setScreenerMaxRsi(100);
                      setScreenerMinVolSpike(0);
                    }}
                    className="px-2.5 py-1 rounded bg-slate-800 border border-slate-700 text-slate-300 text-xs"
                  >
                    Reset
                  </button>
                </div>
              </div>

              {/* Filter Controls */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">Universe</span>
                  <select
                    value={screenerUniverse}
                    onChange={(e) => setScreenerUniverse(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                  >
                    <option value="All">All (Nifty 500)</option>
                    <option value="F&O">NSE F&O Only</option>
                    <option value="Nifty 500">Nifty 500</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Trend</span>
                  <select
                    value={screenerTrend}
                    onChange={(e) => setScreenerTrend(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                  >
                    <option value="All">Any Trend</option>
                    <option value="Bullish">Bullish</option>
                    <option value="Bearish">Bearish</option>
                    <option value="Sideways">Sideways</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Pattern</span>
                  <select
                    value={screenerPattern}
                    onChange={(e) => setScreenerPattern(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                  >
                    <option value="All">Any Pattern</option>
                    <option value="Cup & Handle">Cup & Handle</option>
                    <option value="Ascending Triangle">Ascending Triangle</option>
                    <option value="Breakout Retest">Breakout Retest</option>
                    <option value="Bull Flag">Bull Flag</option>
                    <option value="Double Bottom">Double Bottom</option>
                    <option value="Head & Shoulders">Head & Shoulders</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Min Vol Spike (x)</span>
                  <input
                    type="number"
                    step="0.1"
                    value={screenerMinVolSpike}
                    onChange={(e) => setScreenerMinVolSpike(Number(e.target.value) || 0)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">Min RSI</span>
                  <input
                    type="number"
                    value={screenerMinRsi}
                    onChange={(e) => setScreenerMinRsi(Number(e.target.value) || 0)}
                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 font-mono text-white"
                  />
                </label>
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-semibold">Matched Scripts: {screenerResults.length}</span>
                </div>
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-900/70 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="p-3">Symbol</th>
                      <th className="p-3 text-right">LTP</th>
                      <th className="p-3 text-right">% Chg</th>
                      <th className="p-3 text-right">RSI</th>
                      <th className="p-3 text-right">Vol Spike</th>
                      <th className="p-3">Pattern</th>
                      <th className="p-3">Signal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {screenerResults.map((s) => (
                      <tr key={s.symbol} onClick={() => handleSelectStockForChart(s.symbol)} className="hover:bg-slate-800/40 cursor-pointer">
                        <td className="p-3 font-bold text-white">{s.symbol}</td>
                        <td className="p-3 text-right font-mono text-white">{formatINR(s.ltp)}</td>
                        <td className={`p-3 text-right font-mono ${s.pct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {s.pct >= 0 ? '+' : ''}
                          {s.pct.toFixed(2)}%
                        </td>
                        <td className="p-3 text-right font-mono text-cyan-300">{s.rsi}</td>
                        <td className="p-3 text-right font-mono text-amber-300">{s.volSpike}x</td>
                        <td className="p-3 text-slate-200">{s.pattern}</td>
                        <td className="p-3">
                          <SignalBadge signal={s.signal} />
                        </td>
                      </tr>
                    ))}
                    {screenerResults.length === 0 && (
                      <tr>
                        <td colSpan={7} className="p-6 text-center text-slate-400">
                          No stocks match the current filter criteria.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ==================== 5. FUNDAMENTALS ==================== */}
          {activeTab === 'fundamentals' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-lg font-bold text-white flex items-center gap-2">
                    <BookOpen className="w-5 h-5 text-cyan-400" />
                    Fundamental Analysis — {selectedStock.name}
                  </h1>
                  <p className="text-xs text-slate-400">Valuation, financial strength, shareholding & peer comparison</p>
                </div>
                <select
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-bold text-white"
                >
                  {STOCK_UNIVERSE.map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.symbol}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  ['Market Cap', `₹${(selectedStock.mcapCr / 1000).toFixed(1)}k Cr`],
                  ['P/E Ratio', selectedStock.pe],
                  ['P/B Ratio', selectedStock.pb],
                  ['ROE %', `${selectedStock.roe}%`],
                  ['ROCE %', `${selectedStock.roce}%`],
                  ['Div Yield', `${selectedStock.divYield}%`],
                ].map(([label, val]) => (
                  <div key={label} className="bg-[#111827] border border-slate-800 rounded-xl p-3">
                    <div className="text-[10px] text-slate-400 uppercase">{label}</div>
                    <div className="text-base font-mono font-bold text-white mt-1">{val}</div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Shareholding Pattern */}
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
                  <h2 className="text-sm font-semibold text-white">Shareholding Pattern</h2>
                  {[
                    { label: 'Promoters', pct: 50.3, color: 'bg-emerald-500' },
                    { label: 'FII / Foreign Inst.', pct: 22.1, color: 'bg-cyan-500' },
                    { label: 'DII / Mutual Funds', pct: 16.4, color: 'bg-indigo-500' },
                    { label: 'Public / Retail', pct: 11.2, color: 'bg-slate-500' },
                  ].map((sh) => (
                    <div key={sh.label} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-300">{sh.label}</span>
                        <span className="font-mono font-bold text-white">{sh.pct}%</span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                        <div className={`${sh.color} h-full`} style={{ width: `${sh.pct}%` }} />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Peer Comparison */}
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 overflow-x-auto">
                  <h2 className="text-sm font-semibold text-white mb-3">Peer Comparison</h2>
                  <table className="w-full text-xs text-left">
                    <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="pb-2">Company</th>
                        <th className="pb-2 text-right">PE</th>
                        <th className="pb-2 text-right">ROE</th>
                        <th className="pb-2 text-right">ROCE</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono">
                      {STOCK_UNIVERSE.slice(0, 5).map((p) => (
                        <tr key={p.symbol}>
                          <td className="py-2 font-sans font-semibold text-white">{p.symbol}</td>
                          <td className="py-2 text-right text-slate-300">{p.pe}</td>
                          <td className="py-2 text-right text-emerald-400">{p.roe}%</td>
                          <td className="py-2 text-right text-cyan-300">{p.roce}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ==================== 6. DERIVATIVES & F&O ==================== */}
          {activeTab === 'derivatives' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-lg font-bold text-white flex items-center gap-2">
                    <Layers className="w-5 h-5 text-cyan-400" />
                    Derivatives, Option Chain & Strategy Builder
                  </h1>
                  <p className="text-xs text-slate-400">NIFTY Weekly Expiry · Spot 24,685.40</p>
                </div>
                <div className="flex gap-2 text-xs font-mono">
                  <div className="px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-800">
                    PCR: <span className="text-emerald-400 font-bold">1.12</span>
                  </div>
                  <div className="px-3 py-1.5 rounded-lg bg-[#111827] border border-slate-800">
                    Max Pain: <span className="text-amber-300 font-bold">24,650</span>
                  </div>
                </div>
              </div>

              {/* Option Chain */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-xs text-center font-mono">
                  <thead className="bg-slate-900 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="p-2 text-left">Call Buildup</th>
                      <th className="p-2">OI</th>
                      <th className="p-2">IV</th>
                      <th className="p-2">Delta</th>
                      <th className="p-2 text-emerald-400">Call LTP</th>
                      <th className="p-2 bg-slate-800 text-white">Strike</th>
                      <th className="p-2 text-rose-400">Put LTP</th>
                      <th className="p-2">Delta</th>
                      <th className="p-2">IV</th>
                      <th className="p-2">OI</th>
                      <th className="p-2 text-right">Put Buildup</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {OPTION_CHAIN.map((r) => (
                      <tr key={r.strike} className={r.strike === 24700 ? 'bg-cyan-500/10' : 'hover:bg-slate-800/30'}>
                        <td className="p-2 text-left font-sans text-[10px] text-slate-300">{r.cBuildup}</td>
                        <td className="p-2 text-slate-300">{(r.cOI / 100000).toFixed(1)}L</td>
                        <td className="p-2 text-slate-400">{r.cIV}</td>
                        <td className="p-2 text-slate-400">{r.cDelta}</td>
                        <td className="p-2 font-bold text-emerald-400">{r.cLtp}</td>
                        <td className="p-2 font-bold text-white bg-slate-800/70">{r.strike}</td>
                        <td className="p-2 font-bold text-rose-400">{r.pLtp}</td>
                        <td className="p-2 text-slate-400">{r.pDelta}</td>
                        <td className="p-2 text-slate-400">{r.pIV}</td>
                        <td className="p-2 text-slate-300">{(r.pOI / 100000).toFixed(1)}L</td>
                        <td className="p-2 text-right font-sans text-[10px] text-slate-300">{r.pBuildup}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Options Payoff Builder */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-bold text-white">Options Payoff Calculator & Strategy Builder</h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={optStrategy}
                      onChange={(e) => setOptStrategy(e.target.value)}
                      className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-white"
                    >
                      <option>Iron Condor</option>
                      <option>Bull Call Spread</option>
                      <option>Bear Put Spread</option>
                      <option>Short Straddle</option>
                      <option>Short Strangle</option>
                    </select>
                    <label className="flex items-center gap-1.5 text-slate-400">
                      Lots:
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={optLots}
                        onChange={(e) => setOptLots(Math.max(1, Number(e.target.value) || 1))}
                        className="w-16 bg-slate-900 border border-slate-700 rounded px-2 py-1 font-mono text-white"
                      />
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                  <div className="bg-slate-900 rounded-lg p-3 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">MAX PROFIT</div>
                    <div className="text-emerald-400 font-bold text-base mt-1">{formatINR(payoffData.maxProfit, 0)}</div>
                  </div>
                  <div className="bg-slate-900 rounded-lg p-3 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">MAX LOSS</div>
                    <div className="text-rose-400 font-bold text-base mt-1">{formatINR(payoffData.maxLoss, 0)}</div>
                  </div>
                  <div className="bg-slate-900 rounded-lg p-3 border border-slate-800">
                    <div className="text-slate-400 text-[10px]">BREAKEVEN(S)</div>
                    <div className="text-amber-300 font-bold text-base mt-1">{payoffData.breakevens}</div>
                  </div>
                </div>

                {/* Payoff SVG Curve */}
                {(() => {
                  const w = 720;
                  const h = 190;
                  const pad = 28;
                  const pts = payoffData.points;
                  const maxY = Math.max(1000, ...pts.map((p) => p.pnl));
                  const minY = Math.min(-1000, ...pts.map((p) => p.pnl));
                  const sx = (i) => pad + (i / (pts.length - 1)) * (w - pad * 2);
                  const sy = (val) => h - pad - ((val - minY) / (maxY - minY)) * (h - pad * 2);
                  const zeroY = sy(0);
                  const poly = pts.map((p, i) => `${sx(i)},${sy(p.pnl)}`).join(' ');
                  return (
                    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto max-h-[220px]">
                      <line x1={pad} y1={zeroY} x2={w - pad} y2={zeroY} stroke="#475569" strokeDasharray="4 4" />
                      <polyline fill="none" stroke="#10b981" strokeWidth="2.5" points={poly} />
                      <text x={pad} y={h - 6} fill="#94a3b8" fontSize="10" fontFamily="monospace">24,100</text>
                      <text x={w / 2 - 18} y={h - 6} fill="#94a3b8" fontSize="10" fontFamily="monospace">24,700</text>
                      <text x={w - pad - 36} y={h - 6} fill="#94a3b8" fontSize="10" fontFamily="monospace">25,300</text>
                    </svg>
                  );
                })()}
              </div>
            </div>
          )}

          {/* ==================== 7. BACKTESTER ==================== */}
          {activeTab === 'backtester' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-lg font-bold text-white flex items-center gap-2">
                    <LineChart className="w-5 h-5 text-emerald-400" />
                    Strategy Backtesting & Validation
                  </h1>
                  <p className="text-xs text-slate-400">Includes brokerage, STT, GST, exchange charges & slippage toggle</p>
                </div>
                {btResult && (
                  <button
                    onClick={() => exportToCSV('backtest_trades.csv', btResult.tradeLog)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400" />
                    Download Trade Log CSV
                  </button>
                )}
              </div>

              <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-4 text-xs">
                <label className="flex items-center gap-2 text-slate-300">
                  Strategy:
                  <select
                    value={btStrategy}
                    onChange={(e) => setBtStrategy(e.target.value)}
                    className="bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-white"
                  >
                    <option>Breakout + Retest</option>
                    <option>SMA Crossover</option>
                    <option>RSI Pullback</option>
                    <option>MACD</option>
                    <option>Pattern-based</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 text-slate-300">
                  Capital ₹:
                  <input
                    type="number"
                    value={btCapital}
                    onChange={(e) => setBtCapital(Number(e.target.value) || 100000)}
                    className="w-28 bg-slate-900 border border-slate-700 rounded px-2 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={btIncludeCosts}
                    onChange={(e) => setBtIncludeCosts(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Include STT / GST / Slippage
                </label>
                <button
                  onClick={runBacktest}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run Backtest
                </button>
              </div>

              {btResult && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    {[
                      ['CAGR', `${btResult.cagr}%`, 'text-emerald-400'],
                      ['Total Return', `${btResult.totalReturn}%`, 'text-emerald-400'],
                      ['Sharpe Ratio', btResult.sharpe, 'text-cyan-300'],
                      ['Max Drawdown', `${btResult.maxDD}%`, 'text-rose-400'],
                      ['Win Rate', `${btResult.winRate}%`, 'text-amber-300'],
                      ['Profit Factor', btResult.pf, 'text-white'],
                    ].map(([label, val, cls]) => (
                      <div key={label} className="bg-[#111827] border border-slate-800 rounded-xl p-3">
                        <div className="text-[10px] text-slate-400 uppercase">{label}</div>
                        <div className={`text-lg font-mono font-bold mt-1 ${cls}`}>{val}</div>
                      </div>
                    ))}
                  </div>

                  {/* Equity Curve */}
                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
                    <h2 className="text-sm font-semibold text-white mb-2">Equity Curve</h2>
                    {(() => {
                      const w = 720;
                      const h = 160;
                      const pad = 24;
                      const c = btResult.curve;
                      const minV = Math.min(...c);
                      const maxV = Math.max(...c);
                      const pts = c
                        .map((v, i) => {
                          const x = pad + (i / (c.length - 1)) * (w - pad * 2);
                          const y = h - pad - ((v - minV) / Math.max(1, maxV - minV)) * (h - pad * 2);
                          return `${x},${y}`;
                        })
                        .join(' ');
                      return (
                        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto max-h-[190px]">
                          <polyline fill="none" stroke="#06b6d4" strokeWidth="2.5" points={pts} />
                        </svg>
                      );
                    })()}
                  </div>

                  {/* Pattern Horizon Stats */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {btResult.barStats.map((b) => (
                      <div key={b.horizon} className="bg-[#111827] border border-slate-800 rounded-xl p-3 flex items-center justify-between text-xs font-mono">
                        <span className="text-slate-400">{b.horizon} Hold</span>
                        <span className="text-white">Win {b.win}</span>
                        <span className="text-emerald-400 font-bold">{b.avgMove}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ==================== 8. PORTFOLIO & ALERTS ==================== */}
          {activeTab === 'portfolio' && (
            <div className="space-y-4">
              <h1 className="text-lg font-bold text-white flex items-center gap-2">
                <Briefcase className="w-5 h-5 text-cyan-400" />
                Portfolio, Risk, Trade Journal & Alerts
              </h1>

              {/* Holdings */}
              <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-x-auto">
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-white">Holdings Summary</h2>
                  <span className="text-xs font-mono text-emerald-400 font-bold">Portfolio Beta: 0.94</span>
                </div>
                <table className="w-full text-xs text-left font-mono">
                  <thead className="bg-slate-900/70 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="p-3 font-sans">Symbol</th>
                      <th className="p-3 text-right">Qty</th>
                      <th className="p-3 text-right">Avg Price</th>
                      <th className="p-3 text-right">LTP</th>
                      <th className="p-3 text-right">Current Value</th>
                      <th className="p-3 text-right">P&L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {holdings.map((h) => {
                      const val = h.qty * h.ltp;
                      const pnl = (h.ltp - h.avg) * h.qty;
                      return (
                        <tr key={h.symbol} className="hover:bg-slate-800/30">
                          <td className="p-3 font-sans font-bold text-white">{h.symbol}</td>
                          <td className="p-3 text-right text-slate-300">{h.qty}</td>
                          <td className="p-3 text-right text-slate-300">{formatINR(h.avg, 0)}</td>
                          <td className="p-3 text-right text-white">{formatINR(h.ltp)}</td>
                          <td className="p-3 text-right text-white">{formatINR(val, 0)}</td>
                          <td className={`p-3 text-right font-bold ${pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {pnl >= 0 ? '+' : ''}
                            {formatINR(pnl, 0)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Trade Journal */}
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
                  <h2 className="text-sm font-semibold text-white">Trade Journal</h2>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <input
                      value={newJournal.symbol}
                      onChange={(e) => setNewJournal((p) => ({ ...p, symbol: e.target.value.toUpperCase() }))}
                      placeholder="Symbol"
                      className="w-24 bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                    />
                    <select
                      value={newJournal.action}
                      onChange={(e) => setNewJournal((p) => ({ ...p, action: e.target.value }))}
                      className="bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                    >
                      <option>BUY</option>
                      <option>SELL</option>
                    </select>
                    <input
                      value={newJournal.reason}
                      onChange={(e) => setNewJournal((p) => ({ ...p, reason: e.target.value }))}
                      placeholder="Entry / Exit reason..."
                      className="flex-1 min-w-[140px] bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                    />
                    <button
                      onClick={() => {
                        if (!newJournal.reason.trim()) return;
                        setJournal((p) => [
                          { id: Date.now(), date: '2026-12-20', ...newJournal, pnl: 'Open' },
                          ...p,
                        ]);
                        setNewJournal({ symbol: '', action: 'BUY', reason: '' });
                      }}
                      className="px-3 py-1.5 rounded bg-emerald-500 text-slate-950 font-bold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="space-y-2">
                    {journal.map((j) => (
                      <div key={j.id} className="bg-slate-900/70 rounded-lg p-2.5 border border-slate-800 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-bold text-white">{j.symbol}</span>{' '}
                          <span className={j.action === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>{j.action}</span>
                          <div className="text-[11px] text-slate-400">{j.reason}</div>
                        </div>
                        <span className="font-mono text-slate-200">{j.pnl}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Alerts Manager */}
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Bell className="w-4 h-4 text-amber-400" />
                    Alerts Manager
                  </h2>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <input
                      value={newAlert.symbol}
                      onChange={(e) => setNewAlert((p) => ({ ...p, symbol: e.target.value.toUpperCase() }))}
                      className="w-24 bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                    />
                    <input
                      value={newAlert.condition}
                      onChange={(e) => setNewAlert((p) => ({ ...p, condition: e.target.value }))}
                      className="flex-1 min-w-[140px] bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-white"
                    />
                    <button
                      onClick={() => {
                        if (!newAlert.condition.trim()) return;
                        setAlerts((p) => [{ id: Date.now(), ...newAlert, active: true }, ...p]);
                      }}
                      className="px-3 py-1.5 rounded bg-cyan-500 text-slate-950 font-bold"
                    >
                      Add
                    </button>
                  </div>
                  <div className="space-y-2">
                    {alerts.map((a) => (
                      <div key={a.id} className="bg-slate-900/70 rounded-lg p-2.5 border border-slate-800 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-bold text-white">{a.symbol}</span>{' '}
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300">{a.type}</span>
                          <div className="text-[11px] text-slate-400 mt-0.5">{a.condition}</div>
                        </div>
                        <button
                          onClick={() => setAlerts((p) => p.filter((x) => x.id !== a.id))}
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#0d1320]/95 backdrop-blur border-t border-slate-800 flex items-center justify-around px-1 py-1.5">
        {navItems.slice(0, 5).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 rounded text-[10px] ${
                active ? 'text-emerald-400 font-semibold' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[60px]">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
        <button
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center gap-0.5 px-2 py-1 rounded text-[10px] text-slate-400"
        >
          <Menu className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Flattrade Oracle Feed Info Modal */}
      {feedModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
          <div className="bg-[#111827] border border-slate-700 rounded-xl max-w-lg w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Server className="w-4 h-4 text-cyan-400" />
                Connect Flattrade Oracle Live Feed
              </h3>
              <button onClick={() => setFeedModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              TradeDesk is currently running in <span className="text-amber-300 font-semibold">Simulated Demo Mode</span>. Your Oracle Cloud publisher (<span className="font-mono text-cyan-300">140.245.0.246</span>) stays decoupled from this UI so your Flattrade static-IP session is never interrupted.
            </p>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 text-[11px] font-mono text-emerald-300 overflow-x-auto">
              {`# Expected JSON feed contract (latest_ticks.json)\n{\n  "source_ip": "140.245.0.246",\n  "updated_at": "2026-12-20T09:30:00Z",\n  "ticks": {\n    "NIFTY": { "ltp": 24685.4, "volume": 124500 }\n  }\n}`}
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setFeedModalOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-bold"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}