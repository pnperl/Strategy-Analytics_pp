import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, RefreshCw, ShieldCheck, X } from 'lucide-react';

type LedState = 'live' | 'syncing' | 'standby' | 'cooldown' | 'degraded' | 'idle';

interface ServiceItem {
  label: string;
  status: LedState;
  detail: string;
  lastAt: string | null;
  intervalSec: number;
  cacheAgeSec?: number | null;
  cacheHits?: number;
  dedupeHits?: number;
  fastPathSkips?: number;
  cooldownSec?: number;
}

interface ServicesPayload {
  ok: boolean;
  checkedAt: string;
  market: {
    indexOpen: boolean;
    mcxOpen: boolean;
    anyOpen: boolean;
    label: string;
    istTime: string;
  };
  services: {
    quotes: ServiceItem;
    groww: ServiceItem;
    news: ServiceItem;
    brackets: ServiceItem;
    ai: ServiceItem;
    kite?: ServiceItem;
    nseMcp?: ServiceItem;
  };
}

const LED_STYLE: Record<LedState, { dot: string; ring: string; badge: string; text: string }> = {
  live: {
    dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]',
    ring: 'bg-emerald-400/40 animate-ping',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    text: 'LIVE',
  },
  syncing: {
    dot: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]',
    ring: 'bg-amber-400/40 animate-ping',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    text: 'SYNC',
  },
  standby: {
    dot: 'bg-sky-400/80 shadow-[0_0_6px_rgba(56,189,248,0.6)]',
    ring: '',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    text: 'ECO',
  },
  cooldown: {
    dot: 'bg-amber-500 shadow-[0_0_7px_rgba(245,158,11,0.8)]',
    ring: '',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    text: 'COOL',
  },
  degraded: {
    dot: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.85)]',
    ring: 'bg-rose-400/40 animate-ping',
    badge: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    text: 'WARN',
  },
  idle: {
    dot: 'bg-slate-500',
    ring: '',
    badge: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
    text: 'IDLE',
  },
};

