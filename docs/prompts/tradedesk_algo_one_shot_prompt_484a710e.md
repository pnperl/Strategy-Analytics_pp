# TASK
Upgrade this existing app's AI Algo-F&O Trader to the specification below, completely, in this one turn.
Implement everything with working code: no TODOs, stubs, placeholders or mock data.

## HOW TO WORK
1. First read: src/components/PaperTraderView.tsx (runAlgoScan), src/context/PaperContext.tsx, src/lib/fnoCore.ts, server.ts, server/bracketSafetyNet.ts, server/aiAdvisor.ts, server/marketRules.ts.
2. REPLACE the existing F&O/MCX scan. Do not leave two algo engines or two stores. Reuse existing helpers and UI style. Keep the equity algo and all other features working.
3. New server code goes in server/algoEngine.ts (POST /api/algo/evaluate, with existing requireAuth and AI rate limit). New scheduler goes in src/hooks/useAlgoScheduler.ts, mounted at app level.
4. Paper trading only. Never place live broker orders.
5. Where OVERRIDES conflict with the SPEC, OVERRIDES win.

## OVERRIDES
- Models: keep gemini-3.5-flash-lite <-> gemini-helium. Ignore gemini-4-hydrogen.
- Symbols: the app uses MCX_ prefixes (MCX_GOLDM, MCX_NATGASMINI). Strip "MCX_" before any symbol-group matching.
- Storage: keep the existing key td_paper_trader_v2. Migrate saved settings once to the spec's names and defaults. Never delete trades, positions or cash.
- SL floor is 8% (not 15%), so the AI stop can vary below the cap.
- Low-DTE hard stop uses effectiveSlCap, not maxSlPct.
- Scheduler: keep the timer stable with a ref so price or account updates never reset it. Persist nextCycleAt.
- Exits: in server/bracketSafetyNet.ts, fetch a fresh quote every 5-10s for each open option contract (do not rely on cached ticks). Apply stop, target, time-stop (only if P&L <= +5%) and EOD square-off there, independent of the scan interval. Client and server exits must be idempotent: one position closes once. Show a visible STALE warning if no quote for 60s.
- Loss diagnosis: assign "S&R Wall Trap" only if the wall distance stored at entry was within minSrBufferPct.
- Extra guard: only one open position across gold and silver combined.
- Extra guard: no new entries after 2 losing trades in one IST day.
- The spec is cut off in section 4. Complete it as follows.

## SECTION 4 COMPLETION
- cycleLogs: keep the latest 500. Each has time, symbol, spot, PCR, expiry, DTE, decision, confidence, guardrail reason, model, token-free flag.
- trades: store contract, side, lots, entry/exit time and premium, entry/exit spot, SL, target, exit trigger, charges, net P&L, and at entry: delta, IV, bid, ask, trend, nearest support/resistance and distance. Store IV at exit.
- UI: enable toggle, interval presets, watchlist editor, risk settings, alert settings, next-cycle countdown, cycle log, trade log, CSV export, per-loss diagnostic report with a copy button. Usable on a phone screen.

## FINISH CHECKS
Add tests under tests/ and run them with the type check and build. Fix all failures.
Tests must cover: MCX_ symbol mapping; auto-cycle fires while prices keep updating; stop, target, time-stop and EOD exit with no scan running; no double close; 90m and 35m cooldowns; gold/silver cap; daily loss limit; stale or synthetic quote blocks entry; settings migration keeps trades.
End with a short list of anything not implemented or not verified. Do not claim success for anything you did not run.

---

# SPEC

Implement an autonomous AI Algo-F&O Trader module (server-side evaluation engine + client-side scheduler, audit log, and loss diagnostics) with the exact rules and safeguards below.

