import React from 'react';
import { Download } from 'lucide-react';
import {
  type OptionChainSnapshot,
  formatCompactCount,
  formatStrike,
} from '../../lib/fnoCore';
import { exportCsv } from '../../lib/exportUtils';

export const GreeksLabPanel: React.FC<{ chain: OptionChainSnapshot }> = ({ chain }) => {
  const maxGamma = Math.max(0.00001, ...chain.rows.map((r) => r.ce.gamma));
  const maxTheta = Math.max(0.01, ...chain.rows.map((r) => Math.abs(r.ce.theta)));
  const maxVega = Math.max(0.01, ...chain.rows.map((r) => r.ce.vega));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">ATM Strike / IV</div>
          <div className="font-mono-num text-base font-bold text-slate-900 dark:text-slate-50 mt-0.5">
            {formatStrike(chain.atmStrike)} · {(chain.rows.find((r) => r.isAtm)?.ce.iv ?? 0).toFixed(1)}%
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">DTE {chain.expiry.dte}d</div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Max Pain Strike</div>
          <div className="font-mono-num text-base font-bold text-amber-600 dark:text-amber-400 mt-0.5">
            {formatStrike(chain.maxPainStrike)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {(((chain.maxPainStrike - chain.spot) / Math.max(chain.spot, 1)) * 100).toFixed(2)}% vs spot
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">ATM Daily Theta (CE)</div>
          <div className="font-mono-num text-base font-bold text-rose-600 dark:text-rose-400 mt-0.5">
            ₹{(chain.rows.find((r) => r.isAtm)?.ce.theta ?? 0).toFixed(2)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Time decay per day</div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">ATM Vega (1% IV)</div>
          <div className="font-mono-num text-base font-bold text-blue-600 dark:text-blue-400 mt-0.5">
            ₹{(chain.rows.find((r) => r.isAtm)?.ce.vega ?? 0).toFixed(2)}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">Sensitivity to vol shift</div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={!chain.rows.length}
          onClick={() =>
            exportCsv(`${chain.symbol}_greeks_${chain.expiry.dateIso || 'na'}.csv`, [
              ['Symbol', 'Expiry', 'Strike', 'CE_Delta', 'PE_Delta', 'CE_IV', 'PE_IV', 'CE_Gamma', 'PE_Gamma', 'CE_Theta', 'PE_Theta', 'CE_Vega', 'PE_Vega'],
              ...chain.rows.map((r) => [
                chain.symbol, chain.expiry.dateIso, r.strike,
                r.ce.delta, r.pe.delta, r.ce.iv, r.pe.iv, r.ce.gamma, r.pe.gamma, r.ce.theta, r.pe.theta, r.ce.vega, r.pe.vega,
              ]),
            ])
          }
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
        >
          <Download className="w-3 h-3" /> Export Greeks CSV
        </button>
      </div>

      <div className="overflow-x-auto border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623]">
        <table className="w-full text-[11px] font-mono-num border-collapse">
          <thead>
            <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c]">
              <th className="px-2.5 py-2 text-left">Strike</th>
              <th className="px-2.5 py-2 text-right">CE Delta</th>
              <th className="px-2.5 py-2 text-right">PE Delta</th>
              <th className="px-2.5 py-2 text-right">IV % (CE/PE)</th>
              <th className="px-2.5 py-2 text-left">Gamma Profile</th>
              <th className="px-2.5 py-2 text-left">Theta Decay</th>
              <th className="px-2.5 py-2 text-left">Vega</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
            {chain.rows.map((r) => (
              <tr
                key={r.strike}
                className={r.isAtm ? 'bg-amber-50/70 dark:bg-amber-500/[0.08]' : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]'}
              >
                <td className="px-2.5 py-1.5 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {formatStrike(r.strike)} {r.isAtm ? '· ATM' : ''}
                </td>
                <td className="px-2.5 py-1.5 text-right text-emerald-600 dark:text-emerald-400">{r.ce.delta.toFixed(3)}</td>
                <td className="px-2.5 py-1.5 text-right text-rose-600 dark:text-rose-400">{r.pe.delta.toFixed(3)}</td>
                <td className="px-2.5 py-1.5 text-right text-slate-700 dark:text-slate-300">
                  {r.ce.iv.toFixed(1)}% / {r.pe.iv.toFixed(1)}%
                </td>
                <td className="px-2.5 py-1.5 min-w-[120px]">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 bg-slate-200 dark:bg-[#1a263c] rounded overflow-hidden">
                      <div
                        className="h-full bg-violet-500 transition-[width] duration-500 ease-out"
                        style={{ width: `${Math.min(100, (r.ce.gamma / maxGamma) * 100)}%` }}
                      />
                    </div>
                    <span className="text-[10px] w-14 text-right">{r.ce.gamma.toFixed(5)}</span>
                  </div>
                </td>
                <td className="px-2.5 py-1.5 min-w-[120px]">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 bg-slate-200 dark:bg-[#1a263c] rounded overflow-hidden">
                      <div
                        className="h-full bg-rose-500 transition-[width] duration-500 ease-out"
                        style={{ width: `${Math.min(100, (Math.abs(r.ce.theta) / maxTheta) * 100)}%` }}
                      />
                    </div>
                    <span className="text-[10px] w-12 text-right">{r.ce.theta.toFixed(1)}</span>
                  </div>
                </td>
                <td className="px-2.5 py-1.5 min-w-[110px]">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 bg-slate-200 dark:bg-[#1a263c] rounded overflow-hidden">
                      <div
                        className="h-full bg-blue-500 transition-[width] duration-500 ease-out"
                        style={{ width: `${Math.min(100, (r.ce.vega / maxVega) * 100)}%` }}
                      />
                    </div>
                    <span className="text-[10px] w-10 text-right">{r.ce.vega.toFixed(1)}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const OiAnalyticsPanel: React.FC<{ chain: OptionChainSnapshot }> = ({ chain }) => {
  const maxOi = Math.max(1, chain.maxCeOi, chain.maxPeOi);
  const maxOiChg = Math.max(
    1,
    ...chain.rows.map((r) => Math.max(Math.abs(r.ce.oiChg), Math.abs(r.pe.oiChg)))
  );

  const buildupCounts = {
    'Call Writing': 0,
    'Put Writing': 0,
    'Long Buildup': 0,
    'Short Covering': 0,
    'Long Unwinding': 0,
  };
  for (const r of chain.rows) {
    buildupCounts[r.ce.buildup]++;
    buildupCounts[r.pe.buildup]++;
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Put-Call Ratio (OI)</div>
          <div className={`font-mono-num text-lg font-bold mt-0.5 ${chain.pcr >= 1.1 ? 'text-emerald-600 dark:text-emerald-400' : chain.pcr <= 0.88 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-slate-100'}`}>
            {chain.pcr.toFixed(2)}
          </div>
          <div className="text-[10px] text-slate-500">
            CE {formatCompactCount(chain.totalCeOi)} · PE {formatCompactCount(chain.totalPeOi)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Net PE − CE ΔOI</div>
          <div className={`font-mono-num text-lg font-bold mt-0.5 ${chain.netPeMinusCeOiChg >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {chain.netPeMinusCeOiChg >= 0 ? '+' : ''}
            {formatCompactCount(chain.netPeMinusCeOiChg)}
          </div>
          <div className="text-[10px] text-slate-500">Intraday writer flow</div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Resistance OI Wall (CE)</div>
          <div className="font-mono-num text-lg font-bold text-rose-600 dark:text-rose-400 mt-0.5">
            {formatStrike(chain.callWallStrike)}
          </div>
          <div className="text-[10px] text-slate-500">{formatCompactCount(chain.maxCeOi)} OI</div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Support OI Wall (PE)</div>
          <div className="font-mono-num text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
            {formatStrike(chain.putWallStrike)}
          </div>
          <div className="text-[10px] text-slate-500">{formatCompactCount(chain.maxPeOi)} OI</div>
        </div>
      </div>

      {/* Buildup summary strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#0f1623]">
        <span className="font-semibold text-slate-700 dark:text-slate-200">Strike Buildup Mix:</span>
        <span>Put Writing <strong className="font-mono-num text-emerald-600 dark:text-emerald-400">{buildupCounts['Put Writing']}</strong></span>
        <span>Call Writing <strong className="font-mono-num text-rose-600 dark:text-rose-400">{buildupCounts['Call Writing']}</strong></span>
        <span>Long Buildup <strong className="font-mono-num text-blue-600 dark:text-blue-400">{buildupCounts['Long Buildup']}</strong></span>
        <span>Short Covering <strong className="font-mono-num text-amber-600 dark:text-amber-400">{buildupCounts['Short Covering']}</strong></span>
        <span>Long Unwinding <strong className="font-mono-num text-slate-500 dark:text-slate-400">{buildupCounts['Long Unwinding']}</strong></span>
        <button
          type="button"
          disabled={!chain.rows.length}
          onClick={() =>
            exportCsv(`${chain.symbol}_oi_analytics_${chain.expiry.dateIso || 'na'}.csv`, [
              ['Symbol', 'Expiry', 'Strike', 'CE_OI', 'CE_OIChg', 'CE_Buildup', 'PE_OI', 'PE_OIChg', 'PE_Buildup'],
              ...chain.rows.map((r) => [
                chain.symbol, chain.expiry.dateIso, r.strike,
                r.ce.oi, r.ce.oiChg, r.ce.buildup, r.pe.oi, r.pe.oiChg, r.pe.buildup,
              ]),
            ])
          }
          className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
        >
          <Download className="w-3 h-3" /> Export OI CSV
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Call vs Put OI Distribution */}
        <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
            <span>Call vs Put Total OI</span>
            <span className="text-[10px] font-normal text-slate-500">Rose = CE · Green = PE</span>
          </div>
          <div className="space-y-1.5">
            {(chain.rows.length > 8 ? chain.rows.slice(2, -2) : chain.rows).map((r) => (
              <div key={r.strike} className="grid grid-cols-[1fr_68px_1fr] items-center gap-2 text-[10px] font-mono-num">
                <div className="flex justify-end items-center gap-1.5">
                  <span className="text-slate-500">{formatCompactCount(r.ce.oi)}</span>
                  <div
                    className="h-3 rounded-l bg-rose-500/75 transition-[width] duration-500 ease-out"
                    style={{ width: `${Math.max(2, (r.ce.oi / maxOi) * 100)}%` }}
                  />
                </div>
                <div className={`text-center font-bold ${r.isAtm ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'}`}>
                  {formatStrike(r.strike)}
                </div>
                <div className="flex justify-start items-center gap-1.5">
                  <div
                    className="h-3 rounded-r bg-emerald-500/75 transition-[width] duration-500 ease-out"
                    style={{ width: `${Math.max(2, (r.pe.oi / maxOi) * 100)}%` }}
                  />
                  <span className="text-slate-500">{formatCompactCount(r.pe.oi)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Intraday OI Change Distribution */}
        <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
            <span>Intraday OI Change (ΔOI)</span>
            <span className="text-[10px] font-normal text-slate-500">Buildup vs Unwinding</span>
          </div>
          <div className="space-y-1.5">
            {(chain.rows.length > 8 ? chain.rows.slice(2, -2) : chain.rows).map((r) => (
              <div key={r.strike} className="grid grid-cols-[1fr_68px_1fr] items-center gap-2 text-[10px] font-mono-num">
                <div className="flex justify-end items-center gap-1.5">
                  <span className={r.ce.oiChg >= 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}>
                    {r.ce.oiChg >= 0 ? '+' : ''}
                    {formatCompactCount(r.ce.oiChg)}
                  </span>
                  <div
                    className={`h-3 rounded-l transition-[width] duration-500 ease-out ${r.ce.oiChg >= 0 ? 'bg-rose-500/75' : 'bg-slate-400/55'}`}
                    style={{ width: `${Math.max(2, (Math.abs(r.ce.oiChg) / maxOiChg) * 100)}%` }}
                  />
                </div>
                <div className={`text-center font-bold ${r.isAtm ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'}`}>
                  {formatStrike(r.strike)}
                </div>
                <div className="flex justify-start items-center gap-1.5">
                  <div
                    className={`h-3 rounded-r transition-[width] duration-500 ease-out ${r.pe.oiChg >= 0 ? 'bg-emerald-500/75' : 'bg-slate-400/55'}`}
                    style={{ width: `${Math.max(2, (Math.abs(r.pe.oiChg) / maxOiChg) * 100)}%` }}
                  />
                  <span className={r.pe.oiChg >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                    {r.pe.oiChg >= 0 ? '+' : ''}
                    {formatCompactCount(r.pe.oiChg)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
