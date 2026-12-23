import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  FNO_SYMBOLS,
  getMarketSession,
  setRuntimeHolidays,
} from '../src/lib/fnoCore.ts';

import {
  syncRuntimeHolidaysFromCalendar,
} from '../server/marketRules.ts';

import {
  checkCooldownsAndGuards,
  computeIntradayTrend,
  evaluatePositionFastPath,
  getCandleEntryBlockReason,
  reconcileAiDecision,
} from '../server/algoEngine.ts';

import {
  handleIssueSession,
  verifySessionToken,
} from '../server/auth.ts';

import {
  FileStorageAdapter,
  setStorageAdapterForTest,
} from '../server/storage.ts';

import {
  evaluateBracketTriggersOnce,
  initBracketSafetyStorage,
  simulateRestartForTest,
  syncTrackedPositions,
} from '../server/bracketSafetyNet.ts';

import {
  authFetch,
  clearSessionToken,
} from '../src/lib/authClient.ts';

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function makeCandles(closes) {
  return closes.map((c, i) => ({
    t: Date.parse('2026-12-22T03:45:00.000Z') + i * 15 * 60_000,
    o: c,
    h: c * 1.001,
    l: c * 0.999,
    c,
    v: 1000,
  }));
}

function baseLeg(type = 'CE', strike = 24000) {
  return {
    token: '12345',
    exchange: 'NSE',
    contractSymbol: `NIFTY26DEC${strike}${type}`,
    strike,
    type,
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
    delta: type === 'CE' ? 0.56 : -0.56,
    gamma: 0.002,
    theta: -12,
    vega: 10,
    moneyness: 'ATM',
  };
}