### 1. Config, Persistence & Data Models
- Persist Algo state in localStorage (`config`, `lastCycleAt`, `nextCycleAt`, `totalCyclesRun`, `trades`, `cycleLogs`).
- Default config:
  - `enabled: false`, `intervalMinutes: 30` (range 1–240; presets `[5, 15, 30, 45, 60]`)
  - `symbols`: unlimited unique watchlist of NSE/BSE Index F&O and MCX symbols
  - `lotsPerTrade: 1` (1–25), `maxOpenPositions: 2` (1–6), `minConfidencePct: 65` (50–90)
  - `maxSlPct: 15` (6–25), `targetPct: 28` (12–60), `maxHoldMinutes: 90` (15–360)
  - `allowAutoEntry: true`, `allowAutoExit: true`, `rollExpiryUnder2Dte: true`
  - Alerting: `chimePreset` (`classic|bell|pulse|radar|chime|off`), `chimeVolume` (0.1–1.0), `notifyOnEntry`, `notifyOnExit`, `browserNotifyAlgo`.
- Decisions: `'ENTER_BUY_CE' | 'ENTER_BUY_PE' | 'EXIT_POSITION' | 'HOLD_POSITION' | 'WAIT'`.
- Exit trigger types: `'Stop-Loss Hit' | 'Target Hit' | 'Algo Time-Stop' | 'EOD Square-Off' | 'Algo AI Exit' | 'Manual' | 'Square Off All'`.
- Each `AlgoRecentLossSnapshot` sent to the server must include: `symbol`, `tsym`, `optt ('CE'|'PE')`, `exitAt`, `netPnlRs`, and `exitSpot` (fallback to `entrySpot` if `exitSpot` is missing).

### 2. Market Hours & Session Guard (IST `Asia/Kolkata`)
- Skip evaluation and pause monitoring for any symbol whose market is closed (never skip in `sample` mode, which is 24/7).
- Session hours (Mon–Fri):
  - Index F&O (`NSE/BSE`): Open `09:15–15:30 IST`, opening chop filter `09:15–09:45`, late-entry cutoff final 25m (`15:05`), EOD square-off final 15m (`15:15`).
  - MCX: Open `09:00–23:30 IST` (US EDT / summer) or `09:00–23:55 IST` (US EST / winter), opening chop filter `09:00–09:20`, late-entry cutoff final 25m, EOD square-off final 15m.

### 3. Server Evaluation Pipeline (`POST /api/algo/evaluate`)
For each symbol:
1. **Fresh live chain fetch**: Always bypass cache (`forceFresh = true`). Retry once if `sourceLabel` indicates a fallback/parity estimate. If live mode still resolves to a synthetic fallback/estimate, force `allowAutoEntry = false` and log a guardrail note.
2. **Sync open positions**: Map live LTPs from the fresh chain onto any open position snapshots for this symbol so P&L% is exact.
3. **Auto-roll `< 2 DTE`**: If `rollExpiryUnder2Dte` is enabled and `chain.dteDays < 2`, automatically fetch the next expiry (`>= 2 DTE`) option chain instead of skipping the trade. Keep near-expiry prices indexed for existing open positions.
4. **Chain metrics & candidates**: Compute PCR (`totalPeOi / totalCeOi`), `netPutCallOiChg` (`totalPeOiChg - totalCeOiChg`), market bias (`Bullish` if PCR≥1.12 or PCR≥1.02 & netOi>0; `Bearish` if PCR≤0.85 or PCR≤0.96 & netOi<0; else `Neutral-Range`), Max Pain, and collect `ATM ± 4` liquid option candidates.
5. **Volatility-scaled intraday trend & MTF S&R**: Fetch 15m candles (compute 3h spot change %, EMA9 vs EMA21 %, RSI-14) and verified Multi-Timeframe Support/Resistance (`5m`, `15m`, `1H`, `1D`). Scale trend thresholds by segment so commodity noise doesn't flip trend:
   - MCX Energy (`CRUDEOIL*`, `NATURALGAS*`, `NATGASMINI`): `emaMin=0.25`, `chg3hMin=0.45`, `dayMin=1.15`, `strong3h=1.0`, `emaFlatTol=0.08`, `minSrBufferPct=0.7`, `minCrossFlipBreakoutPct=0.6`, `sidewaysEmaTol=0.08`.
   - Other MCX (`GOLD*`, `SILVER*`, `COPPER`, `ZINC`): `emaMin=0.18`, `chg3hMin=0.30`, `dayMin=0.85`, `strong3h=0.75`, `emaFlatTol=0.05`, `minSrBufferPct=0.5`, `minCrossFlipBreakoutPct=0.45`, `sidewaysEmaTol=0.05`.
   - Equity Index (`NIFTY`, `BANKNIFTY`, `FINNIFTY`, `SENSEX`): `emaMin=0.12`, `chg3hMin=0.18`, `dayMin=0.65`, `strong3h=0.55`, `emaFlatTol=0.05`, `minSrBufferPct=0.4`, `minCrossFlipBreakoutPct=0.35`, `sidewaysEmaTol=0.03`.
