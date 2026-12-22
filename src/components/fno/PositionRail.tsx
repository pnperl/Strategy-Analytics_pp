import React from 'react';
import { X } from 'lucide-react';
import { usePaper } from '../../context/PaperContext';
import { formatCompactINR } from '../../lib/fnoCore';

export const PositionRail: React.FC<{ onOpenPaper: () => void }> = ({ onOpenPaper }) => {
  const { account, getPositionQuote, closePosition, squareOffAll, metrics } = usePaper();

  if (!account.positions.length) return null;

  return (
    <div className="shrink-0 z-20 border-t border-slate-200 dark:border-[#23314c] bg-white/95 dark:bg-[#0d1320]/95 backdrop-blur px-3 py-1.5 flex items-center gap-3 overflow-x-auto no-scrollbar td-fade-in">
      <button
        type="button"
        onClick={onOpenPaper}
        className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:text-amber-500 active:scale-[0.98] transition whitespace-nowrap cursor-pointer"
      >
        <span className={`w-1.5 h-1.5 rounded-full ${metrics.staleCount > 0 ? 'bg-amber-500' : 'bg-emerald-500 td-pulse-dot'}`} />
        Open ({account.positions.length}) ·{' '}
        <span className={`font-mono-num ${metrics.unrealised >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
          {formatCompactINR(metrics.unrealised, true)}
        </span>
        {metrics.staleCount > 0 && (
          <span className="text-[10px] font-mono-num text-amber-600 dark:text-amber-400">
            · {metrics.staleCount} STALE
          </span>
        )}
      </button>

      <div className="h-4 w-px bg-slate-200 dark:bg-[#23314c] shrink-0" />

      <div className="flex items-center gap-2 flex-1 min-w-0">
        {account.positions.slice(0, 6).map((pos) => {
          const q = getPositionQuote(pos);
          const ltp = q.ltp;
          const isStale = ltp === null || q.stale;
          const pnl =
            ltp !== null
              ? pos.side === 'BUY'
                ? (ltp - pos.entryPrice) * pos.qty
                : (pos.entryPrice - ltp) * pos.qty
              : null;
          const holdMin = Math.max(0, Math.floor((Date.now() - new Date(pos.openedAt).getTime()) / 60_000));
          const slDist = ltp !== null && pos.sl ? (((ltp - pos.sl) / Math.max(ltp, 1)) * 100).toFixed(1) : null;
          const tgDist = ltp !== null && pos.target ? (((pos.target - ltp) / Math.max(ltp, 1)) * 100).toFixed(1) : null;
          return (
            <div
              key={pos.id}
              className="shrink-0 flex items-center gap-2 px-2 py-1 rounded-md border border-slate-200 dark:border-[#23314c] bg-slate-50 dark:bg-[#131c2e] text-[11px] font-mono-num"
            >
              <span className="font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                {pos.contractSymbol || pos.symbol}
              </span>
              <span className={pos.side === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                {pos.side} {pos.qty}
              </span>
              {isStale ? (
                <span className="text-amber-600 dark:text-amber-400 font-semibold" title="No fresh quote (<=60s). Position kept open; never exiting at entry price.">
                  STALE
                </span>
              ) : (
                <span className={pnl !== null && pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                  {pnl !== null ? formatCompactINR(pnl, true) : '–'}
                </span>
              )}
              <span className="hidden md:inline text-[10px] text-slate-500 dark:text-slate-400">
                {isStale ? `hold ${holdMin}m` : `${slDist ? `SL ${slDist}%` : ''}${slDist && tgDist ? ' · ' : ''}${tgDist ? `TG ${tgDist}%` : ''} · ${holdMin}m`}
              </span>
              <button
                type="button"
                title={isStale ? 'Cannot exit without fresh quote' : 'Close position'}
                disabled={isStale}
                onClick={() => closePosition(pos.id, 'Rail manual exit')}
                className="p-0.5 rounded text-slate-400 hover:text-rose-500 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => squareOffAll('Rail Square Off All')}
        className="shrink-0 px-2.5 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-[11px] font-semibold text-rose-600 dark:text-rose-300 whitespace-nowrap cursor-pointer"
      >
        Square Off All
      </button>
    </div>
  );
};
