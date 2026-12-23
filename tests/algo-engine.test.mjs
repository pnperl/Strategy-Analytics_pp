import test from 'node:test';
import assert from 'node:assert/strict';

import {
  stripMcxPrefix,
  isGoldOrSilverSymbol,
  getAlgoSegmentThresholds,
  diagnoseLosingTrade,
} from '../src/lib/fnoCore.ts';

import {
  ALGO_SL_FLOOR_PCT,
  checkPriorityExits,
  checkCooldownsAndGuards,
  reconcileAiDecision,
  getEffectiveLimits,
  pickAlgoCandidate,
  isWriterWallBlocking,
} from '../server/algoEngine.ts';

import {
  initBracketSafetyStorage,
  syncTrackedPositions,
  evaluateBracketTriggersOnce,
} from '../server/bracketSafetyNet.ts';

import {
  createStableTimerController,
  shouldSkipHttpRetry,
} from '../src/hooks/useAlgoScheduler.ts';

import {
  migratePaperAccountState,
  PAPER_STORAGE_KEY,
} from '../src/context/PaperContext.tsx';

function baseConfig(overrides = {}) {
  return {
    enabled: true,
    intervalMinutes: 15,
    lotsPerTrade: 1,
    maxOpenPositions: 3,
    minConfidencePct: 60,
    maxSlPct: 18,
    targetPct: 32,
    maxHoldMinutes: 90,
    allowAutoEntry: true,
    allowAutoExit: true,
    rollExpiryUnder2Dte: true,
    ...overrides,
  };
}

function baseGuardParams(overrides = {}) {
  const nowMs = Date.parse('2026-12-22T06:00:00.000Z'); // 11:30 IST
  return {
    symbol: 'NIFTY',
    spot: 24000,
    dayPct: 0.65,
    optionType: 'CE',
    candidate: {
      token: '12345',
      exchange: 'NSE',
      contractSymbol: 'NIFTY26DEC24000CE',
      strike: 24000,
      type: 'CE',
      ltp: 150,
      close: 140,
      chg: 10,
      chgPct: 7.1,
      bid: 149.5,
      ask: 150.5,
      oi: 500000,
      prevOi: 480000,
      oiChg: 20000,
      volume: 100000,
      iv: 14.2,
      delta: 0.56,
      gamma: 0.002,
      theta: -12,
      vega: 10,
      moneyness: 'ATM',
    },
    trend: {
      trend: 'Bullish',
      ema9: 23980,
      ema21: 23920,
      emaGapPct: 0.25,
      chg3hPct: 0.45,
      rsi14: 58,
      bars: 40,
    },
    direction: {
      bias: 'BULL',
      score: 4,
      confidencePct: 76,
      reasons: ['EMA bullish'],
      directionNote: 'BULL (4/5): EMA bullish',
    },
    sr: {
      spot: 24000,
      supports: [],
      resistances: [],
      nearestSupport: { level: 23800, distPct: 0.83, strength: 3, sources: ['15m'] },
      nearestResistance: { level: 24250, distPct: 1.04, strength: 3, sources: ['15m'] },
      distToS1Pct: 0.83,
      distToR1Pct: 1.04,
      warning: null,
    },
    netPutCallOiChg: 50000,
    totalOi: 1000000,
    config: baseConfig(),
    openPositions: [],
    recentLosses: [],
    accountEquity: 500000,
    realizedPnlTodayRs: 0,
    lossesTodayCount: 0,
    rulesLoaded: true,
    isMarketOpen: true,
    isOpeningChop: false,
    isLateEntryCutoff: false,
    synthetic: false,
    quoteUpdatedAt: nowMs - 5_000,
    nowMs,
    ...overrides,
  };
}

