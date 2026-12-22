import { useState } from 'react';
import { CheckCircle2, FlaskConical, Radio, RefreshCw, Server, WifiOff, X } from 'lucide-react';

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
      <div className="bg-white dark:bg-[#131c2e] border border-slate-200 dark:border-[#23314c] rounded-xl max-w-2xl w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50 flex items-center gap-2">
              <Server className="w-4 h-4 text-amber-500" />
              Market Data Modes (Read-Only)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose between Flattrade API v2 Live, Groww Alternate Live, Yahoo Live fallback, or Sample Simulation mode.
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
              placeholder="http://140.245.0.246:8080/latest_ticks.json"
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
