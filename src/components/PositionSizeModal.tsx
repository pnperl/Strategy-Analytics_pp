import { useEffect, useMemo, useState } from 'react';
import { Calculator, X } from 'lucide-react';

interface PositionSizeModalProps {
  open: boolean;
  onClose: () => void;
  defaultSymbol: string;
}

const formatINR = (num: number, decimals = 2) => {
  if (!Number.isFinite(num)) return '₹0.00';
  return (
    '₹' +
    num.toLocaleString('en-IN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
};

export function PositionSizeModal({ open, onClose, defaultSymbol }: PositionSizeModalProps) {
  const [symbol, setSymbol] = useState(defaultSymbol || 'RELIANCE');
  const [symbolQuery, setSymbolQuery] = useState('');
  const [acOpen, setAcOpen] = useState(false);
  const [acIdx, setAcIdx] = useState(-1);
  const [capital, setCapital] = useState(1000000);
  const [riskPct, setRiskPct] = useState(1.0);
  const [entry, setEntry] = useState(0);
  const [stopLoss, setStopLoss] = useState(0);
  const [target, setTarget] = useState(0);

  const loadFromEngine = (sym: string) => {
    const TD = window.TD;
    if (!TD?.data?.S) return;
    const saved = TD.app?.state?.settings;
    if (saved) {
      if (saved.capital > 0) setCapital(saved.capital);
      if (saved.riskPct > 0) setRiskPct(saved.riskPct);
    }
    const q = TD.data.quote(sym);
    let sig = null;
    try {
      sig = TD.signals.evaluate(sym, '1D');
    } catch {
      sig = null;
    }
    if (sig && sig.entry && sig.stop) {
      setEntry(Number(sig.entry.toFixed(2)));
      setStopLoss(Number(sig.stop.toFixed(2)));
      setTarget(Number((sig.t1 || sig.entry * 1.06).toFixed(2)));
    } else if (q) {
      setEntry(Number(q.c.toFixed(2)));
      setStopLoss(Number((q.c * 0.96).toFixed(2)));
      setTarget(Number((q.c * 1.08).toFixed(2)));
    }
  };

  useEffect(() => {
    if (!open) return;
    const nextSym = defaultSymbol && window.TD?.data?.info(defaultSymbol) ? defaultSymbol : 'RELIANCE';
    setSymbol(nextSym);
    setSymbolQuery('');
    setAcOpen(false);
    setAcIdx(-1);
    loadFromEngine(nextSym);
  }, [open, defaultSymbol]);

  const suggestions = useMemo(() => {
    const TD = window.TD;
    if (!open || !TD?.data?.S) return [];
    const q = symbolQuery.trim();
    if (!q) {
      return ['NIFTY50', 'NIFTYBANK', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'GOLD', 'WTI', 'USDINR']
        .filter((id) => TD.data.S?.s?.[id])
        .map((id) => ({ id, s: TD.data.S!.s[id], score: 0 }));
    }
    return TD.data.search(q, 10);
  }, [open, symbolQuery]);

  const selectSym = (next: string) => {
    setSymbol(next);
    setSymbolQuery('');
    setAcOpen(false);
    setAcIdx(-1);
    loadFromEngine(next);
  };

  if (!open) return null;

  const riskAmount = (capital * riskPct) / 100;
  const riskPerShare = Math.abs(entry - stopLoss);
  const qty = riskPerShare > 0 ? Math.floor(riskAmount / riskPerShare) : 0;
  const capitalUsed = qty * entry;
  const exposurePct = capital > 0 ? (capitalUsed / capital) * 100 : 0;
  const rewardPerShare = Math.abs(target - entry);
  const rr = riskPerShare > 0 && target > 0 ? rewardPerShare / riskPerShare : 0;
  const potentialProfit = qty * rewardPerShare;

  const saveDefaults = () => {
    if (window.TD?.app?.state?.settings) {
      window.TD.app.state.settings.capital = capital;
      window.TD.app.state.settings.riskPct = riskPct;
      window.TD.app.save();
      window.TD.util.toast('Saved default capital & risk settings', 'green');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-[#131c2e] border border-[#23314c] rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-50 flex items-center gap-2">
              <Calculator className="w-4 h-4 text-amber-400" />
              Position Size Calculator
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pre-populated from live signal levels across all 561 TradeDesk symbols.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1 sm:col-span-2 relative">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Symbol (type name or ticker)</span>
              <span className="font-mono-num text-[11px] text-amber-300 font-semibold">{symbol}</span>
            </div>
            <input
              type="search"
              value={symbolQuery}
              onFocus={() => setAcOpen(true)}
              onBlur={() => setTimeout(() => setAcOpen(false), 140)}
              onChange={(e) => {
                setSymbolQuery(e.target.value);
                setAcOpen(true);
                setAcIdx(-1);
              }}
              onKeyDown={(e) => {
                if (!acOpen || !suggestions.length) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setAcIdx((i) => (i + 1) % suggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setAcIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const pick = suggestions[acIdx >= 0 ? acIdx : 0];
                  if (pick) selectSym(pick.id);
                } else if (e.key === 'Escape') {
                  setAcOpen(false);
                }
              }}
              placeholder={`Selected: ${symbol} (${window.TD?.data?.info(symbol)?.n || 'search 561 symbols'})`}
              className="w-full bg-[#0f1623] border border-[#23314c] rounded-lg px-3 py-2 text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
            />
            {acOpen && suggestions.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-[#131c2e] border border-[#334567] rounded-lg shadow-2xl max-h-56 overflow-y-auto z-40 divide-y divide-[#1e2c45]">
                {!symbolQuery.trim() && (
                  <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-slate-500 bg-[#0f1623]">
                    Popular instruments
                  </div>
                )}
                {suggestions.map((it, idx) => {
                  const q = window.TD?.data?.quote(it.id);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectSym(it.id);
                      }}
                      onMouseEnter={() => setAcIdx(idx)}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer ${
                        idx === acIdx ? 'bg-[#1c2a46]' : 'hover:bg-[#1a263e]'
                      }`}
                    >
                      <span className="truncate">
                        <span className="font-mono-num font-bold text-slate-50">{it.id}</span>
                        <span className="text-slate-400 ml-2">{it.s.n}</span>
                      </span>
                      {q && (
                        <span className="font-mono-num text-[11px] shrink-0 flex items-center gap-2">
                          <span className="text-slate-200">{q.c.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                          <span className={q.chg >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {q.chg >= 0 ? '+' : ''}
                            {q.pct.toFixed(2)}%
                          </span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <label className="space-y-1">
            <span className="text-slate-400">Account Capital (₹)</span>
            <input
              type="number"
              value={capital}
              onChange={(e) => setCapital(Math.max(0, Number(e.target.value) || 0))}
              className="w-full bg-[#0f1623] border border-[#23314c] rounded-lg px-3 py-2 font-mono-num text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-400">Risk per Trade (%)</span>
            <input
              type="number"
              step="0.1"
              value={riskPct}
              onChange={(e) => setRiskPct(Math.max(0, Number(e.target.value) || 0))}
              className="w-full bg-[#0f1623] border border-[#23314c] rounded-lg px-3 py-2 font-mono-num text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-400">Entry Price (₹)</span>
            <input
              type="number"
              step="0.05"
              value={entry}
              onChange={(e) => setEntry(Math.max(0, Number(e.target.value) || 0))}
              className="w-full bg-[#0f1623] border border-[#23314c] rounded-lg px-3 py-2 font-mono-num text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-400">Stop Loss (₹)</span>
            <input
              type="number"
              step="0.05"
              value={stopLoss}
              onChange={(e) => setStopLoss(Math.max(0, Number(e.target.value) || 0))}
              className="w-full bg-[#0f1623] border border-[#23314c] rounded-lg px-3 py-2 font-mono-num text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </label>

          <label className="space-y-1 sm:col-span-2">
            <span className="text-slate-400">Target Price (₹)</span>
            <input
              type="number"
              step="0.05"
              value={target}
              onChange={(e) => setTarget(Math.max(0, Number(e.target.value) || 0))}
              className="w-full bg-[#0f1623] border border-[#23314c] rounded-lg px-3 py-2 font-mono-num text-slate-100 focus:outline-none focus:border-amber-500"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="bg-[#0f1623] border border-[#23314c] rounded-lg p-3">
            <div className="text-slate-400">Recommended Qty</div>
            <div className="text-xl font-bold font-mono-num text-amber-400 mt-0.5">{qty} shares</div>
            <div className="text-[11px] text-slate-400 font-mono-num mt-0.5">
              {formatINR(capitalUsed, 0)} ({exposurePct.toFixed(1)}% cap)
            </div>
          </div>
          <div className="bg-[#0f1623] border border-[#23314c] rounded-lg p-3">
            <div className="text-slate-400">Max Risk</div>
            <div className="text-xl font-bold font-mono-num text-rose-400 mt-0.5">
              {formatINR(riskAmount, 0)}
            </div>
            <div className="text-[11px] text-slate-400 font-mono-num mt-0.5">
              ₹{riskPerShare.toFixed(2)} / share
            </div>
          </div>
          <div className="bg-[#0f1623] border border-[#23314c] rounded-lg p-3">
            <div className="text-slate-400">Target Upside</div>
            <div className="text-lg font-bold font-mono-num text-emerald-400 mt-0.5">
              {formatINR(potentialProfit, 0)}
            </div>
          </div>
          <div className="bg-[#0f1623] border border-[#23314c] rounded-lg p-3">
            <div className="text-slate-400">Risk / Reward</div>
            <div className="text-lg font-bold font-mono-num text-slate-100 mt-0.5">
              {rr > 0 ? `1 : ${rr.toFixed(2)}` : '–'}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={saveDefaults}
            className="px-3 py-2 rounded-lg bg-[#19253b] hover:bg-[#22324f] border border-[#23314c] text-xs font-medium text-slate-200 transition"
          >
            Save as Default
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                window.TD?.app?.go('charts', symbol);
                onClose();
              }}
              className="px-3 py-2 rounded-lg bg-[#19253b] hover:bg-[#22324f] border border-[#23314c] text-xs font-medium text-slate-200 transition"
            >
              Open Chart
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