test('MCX_ prefix stripping and segment threshold mapping', () => {
  assert.equal(stripMcxPrefix('MCX_GOLDM'), 'GOLDM');
  assert.equal(stripMcxPrefix('mcx_natgasmini'), 'NATGASMINI');
  assert.equal(stripMcxPrefix('NIFTY'), 'NIFTY');

  assert.equal(isGoldOrSilverSymbol('MCX_GOLDM'), true);
  assert.equal(isGoldOrSilverSymbol('MCX_SILVERM'), true);
  assert.equal(isGoldOrSilverSymbol('GOLD'), true);
  assert.equal(isGoldOrSilverSymbol('MCX_CRUDEOIL'), false);
  assert.equal(isGoldOrSilverSymbol('NIFTY'), false);

  assert.equal(getAlgoSegmentThresholds('MCX_NATGASMINI').segmentKey, 'MCX_ENERGY');
  assert.equal(getAlgoSegmentThresholds('MCX_CRUDEOILM').segmentKey, 'MCX_ENERGY');
  assert.equal(getAlgoSegmentThresholds('MCX_GOLDM').segmentKey, 'MCX_OTHER');
  assert.equal(getAlgoSegmentThresholds('MCX_SILVER').segmentKey, 'MCX_OTHER');
  assert.equal(getAlgoSegmentThresholds('NIFTY').segmentKey, 'INDEX');
  assert.equal(getAlgoSegmentThresholds('SENSEX').segmentKey, 'INDEX');
});

test('stable auto-cycle timer fires even while prices/account update continuously', () => {
  let now = 1_000_000;
  let nextCycleAt = now + 5_000;
  let fires = 0;
  let livePrice = 24000;

  const ctrl = createStableTimerController({
    getIntervalMs: () => 5_000,
    isEnabled: () => true,
    getNextCycleAt: () => nextCycleAt,
    setNextCycleAt: (ms) => {
      nextCycleAt = ms;
    },
    onFire: () => {
      fires++;
    },
    now: () => now,
  });

  // Simulate price updates every second for 4 seconds — must not fire early or reset nextCycleAt
  for (let i = 1; i <= 4; i++) {
    now += 1_000;
    livePrice += 12.5;
    assert.equal(ctrl.tick(), false);
    assert.equal(nextCycleAt, 1_005_000);
  }
  assert.ok(livePrice > 24000);

  // At t=5s it fires exactly once and schedules t=10s
  now += 1_000;
  assert.equal(ctrl.tick(), true);
  assert.equal(fires, 1);
  assert.equal(nextCycleAt, 1_010_000);

  // Verify HTTP 429/503 skip auto-retry helper
  assert.equal(shouldSkipHttpRetry(429), true);
  assert.equal(shouldSkipHttpRetry(503), true);
  assert.equal(shouldSkipHttpRetry(500), false);
});