6. **Multi-factor directional scorer** (used for both pre-filters and direction labeling):
   - Intraday Uptrend `+26` / Downtrend `-26` (else dayPct `>0.25` `+10` / `<-0.25` `-10`)
   - 3h move `>=0.25%` `+10` / `<=-0.25%` `-10`
   - EMA9-EMA21 spread `>0.05%` `+14` / `<-0.05%` `-14`
   - `netPutCallOiChg > 0` `+18` / `< 0` `-18`
   - Static PCR (`±12` on MCX, `±18` on Index) at `>=1.12` / `<=0.85`
   - `score >= 20` → `BULL`, `<= -20` → `BEAR`, else `NEUTRAL`.
   - Always attach a `directionNote` explaining that risk-rule exits (`Stop-Loss Hit`, `Target Hit`, `Algo Time-Stop`, `EOD Square-Off`) are for capital protection only and do **not** determine script direction.
7. **Deterministic priority exits (run BEFORE calling AI, 0 tokens)**:
   - Low-DTE adaptation (`dteDays <= 1.5`): cap `effectiveMaxHoldMinutes = min(maxHoldMinutes, 30)` and `effectiveSlCap = min(maxSlPct, 10)`.
   - (a) Hard **Target / Stop-Loss** breach (`liveLtp` vs `target`/`stopLoss` or `unrealizedPnlPct <= -maxSlPct`).
   - (b) Hard **Algo Time-Stop** (`heldMinutes >= effectiveMaxHoldMinutes && unrealizedPnlPct <= 5`).
   - (c) Hard **EOD Square-Off** (`isEodSquareOffWindow`).
8. **Zero-token `HOLD_POSITION` fast-path** (when open position exists on symbol):
   - Compute `thesisWeakened` (direction/trend/EMA turned against leg) and `nearBracketEdge` (`pnlPct <= -6`, `pnlPct >= targetPct * 0.72`, or `heldMinutes >= effectiveMaxHoldMinutes * 0.65`).
   - **12m Early-Churn Hold Grace**: if `heldMinutes < 12 && unrealizedPnlPct > -6` and `intradayTrend` has NOT strictly reversed to the exact opposite trend (`Downtrend` for CE, `Uptrend` for PE), return `HOLD_POSITION` with 0 AI tokens.
   - Also return `HOLD_POSITION` if `!allowAutoExit` or `(!thesisWeakened && !nearBracketEdge)`.
