import { useCallback, useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, FlaskConical, Radio, RefreshCw, Server, Terminal, WifiOff, X } from 'lucide-react';

interface KiteStatusPayload {
  ok?: boolean;
  enabled: boolean;
  available: boolean;
  authenticated: boolean;
  active: boolean;
  bin: string;
  reason: string;
  checkedAt: string | null;
}

interface NseMcpEndpointPayload {
  url: string;
  available: boolean;
  latencyMs: number | null;
  checkedAt: string | null;
  lastError: string | null;
}

interface NseMcpStatusPayload {
  ok?: boolean;
  enabled: boolean;
  active: boolean;
  bhavcopy: NseMcpEndpointPayload;
  live: NseMcpEndpointPayload;
  checkedAt: string | null;
}

export type FeedMode = 'yahoo' | 'groww' | 'flattrade' | 'sample' | 'eod';

interface LiveFeedModalProps {
  open: boolean;
  onClose: () => void;
  feedMode: FeedMode;
  flattradeUrl: string;
  lastUpdateText: string;
  liveCount: number;
  activeSource: string;
  lastError: string | null;
  onSwitchMode: (mode: FeedMode, customUrl?: string, adminToken?: string) => Promise<void>;
  onRefreshNow: () => Promise<void>;
}

export function LiveFeedModal({
  open,
  onClose,
  feedMode,
  flattradeUrl,
  lastUpdateText,
  liveCount,
  activeSource,
  lastError,
  onSwitchMode,
  onRefreshNow,
}: LiveFeedModalProps) {
  const [urlInput, setUrlInput] = useState(flattradeUrl);
  const [adminToken, setAdminToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [kiteStatus, setKiteStatus] = useState<KiteStatusPayload | null>(null);
  const [checkingKite, setCheckingKite] = useState(false);
  const [nseMcpStatus, setNseMcpStatus] = useState<NseMcpStatusPayload | null>(null);
  const [checkingNseMcp, setCheckingNseMcp] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const checkKiteStatus = useCallback(async (force = false) => {
    setCheckingKite(true);
    try {
      const resp = await fetch(`/api/live/kite-status${force ? '?force=1' : ''}`, { cache: 'no-store' });
      if (resp.ok) {
        const data = (await resp.json()) as KiteStatusPayload;
        setKiteStatus(data);
      }
    } catch {
      // ignore fetch errors silently
    } finally {
      setCheckingKite(false);
    }
  }, []);

  const checkNseMcpStatus = useCallback(async (force = false) => {
    setCheckingNseMcp(true);
    try {
      const resp = await fetch(`/api/nse-mcp/status${force ? '?force=1' : ''}`, { cache: 'no-store' });
      if (resp.ok) {
        const data = (await resp.json()) as NseMcpStatusPayload;
        setNseMcpStatus(data);
      }
    } catch {
      // ignore fetch errors silently
    } finally {
      setCheckingNseMcp(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void checkKiteStatus(false);
      void checkNseMcpStatus(false);
    }
  }, [open, checkKiteStatus, checkNseMcpStatus]);

  if (!open) return null;

  const handleSelectMode = async (mode: FeedMode) => {
    setBusy(true);
    setFeedback(null);
    try {
      await onSwitchMode(mode, urlInput.trim());
      setFeedback({
        kind: 'ok',
        text:
          mode === 'yahoo'
            ? 'Switched to Yahoo Finance alternate live bridge.'
            : mode === 'groww'
            ? 'Switched to Groww / Yahoo alternate live feed.'
            : mode === 'sample'
            ? 'Switched to Sample Simulation Mode (instant offline testing).'
            : mode === 'eod'
            ? 'Switched to embedded EOD dataset.'
            : 'Connected to Flattrade API v2 Live (read-only).',
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to switch data feed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestFlattrade = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setFeedback({ kind: 'err', text: 'Enter your Flattrade Oracle latest_ticks.json URL first.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await onSwitchMode('flattrade', trimmed, adminToken.trim());
      setFeedback({ kind: 'ok', text: 'Flattrade feed connected and polling live ticks.' });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not reach Flattrade feed.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <Server className="w-4 h-4 text-amber-500" />
              Market Data Modes (Read-Only)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose between Flattrade Live, Groww Alternate, Yahoo Live, or Sample mode — plus automatic Zerodha Kite CLI priority when running locally.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-50 dark:bg-[#0f1623] border border-slate-200 dark:border-[#23314c] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="space-y-0.5">
            <div className="text-slate-500 dark:text-slate-400">Active Source</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100 font-mono-num">
              {activeSource} {liveCount > 0 ? `· ${liveCount} live quotes` : ''}
            </div>
          </div>
          <div className="text-right space-y-0.5">
            <div className="text-slate-500 dark:text-slate-400">Last Update</div>
            <div className="font-mono-num text-slate-800 dark:text-slate-200">{lastUpdateText}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (urlInput.trim()) handleTestFlattrade();
              else setFeedback({ kind: 'err', text: 'Paste your Flattrade Oracle feed URL below, then click Connect.' });
            }}
            className={`text-left p-3 rounded-lg border transition cursor-pointer ${
              feedMode === 'flattrade'
                ? 'bg-emerald-500/10 border-emerald-500/60 text-emerald-700 dark:text-emerald-200'
                : 'bg-slate-50 dark:bg-[#0f1623] border-slate-200 dark:border-[#23314c] text-slate-700 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Flattrade Live
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              OAuth / Oracle static-IP ticks &amp; option chains.
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => handleSelectMode('groww')}
            className={`text-left p-3 rounded-lg border transition cursor-pointer ${
              feedMode === 'groww'
                ? 'bg-blue-500/10 border-blue-500/60 text-blue-700 dark:text-blue-200'
                : 'bg-slate-50 dark:bg-[#0f1623] border-slate-200 dark:border-[#23314c] text-slate-700 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Radio className="w-3.5 h-3.5" />
              Groww Alternate
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Auto live fallback when broker auth isn&apos;t connected.
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => handleSelectMode('yahoo')}
            className={`text-left p-3 rounded-lg border transition cursor-pointer ${
              feedMode === 'yahoo'
                ? 'bg-amber-500/10 border-amber-500/60 text-amber-800 dark:text-amber-200'
                : 'bg-slate-50 dark:bg-[#0f1623] border-slate-200 dark:border-[#23314c] text-slate-700 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Radio className="w-3.5 h-3.5" />
              Yahoo Live
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              561-symbol live bridge + intraday candles.
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => handleSelectMode('sample')}
            className={`text-left p-3 rounded-lg border transition cursor-pointer ${
              feedMode === 'sample' || feedMode === 'eod'
                ? 'bg-violet-500/10 border-violet-500/60 text-violet-700 dark:text-violet-200'
                : 'bg-slate-50 dark:bg-[#0f1623] border-slate-200 dark:border-[#23314c] text-slate-700 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              {feedMode === 'eod' ? <WifiOff className="w-3.5 h-3.5" /> : <FlaskConical className="w-3.5 h-3.5" />}
              Sample Sim
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Instant offline testing without credentials.
            </div>
          </button>
        </div>

        <div className="space-y-2 pt-1">
          <label htmlFor="ft-feed-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Flattrade Oracle Read-Only Feed URL (optional, proxied server-side)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="ft-feed-url"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://your-feed-host.example/latest_ticks.json"
              className="flex-1 bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c] rounded-lg px-3 py-2 text-xs font-mono-num text-slate-900 dark:text-slate-100"
            />
            <input
              id="ft-admin-token"
              type="password"
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
              placeholder="Admin token"
              autoComplete="off"
              className="sm:w-40 bg-slate-50 dark:bg-[#0f1623] border border-slate-300 dark:border-[#23314c] rounded-lg px-3 py-2 text-xs font-mono-num text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={busy}
              onClick={handleTestFlattrade}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs whitespace-nowrap cursor-pointer"
            >
              {busy ? 'Testing...' : 'Connect'}
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Saving the feed URL requires the server&apos;s <span className="font-mono-num">ADMIN_TOKEN</span> (kept in memory only).
          </p>
        </div>

        {/* Zerodha Kite CLI Local Status & Login Guide */}
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-slate-100">Zerodha (Kite CLI — Local Primary)</span>
              {kiteStatus && (
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold ${
                    kiteStatus.active
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : kiteStatus.available
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-200/70 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {kiteStatus.active
                    ? 'CONNECTED'
                    : !kiteStatus.enabled
                      ? 'DISABLED'
                      : kiteStatus.available
                        ? 'NOT LOGGED IN'
                        : 'NOT INSTALLED'}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={checkingKite}
              onClick={() => void checkKiteStatus(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${checkingKite ? 'animate-spin' : ''}`} />
              Check Status
            </button>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300">
            {kiteStatus ? kiteStatus.reason : 'Probing local Kite CLI binary…'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Used automatically as the primary source for <span className="font-mono-num">NIFTY</span>, <span className="font-mono-num">BANKNIFTY</span>, <span className="font-mono-num">FINNIFTY</span>, <span className="font-mono-num">SENSEX</span>, and <span className="font-mono-num">INDIA VIX</span> candles (including Golden Goose daily bars), with automatic fallback to Groww / Yahoo. Live option chains stay on Groww.
          </p>
          {!kiteStatus?.active && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-[#23314c] bg-white dark:bg-[#131c2e] px-2.5 py-2">
              <div className="text-[11px] text-slate-600 dark:text-slate-300">
                Log in from your local terminal / Termux (password &amp; 2FA never enter this browser):{' '}
                <code className="font-mono-num font-semibold text-amber-700 dark:text-amber-300">kite auth login</code>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText('kite auth login').catch(() => {});
                  setCopiedCmd(true);
                  window.setTimeout(() => setCopiedCmd(false), 1800);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[10px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
              >
                {copiedCmd ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                {copiedCmd ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {/* Official NSE India MCP (Free, Zero Login) */}
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="font-bold text-slate-900 dark:text-slate-100">NSE India MCP (Official — No Login)</span>
              {nseMcpStatus && (
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold ${
                    !nseMcpStatus.enabled
                      ? 'bg-slate-200/70 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      : nseMcpStatus.active
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {!nseMcpStatus.enabled ? 'DISABLED' : nseMcpStatus.active ? 'LIVE' : 'FALLBACK'}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={checkingNseMcp}
              onClick={() => void checkNseMcpStatus(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${checkingNseMcp ? 'animate-spin' : ''}`} />
              Check Status
            </button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono-num text-slate-600 dark:text-slate-300">
            <span>
              Bhavcopy (5y EOD):{' '}
              <span className={nseMcpStatus?.bhavcopy.available ? 'text-emerald-600 dark:text-emerald-300 font-semibold' : 'text-slate-500'}>
                {nseMcpStatus
                  ? nseMcpStatus.bhavcopy.available
                    ? `OK (${nseMcpStatus.bhavcopy.latencyMs ?? 0}ms)`
                    : nseMcpStatus.bhavcopy.lastError || 'Fallback to Yahoo'
                  : 'Checking…'}
              </span>
            </span>
            <span>
              CM Live (1m):{' '}
              <span className={nseMcpStatus?.live.available ? 'text-emerald-600 dark:text-emerald-300 font-semibold' : 'text-slate-500'}>
                {nseMcpStatus
                  ? nseMcpStatus.live.available
                    ? `OK (${nseMcpStatus.live.latencyMs ?? 0}ms)`
                    : nseMcpStatus.live.lastError || 'Fallback'
                  : 'Checking…'}
              </span>
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Feeds Golden Goose daily NSE index &amp; <span className="font-mono-num">INDIA VIX</span> history (auto-fallback to Yahoo for <span className="font-mono-num">SENSEX</span> / 10y / errors) plus <span className="font-mono-num">/api/nse-mcp/overview</span> &amp; corporate actions. Cash market only — Groww stays active for option chains &amp; MCX.
          </p>
        </div>

        {(feedback || lastError) && (
          <div
            className={`text-xs rounded-lg px-3 py-2 border ${
              feedback?.kind === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/35 text-rose-700 dark:text-rose-200'
            }`}
          >
            {feedback ? feedback.text : lastError}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={busy || feedMode === 'eod' || feedMode === 'sample'}
            onClick={async () => {
              setBusy(true);
              try {
                await onRefreshNow();
                setFeedback({ kind: 'ok', text: 'Quotes refreshed.' });
              } catch (err) {
                setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Refresh failed.' });
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#19253b] border border-slate-300 dark:border-[#23314c] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Refresh Now
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-[#19253b] border border-slate-300 dark:border-[#23314c] text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