test('server bracket safety net exits SL, target, time-stop (<=+5% only), EOD, and is idempotent', async () => {
  await initBracketSafetyStorage();
  const runId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const userId = `algo-engine-test-${runId}`;
  const baseNow = Date.parse('2026-12-22T06:00:00.000Z'); // 11:30 IST

  const slId = `pos-sl-${runId}`;
  const tgId = `pos-tg-${runId}`;
  const tsExitId = `pos-ts-exit-${runId}`;
  const tsHoldId = `pos-ts-hold-${runId}`;

  const slPos = {
    id: slId,
    symbol: 'NIFTY',
    contractSymbol: 'NIFTY26DEC24000CE',
    side: 'BUY',
    qty: 65,
    isOption: true,
    optionType: 'CE',
    strike: 24000,
    expiryIso: '2026-12-29',
    entryPrice: 100,
    sl: 88,
    target: 130,
    openedAt: new Date(baseNow - 10 * 60_000).toISOString(),
    maxHoldMin: 90,
  };
  const tgPos = { ...slPos, id: tgId, contractSymbol: 'NIFTY26DEC24100CE' };
  const tsExitPos = {
    ...slPos,
    id: tsExitId,
    contractSymbol: 'NIFTY26DEC24200CE',
    openedAt: new Date(baseNow - 95 * 60_000).toISOString(),
    maxHoldMin: 90,
  };
  const tsHoldPos = {
    ...slPos,
    id: tsHoldId,
    contractSymbol: 'NIFTY26DEC24300CE',
    openedAt: new Date(baseNow - 95 * 60_000).toISOString(),
    maxHoldMin: 90,
  };

  await syncTrackedPositions(userId, [slPos, tgPos, tsExitPos, tsHoldPos]);

  const quoteMap = {
    [slId]: { ltp: 87, ts: baseNow },
    [tgId]: { ltp: 132, ts: baseNow },
    [tsExitId]: { ltp: 104, ts: baseNow }, // +4% <= +5% -> exits on time-stop
    [tsHoldId]: { ltp: 108, ts: baseNow }, // +8% > +5% -> holds past time-stop!
  };

  const pass1 = await evaluateBracketTriggersOnce({
    getQuote: () => null,
    fetchFreshOptionQuote: async (p) => quoteMap[p.id] || null,
    nowMs: baseNow,
    isEodOverride: false,
  });

  const byId = Object.fromEntries(pass1.triggered.map((e) => [e.positionId, e]));
  assert.equal(byId[slId]?.reason, 'Stop-Loss Hit');
  assert.equal(byId[tgId]?.reason, 'Target Hit');
  assert.equal(byId[tsExitId]?.reason, 'Algo Time-Stop');
  assert.equal(byId[tsHoldId], undefined, 'position at +8% must NOT exit on time-stop');

  // Calling a second time must NOT emit duplicate triggers (idempotency)
  const pass2 = await evaluateBracketTriggersOnce({
    getQuote: () => null,
    fetchFreshOptionQuote: async (p) => quoteMap[p.id] || null,
    nowMs: baseNow + 7_000,
    isEodOverride: false,
  });
  assert.equal(pass2.triggered.length, 0);

  // Syncing with closedAckIds keeps closed IDs from ever re-triggering even if client briefly re-sends them
  const syncRes = await syncTrackedPositions(
    userId,
    [slPos, tgPos, tsExitPos, tsHoldPos],
    [slId, tgId, tsExitId]
  );
  assert.equal(syncRes.triggered.length, 0);

  // EOD override closes the remaining open position (+8%)
  const passEod = await evaluateBracketTriggersOnce({
    getQuote: () => null,
    fetchFreshOptionQuote: async (p) => quoteMap[p.id] || null,
    nowMs: baseNow + 14_000,
    isEodOverride: true,
  });
  assert.equal(passEod.triggered.length, 1);
  assert.equal(passEod.triggered[0].positionId, tsHoldId);
  assert.equal(passEod.triggered[0].reason, 'EOD Square-Off');

  // Cleanup test bucket
  await syncTrackedPositions(userId, [], [tsHoldId]);
});

test('90m same-side and 35m cross-direction chop cooldowns', () => {
  const nowMs = Date.parse('2026-12-22T06:00:00.000Z');
  // 90m same-side blocks CE after CE loss 40m ago
  const sameSide = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      optionType: 'CE',
      recentLosses: [
        {
          symbol: 'NIFTY',
          tsym: 'NIFTY26DEC23900CE',
          optt: 'CE',
          netPnlRs: -1500,
          exitAt: new Date(nowMs - 40 * 60_000).toISOString(),
          exitSpot: 23980,
          exitReason: 'Stop-Loss Hit',
        },
      ],
    })
  );
  assert.ok(sameSide.blockedReason?.includes('90m same-side'));

  // 35m cross-flip blocks PE after CE loss 20m ago when spot moved < minCrossFlipBreakoutPct (0.35% for INDEX)
  const crossBlocked = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      optionType: 'PE',
      spot: 23950,
      direction: { bias: 'BEAR', score: -4, confidencePct: 75, reasons: ['Bear'], directionNote: 'BEAR' },
      netPutCallOiChg: -50000,
      recentLosses: [
        {
          symbol: 'NIFTY',
          tsym: 'NIFTY26DEC23900CE',
          optt: 'CE',
          netPnlRs: -1500,
          exitAt: new Date(nowMs - 20 * 60_000).toISOString(),
          exitSpot: 24000, // 0.21% move < 0.35%
          exitReason: 'Stop-Loss Hit',
        },
      ],
    })
  );
  assert.ok(crossBlocked.blockedReason?.includes('35m cross-direction chop cooldown'));

  // 35m cross-flip passes when spot breaks out >= 0.35%
  const crossPassed = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      optionType: 'PE',
      spot: 23890, // 0.46% move >= 0.35%
      direction: { bias: 'BEAR', score: -4, confidencePct: 75, reasons: ['Bear'], directionNote: 'BEAR' },
      netPutCallOiChg: -50000,
      recentLosses: [
        {
          symbol: 'NIFTY',
          tsym: 'NIFTY26DEC23900CE',
          optt: 'CE',
          netPnlRs: -1500,
          exitAt: new Date(nowMs - 20 * 60_000).toISOString(),
          exitSpot: 24000,
          exitReason: 'Stop-Loss Hit',
        },
      ],
    })
  );
  assert.equal(crossPassed.blockedReason, null);
});

