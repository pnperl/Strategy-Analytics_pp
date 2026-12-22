import React from 'react';
import { Bell, Download, Trash2, Volume2 } from 'lucide-react';
import {
  type AnomalySensitivity,
  type OiAnomalyEvent,
  formatCompactCount,
} from '../../lib/fnoCore';
import {
  type SoundPreset,
  type SoundSettings,
  requestDesktopNotificationPermission,
  triggerAlert,
} from '../../lib/soundAlerts';
import { exportCsv, exportJson } from '../../lib/exportUtils';

interface AnomalyAlertsPanelProps {
  anomalies: OiAnomalyEvent[];
  sensitivity: AnomalySensitivity;
  onSensitivityChange: (s: AnomalySensitivity) => void;
  onScanNow: () => void;
  onClearAnomalies: () => void;
  soundSettings: SoundSettings;
  onSoundChange: (s: SoundSettings) => void;
}

const PRESETS: SoundPreset[] = ['classic', 'bell', 'pulse', 'radar', 'chime', 'off'];

export const AnomalyAlertsPanel: React.FC<AnomalyAlertsPanelProps> = ({
  anomalies,
  sensitivity,
  onSensitivityChange,
  onScanNow,
  onClearAnomalies,
  soundSettings,
  onSoundChange,
}) => {
  const handleToggleDesktop = async (checked: boolean) => {
    if (checked) {
      const ok = await requestDesktopNotificationPermission();
      onSoundChange({ ...soundSettings, desktopNotifications: ok });
      if (!ok) {
        window.TD?.util?.toast?.('Browser notifications blocked or unavailable in this frame.', 'red');
      }
    } else {
      onSoundChange({ ...soundSettings, desktopNotifications: false });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Live OI Anomaly Detection Engine */}
      <div className="lg:col-span-8 border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50">Live OI Anomaly Detection</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Flags velocity spikes in Call/Put Writing, Short Covering, Long Buildup, and Long Unwinding.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={sensitivity}
              onChange={(e) => onSensitivityChange(e.target.value as AnomalySensitivity)}
              aria-label="Anomaly sensitivity"
              className="h-8 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#131c2e] text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="low">Low (≥21% ΔOI)</option>
              <option value="medium">Medium (≥14% ΔOI)</option>
              <option value="high">High (≥8% ΔOI)</option>
            </select>
            <button
              type="button"
              onClick={onScanNow}
              className="h-8 px-3 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
            >
              Scan Chain
            </button>
            <button
              type="button"
              disabled={!anomalies.length}
              onClick={() =>
                exportCsv(`oi_anomalies_${new Date().toISOString().slice(0, 10)}.csv`, [
                  ['Timestamp', 'Symbol', 'Strike', 'Type', 'Category', 'OIChange', 'OIChangePct', 'PriceChgPct', 'VelocityScore', 'Message'],
                  ...anomalies.map((e) => [e.ts, e.symbol, e.strike, e.optionType, e.category, e.oiChange, e.oiChangePct, e.priceChgPct, e.velocityScore, e.message]),
                ])
              }
              className="h-8 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-xs text-slate-600 dark:text-slate-300 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button
              type="button"
              disabled={!anomalies.length}
              onClick={() => exportJson(`oi_anomalies_${new Date().toISOString().slice(0, 10)}.json`, anomalies)}
              className="h-8 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-xs text-slate-600 dark:text-slate-300 disabled:opacity-40 cursor-pointer"
            >
              JSON
            </button>
            <button
              type="button"
              onClick={onClearAnomalies}
              disabled={!anomalies.length}
              className="h-8 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-xs text-slate-600 dark:text-slate-300 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          </div>
        </div>

        <div className="border border-slate-200 dark:border-[#23314c] rounded-lg overflow-hidden max-h-[360px] overflow-y-auto">
          {anomalies.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No velocity spikes detected at current sensitivity. Click Scan Chain or lower threshold to High.
            </div>
          ) : (
            <table className="w-full text-[11px] font-mono-num border-collapse">
              <thead>
                <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c] sticky top-0">
                  <th className="px-3 py-2 text-left">Contract</th>
                  <th className="px-3 py-2 text-left">Pattern</th>
                  <th className="px-3 py-2 text-right">ΔOI</th>
                  <th className="px-3 py-2 text-right">ΔOI %</th>
                  <th className="px-3 py-2 text-right">LTP %</th>
                  <th className="px-3 py-2 text-right">Velocity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                {anomalies.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.03]">
                    <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                      {ev.symbol} {ev.strike} {ev.optionType}
                    </td>
                    <td className="px-3 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">
                      <span
                        className={
                          ev.category === 'Put Writing' || ev.category === 'Short Covering'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : ev.category === 'Call Writing'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-blue-600 dark:text-blue-400'
                        }
                      >
                        {ev.category}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {ev.oiChange >= 0 ? '+' : ''}
                      {formatCompactCount(ev.oiChange)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {ev.oiChangePct >= 0 ? '+' : ''}
                      {ev.oiChangePct.toFixed(1)}%
                    </td>
                    <td className={`px-3 py-2 text-right ${ev.priceChgPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {ev.priceChgPct >= 0 ? '+' : ''}
                      {ev.priceChgPct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-amber-600 dark:text-amber-400">
                      {ev.velocityScore}/100
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Audio & Desktop Alerts */}
      <div className="lg:col-span-4 border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623] p-4 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
            <Volume2 className="w-4 h-4 text-amber-500" />
            Audio &amp; Desktop Alerts
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Triggers chimes on trade entries, profit/loss exits, and OI anomalies.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] text-slate-500 dark:text-slate-400 font-medium block">Chime Preset</label>
          <div className="grid grid-cols-3 gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onSoundChange({ ...soundSettings, preset: p })}
                className={`py-1.5 rounded-md border text-[11px] capitalize font-medium cursor-pointer transition ${
                  soundSettings.preset === p
                    ? 'bg-amber-500 text-slate-950 border-amber-500 font-bold'
                    : 'bg-slate-50 dark:bg-[#131c2e] border-slate-300 dark:border-[#23314c] text-slate-700 dark:text-slate-300'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500 dark:text-slate-400 font-medium">Volume</span>
            <span className="font-mono-num text-slate-800 dark:text-slate-200">{soundSettings.volume}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={soundSettings.volume}
            onChange={(e) => onSoundChange({ ...soundSettings, volume: Number(e.target.value) })}
            className="w-full accent-amber-500"
          />
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Test Sounds</div>
          <div className="grid grid-cols-2 gap-2">
            {[
              { kind: 'entry' as const, label: 'Test Entry' },
              { kind: 'profit' as const, label: 'Test Profit Exit' },
              { kind: 'loss' as const, label: 'Test Loss Exit' },
              { kind: 'anomaly' as const, label: 'Test OI Spike' },
            ].map((b) => (
              <button
                key={b.kind}
                type="button"
                onClick={() => triggerAlert(b.kind, `TradeDesk ${b.label}`, 'Sample alert notification.', soundSettings)}
                className="py-1.5 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-50 dark:bg-[#131c2e] hover:bg-slate-100 dark:hover:bg-[#1a2740] text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-[#23314c] text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={soundSettings.desktopNotifications}
            onChange={(e) => handleToggleDesktop(e.target.checked)}
            className="w-4 h-4 accent-amber-500"
          />
          <Bell className="w-3.5 h-3.5 text-slate-400" />
          Enable Browser Notifications
        </label>
      </div>
    </div>
  );
};
