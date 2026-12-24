import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Maximize2, Minimize2 } from 'lucide-react';
import {
  type Candle,
  type FnoSymbolSpec,
  type MultiTfSrReport,
  type OptionLeg,
  type TimeframeKey,
  calcBollinger,
  calcEMA,
  calcMACD,
  calcRSI,
  calcVWAP,
  formatOptPx,
  generateSyntheticCandles,
  toHeikinAshi,
} from '../../lib/fnoCore';
import { exportCanvasPng, exportCsv } from '../../lib/exportUtils';

interface MultiTfChartPanelProps {
  spec: FnoSymbolSpec;
  spot: number;
  dayChgPct: number;
  activeOptionLeg: OptionLeg | null;
  onClearOptionLeg: () => void;
  srReport: MultiTfSrReport;
  liveFeedEnabled: boolean;
}

const TFS: TimeframeKey[] = ['1m', '5m', '15m', '60m'];

export const MultiTfChartPanel: React.FC<MultiTfChartPanelProps> = ({
  spec,
  spot,
  dayChgPct,
  activeOptionLeg,
  onClearOptionLeg,
  srReport,
  liveFeedEnabled,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const loadedKeyRef = useRef<string>('');
  const [tf, setTf] = useState<TimeframeKey>('5m');
  const [heikinAshi, setHeikinAshi] = useState(false);
  const [showEma, setShowEma] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showBb, setShowBb] = useState(false);
  const [showRsi, setShowRsi] = useState(true);
  const [showMacd, setShowMacd] = useState(false);
  const [rawCandles, setRawCandles] = useState<Candle[]>([]);
  const [candleSource, setCandleSource] = useState('Sample Intraday');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [wrapSize, setWrapSize] = useState<{ w: number; h: number }>({ w: 760, h: 430 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      // Ignore hidden (0x0) or transient narrow measurements so chart never shrinks unexpectedly
      if (r.width < 120 || (isFullscreen && r.height < 120)) return;
      setWrapSize((prev) =>
        Math.abs(prev.w - r.width) > 1 || Math.abs(prev.h - r.height) > 1
          ? { w: Math.round(r.width), h: Math.round(r.height) }
          : prev
      );
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    const t = window.setTimeout(sync, 120);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', sync);
      ro.disconnect();
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  const activeLegKey = activeOptionLeg
    ? `${activeOptionLeg.contractSymbol}|${activeOptionLeg.strike}|${activeOptionLeg.type}|${activeOptionLeg.token || ''}|${activeOptionLeg.exchange || ''}`
    : '';
  const liveFetchKey = `${spec.id}|${tf}|${activeLegKey}|${liveFeedEnabled ? 'live' : 'sample'}`;

  // Live candle fetch — decoupled from rapid spot/dayChgPct ticks so transient errors never wipe loaded candles
  useEffect(() => {
    if (!liveFeedEnabled) return;
    let cancelled = false;
    const isNewKey = loadedKeyRef.current !== liveFetchKey;
    if (isNewKey) {
      loadedKeyRef.current = liveFetchKey;
      setRawCandles([]);
      setCandleSource('Loading live candles…');
    }

    const loadLive = async () => {
      try {
        const qs = new URLSearchParams({ symbol: spec.id, interval: tf, mode: 'groww' });
        if (activeOptionLeg) {
          qs.set('contract', activeOptionLeg.contractSymbol);
          qs.set('strike', String(activeOptionLeg.strike));
          qs.set('type', activeOptionLeg.type);
          if (activeOptionLeg.token) qs.set('token', activeOptionLeg.token);
          if (activeOptionLeg.exchange) qs.set('exchange', activeOptionLeg.exchange);
        }
        const resp = await fetch(`/api/candles?${qs.toString()}`, { cache: 'no-store' });
        const data = await resp.json().catch(() => null);
        if (cancelled) return;
        if (resp.ok && data?.ok && !data?.synthetic && Array.isArray(data.candles) && data.candles.length >= 5) {
          setRawCandles(data.candles);
          setCandleSource(`${data.sourceLabel || 'Groww Live'} (${data.candles.length} bars)`);
        } else if (isNewKey) {
          setRawCandles([]);
          setCandleSource(`Unavailable (${data?.reason || data?.error || 'Live candles failed'})`);
        }
      } catch {
        if (!cancelled && isNewKey) {
          setRawCandles([]);
          setCandleSource('Unavailable (Live candle fetch failed)');
        }
      }
    };
    void loadLive();
    const timer = window.setInterval(() => {
      void loadLive();
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveFetchKey]);

  // Sample simulation mode only
  useEffect(() => {
    if (liveFeedEnabled) return;
    loadedKeyRef.current = liveFetchKey;
    if (activeOptionLeg) {
      const seed = activeOptionLeg.strike + (activeOptionLeg.type === 'CE' ? 11 : 37);
      setRawCandles(
        generateSyntheticCandles(
          activeOptionLeg.ltp,
          tf,
          96,
          seed,
          0.022,
          activeOptionLeg.chgPct
        )
      );
      setCandleSource('SAMPLE Contract Series (Synthetic)');
    } else {
      const seed = spec.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
      setRawCandles(
        generateSyntheticCandles(
          spot,
          tf,
          96,
          seed,
          spec.segment === 'MCX_ENERGY' ? 0.0045 : 0.0028,
          dayChgPct
        )
      );
      setCandleSource('SAMPLE Intraday (Synthetic)');
    }
  }, [liveFeedEnabled, liveFetchKey, spec.id, spec.segment, tf, spot, dayChgPct, activeOptionLeg]);

  const bars = useMemo(() => (heikinAshi ? toHeikinAshi(rawCandles) : rawCandles), [rawCandles, heikinAshi]);

  const indicators = useMemo(() => {
    const closes = bars.map((b) => b.c);
    return {
      ema9: calcEMA(closes, 9),
      ema21: calcEMA(closes, 21),
      vwap: calcVWAP(bars),
      bb: calcBollinger(closes, 20, 2),
      rsi: calcRSI(closes, 14),
      macd: calcMACD(closes, 12, 26, 9),
    };
  }, [bars]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const isDark = document.documentElement.classList.contains('dark');
    const bg = isDark ? '#0a0f1a' : '#ffffff';
    const grid = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.08)';
    const txt = isDark ? '#94a3b8' : '#475569';
    const up = '#10b981';
    const dn = '#ef4444';

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(240, wrapSize.w || 760);
    const defaultH = showRsi && showMacd ? 490 : showRsi || showMacd ? 430 : 350;
    const height = isFullscreen ? Math.max(360, wrapSize.h || defaultH) : defaultH;

    // Only reallocate backing buffer when dimensions or DPR actually change (never on mouse hover)
    if (
      canvasSizeRef.current.w !== width ||
      canvasSizeRef.current.h !== height ||
      canvasSizeRef.current.dpr !== dpr
    ) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = '100%';
      canvas.style.height = `${height}px`;
      canvasSizeRef.current = { w: width, h: height, dpr };
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    if (!bars.length) {
      ctx.fillStyle = txt;
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(candleSource || 'No candles available', width / 2, height / 2);
      return;
    }

    const padL = 10;
    const padR = 72;
    const padT = 16;
    const padB = 22;
    const plotW = Math.max(80, width - padL - padR);
    const oscH = 68;
    const oscCount = (showRsi ? 1 : 0) + (showMacd ? 1 : 0);
    const mainH = height - padT - padB - oscCount * (oscH + 14);

    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i].l < minP) minP = bars[i].l;
      if (bars[i].h > maxP) maxP = bars[i].h;
      if (showBb && indicators.bb.upper[i] != null && indicators.bb.lower[i] != null) {
        maxP = Math.max(maxP, indicators.bb.upper[i] as number);
        minP = Math.min(minP, indicators.bb.lower[i] as number);
      }
    }
    const span = Math.max(maxP - minP, minP * 0.004, 0.5);
    minP -= span * 0.08;
    maxP += span * 0.08;
    const yOf = (p: number) => padT + ((maxP - p) / (maxP - minP)) * mainH;
    const xStep = plotW / bars.length;
    const xOf = (i: number) => padL + i * xStep + xStep / 2;

    // Grid & price axis
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    for (let g = 0; g <= 5; g++) {
      const val = minP + ((maxP - minP) * g) / 5;
      const y = yOf(val);
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();
      ctx.fillStyle = txt;
      ctx.fillText(val >= 1000 ? val.toFixed(0) : val.toFixed(2), width - padR + 6, y + 3);
    }

    // Verified S&R overlay lines (spot charts only)
    if (!activeOptionLeg) {
      for (const z of [...srReport.supports.slice(0, 2), ...srReport.resistances.slice(0, 2)]) {
        if (z.level < minP || z.level > maxP) continue;
        const y = yOf(z.level);
        ctx.save();
        ctx.setLineDash(z.strength === 'STRONG' ? [5, 3] : [2, 3]);
        ctx.strokeStyle = z.kind === 'RESISTANCE' ? 'rgba(239,68,68,0.55)' : 'rgba(16,185,129,0.55)';
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(width - padR, y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Bollinger Bands
    if (showBb) {
      const drawLine = (arr: Array<number | null>, color: string, widthPx = 1) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = widthPx;
        ctx.beginPath();
        let started = false;
        arr.forEach((v, i) => {
          if (v == null) return;
          const x = xOf(i);
          const y = yOf(v);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else ctx.lineTo(x, y);
        });
        ctx.stroke();
      };
      drawLine(indicators.bb.upper, 'rgba(96,165,250,0.65)');
      drawLine(indicators.bb.lower, 'rgba(96,165,250,0.65)');
      drawLine(indicators.bb.mid, 'rgba(96,165,250,0.35)');
    }

    // Candles (clipped to main plot pane so bars never spill into price axis or oscillators)
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, mainH);
    ctx.clip();
    const bodyW = Math.max(1.2, Math.min(12, xStep * 0.68));
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const cx = xOf(i);
      const isBull = b.c >= b.o;
      ctx.strokeStyle = isBull ? up : dn;
      ctx.fillStyle = isBull ? up : dn;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, yOf(b.h));
      ctx.lineTo(cx, yOf(b.l));
      ctx.stroke();
      const top = yOf(Math.max(b.o, b.c));
      const bot = yOf(Math.min(b.o, b.c));
      ctx.fillRect(cx - bodyW / 2, top, bodyW, Math.max(1.5, bot - top));
    }
    ctx.restore();

    // Overlays
    const plotSeries = (arr: Array<number | null>, color: string, lw = 1.4) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      let ok = false;
      arr.forEach((v, i) => {
        if (v == null) return;
        const x = xOf(i);
        const y = yOf(v);
        if (!ok) {
          ctx.moveTo(x, y);
          ok = true;
        } else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };
    if (showEma) {
      plotSeries(indicators.ema9, '#f59e0b', 1.4);
      plotSeries(indicators.ema21, '#a78bfa', 1.4);
    }
    if (showVwap) {
      plotSeries(indicators.vwap, '#38bdf8', 1.3);
    }

    // RSI sub-pane
    let nextTop = padT + mainH + 14;
    if (showRsi) {
      ctx.strokeStyle = grid;
      ctx.strokeRect(padL, nextTop, plotW, oscH);
      const yR = (v: number) => nextTop + ((100 - v) / 100) * oscH;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(239,68,68,0.4)';
      ctx.beginPath();
      ctx.moveTo(padL, yR(70));
      ctx.lineTo(padL + plotW, yR(70));
      ctx.stroke();
      ctx.strokeStyle = 'rgba(16,185,129,0.4)';
      ctx.beginPath();
      ctx.moveTo(padL, yR(30));
      ctx.lineTo(padL + plotW, yR(30));
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let ok = false;
      indicators.rsi.forEach((v, i) => {
        if (v == null) return;
        if (!ok) {
          ctx.moveTo(xOf(i), yR(v));
          ok = true;
        } else ctx.lineTo(xOf(i), yR(v));
      });
      ctx.stroke();
      ctx.fillStyle = txt;
      ctx.fillText('RSI 14', padL + 4, nextTop + 11);
      const lastR = indicators.rsi[indicators.rsi.length - 1];
      if (lastR != null) ctx.fillText(lastR.toFixed(1), width - padR + 6, yR(lastR) + 3);
      nextTop += oscH + 14;
    }

    // MACD sub-pane
    if (showMacd) {
      ctx.strokeStyle = grid;
      ctx.strokeRect(padL, nextTop, plotW, oscH);
      const vals = indicators.macd.hist.filter((v): v is number => v != null);
      const maxAbs = Math.max(0.01, ...vals.map((v) => Math.abs(v)));
      const yM = (v: number) => nextTop + oscH / 2 - (v / maxAbs) * (oscH * 0.42);
      indicators.macd.hist.forEach((v, i) => {
        if (v == null) return;
        ctx.fillStyle = v >= 0 ? 'rgba(16,185,129,0.65)' : 'rgba(239,68,68,0.65)';
        const y0 = yM(0);
        const y1 = yM(v);
        ctx.fillRect(xOf(i) - bodyW / 2, Math.min(y0, y1), bodyW, Math.max(1, Math.abs(y1 - y0)));
      });
      ctx.fillStyle = txt;
      ctx.fillText('MACD (12,26,9)', padL + 4, nextTop + 11);
    }

    // Hover crosshair
    if (hoverIdx !== null && bars[hoverIdx]) {
      const cx = xOf(hoverIdx);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = isDark ? 'rgba(248,250,252,0.35)' : 'rgba(15,23,42,0.35)';
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, height - padB);
      ctx.stroke();
      ctx.restore();
    }
  }, [bars, indicators, showEma, showVwap, showBb, showRsi, showMacd, hoverIdx, srReport, activeOptionLeg, isFullscreen, wrapSize, candleSource]);

  const activeBar = hoverIdx !== null && bars[hoverIdx] ? bars[hoverIdx] : bars[bars.length - 1];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      <div
        className={
          isFullscreen
            ? 'fixed inset-0 z-[90] bg-white dark:bg-[#080d18] p-3 sm:p-4 flex flex-col gap-2.5 overflow-hidden td-pop-in'
            : 'xl:col-span-8 space-y-2.5'
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            {TFS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTf(t)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-mono-num font-semibold border cursor-pointer transition ${
                  tf === t
                    ? 'bg-amber-500 text-slate-950 border-amber-500'
                    : 'bg-white dark:bg-[#131c2e] border-slate-300 dark:border-[#23314c] text-slate-700 dark:text-slate-300'
                }`}
              >
                {t}
              </button>
            ))}
            <span className="h-4 w-px bg-slate-300 dark:bg-[#23314c] mx-1" />
            {[
              { label: 'Heikin-Ashi', on: heikinAshi, toggle: () => setHeikinAshi((v) => !v) },
              { label: 'EMA 9/21', on: showEma, toggle: () => setShowEma((v) => !v) },
              { label: 'VWAP', on: showVwap, toggle: () => setShowVwap((v) => !v) },
              { label: 'BB', on: showBb, toggle: () => setShowBb((v) => !v) },
              { label: 'RSI 14', on: showRsi, toggle: () => setShowRsi((v) => !v) },
              { label: 'MACD', on: showMacd, toggle: () => setShowMacd((v) => !v) },
            ].map((ctl) => (
              <button
                key={ctl.label}
                type="button"
                onClick={ctl.toggle}
                className={`px-2 py-1 rounded-md text-[11px] font-medium border cursor-pointer transition ${
                  ctl.on
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                    : 'bg-white dark:bg-[#131c2e] border-slate-300 dark:border-[#23314c] text-slate-600 dark:text-slate-400'
                }`}
              >
                {ctl.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>{activeOptionLeg ? activeOptionLeg.contractSymbol : `${spec.id} Spot`}</span>
            <span aria-hidden="true">·</span>
            <span>{candleSource}</span>
            {activeOptionLeg && (
              <button
                type="button"
                onClick={onClearOptionLeg}
                className="text-amber-600 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
              >
                Back to Spot
              </button>
            )}
            <button
              type="button"
              disabled={!bars.length}
              onClick={() => {
                if (!canvasRef.current) return;
                const tag = activeOptionLeg ? activeOptionLeg.contractSymbol : spec.id;
                exportCanvasPng(canvasRef.current, `${tag}_${tf}.png`);
              }}
              title="Export chart as PNG image"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#2a3b5c] bg-slate-100 dark:bg-[#131c2e] hover:bg-slate-200 dark:hover:bg-[#1c2840] text-slate-700 dark:text-slate-200 font-semibold cursor-pointer disabled:opacity-40 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">PNG</span>
            </button>
            <button
              type="button"
              disabled={!bars.length}
              onClick={() => {
                const tag = activeOptionLeg ? activeOptionLeg.contractSymbol : spec.id;
                exportCsv(`${tag}_${tf}_candles.csv`, [
                  ['TimestampISO', 'Open', 'High', 'Low', 'Close', 'Volume'],
                  ...bars.map((b) => [new Date(b.t).toISOString(), b.o, b.h, b.l, b.c, b.v]),
                ]);
              }}
              title="Export candle data as CSV"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#2a3b5c] bg-slate-100 dark:bg-[#131c2e] hover:bg-slate-200 dark:hover:bg-[#1c2840] text-slate-700 dark:text-slate-200 font-semibold cursor-pointer disabled:opacity-40 transition"
            >
              <span className="hidden sm:inline">CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand chart to fullscreen'}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#2a3b5c] bg-slate-100 dark:bg-[#131c2e] hover:bg-slate-200 dark:hover:bg-[#1c2840] text-slate-700 dark:text-slate-200 font-semibold cursor-pointer transition"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
            </button>
          </div>
        </div>

        <div className={`border border-slate-200 dark:border-[#23314c] rounded-lg overflow-hidden bg-white dark:bg-[#0a0f1a] ${isFullscreen ? 'flex-1 flex flex-col min-h-0' : ''}`}>
          {activeBar && (
            <div className="flex flex-wrap items-center gap-3 px-3 py-1.5 text-[11px] font-mono-num border-b border-slate-200 dark:border-[#1c2840] text-slate-600 dark:text-slate-300">
              <span>O <strong className="text-slate-900 dark:text-slate-100">{formatOptPx(activeBar.o)}</strong></span>
              <span>H <strong className="text-slate-900 dark:text-slate-100">{formatOptPx(activeBar.h)}</strong></span>
              <span>L <strong className="text-slate-900 dark:text-slate-100">{formatOptPx(activeBar.l)}</strong></span>
              <span>C <strong className={activeBar.c >= activeBar.o ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{formatOptPx(activeBar.c)}</strong></span>
              <span className="text-slate-500">{new Date(activeBar.t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })} IST</span>
            </div>
          )}
          <div ref={wrapRef} className={`w-full relative ${isFullscreen ? 'flex-1 min-h-[320px]' : ''}`}>
            <canvas
              ref={canvasRef}
              onMouseMove={(e) => {
                if (!bars.length) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left - 10;
                const plotW = Math.max(80, rect.width - 82);
                const idx = Math.max(0, Math.min(bars.length - 1, Math.floor((x / plotW) * bars.length)));
                setHoverIdx(idx);
              }}
              onMouseLeave={() => setHoverIdx(null)}
              className="block w-full cursor-crosshair"
            />
          </div>
        </div>
      </div>

      {/* Verified Multi-Timeframe S&R Engine */}
      <div className="xl:col-span-4 space-y-3">
        <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623] p-3.5 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">
              Verified Multi-TF S&amp;R Zones{spec.marketGroup === 'MCX' ? ' (proxy candles)' : ''}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Aggregates 5m, 15m, 1H, 1D pivots &amp; OI walls with ±{spec.srBufferPct}% volatility buffer
              {spec.marketGroup === 'MCX' ? ' · derived from rescaled Yahoo futures proxy candles.' : '.'}
            </p>
          </div>

          {srReport.warning && (
            <div className="rounded-md bg-amber-500/12 border border-amber-500/35 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              {srReport.warning}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono-num">
            <div className="rounded-md border border-slate-200 dark:border-[#23314c] p-2">
              <div className="text-slate-500 text-[10px]">Nearest R1</div>
              <div className="font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                {srReport.nearestResistance ? formatOptPx(srReport.nearestResistance.level) : '–'}
              </div>
              <div className="text-[10px] text-slate-500">
                {srReport.distToR1Pct !== null ? `+${srReport.distToR1Pct.toFixed(2)}% away` : '–'}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 dark:border-[#23314c] p-2">
              <div className="text-slate-500 text-[10px]">Nearest S1</div>
              <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                {srReport.nearestSupport ? formatOptPx(srReport.nearestSupport.level) : '–'}
              </div>
              <div className="text-[10px] text-slate-500">
                {srReport.distToS1Pct !== null ? `-${srReport.distToS1Pct.toFixed(2)}% away` : '–'}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">Resistance Levels</div>
            {srReport.resistances.length === 0 ? (
              <div className="text-[11px] text-slate-500">No major resistance zones above spot.</div>
            ) : (
              srReport.resistances.map((z, i) => (
                <div
                  key={`r_${i}`}
                  className="flex items-center justify-between text-[11px] font-mono-num px-2.5 py-1.5 rounded border border-slate-200/80 dark:border-[#1f2d45] bg-slate-50 dark:bg-[#131c2e]"
                >
                  <div>
                    <span className="font-bold text-slate-900 dark:text-slate-100">R{i + 1} · {formatOptPx(z.level)}</span>
                    <span className="ml-2 text-[10px] font-sans text-slate-500">
                      {z.strength} · {z.timeframes.join(', ')} ({z.touches}x)
                    </span>
                  </div>
                  <span className="text-rose-600 dark:text-rose-400">+{z.distancePct.toFixed(2)}%</span>
                </div>
              ))
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Support Levels</div>
            {srReport.supports.length === 0 ? (
              <div className="text-[11px] text-slate-500">No major support zones below spot.</div>
            ) : (
              srReport.supports.map((z, i) => (
                <div
                  key={`s_${i}`}
                  className="flex items-center justify-between text-[11px] font-mono-num px-2.5 py-1.5 rounded border border-slate-200/80 dark:border-[#1f2d45] bg-slate-50 dark:bg-[#131c2e]"
                >
                  <div>
                    <span className="font-bold text-slate-900 dark:text-slate-100">S{i + 1} · {formatOptPx(z.level)}</span>
                    <span className="ml-2 text-[10px] font-sans text-slate-500">
                      {z.strength} · {z.timeframes.join(', ')} ({z.touches}x)
                    </span>
                  </div>
                  <span className="text-emerald-600 dark:text-emerald-400">{z.distancePct.toFixed(2)}%</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