test('gold+silver combined max 1 cap and 3% daily loss limit (no 2-loss IST day limit)', () => {
  const nowMs = Date.parse('2026-12-22T06:00:00.000Z');
  // MCX_GOLDM open blocks MCX_SILVERM
  const bullionRes = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      symbol: 'MCX_SILVERM',
      openPositions: [
        {
          id: 'g1',
          symbol: 'MCX_GOLDM',
          contractSymbol: 'GOLDM26DEC123000CE',
          side: 'BUY',
          qty: 1,
          isOption: true,
          optionType: 'CE',
          strike: 123000,
          expiryIso: '2026-12-25',
          entryPrice: 500,
          sl: 440,
          target: 620,
          openedAt: new Date(nowMs - 10 * 60_000).toISOString(),
        },
      ],
    })
  );
  assert.ok(bullionRes.blockedReason?.includes('gold/silver cap'));

  // 2 losing trades in same IST day no longer blocks new entries
  const twoLossRes = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      symbol: 'BANKNIFTY',
      recentLosses: [
        {
          symbol: 'NIFTY',
          tsym: 'NIFTY26DEC24000CE',
          optt: 'CE',
          netPnlRs: -1000,
          exitAt: new Date(nowMs - 120 * 60_000).toISOString(),
          exitSpot: 24000,
          exitReason: 'Stop-Loss Hit',
        },
        {
          symbol: 'FINNIFTY',
          tsym: 'FINNIFTY26DEC25000PE',
          optt: 'PE',
          netPnlRs: -800,
          exitAt: new Date(nowMs - 100 * 60_000).toISOString(),
          exitSpot: 25000,
          exitReason: 'Stop-Loss Hit',
        },
      ],
    })
  );
  assert.equal(twoLossRes.blockedReason, null);

  // 3% daily loss limit blocks entry
  const dailyLossRes = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      accountEquity: 500000,
      realizedPnlTodayRs: -15500, // > 3% (15000)
      lossesTodayCount: 1,
    })
  );
  assert.ok(dailyLossRes.blockedReason?.includes('Realised'));
});

test('stale (>60s) or synthetic quote blocks entry', () => {
  const nowMs = Date.parse('2026-12-22T06:00:00.000Z');
  const staleRes = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      quoteUpdatedAt: nowMs - 90_000, // 90s > 60s
    })
  );
  assert.ok(staleRes.blockedReason?.includes('older than 60s'));

  const synthRes = checkCooldownsAndGuards(
    baseGuardParams({
      nowMs,
      synthetic: true,
    })
  );
  assert.ok(synthRes.blockedReason?.includes('Synthetic'));
});

