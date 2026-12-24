import React, { useMemo, useState } from 'react';
import { CandlestickChart, Download, ShoppingCart } from 'lucide-react';
import {
  type OptionChainSnapshot,
  type OptionLeg,
  formatCompactCount,
  formatOptPx,
  formatStrike,
} from '../../lib/fnoCore';
import { exportCsv, exportJson } from '../../lib/exportUtils';

interface OptionChainPanelProps {
  chain: OptionChainSnapshot;
  tradeDisabledReason?: string | null;
  onChartLeg: (leg: OptionLeg) => void;
  onTradeLeg: (leg: OptionLeg, side: 'BUY' | 'SELL') => void;
}

export const OptionChainPanel: React.FC<OptionChainPanelProps> = ({
  chain,
  tradeDisabledReason = null,
  onChartLeg,
  onTradeLeg,
}) => {
  const tradeBlocked = Boolean(tradeDisabledReason) || Boolean(chain.synthetic);
  const [showGreeks, setShowGreeks] = useState(true);
  const [strikesAroundAtm, setStrikesAroundAtm] = useState(8);

  const visibleRows = useMemo(() => {
    const atmIdx = chain.rows.findIndex((r) => r.isAtm);
    if (atmIdx < 0) return chain.rows;
    const start = Math.max(0, atmIdx - strikesAroundAtm);
    const end = Math.min(chain.rows.length, atmIdx + strikesAroundAtm + 1);
    return chain.rows.slice(start, end);
  }, [chain.rows, strikesAroundAtm]);

  const maxCeOi = Math.max(1, chain.maxCeOi);
  const maxPeOi = Math.max(1, chain.maxPeOi);
  const hasEstimatedBidAsk = useMemo(
    () => visibleRows.some((r) => r.ce.bidAskEstimated || r.pe.bidAskEstimated),
    [visibleRows]
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 text-slate-600 dark:text-slate-400">
          <span>
            Source: <strong className="text-slate-900 dark:text-slate-100">{chain.source}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            ATM <strong className="font-mono-num text-amber-600 dark:text-amber-400">{formatStrike(chain.atmStrike)}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Max Pain <strong className="font-mono-num text-slate-900 dark:text-slate-100">{formatStrike(chain.maxPainStrike)}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Walls <span className="font-mono-num text-rose-600 dark:text-rose-400">CE {formatStrike(chain.callWallStrike)}</span> /{' '}
            <span className="font-mono-num text-emerald-600 dark:text-emerald-400">PE {formatStrike(chain.putWallStrike)}</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowGreeks((v) => !v)}
            className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition ${
              showGreeks
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                : 'bg-slate-100 dark:bg-[#19253b] border-slate-300 dark:border-[#23314c] text-slate-600 dark:text-slate-300'
            }`}
          >
            {showGreeks ? 'Hide Greeks' : 'Show Greeks'}
          </button>
          <select
            value={strikesAroundAtm}
            onChange={(e) => setStrikesAroundAtm(Number(e.target.value))}
            aria-label="Visible strikes"
            className="h-7 px-2 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#0f1623] text-[11px] text-slate-800 dark:text-slate-200"
          >
            <option value={5}>±5 Strikes</option>
            <option value={8}>±8 Strikes</option>
            <option value={10}>±10 Strikes</option>
          </select>
          <button
            type="button"
            disabled={!chain.rows.length}
            onClick={() => {
              const rows: Array<Array<unknown>> = [
                ['Symbol', 'Expiry', 'Strike', 'CE_LTP', 'CE_ChgPct', 'CE_Bid', 'CE_Ask', 'CE_BidAskEst', 'CE_OI', 'CE_OIChg', 'CE_Vol', 'CE_IV', 'CE_Delta', 'CE_Gamma', 'CE_Theta', 'CE_Vega', 'PE_LTP', 'PE_ChgPct', 'PE_Bid', 'PE_Ask', 'PE_BidAskEst', 'PE_OI', 'PE_OIChg', 'PE_Vol', 'PE_IV', 'PE_Delta', 'PE_Gamma', 'PE_Theta', 'PE_Vega'],
                ...chain.rows.map((r) => [
                  chain.symbol, chain.expiry.dateIso, r.strike,
                  r.ce.ltp, r.ce.chgPct, r.ce.bid, r.ce.ask, r.ce.bidAskEstimated ? 'estimated' : 'live', r.ce.oi, r.ce.oiChg, r.ce.volume, r.ce.iv, r.ce.delta, r.ce.gamma, r.ce.theta, r.ce.vega,
                  r.pe.ltp, r.pe.chgPct, r.pe.bid, r.pe.ask, r.pe.bidAskEstimated ? 'estimated' : 'live', r.pe.oi, r.pe.oiChg, r.pe.volume, r.pe.iv, r.pe.delta, r.pe.gamma, r.pe.theta, r.pe.vega,
                ]),
              ];
              exportCsv(`${chain.symbol}_option_chain_${chain.expiry.dateIso || 'na'}.csv`, rows);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3 h-3" /> CSV
          </button>
          <button
            type="button"
            disabled={!chain.rows.length}
            onClick={() => exportJson(`${chain.symbol}_option_chain_${chain.expiry.dateIso || 'na'}.json`, chain)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
          >
            JSON
          </button>
        </div>
      </div>

      <div className="overflow-x-auto border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623]">
        <table className="w-full text-[11px] font-mono-num border-collapse">
          <thead>
            <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c]">
              <th className="px-2 py-2 text-center font-semibold" colSpan={showGreeks ? 6 : 5}>
                CALLS (CE)
              </th>
              <th className="px-2 py-2 text-center font-bold text-slate-900 dark:text-slate-100 bg-slate-200/70 dark:bg-[#111a2b]">
                STRIKE
              </th>
              <th className="px-2 py-2 text-center font-semibold" colSpan={showGreeks ? 6 : 5}>
                PUTS (PE)
              </th>
            </tr>
            <tr className="bg-slate-50 dark:bg-[#152034] text-[10px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c]">
              <th className="px-2 py-1.5 text-left">Act</th>
              <th className="px-2 py-1.5 text-right">OI (ΔOI)</th>
              <th className="px-2 py-1.5 text-right">Vol / IV</th>
              {showGreeks && <th className="px-2 py-1.5 text-right">Delta</th>}
              <th className="px-2 py-1.5 text-right" title={hasEstimatedBidAsk ? 'Estimated synthetic bid/ask spread around LTP' : 'Live bid/ask'}>
                {hasEstimatedBidAsk ? 'Bid / Ask (est.)' : 'Bid / Ask'}
              </th>
              <th className="px-2 py-1.5 text-right">LTP (%)</th>
              <th className="px-2.5 py-1.5 text-center bg-slate-200/50 dark:bg-[#111a2b] text-slate-700 dark:text-slate-200">
                Level
              </th>
              <th className="px-2 py-1.5 text-left">LTP (%)</th>
              <th className="px-2 py-1.5 text-left" title={hasEstimatedBidAsk ? 'Estimated synthetic bid/ask spread around LTP' : 'Live bid/ask'}>
                {hasEstimatedBidAsk ? 'Bid / Ask (est.)' : 'Bid / Ask'}
              </th>
              {showGreeks && <th className="px-2 py-1.5 text-left">Delta</th>}
              <th className="px-2 py-1.5 text-left">Vol / IV</th>
              <th className="px-2 py-1.5 text-left">OI (ΔOI)</th>
              <th className="px-2 py-1.5 text-right">Act</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
            {visibleRows.map((row) => {
              const isMaxPain = row.strike === chain.maxPainStrike;
              const isCeWall = row.strike === chain.callWallStrike;
              const isPeWall = row.strike === chain.putWallStrike;
              const ceBarW = Math.min(100, (row.ce.oi / maxCeOi) * 100);
              const peBarW = Math.min(100, (row.pe.oi / maxPeOi) * 100);
              const ceItm = row.strike < chain.spot;
              const peItm = row.strike > chain.spot;

              return (
                <tr
                  key={row.strike}
                  className={`transition hover:bg-slate-50 dark:hover:bg-white/[0.03] ${
                    row.isAtm ? 'bg-amber-50/70 dark:bg-amber-500/[0.08]' : ''
                  }`}
                >
                  {/* CE actions */}
                  <td className={`px-1.5 py-1.5 whitespace-nowrap ${ceItm ? 'bg-amber-500/[0.04]' : ''}`}>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={tradeBlocked || row.ce.ltp <= 0}
                        title={tradeDisabledReason || (chain.synthetic ? 'Disabled on SAMPLE data' : `Buy ${row.ce.contractSymbol}`)}
                        onClick={() => !tradeBlocked && row.ce.ltp > 0 && onTradeLeg(row.ce, 'BUY')}
                        className="p-1 rounded hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      >
                        <ShoppingCart className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        title={`Chart ${row.ce.contractSymbol}`}
                        onClick={() => onChartLeg(row.ce)}
                        className="p-1 rounded hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 cursor-pointer"
                      >
                        <CandlestickChart className="w-3 h-3" />
                      </button>
                    </div>
                  </td>
                  <td className={`px-2 py-1.5 text-right relative ${ceItm ? 'bg-amber-500/[0.04]' : ''}`}>
                    <div
                      className="absolute inset-y-0.5 right-0 bg-rose-500/12 dark:bg-rose-500/18 pointer-events-none transition-[width] duration-500 ease-out"
                      style={{ width: `${ceBarW}%` }}
                    />
                    <div className="relative text-slate-900 dark:text-slate-100">{formatCompactCount(row.ce.oi)}</div>
                    <div className={`relative text-[10px] ${row.ce.oiChg >= 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                      {row.ce.oiChg >= 0 ? '+' : ''}
                      {formatCompactCount(row.ce.oiChg)}
                    </div>
                  </td>
                  <td className={`px-2 py-1.5 text-right text-slate-600 dark:text-slate-300 ${ceItm ? 'bg-amber-500/[0.04]' : ''}`}>
                    <div>{formatCompactCount(row.ce.volume)}</div>
                    <div className="text-[10px] text-slate-500">{row.ce.iv}%</div>
                  </td>
                  {showGreeks && (
                    <td className={`px-2 py-1.5 text-right text-slate-700 dark:text-slate-300 ${ceItm ? 'bg-amber-500/[0.04]' : ''}`}>
                      {row.ce.delta.toFixed(2)}
                    </td>
                  )}
                  <td
                    title={row.ce.bidAskEstimated ? 'Estimated synthetic bid/ask (±0.25% around LTP)' : undefined}
                    className={`px-2 py-1.5 text-right text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap ${ceItm ? 'bg-amber-500/[0.04]' : ''}`}
                  >
                    {formatOptPx(row.ce.bid)} / {formatOptPx(row.ce.ask)}
                    {row.ce.bidAskEstimated && <span className="ml-1 text-[9px] text-amber-600 dark:text-amber-400">est.</span>}
                  </td>
                  <td
                    onClick={() => !tradeBlocked && row.ce.ltp > 0 && onTradeLeg(row.ce, 'BUY')}
                    title={tradeDisabledReason || (chain.synthetic ? 'Disabled on SAMPLE data' : 'Click to trade this Call')}
                    className={`px-2 py-1.5 text-right ${tradeBlocked || row.ce.ltp <= 0 ? 'cursor-not-allowed opacity-75' : 'cursor-pointer hover:underline'} ${ceItm ? 'bg-amber-500/[0.04]' : ''}`}
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-50">{row.ce.ltp > 0 ? formatOptPx(row.ce.ltp) : '–'}</div>
                    <div className={`text-[10px] ${row.ce.chgPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {row.ce.ltp > 0 ? `${row.ce.chgPct >= 0 ? '+' : ''}${row.ce.chgPct.toFixed(1)}%` : '–'}
                    </div>
                  </td>

                  {/* Strike Center */}
                  <td className="px-2.5 py-1.5 text-center bg-slate-100/90 dark:bg-[#111a2b] font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    <div>{formatStrike(row.strike)}</div>
                    <div className="text-[9px] font-sans font-medium text-slate-500 dark:text-slate-400">
                      {row.isAtm ? 'ATM' : ''}
                      {row.isAtm && (isMaxPain || isCeWall || isPeWall) ? ' · ' : ''}
                      {isMaxPain ? 'MP' : ''}
                      {isCeWall ? (isMaxPain ? ' · R' : 'R-Wall') : ''}
                      {isPeWall ? (isMaxPain || isCeWall ? ' · S' : 'S-Wall') : ''}
                    </div>
                  </td>

                  {/* PE side */}
                  <td
                    onClick={() => !tradeBlocked && row.pe.ltp > 0 && onTradeLeg(row.pe, 'BUY')}
                    title={tradeDisabledReason || (chain.synthetic ? 'Disabled on SAMPLE data' : 'Click to trade this Put')}
                    className={`px-2 py-1.5 text-left ${tradeBlocked || row.pe.ltp <= 0 ? 'cursor-not-allowed opacity-75' : 'cursor-pointer hover:underline'} ${peItm ? 'bg-blue-500/[0.04]' : ''}`}
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-50">{row.pe.ltp > 0 ? formatOptPx(row.pe.ltp) : '–'}</div>
                    <div className={`text-[10px] ${row.pe.chgPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {row.pe.ltp > 0 ? `${row.pe.chgPct >= 0 ? '+' : ''}${row.pe.chgPct.toFixed(1)}%` : '–'}
                    </div>
                  </td>
                  <td
                    title={row.pe.bidAskEstimated ? 'Estimated synthetic bid/ask (±0.25% around LTP)' : undefined}
                    className={`px-2 py-1.5 text-left text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap ${peItm ? 'bg-blue-500/[0.04]' : ''}`}
                  >
                    {formatOptPx(row.pe.bid)} / {formatOptPx(row.pe.ask)}
                    {row.pe.bidAskEstimated && <span className="ml-1 text-[9px] text-amber-600 dark:text-amber-400">est.</span>}
                  </td>
                  {showGreeks && (
                    <td className={`px-2 py-1.5 text-left text-slate-700 dark:text-slate-300 ${peItm ? 'bg-blue-500/[0.04]' : ''}`}>
                      {row.pe.delta.toFixed(2)}
                    </td>
                  )}
                  <td className={`px-2 py-1.5 text-left text-slate-600 dark:text-slate-300 ${peItm ? 'bg-blue-500/[0.04]' : ''}`}>
                    <div>{formatCompactCount(row.pe.volume)}</div>
                    <div className="text-[10px] text-slate-500">{row.pe.iv}%</div>
                  </td>
                  <td className={`px-2 py-1.5 text-left relative ${peItm ? 'bg-blue-500/[0.04]' : ''}`}>
                    <div
                      className="absolute inset-y-0.5 left-0 bg-emerald-500/12 dark:bg-emerald-500/18 pointer-events-none transition-[width] duration-500 ease-out"
                      style={{ width: `${peBarW}%` }}
                    />
                    <div className="relative text-slate-900 dark:text-slate-100">{formatCompactCount(row.pe.oi)}</div>
                    <div className={`relative text-[10px] ${row.pe.oiChg >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {row.pe.oiChg >= 0 ? '+' : ''}
                      {formatCompactCount(row.pe.oiChg)}
                    </div>
                  </td>
                  <td className={`px-1.5 py-1.5 text-right whitespace-nowrap ${peItm ? 'bg-blue-500/[0.04]' : ''}`}>
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        title={`Chart ${row.pe.contractSymbol}`}
                        onClick={() => onChartLeg(row.pe)}
                        className="p-1 rounded hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 cursor-pointer"
                      >
                        <CandlestickChart className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={tradeBlocked || row.pe.ltp <= 0}
                        title={tradeDisabledReason || (chain.synthetic ? 'Disabled on SAMPLE data' : `Buy ${row.pe.contractSymbol}`)}
                        onClick={() => !tradeBlocked && row.pe.ltp > 0 && onTradeLeg(row.pe, 'BUY')}
                        className="p-1 rounded hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      >
                        <ShoppingCart className="w-3 h-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
