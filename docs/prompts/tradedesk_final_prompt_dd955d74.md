
Work in the three phases below. After each phase, stop, run `npm ci`, `npm run lint`, `npm test`,
`npm run build` and `npm start`, show the output, list what is unfinished or unverified, and wait.

Rules for all phases:
- Paper trading only. Add tests for every item.
- Do NOT add back the 2-losses-per-day stop. I removed it on purpose.
- Do not change any other risk limit, threshold or existing test unless an item says so.
  List every risk or timing value you change (old -> new).
- Never invent a date, lot size, rate or timing. If you cannot confirm it from an exchange, SEBI or
  government source, store it as `verified: false` with the reason.

## Phase 1: fixes

1. Go to sr no 2.
2. Regenerate package-lock.json so `npm ci` works. Check that the deployed Node version meets
   what Firebase requires (>= 24.12); if not, use a compatible Firebase version.
3. Cloud sync: merge local and cloud records by ID, upload all trades (not the first 100), never
   drop local history because of a query limit, and back up locally before the first merge.
4. Only one scheduler per account: `navigator.locks` across tabs, an expiring Firestore lease
   across devices.
5. Label `syntheticBidAsk` values "estimated". Add "slippage % per side" (default 0.5, shown as an
   assumption) to paper entry and exit.
6. Add `pg` to dependencies and show a warning when a database read or write fails.
7. Chain bias: Bullish if PCR >= 1.12, or PCR >= 1.02 with net PE-CE OI change > 0. Bearish if
   PCR <= 0.85, or PCR <= 0.96 with net change < 0. Else Neutral.
8. Label MCX trend, RSI and support/resistance "proxy candles".
9. Stop tracking `.tradedesk-state/` and ignore it; tests use a temporary APP_STORAGE_DIR; remove
   the hardcoded server IP; move public/assets/aistudio/*.md out of `public/`.

## Phase 2: one dated market-rules store, used by live AND backtest

10. Extend config/market-rules.json and server/marketRules.ts (do not build a second system).
    Each row: value, exchange, segment, instrument, effectiveFrom, effectiveTo, announcedOn,
    sourceUrl, verified. Old rows are never overwritten; a correction adds a new revision.
11. It must cover: session and auction timings (including CAS), F&O last trading time on normal
    and expiry days, settlement price method, holidays and special sessions, expiry dates, lot
    sizes, strike steps, tick size, charges and taxes, price bands / freeze quantity, F&O ban
    list, and corporate actions.
12. Current CAS rules from 7 Dec 2026, to confirm against the SEBI/NSE circulars: cash continuous
    trading to 15:30; closing auction 15:30-15:40; F&O to 15:45, except expiring index contracts
    which stop at 15:30; expiry settlement on the 15:00-15:30 VWAP. The app hardcodes 15:30.
    Load earlier periods (before 3 Aug 2026, and 3 Aug to 6 Dec 2026) as separate dated rows.
    Late-entry cutoff and square-off must be derived from the contract's own close that day.
13. Expiries and lot sizes come from exchange contract files and historical F&O bhavcopy, not
    from weekday formulas. Use a weekday rule only as a fallback, mark the result "estimated".
    This also replaces the last-Thursday logic in goldenGooseEngine.ts.
14. Corporate actions: adjust underlying price history for splits and bonuses; apply exchange
    F&O adjustments to strikes and lot sizes; adjust open paper positions, stops and targets on
    the ex-date; record dividends in P&L where the position is entitled.
15. One function `rulesAsOf(date, instrument)` is the only way any code reads a rule. Backtests
    call it with the trade date and may not use anything announced after the decision date.
    Each backtest report lists the unverified or estimated rules it relied on, and runs
    identically when repeated on the same rule-store version.
16. Backtest history: load from the earliest date the app's backtests use, and tell me the date
    from which each rule type is complete. Refuse or clearly flag runs before that date.

## Phase 3: daily update

17. A GitHub Actions workflow runs each weekday before 08:00 IST and again after market close
    (cron is in UTC). It fetches official NSE, BSE and MCX holidays, circulars, contract files and
    corporate actions, validates them, and opens a pull request showing old -> new with links.
18. Nothing changes live rules without my merge. Urgent closures can be entered as a manual
    override with a source link.
19. The app shows "rules last updated". If a source fails or data is older than 2 trading days,
    block new algo entries (exits keep working) and show why.
20. If an exchange site blocks automated access, do not work around it. Report it and give me a
    CSV upload screen for that data.

Tests must include: trades on both sides of 7 Dec 2026; a holiday-shifted expiry; NIFTY expiry
before and after 1 Sep 2025; a split and a bonus on an open position; a failed daily update.
rades on both sides of 7 Dec 2026; a holiday-shifted expiry; NIFTY expiry
before and after 1 Sep 2025; a split and a bonus on an open position; a failed daily update.
; a split and a bonus on an open position; a failed daily update.