test('SL floor is 8% and low-DTE hard stop uses effectiveSlCap (10%)', () => {
  assert.equal(ALGO_SL_FLOOR_PCT, 8);
  const cfg = baseConfig({ maxSlPct: 18, targetPct: 32, maxHoldMinutes: 90 });

  // AI tries SL 4% -> clamped up to 8% floor
  const clamped = reconcileAiDecision({
    ai: {
      decision: 'ENTER_BUY_CE',
      confidencePct: 78,
      contractSymbol: 'NIFTY26DEC24000CE',
      slPct: 4,
      targetPct: 10,
      rationale: ['tight stop'],
    },
    config: cfg,
    dte: 5,
    fallbackLeg: baseGuardParams().candidate,
  });
  assert.equal(clamped.slPct, 8);
  assert.ok(clamped.targetPct >= Math.round(8 * 1.5));

  // Low DTE (<=1.5) caps effectiveSlCap at 10% and hard stop triggers at -10.5% even though config maxSlPct is 18%
  const lim = getEffectiveLimits(cfg, 1);
  assert.equal(lim.isLowDte, true);
  assert.equal(lim.effectiveSlCap, 10);

  const exit = checkPriorityExits({
    position: {
      id: 'ld1',
      symbol: 'NIFTY',
      contractSymbol: 'NIFTY26DEC24000CE',
      side: 'BUY',
      qty: 65,
      isOption: true,
      optionType: 'CE',
      strike: 24000,
      expiryIso: '2026-12-23',
      entryPrice: 100,
      sl: 82, // 18% away in price
      target: 132,
      openedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    },
    ltp: 89.5, // -10.5% breaches effectiveSlCap (10%)
    dte: 1,
    config: cfg,
    isEodSquareOff: false,
  });
  assert.equal(exit?.trigger, 'Stop-Loss Hit');
  assert.ok(exit?.reason.includes('10%'));
});

test('diagnoseLosingTrade assigns S&R Wall Trap ONLY when entry wall distance <= minSrBufferPct', () => {
  const baseTrade = {
    symbol: 'NIFTY',
    contractSymbol: 'NIFTY26DEC24000CE',
    side: 'BUY',
    optionType: 'CE',
    entryPrice: 120,
    exitPrice: 100,
    entrySpot: 24000,
    exitSpot: 23940,
    pnl: -1300,
    pnlPct: -16.7,
    openedAt: '2026-12-22T05:00:00.000Z',
    closedAt: '2026-12-22T05:20:00.000Z',
    reason: 'Stop-Loss Hit',
    dteAtEntry: 5,
  };

  // INDEX minSrBufferPct is 0.4% (or <= threshold); 0.15% is well inside
  const nearWall = diagnoseLosingTrade({
    ...baseTrade,
    entryNearestResistanceDistPct: 0.15,
  });
  assert.equal(nearWall.category, 'S&R Wall Trap');

  // 1.5% away is NOT a wall trap
  const farWall = diagnoseLosingTrade({
    ...baseTrade,
    entryNearestResistanceDistPct: 1.5,
  });
  assert.notEqual(farWall.category, 'S&R Wall Trap');

  // Missing wall distance at entry must NOT guess S&R Wall Trap
  const missingWall = diagnoseLosingTrade({
    ...baseTrade,
    entryNearestResistanceDistPct: null,
  });
  assert.notEqual(missingWall.category, 'S&R Wall Trap');
});