function fmtAgo(iso: string | null): string {
  if (!iso) return '—';
  const sec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ${min % 60}m ago`;
}

function fmtInterval(sec: number): string {
  if (sec >= 3600) return `every ${Math.round(sec / 3600)}h`;
  if (sec >= 60) return `every ${Math.round(sec / 60)}m`;
  return `every ${sec}s`;
}

export const ServiceStatusLeds: React.FC = () => {
  const [data, setData] = useState<ServicesPayload | null>(null);
  const [open, setOpen] = useState(false);
  const [refreshingNews, setRefreshingNews] = useState(false);
  const [newsCooldown, setNewsCooldown] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/services/status', { cache: 'no-store' });
      if (!resp.ok) return;
      const json = (await resp.json()) as ServicesPayload;
      if (json.ok) setData(json);
    } catch {
      // silent retry on next poll
    }
  }, []);

  // Visibility-aware light polling (15s while open tab, paused when hidden)
  useEffect(() => {
    fetchStatus();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      fetchStatus();
    }, 15_000);
    const onVis = () => {
      if (!document.hidden) fetchStatus();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [fetchStatus]);

  useEffect(() => {
    if (newsCooldown <= 0) return;
    const t = window.setInterval(() => setNewsCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [newsCooldown]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleNewsRefresh = async () => {
    if (refreshingNews || newsCooldown > 0) return;
    setRefreshingNews(true);
    try {
      const resp = await fetch('/api/news?force=1', { cache: 'no-store' });
      if (resp.ok) {
        const json = await resp.json();
        setNewsCooldown(Number(json.cooldownRemainingSec) || 60);
        // Broadcast to embedded TradeDesk news widgets
        window.dispatchEvent(new CustomEvent('td-news-updated'));
      }
      await fetchStatus();
    } finally {
      setRefreshingNews(false);
    }
  };

  const items: Array<{ key: string; short: string; item: ServiceItem }> = data
    ? [
        { key: 'quotes', short: 'Q', item: data.services.quotes },
        { key: 'groww', short: 'G', item: data.services.groww },
        { key: 'news', short: 'N', item: data.services.news },
        { key: 'brackets', short: 'B', item: data.services.brackets },
        { key: 'ai', short: 'AI', item: data.services.ai },
        ...(data.services.kite ? [{ key: 'kite', short: 'Z', item: data.services.kite }] : []),
        ...(data.services.nseMcp ? [{ key: 'nseMcp', short: 'NSE', item: data.services.nseMcp }] : []),
      ]
    : [];

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) fetchStatus();
        }}
        title={
          data
            ? `Background services · ${data.market.label} (${data.market.istTime}) — click for details`
            : 'Background services status'
        }
        aria-label="Background running services status"
        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-100 dark:bg-[#0f1623] hover:bg-slate-200 dark:hover:bg-[#19253b] border border-slate-200 dark:border-[#23314c] transition cursor-pointer"
      >
        {items.length > 0 ? (
          items.map(({ key, short, item }) => {
            const st = LED_STYLE[item.status] || LED_STYLE.idle;
            return (
              <span
                key={key}
                title={`${item.label}: ${st.text} — ${item.detail}`}
                className="inline-flex items-center gap-1"
              >
                <span className="relative inline-flex h-2 w-2 items-center justify-center">
                  {st.ring && <span className={`absolute inline-flex h-full w-full rounded-full ${st.ring}`} />}
                  <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${st.dot}`} />
                </span>
                <span className="text-[9px] font-mono-num font-bold tracking-tight text-slate-600 dark:text-slate-400 hidden xl:inline">
                  {short}
                </span>
              </span>
            );
          })
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400 animate-pulse" />
            <span className="text-[10px] font-mono-num text-slate-500">SVCs</span>
          </span>
        )}
      </button>

      {open && (
        <div className="td-pop-in absolute right-0 top-full mt-2 w-[320px] max-w-[92vw] rounded-xl bg-[#0d1422]/98 backdrop-blur-md border border-[#2b3c5e] shadow-2xl z-50 overflow-hidden text-slate-100">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#1d2b45] bg-[#0a101c]">
            <div className="flex items-center gap-2">
              <Activity className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-xs font-bold tracking-tight">Background Services</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 cursor-pointer"
              aria-label="Close services panel"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {data && (
            <div className="px-3.5 py-2 bg-[#111b2e]/80 border-b border-[#1d2b45] flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                <span
                  className={`h-2 w-2 rounded-full ${
                    data.market.anyOpen
                      ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                      : 'bg-sky-400'
                  }`}
                />
                {data.market.label}
              </span>
              <span className="font-mono-num text-slate-400">{data.market.istTime}</span>
            </div>
          )}

          <div className="p-2.5 space-y-1.5">
            {items.map(({ key, item }) => {
              const st = LED_STYLE[item.status] || LED_STYLE.idle;
              return (
                <div
                  key={key}
                  className="flex items-start justify-between gap-2.5 px-2.5 py-2 rounded-lg bg-[#131d31]/80 border border-[#1f2e48] hover:border-[#2e4469] transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="relative inline-flex h-2 w-2 shrink-0 items-center justify-center">
                        {st.ring && <span className={`absolute inline-flex h-full w-full rounded-full ${st.ring}`} />}
                        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${st.dot}`} />
                      </span>
                      <span className="text-[11px] font-semibold text-slate-100 truncate">{item.label}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono-num mt-0.5 pl-4">
                      {item.detail}
                    </div>
                    <div className="text-[9.5px] text-slate-500 font-mono-num mt-0.5 pl-4">
                      {fmtInterval(item.intervalSec)}
                      {item.lastAt ? ` · last ${fmtAgo(item.lastAt)}` : ''}
                    </div>
                  </div>
                  <span className={`shrink-0 text-[9px] font-mono-num font-bold px-1.5 py-0.5 rounded border ${st.badge}`}>
                    {st.text}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="px-3.5 py-2.5 border-t border-[#1d2b45] bg-[#0a101c] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
              <ShieldCheck className="w-3 h-3 text-amber-400 shrink-0" />
              Rate-limit &amp; token guarded
            </span>
            <button
              type="button"
              disabled={refreshingNews || newsCooldown > 0}
              onClick={handleNewsRefresh}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#162238] hover:bg-[#1e2f4d] disabled:opacity-50 border border-[#293d61] text-[10px] font-semibold text-slate-100 transition cursor-pointer"
              title="Refresh live news RSS (60s cooldown protects rate limits)"
            >
              <RefreshCw className={`w-3 h-3 ${refreshingNews ? 'animate-spin text-amber-400' : ''}`} />
              {newsCooldown > 0 ? `News ${newsCooldown}s` : 'Sync News'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
