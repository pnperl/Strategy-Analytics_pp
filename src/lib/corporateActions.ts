import type { CorporateActionEntry } from './rulesResolver';

export interface OhlcBar {
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface AdjustablePaperPosition {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  lotSize?: number;
  isOption?: boolean;
  optionType?: 'CE' | 'PE';
  strike?: number;
  entryPrice: number;
  rawEntryPrice?: number | null;
  sl?: number | null;
  target?: number | null;
  openedAt: string; // ISO
  segment?: string;
  note?: string;
  appliedCorpActionIds?: string[];
  dividendCredit?: number;
}

export interface CorporateActionAdjustmentResult {
  position: AdjustablePaperPosition;
  applied: boolean;
  dividendDelta: number;
  summary: string | null;
}

/**
 * Returns the share/quantity multiplication factor `k` for SPLIT and BONUS actions.
 * - SPLIT (ratioNum=5, ratioDen=1 => 1 share splits into 5): k = 5
 * - BONUS (ratioNum=1, ratioDen=2 => 1 bonus per 2 held): k = 1.5
 * Price, strike, SL, and target divide by `k`; qty and lotSize multiply by `k`.
 */
export function computeSplitBonusFactor(action: CorporateActionEntry): number | null {
  const num = Number(action.ratioNum);
  const den = Number(action.ratioDen);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return null;
  if (action.type === 'SPLIT') {
    return num / den;
  }
  if (action.type === 'BONUS') {
    return (den + num) / den;
  }
  return null;
}

function roundPx(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Backward-adjusts historical daily OHLC bars for splits and bonuses on/before `asOfDate`.
 * Respects `decisionDate` when provided so backtests never look ahead to unannounced actions.
 */
export function adjustPriceHistoryForCorporateActions<T extends OhlcBar>(
  bars: T[],
  symbol: string,
  actions: CorporateActionEntry[],
  options?: { asOfDate?: string; decisionDate?: string }
): T[] {
  const sym = String(symbol || '').trim().toUpperCase();
  const asOf = options?.asOfDate ? options.asOfDate.slice(0, 10) : '9999-12-31';
  const decision = options?.decisionDate ? options.decisionDate.slice(0, 10) : null;

  const relevant = actions
    .filter((a) => {
      if (a.symbol.toUpperCase() !== sym) return false;
      if (a.type !== 'SPLIT' && a.type !== 'BONUS') return false;
      if (a.exDate > asOf) return false;
      if (decision && a.announcedOn && a.announcedOn > decision) return false;
      return computeSplitBonusFactor(a) !== null;
    })
    .slice()
    .sort((a, b) => a.exDate.localeCompare(b.exDate));

  if (!relevant.length) return bars;

  return bars.map((bar) => {
    let factor = 1;
    for (const act of relevant) {
      // Backward-adjust bars strictly BEFORE the ex-date
      if (bar.date < act.exDate) {
        const k = computeSplitBonusFactor(act);
        if (k && k > 0) factor *= k;
      }
    }
    if (factor === 1) return bar;
    return {
      ...bar,
      open: roundPx(bar.open / factor),
      high: roundPx(bar.high / factor),
      low: roundPx(bar.low / factor),
      close: roundPx(bar.close / factor),
      ...(typeof bar.volume === 'number' ? { volume: Math.round(bar.volume * factor) } : {}),
    };
  });
}

/**
 * Applies NSE/BSE exchange F&O contract adjustment (strike / k, lotSize * k).
 */
export function adjustFoContractForCorporateAction(
  contract: { strike: number; lotSize: number },
  action: CorporateActionEntry
): { strike: number; lotSize: number; adjusted: boolean; factor: number } {
  const k = computeSplitBonusFactor(action);
  if (!k || k <= 0) {
    return { strike: contract.strike, lotSize: contract.lotSize, adjusted: false, factor: 1 };
  }
  return {
    strike: roundPx(contract.strike / k),
    lotSize: Math.max(1, Math.round(contract.lotSize * k)),
    adjusted: true,
    factor: k,
  };
}

/**
 * Applies a single corporate action to an open paper position on/after its ex-date.
 * Idempotent via `position.appliedCorpActionIds`.
 * - SPLIT / BONUS: qty * k, lotSize * k, entryPrice / k, rawEntryPrice / k, sl / k, target / k, strike / k.
 * - DIVIDEND: credits (or debits for short) dividend cash for entitled equity positions opened before ex-date.
 */
export function adjustOpenPaperPositionForCorporateAction(
  position: AdjustablePaperPosition,
  action: CorporateActionEntry,
  todayIso: string
): CorporateActionAdjustmentResult {
  const appliedIds = new Set(position.appliedCorpActionIds || []);
  const symMatch = position.symbol.trim().toUpperCase() === action.symbol.trim().toUpperCase();
  const openedDate = String(position.openedAt || '').slice(0, 10);

  if (!symMatch || appliedIds.has(action.id) || todayIso.slice(0, 10) < action.exDate || openedDate >= action.exDate) {
    return { position, applied: false, dividendDelta: 0, summary: null };
  }

  if (action.type === 'SPLIT' || action.type === 'BONUS') {
    const k = computeSplitBonusFactor(action);
    if (!k || k <= 0) return { position, applied: false, dividendDelta: 0, summary: null };
    const nextQty = Math.max(1, Math.round(position.qty * k));
    const nextLotSize = position.lotSize ? Math.max(1, Math.round(position.lotSize * k)) : position.lotSize;
    const nextEntry = roundPx(position.entryPrice / k);
    const nextRawEntry = typeof position.rawEntryPrice === 'number' ? roundPx(position.rawEntryPrice / k) : position.rawEntryPrice;
    const nextSl = typeof position.sl === 'number' && position.sl > 0 ? roundPx(position.sl / k) : position.sl;
    const nextTarget = typeof position.target === 'number' && position.target > 0 ? roundPx(position.target / k) : position.target;
    const nextStrike = typeof position.strike === 'number' && position.strike > 0 ? roundPx(position.strike / k) : position.strike;
    const summary = `${action.type} (${action.ratioNum}:${action.ratioDen}, ex ${action.exDate}) factor ${k.toFixed(4)}× applied: qty ${position.qty}→${nextQty}, entry ₹${position.entryPrice}→₹${nextEntry}`;

    return {
      applied: true,
      dividendDelta: 0,
      summary,
      position: {
        ...position,
        qty: nextQty,
        ...(nextLotSize !== undefined ? { lotSize: nextLotSize } : {}),
        entryPrice: nextEntry,
        ...(nextRawEntry !== undefined ? { rawEntryPrice: nextRawEntry } : {}),
        sl: nextSl,
        target: nextTarget,
        ...(nextStrike !== undefined ? { strike: nextStrike } : {}),
        appliedCorpActionIds: [...appliedIds, action.id],
        note: [position.note, summary].filter(Boolean).join(' | '),
      },
    };
  }

  if (action.type === 'DIVIDEND') {
    const dps = Number(action.dividendPerShare);
    if (!Number.isFinite(dps) || dps <= 0) {
      return { position, applied: false, dividendDelta: 0, summary: null };
    }
    // Ordinary dividends accrue to equity holders (not standard F&O option legs unless exchange-adjusted)
    if (position.isOption) {
      return { position, applied: false, dividendDelta: 0, summary: null };
    }
    const rawAmt = roundPx(dps * position.qty);
    const dividendDelta = position.side === 'BUY' ? rawAmt : -rawAmt;
    const summary = `DIVIDEND ₹${dps}/sh (ex ${action.exDate}) ${dividendDelta >= 0 ? 'credit' : 'debit'} ₹${Math.abs(dividendDelta).toFixed(2)}`;
    return {
      applied: true,
      dividendDelta,
      summary,
      position: {
        ...position,
        dividendCredit: roundPx((position.dividendCredit || 0) + dividendDelta),
        appliedCorpActionIds: [...appliedIds, action.id],
        note: [position.note, summary].filter(Boolean).join(' | '),
      },
    };
  }

  return { position, applied: false, dividendDelta: 0, summary: null };
}