function baseConfig(overrides = {}) {
  return {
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

test('Item 1: package.json start script uses NODE_ENV=production tsx server.ts and tsx is in dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.start, 'NODE_ENV=production tsx server.ts');
  assert.ok(pkg.dependencies?.tsx, 'tsx must be in dependencies');
  assert.equal(pkg.devDependencies?.tsx, undefined, 'tsx must not remain in devDependencies');
});

test('Item 2: 25 Dec 2026 is closed on NSE, BSE and MCX; morning/evening MCX holiday flags honored; no entries allowed', () => {
  const cal = syncRuntimeHolidaysFromCalendar();
  assert.ok(cal.exchangeHolidays.length > 0, 'Expected exchangeHolidays from calendar-events.json');
  assert.ok(cal.mcxHolidays.length > 0, 'Expected mcxHolidays from calendar-events.json');

  // Friday 25 Dec 2026, 11:30 IST (06:00 UTC) and 19:30 IST (14:00 UTC)
  const xmasMorning = new Date('2026-12-25T06:00:00.000Z');
  const xmasEvening = new Date('2026-12-25T14:00:00.000Z');

  assert.equal(getMarketSession('INDEX', xmasMorning, 'NSE').isOpen, false);
  assert.equal(getMarketSession('INDEX', xmasMorning, 'BSE').isOpen, false);
  assert.equal(getMarketSession('MCX', xmasMorning, 'MCX').isOpen, false);
  assert.equal(getMarketSession('MCX', xmasEvening, 'MCX').isOpen, false);

  // Verify guard blocks entries on 25 Dec 2026 for NIFTY and every MCX symbol
  const symbolsToCheck = ['NIFTY', ...FNO_SYMBOLS.filter((s) => s.marketGroup === 'MCX').map((s) => s.id)];
  for (const sym of symbolsToCheck) {
    const mkt = sym.startsWith('MCX_') ? 'MCX' : 'INDEX';
    const ex = sym.startsWith('MCX_') ? 'MCX' : 'NSE';
    const sess = getMarketSession(mkt, xmasMorning, ex);
    const guard = checkCooldownsAndGuards({
      symbol: sym,
      spot: 24000,
      dayPct: 0.8,
      optionType: 'CE',
      candidate: baseLeg('CE'),
      trend: { trend: 'Bullish', move3hPct: 0.8, ema9: 23980, ema21: 23920, emaGapPct: 0.25, rsi14: 58, isStrong: true },
      direction: { bias: 'BULL', score: 30, confidencePct: 75, directionNote: 'BULL', factors: [] },
      sr: { nearestSupport: null, nearestResistance: null, distToS1Pct: null, distToR1Pct: null, supports: [], resistances: [], spot: 24000 },
      netPutCallOiChg: 50000,
      totalOi: 1000000,
      config: baseConfig(),
      openPositions: [],
      recentLosses: [],
      isMarketOpen: sess.isOpen,
      isOpeningChop: sess.isOpeningChop,
      isLateEntryCutoff: sess.isLateEntryCutoff,
      synthetic: false,
      quoteUpdatedAt: xmasMorning.getTime(),
      nowMs: xmasMorning.getTime(),
    });
    assert.ok(guard.blockedReason, `Expected entry blocked on 25 Dec 2026 for ${sym}`);
  }

  // Test MCX split holiday (morning closed to 17:00 IST, evening open from 17:00 IST)
  setRuntimeHolidays({
    mcxHolidays: [{ date: '2026-03-03', name: 'Holi', morningClosed: true, eveningClosed: false, source: 'unverified' }],
  });
  assert.equal(getMarketSession('MCX', new Date('2026-03-03T05:30:00.000Z'), 'MCX').isOpen, false); // 11:00 IST
  assert.equal(getMarketSession('MCX', new Date('2026-03-03T12:30:00.000Z'), 'MCX').isOpen, true); // 18:00 IST

  // Restore calendar-events.json holidays
  syncRuntimeHolidaysFromCalendar();
});

test('Item 3: position 8 days from expiry with 1-day nearest chain, held 35m at +1% (maxHold 90m) returns HOLD_POSITION', () => {
  const nowMs = Date.parse('2026-12-22T06:00:00.000Z'); // 11:30 IST
  const pos = {
    id: 'pos-far-exp',
    symbol: 'NIFTY',
    contractSymbol: 'NIFTY30DEC24000CE',
    side: 'BUY',
    qty: 65,
    optionType: 'CE',
    strike: 24000,
    expiryIso: '2026-12-30', // ~8.16 days from nowMs
    entryPrice: 100,
    sl: 85,
    target: 132,
    openedAt: new Date(nowMs - 35 * 60_000).toISOString(),
    maxHoldMin: 90,
  };

  const fp = evaluatePositionFastPath({
    position: pos,
    ltp: 101, // +1%
    nearChainDteDays: 1, // nearest expiry only 1 day away (would trigger 30m time-stop if used!)
    marketGroup: 'INDEX',
    config: baseConfig({ maxHoldMinutes: 90, targetPct: 32 }),
    isEodSquareOff: false,
    trend: { trend: 'Bullish', move3hPct: 0.4, ema9: 24010, ema21: 23980, emaGapPct: 0.12, rsi14: 58, isStrong: false },
    directionBias: 'BULL',
    nowMs,
  });

  assert.equal(fp.action, 'HOLD_POSITION');
  assert.ok(fp.posDte > 7.5 && fp.posDte < 8.5, `Expected posDte ~8, got ${fp.posDte}`);
});

test('Item 4: AI cannot trade against engine bias/trend or below minConfidencePct', () => {
  const cfg = baseConfig({ minConfidencePct: 60 });
  const ceLeg = baseLeg('CE');
  const peLeg = baseLeg('PE');

  // BULL bias with ENTER_BUY_PE -> WAIT
  const peAgainstBull = reconcileAiDecision({
    ai: {
      marketDirection: 'BEAR',
      confidencePct: 80,
      marketSummary: 'wants PE',
      decision: 'ENTER_BUY_PE',
      selectedStrike: 24000,
      selectedOptt: 'PE',
      slPct: 12,
      targetPct: 28,
      exitPositionKey: null,
      entryLogic: '',
      entryFactors: [],
      exitLogic: '',
      exitFactors: [],
    },
    config: cfg,
    dte: 5,
    fallbackLeg: peLeg,
    bias: 'BULL',
    trend: 'Bullish',
    engineConfidencePct: 75,
  });
  assert.equal(peAgainstBull.decision, 'WAIT');
  assert.ok(peAgainstBull.overrideReason);

  // BEAR bias with ENTER_BUY_CE -> WAIT
  const ceAgainstBear = reconcileAiDecision({
    ai: {
      marketDirection: 'BULL',
      confidencePct: 82,
      marketSummary: 'wants CE',
      decision: 'ENTER_BUY_CE',
      selectedStrike: 24000,
      selectedOptt: 'CE',
      slPct: 12,
      targetPct: 28,
      exitPositionKey: null,
      entryLogic: '',
      entryFactors: [],
      exitLogic: '',
      exitFactors: [],
    },
    config: cfg,
    dte: 5,
    fallbackLeg: ceLeg,
    bias: 'BEAR',
    trend: 'Bearish',
    engineConfidencePct: 75,
  });
  assert.equal(ceAgainstBear.decision, 'WAIT');

  // BULL bias but Bearish intraday trend -> WAIT for CE
  const ceAgainstTrend = reconcileAiDecision({
    ai: {
      marketDirection: 'BULL',
      confidencePct: 82,
      marketSummary: 'wants CE against trend',
      decision: 'ENTER_BUY_CE',
      selectedStrike: 24000,
      selectedOptt: 'CE',
      slPct: 12,
      targetPct: 28,
      exitPositionKey: null,
      entryLogic: '',
      entryFactors: [],
      exitLogic: '',
      exitFactors: [],
    },
    config: cfg,
    dte: 5,
    fallbackLeg: ceLeg,
    bias: 'BULL',
    trend: 'Bearish',
    engineConfidencePct: 75,
  });
  assert.equal(ceAgainstTrend.decision, 'WAIT');

  // AI confidence 40 (< 60) -> WAIT
  const lowAiConf = reconcileAiDecision({
    ai: {
      marketDirection: 'BULL',
      confidencePct: 40,
      marketSummary: 'weak confidence',
      decision: 'ENTER_BUY_CE',
      selectedStrike: 24000,
      selectedOptt: 'CE',
      slPct: 12,
      targetPct: 28,
      exitPositionKey: null,
      entryLogic: '',
      entryFactors: [],
      exitLogic: '',
      exitFactors: [],
    },
    config: cfg,
    dte: 5,
    fallbackLeg: ceLeg,
    bias: 'BULL',
    trend: 'Bullish',
    engineConfidencePct: 78,
  });
  assert.equal(lowAiConf.decision, 'WAIT');
  assert.ok(lowAiConf.overrideReason?.includes('40%'));

  // Engine confidence 45 (< 60) -> WAIT even if AI says 85
  const lowEngineConf = reconcileAiDecision({
    ai: {
      marketDirection: 'BULL',
      confidencePct: 85,
      marketSummary: 'high ai conf',
      decision: 'ENTER_BUY_CE',
      selectedStrike: 24000,
      selectedOptt: 'CE',
      slPct: 12,
      targetPct: 28,
      exitPositionKey: null,
      entryLogic: '',
      entryFactors: [],
      exitLogic: '',
      exitFactors: [],
    },
    config: cfg,
    dte: 5,
    fallbackLeg: ceLeg,
    bias: 'BULL',
    trend: 'Bullish',
    engineConfidencePct: 45,
  });
  assert.equal(lowEngineConf.decision, 'WAIT');
});

test('Item 5: computeIntradayTrend returns Bearish when day is +1.2% and 3h move is -1.0%', () => {
  // 20 flat bars at 1000, then 12 bars sliding linearly down to 990 (-1.0% over 3h)
  const closes = [
    ...Array(20).fill(1000),
    ...Array.from({ length: 12 }, (_, i) => 1000 - ((i + 1) * 10) / 12),
  ];
  const res = computeIntradayTrend('NIFTY', 1.2, makeCandles(closes));
  assert.equal(res.move3hPct, -1);
  assert.equal(res.trend, 'Bearish');

  // Day +1.2% with mild opposite 3h move (-0.2%, below strong3h=0.55) must be Sideways (not Bullish)
  const mildDown = [
    ...Array(20).fill(1000),
    ...Array.from({ length: 12 }, (_, i) => 1000 - ((i + 1) * 2) / 12),
  ];
  const res2 = computeIntradayTrend('NIFTY', 1.2, makeCandles(mildDown));
  assert.equal(res2.trend, 'Sideways');
});

test('Item 6: candle failure, <30 bars, or null RSI/EMA block entries with reason (while exits still work)', () => {
  const okTrend = { trend: 'Bullish', move3hPct: 0.4, ema9: 100, ema21: 99, emaGapPct: 1, rsi14: 55, isStrong: false };
  const nullRsiTrend = { ...okTrend, rsi14: null };
  const nullEmaTrend = { ...okTrend, ema21: null };

  assert.ok(getCandleEntryBlockReason({ candles15mFailed: true, candles15mError: new Error('timeout'), barCount: 0, trend: nullRsiTrend })?.includes('failed'));
  assert.ok(getCandleEntryBlockReason({ candles15mFailed: false, barCount: 15, trend: okTrend })?.includes('30'));
  assert.ok(getCandleEntryBlockReason({ candles15mFailed: false, barCount: 40, trend: nullRsiTrend })?.includes('RSI'));
  assert.ok(getCandleEntryBlockReason({ candles15mFailed: false, barCount: 40, trend: nullEmaTrend })?.includes('EMA'));
  assert.equal(getCandleEntryBlockReason({ candles15mFailed: false, barCount: 40, trend: okTrend }), null);

  // Confirm priority stop-loss exit still triggers even with null RSI/EMA indicators
  const nowMs = Date.parse('2026-12-22T06:00:00.000Z');
  const fp = evaluatePositionFastPath({
    position: {
      id: 'p-exit-no-candles',
      symbol: 'NIFTY',
      contractSymbol: 'NIFTY29DEC24000CE',
      side: 'BUY',
      qty: 65,
      optionType: 'CE',
      strike: 24000,
      expiryIso: '2026-12-29',
      entryPrice: 100,
      sl: 88,
      target: 132,
      openedAt: new Date(nowMs - 5 * 60_000).toISOString(),
      maxHoldMin: 90,
    },
    ltp: 85,
    nearChainDteDays: 7,
    marketGroup: 'INDEX',
    config: baseConfig(),
    isEodSquareOff: false,
    trend: nullRsiTrend,
    directionBias: 'NEUTRAL',
    nowMs,
  });
  assert.equal(fp.action, 'EXIT_POSITION');
  assert.equal(fp.exitCheck.trigger, 'Stop-Loss Hit');
});

test('Item 7: device ID mints stable userId across sessions, restores bracket after restart, enforces APP_ACCESS_TOKEN, and retries 401 once', async () => {
  const prevAccess = process.env.APP_ACCESS_TOKEN;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-auth-test-'));
  try {
    setStorageAdapterForTest(new FileStorageAdapter(tmpDir));
    await initBracketSafetyStorage();

    // Verify APP_ACCESS_TOKEN gating
    process.env.APP_ACCESS_TOKEN = 'secret-pass-123';
    const deniedRes = makeMockRes();
    handleIssueSession({ body: { deviceId: 'dev_abcdef1234567890' } }, deniedRes);
    assert.equal(deniedRes.statusCode, 401);
    assert.equal(deniedRes.body.requiresAccessToken, true);

    const allowedRes1 = makeMockRes();
    handleIssueSession({ body: { deviceId: 'dev_abcdef1234567890', accessToken: 'secret-pass-123' } }, allowedRes1);
    assert.equal(allowedRes1.statusCode, 200);
    assert.ok(allowedRes1.body.token);
    const verified1 = verifySessionToken(allowedRes1.body.token);
    assert.ok(verified1);

    // Sync bracket under first session userId
    await syncTrackedPositions(verified1.userId, [
      {
        id: 'pos-persist-1',
        symbol: 'NIFTY',
        contractSymbol: 'NIFTY29DEC24000CE',
        side: 'BUY',
        qty: 65,
        isOption: true,
        optionType: 'CE',
        strike: 24000,
        expiryIso: '2026-12-29',
        entryPrice: 120,
        sl: 102,
        target: 158,
        openedAt: '2026-12-22T05:00:00.000Z',
        maxHoldMin: 90,
      },
    ]);

    // Simulate reload + server restart: mint a BRAND NEW session with the same deviceId
    await simulateRestartForTest();
    const allowedRes2 = makeMockRes();
    handleIssueSession({ body: { deviceId: 'dev_abcdef1234567890', accessToken: 'secret-pass-123' } }, allowedRes2);
    assert.equal(allowedRes2.statusCode, 200);
    assert.equal(allowedRes2.body.userId, allowedRes1.body.userId);

    // Re-sync with null sl/target -> restored from saved bracket!
    const restored = await syncTrackedPositions(allowedRes2.body.userId, [
      {
        id: 'pos-persist-1',
        symbol: 'NIFTY',
        contractSymbol: 'NIFTY29DEC24000CE',
        side: 'BUY',
        qty: 65,
        isOption: true,
        optionType: 'CE',
        strike: 24000,
        expiryIso: '2026-12-29',
        entryPrice: 120,
        sl: null,
        target: null,
        openedAt: '2026-12-22T05:00:00.000Z',
      },
    ]);
    assert.equal(restored.reconciliation?.restoredCount, 1);
    assert.equal(restored.reconciliation?.restored[0].sl, 102);
    assert.equal(restored.reconciliation?.restored[0].target, 158);
    assert.equal(restored.missingBracketIds.length, 0);

    // Test authFetch 401 single-retry flow
    const origFetch = globalThis.fetch;
    let sessionCalls = 0;
    let apiCalls = 0;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/auth/session')) {
        sessionCalls++;
        return new Response(
          JSON.stringify({ ok: true, token: `tok-${sessionCalls}`, userId: 'd_test', expiresAt: Date.now() + 600_000 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      apiCalls++;
      if (apiCalls === 1) return new Response('expired', { status: 401 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    try {
      clearSessionToken();
      const resp = await authFetch('/api/paper/status');
      assert.equal(resp.status, 200);
      assert.equal(apiCalls, 2);
      assert.equal(sessionCalls, 2);
    } finally {
      globalThis.fetch = origFetch;
      clearSessionToken();
    }
  } finally {
    if (prevAccess === undefined) delete process.env.APP_ACCESS_TOKEN;
    else process.env.APP_ACCESS_TOKEN = prevAccess;
    setStorageAdapterForTest(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Item 8: safety net leaves overdue position open on a Saturday and on Christmas holiday', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sat-test-'));
  try {
    setStorageAdapterForTest(new FileStorageAdapter(tmpDir));
    await initBracketSafetyStorage();
    syncRuntimeHolidaysFromCalendar();

    const userId = 'sat-test-user';
    const satNow = Date.parse('2026-12-26T06:00:00.000Z'); // Saturday 11:30 IST
    const xmasNow = Date.parse('2026-12-25T06:00:00.000Z'); // Friday 25 Dec 2026 11:30 IST (Holiday)

    await syncTrackedPositions(userId, [
      {
        id: 'pos-sat-nifty',
        symbol: 'NIFTY',
        contractSymbol: 'NIFTY29DEC24000CE',
        side: 'BUY',
        qty: 65,
        isOption: true,
        optionType: 'CE',
        strike: 24000,
        expiryIso: '2026-12-29',
        entryPrice: 100,
        sl: 88,
        target: 130,
        openedAt: new Date(satNow - 4 * 3_600_000).toISOString(), // 4h overdue!
        maxHoldMin: 90,
      },
      {
        id: 'pos-sat-mcx',
        symbol: 'MCX_GOLDM',
        contractSymbol: 'GOLDM29DEC123000CE',
        side: 'BUY',
        qty: 10,
        isOption: true,
        optionType: 'CE',
        strike: 123000,
        expiryIso: '2026-12-29',
        entryPrice: 1000,
        sl: 880,
        target: 1300,
        openedAt: new Date(satNow - 4 * 3_600_000).toISOString(),
        maxHoldMin: 90,
      },
    ]);

    let quoteFetches = 0;
    const satRes = await evaluateBracketTriggersOnce({
      getQuote: () => ({ ltp: 50, ts: satNow }), // way below SL
      fetchFreshOptionQuote: async () => {
        quoteFetches++;
        return { ltp: 50, ts: satNow };
      },
      nowMs: satNow,
      isEodOverride: true,
    });
    assert.equal(satRes.triggered.length, 0, 'Saturday must not trigger any exits');
    assert.equal(satRes.staleCount, 0, 'Saturday must not mark positions stale');
    assert.equal(quoteFetches, 0, 'Saturday must not fetch live option quotes');

    const xmasRes = await evaluateBracketTriggersOnce({
      getQuote: () => ({ ltp: 50, ts: xmasNow }),
      fetchFreshOptionQuote: async () => {
        quoteFetches++;
        return { ltp: 50, ts: xmasNow };
      },
      nowMs: xmasNow,
      isEodOverride: true,
    });
    assert.equal(xmasRes.triggered.length, 0, 'Christmas 25 Dec 2026 must not trigger any exits');
    assert.equal(quoteFetches, 0, 'Christmas 25 Dec 2026 must not fetch live option quotes');
  } finally {
    setStorageAdapterForTest(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