9. **Zero-token `WAIT` pre-filter** (when no open position on symbol):
   Skip the AI call and return `WAIT` if any apply:
   - Market closed, `!allowAutoEntry`, or `totalOpenPositions >= maxOpenPositions`
   - Opening chop window or late-entry cutoff
   - `intradayTrend === 'Sideways'`, or `NEUTRAL` + `Neutral-Range` + `|spotDayPct| < 0.25%`
   - **90m Same-Side Post-Loss Cooldown**: loss on same symbol & same `CE`/`PE` within 90m
   - **35m Cross-Direction Chop Cooldown**: any recent loss on the symbol within 35m unless `spot` moved `>= minCrossFlipBreakoutPct` away from that loss's `exitSpot` (blocks `CE↔PE` whipsaw flips inside the same zone)
   - **Net OI-Flow Conflict Gate**: block `PE` when `netPutCallOiChg > 0` without confirmed `Downtrend`; block `CE` when `netPutCallOiChg < 0` without confirmed `Uptrend`
   - **8h Session Strike Lock**: lock any contract (`tsym`) with `>= 2` losing exits in the last 8 hours
   - **Strike Writer-Wall Guard**: treat a candidate as an opposing writer wall if `oiChg > 0` and either `oiChg/oi >= 0.20` OR (`oiChg/oi >= 0.08` — or `oiChg >= 1000` if `oi <= 0` — alongside conflicting net OI flow or non-confirmed trend). Block if no clean strike remains.
   - **RSI extremes**: block `CE` if `RSI >= 72`, block `PE` if `RSI <= 28`
   - **MTF S&R proximity**: block `CE` if Strong Resistance is within `<= minSrBufferPct` above spot; block `PE` if Strong Support is within `<= minSrBufferPct` below spot.
10. **AI decision call (compact JSON + rate-limit failover)**:
    - Send compact prompt with symbol, spot, dayPct, dte, pcr, bias, netOi, maxPain, trend summary, S&R summary, top 3 anomalies, risk limits, and up to 3 clean aligned candidates (filtered by strike lock and writer-wall guard).
    - Require strict JSON schema (`marketDirection`, `confidencePct`, `marketSummary`, `decision`, `selectedStrike`, `selectedOptt`, `slPct`, `targetPct`, `exitPositionKey`, `entryLogic`, `entryFactors`, `exitLogic`, `exitFactors`).
    - Auto-rotate between a fast lite model and backup model (`gemini-3.5-flash-lite` ↔ `gemini-4-hydrogen`): track per-model 60s RPM (`SOFT_RPM_THRESHOLD = 8`), parse retry delays from `429`/`RESOURCE_EXHAUSTED`/`503`, apply adaptive cooldowns (`65s` rate limit, `90s` transient, `30m` daily quota).
    - Deduplicate in-flight requests and cache non-actionable `WAIT`/`HOLD_POSITION` results for 120s (never cache entries or exits; include open position state + recent losses in cache key).
11. **Post-AI reconciliation & contract selection**:
    - Re-enforce every guardrail above on the AI output (auto-entry/exit toggles, slot cap, confidence threshold, trend alignment, sideways EMA tolerance, RSI bounds, 90m same-side cooldown, 35m cross-flip lock, OI-flow conflict, strike lock, writer-wall filter, S&R buffer, and 12m early-churn hysteresis on soft `EXIT_POSITION`).
    - Enforce SL floor: `minSlFloor = (!isLowDte && effectiveSlCap >= 15) ? 15 : 8`, clamped to `effectiveSlCap`, and `targetPct >= round(slPct * 1.5)` (capped at `22%` on low-DTE, `max(targetPct, 40)%` on standard).
    - Select optimal contract near `~0.56` delta (normal DTE) or `~0.63` delta 1-step ITM (low DTE `<= 1.5d`).
12. **Post-AI execution quote refresh**:
    - Right before returning any actionable decision (`ENTER_BUY_CE`, `ENTER_BUY_PE`, `EXIT_POSITION`), re-fetch an uncached live quote for the chosen contract so AI latency never causes a stale fill, and recalculate `slPrice` / `targetPrice` from the refreshed LTP. Block entry if refresh falls back to a parity estimate.

### 4. Client Scheduler, Audit UI & Loss Diagnostics
- Run watchlist symbols sequentially (1.2–1.5s spacing), skipping closed markets, and guard against overlapping cycles (`inFlightRef`). Never auto-rePOST on HTTP `429`/`503`.
- Record both `cycleLogs` and `trades` (see SECTION 4 COMPLETION).