test('migratePaperAccountState migrates legacy td_paper_trader_v2 settings once and preserves trades/positions/cash', () => {
  assert.equal(PAPER_STORAGE_KEY, 'td_paper_trader_v2');
  const legacyRaw = {
    initialCapital: 500000,
    cash: 423150,
    positions: [
      {
        id: 'open-1',
        symbol: 'NIFTY',
        side: 'BUY',
        qty: 65,
        entryPrice: 120,
        sl: 102,
        target: 156,
        openedAt: '2026-12-22T04:00:00.000Z',
        strategy: 'AI Algo-F&O',
        segment: 'INDEX',
      },
    ],
    trades: [
      {
        id: 't-1',
        symbol: 'MCX_GOLDM',
        side: 'BUY',
        qty: 1,
        entryPrice: 500,
        exitPrice: 560,
        grossPnl: 600,
        charges: 40,
        pnl: 560,
        pnlPct: 12,
        openedAt: '2026-12-21T06:00:00.000Z',
        closedAt: '2026-12-21T07:00:00.000Z',
        strategy: 'AI Algo-F&O',
        reason: 'Target Hit',
        segment: 'MCX_BULLION',
      },
    ],
    algo: {
      mode: 'fno_ai',
      autoRun: true,
      scanIntervalMin: 30,
      watchlist: ['NIFTY', 'MCX_GOLDM', 'MCX_GOLDM'],
      maxOpen: 4,
      minConfidence: 68,
      maxHoldMin: 75,
      autoEntry: true,
      autoExit: true,
      autoRollLowDte: false,
      maxSlPct: 15,
      targetPct: 28,
      lotsPerTrade: 2,
    },
  };

  const migrated = migratePaperAccountState(legacyRaw);
  assert.equal(migrated.algo.algoSchemaVersion, 2);
  assert.equal(migrated.algo.enabled, false); // safe migration default
  assert.equal(migrated.algo.intervalMinutes, 30);
  assert.deepEqual(migrated.algo.symbols, ['NIFTY', 'MCX_GOLDM']);
  assert.equal(migrated.algo.maxOpenPositions, 4);
  assert.equal(migrated.algo.minConfidencePct, 68);
  assert.equal(migrated.algo.maxHoldMinutes, 75);
  assert.equal(migrated.algo.allowAutoEntry, true);
  assert.equal(migrated.algo.allowAutoExit, true);
  assert.equal(migrated.algo.rollExpiryUnder2Dte, false);

  // Critical: trades, positions, and cash preserved untouched
  assert.equal(migrated.cash, 423150);
  assert.equal(migrated.positions.length, 1);
  assert.equal(migrated.positions[0].id, 'open-1');
  assert.equal(migrated.trades.length, 1);
  assert.equal(migrated.trades[0].id, 't-1');
});

test('pickAlgoCandidate skips writer-wall strikes; confirmed writer-wall limit is 50%; relaxed minSrBufferPct active', () => {
  assert.equal(getAlgoSegmentThresholds('NIFTY').minSrBufferPct, 0.2);
  assert.equal(getAlgoSegmentThresholds('MCX_GOLDM').minSrBufferPct, 0.25);
  assert.equal(getAlgoSegmentThresholds('MCX_CRUDEOIL').minSrBufferPct, 0.35);

  const bullTrend = { trend: 'Bullish', ema9: 102, ema21: 100, emaGapPct: 0.2, move3hPct: 0.6, rsi14: 58, isStrongTrend: true, barCount: 60 };
  const sidewaysTrend = { ...bullTrend, trend: 'Sideways', isStrongTrend: false };

  const legWall = {
    strike: 28300,
    type: 'CE',
    contractSymbol: 'FINNIFTY26DEC28300CE',
    ltp: 200,
    bid: 199,
    ask: 201,
    iv: 14,
    delta: 0.56,
    theta: -5,
    oi: 15600,
    oiChg: 5600, // base 10000 -> +56% (>= 50% blocks even confirmed)
    volume: 5000,
  };
  const legModerate = {
    strike: 28250,
    type: 'CE',
    contractSymbol: 'FINNIFTY26DEC28250CE',
    ltp: 240,
    bid: 239,
    ask: 241,
    iv: 14,
    delta: 0.62,
    theta: -5,
    oi: 13500,
    oiChg: 3500, // base 10000 -> +35% (passes confirmed 50%, blocks unconfirmed)
    volume: 4000,
  };

  assert.ok(isWriterWallBlocking(legWall, bullTrend, 'BULL')?.includes('50%'));
  assert.equal(isWriterWallBlocking(legModerate, bullTrend, 'BULL'), null);
  assert.ok(isWriterWallBlocking(legModerate, sidewaysTrend, 'BULL')?.includes('20%'));

  // Skips 28300 (+56% wall) and picks 28250 (+35% clean under confirmed trend+bias)
  const picked = pickAlgoCandidate([legWall, legModerate], false, { trend: bullTrend, bias: 'BULL' });
  assert.equal(picked?.strike, 28250);

  // When every strike is blocked, falls back to closest delta strike so checklist reports the exact wall
  const pickedAllBlocked = pickAlgoCandidate([legWall, legModerate], false, { trend: sidewaysTrend, bias: 'BULL' });
  assert.equal(pickedAllBlocked?.strike, 28300);
});
