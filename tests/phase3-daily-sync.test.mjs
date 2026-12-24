import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  countTradingDaysBetween,
  evaluateRulesFreshness,
} from '../src/lib/rulesFreshness.ts';
import {
  checkCooldownsAndGuards,
  evaluatePositionFastPath,
} from '../server/algoEngine.ts';
import {
  addEmergencyOverride,
  ingestRulesCsv,
  parseAndValidateRulesCsv,
  removeEmergencyOverride,
  validateHttpSourceUrl,
} from '../server/rulesSync.ts';
import { loadEffectiveMarketRules } from '../server/marketRules.ts';
import { runDailyRulesSync } from '../scripts/update-market-rules.mjs';

function makeOkStatus(dateStr) {
  return {
    schemaVersion: 1,
    lastUpdated: dateStr,
    lastRunAt: `${dateStr}T02:00:00Z`,
    maxTradingDays: 2,
    sources: {
      NSE: { exchange: 'NSE', status: 'ok', lastUpdated: dateStr, lastAttemptAt: `${dateStr}T02:00:00Z`, httpStatus: 200, message: 'ok' },
      BSE: { exchange: 'BSE', status: 'ok', lastUpdated: dateStr, lastAttemptAt: `${dateStr}T02:00:00Z`, httpStatus: 200, message: 'ok' },
      MCX: { exchange: 'MCX', status: 'ok', lastUpdated: dateStr, lastAttemptAt: `${dateStr}T02:00:00Z`, httpStatus: 200, message: 'ok' },
    },
  };
}

function makeGuardParams(overrides = {}) {
  return {
    symbol: 'NIFTY',
    spot: 24500,
    dayPct: 0.6,
    optionType: 'CE',
    candidate: {
      contractSymbol: 'NIFTY26DEC24500CE',
      strike: 24500,
      type: 'CE',
      ltp: 150,
      bid: 149,
      ask: 151,
      iv: 14,
      delta: 0.55,
      oi: 500000,
      oiChg: 5000,
      volume: 100000,
      gamma: 0.001,
      theta: -12,
      vega: 10,
    },
    trend: {
      trend: 'Bullish',
      isStrong: false,
      move3hPct: 0.5,
      ema9: 24480,
      ema21: 24440,
      emaGapPct: 0.16,
      rsi14: 58,
      closes: [],
    },
    direction: {
      bias: 'BULL',
      score: 48,
      confidencePct: 74,
      directionNote: 'BULL',
      factors: [],
    },
    sr: {
      nearestSupport: null,
      nearestResistance: null,
      distToS1Pct: null,
      distToR1Pct: null,
      supports: [],
      resistances: [],
    },
    netPutCallOiChg: 100000,
    totalOi: 2000000,
    config: {
      allowAutoEntry: true,
      lotsPerTrade: 1,
      maxOpenPositions: 4,
      minConfidencePct: 65,
      maxSlPct: 15,
      targetPct: 28,
      maxHoldMinutes: 90,
      rollExpiryUnder2Dte: true,
    },
    openPositions: [],
    recentLosses: [],
    accountEquity: 1000000,
    realizedPnlTodayRs: 0,
    rulesLoaded: true,
    isMarketOpen: true,
    isOpeningChop: false,
    isLateEntryCutoff: false,
    synthetic: false,
    quoteUpdatedAt: Date.now(),
    nowMs: Date.now(),
    ...overrides,
  };
}

test('trading day counter skips weekends and exchange holidays', () => {
  // Friday 2026-12-18 -> Monday 2026-12-21 = 1 trading day (not 3 calendar days)
  assert.equal(countTradingDaysBetween('2026-12-18', '2026-12-21', []), 1);
  // Wednesday 2026-12-16 -> Friday 2026-12-18 = 2 trading days (still fresh)
  assert.equal(countTradingDaysBetween('2026-12-16', '2026-12-18', []), 2);
  // Tuesday 2026-12-15 -> Friday 2026-12-18 = 3 trading days (stale)
  assert.equal(countTradingDaysBetween('2026-12-15', '2026-12-18', []), 3);
  // With Thursday holiday 2026-12-17, Tue -> Fri = 2 trading days (fresh)
  assert.equal(
    countTradingDaysBetween('2026-12-15', '2026-12-18', [{ date: '2026-12-17', exchange: 'NSE' }], 'NSE'),
    2
  );
});

test('freshness allows entries within 2 trading days and blocks when stale (>2 trading days)', () => {
  const friToMon = evaluateRulesFreshness(makeOkStatus('2026-12-18'), { nowDateIso: '2026-12-21' });
  assert.equal(friToMon.entriesBlocked, false);
  assert.equal(friToMon.tradingDaysOld, 1);

  const stale = evaluateRulesFreshness(makeOkStatus('2026-12-15'), { nowDateIso: '2026-12-18' });
  assert.equal(stale.entriesBlocked, true);
  assert.equal(stale.tradingDaysOld, 3);
  assert.match(stale.reason, /stale/i);
  assert.match(stale.reason, /exits keep working/i);
});

test('REQUIRED: failed daily update blocks new algo entries while exits keep working', () => {
  const failedStatus = makeOkStatus('2026-12-18');
  failedStatus.sources.NSE = {
    exchange: 'NSE',
    status: 'failed',
    lastUpdated: '2026-12-18',
    lastAttemptAt: '2026-12-21T02:00:00Z',
    httpStatus: 500,
    message: 'NSE returned HTTP 500',
  };

  const freshness = evaluateRulesFreshness(failedStatus, { nowDateIso: '2026-12-21' });
  assert.equal(freshness.entriesBlocked, true);
  assert.match(freshness.reason, /NSE/);
  assert.match(freshness.reason, /exits keep working/i);

  // Entry guardrail must BLOCK new entry with the freshness reason
  const guard = checkCooldownsAndGuards(makeGuardParams({ rulesBlockReason: freshness.reason }));
  assert.ok(guard.blockedReason, 'New entry must be blocked on failed daily update');
  assert.match(guard.blockedReason, /NSE/);
  assert.ok(guard.checklist.some((c) => c.rule === 'Rules Freshness' && c.status === 'FAIL'));

  // Exit fast-path must STILL trigger EXIT_POSITION unconditionally (SL hit)
  const exitDecision = evaluatePositionFastPath({
    position: {
      id: 'pos_1',
      symbol: 'NIFTY',
      contractSymbol: 'NIFTY26DEC24500CE',
      side: 'BUY',
      qty: 65,
      optionType: 'CE',
      strike: 24500,
      expiryIso: '2026-12-29',
      entryPrice: 200,
      stopLoss: 170,
      target: 260,
      openedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    },
    ltp: 165, // below SL 170
    nearChainDteDays: 8,
    marketGroup: 'INDEX',
    config: {
      allowAutoEntry: true,
      lotsPerTrade: 1,
      maxOpenPositions: 4,
      minConfidencePct: 65,
      maxSlPct: 15,
      targetPct: 28,
      maxHoldMinutes: 90,
      rollExpiryUnder2Dte: true,
    },
    isEodSquareOff: false,
    trend: { trend: 'Bearish', isStrong: false, move3hPct: -0.6, ema9: 24400, ema21: 24450, emaGapPct: -0.2, rsi14: 40, closes: [] },
    directionBias: 'BEAR',
    nowMs: Date.now(),
  });
  assert.equal(exitDecision.action, 'EXIT_POSITION');
});

test('daily updater records HTTP 403 block honestly without bypassing headers', async () => {
  const seenHeaders = [];
  const mockFetch = async (url, init) => {
    seenHeaders.push(init?.headers || {});
    if (String(url).includes('nseindia.com')) {
      return {
        ok: false,
        status: 403,
        headers: { get: () => 'text/html' },
        text: async () => '<html>Access Denied</html>',
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ Table: [{ dtDate: '2027-01-26', strHolidayName: 'Republic Day' }] }),
    };
  };

  const result = await runDailyRulesSync({
    fetchImpl: mockFetch,
    existingRules: { exchangeHolidays: [] },
    nowIso: '2026-12-23T02:00:00Z',
    usePublicFallbacks: false,
  });

  assert.equal(result.nextStatus.sources.NSE.status, 'blocked');
  assert.equal(result.nextStatus.sources.NSE.httpStatus, 403);
  assert.equal(result.nextStatus.sources.BSE.status, 'ok');
  assert.equal(result.diffs.length, 1);
  assert.match(result.summaryMarkdown, /old -> new|Republic Day/);
  // Confirm honest identifying User-Agent only (no fake Mozilla/Chrome spoofing)
  for (const h of seenHeaders) {
    assert.ok(!String(h['User-Agent'] || '').includes('Mozilla/5.0'));
  }
  const freshness = evaluateRulesFreshness(result.nextStatus, { nowDateIso: '2026-12-23' });
  assert.equal(freshness.entriesBlocked, true);
  assert.match(freshness.reason, /blocked automated access/i);
});

test('automated public fallbacks refresh NSE, BSE, and MCX cleanly when direct endpoints return 403', async () => {
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('www.nseindia.com') || u.includes('api.bseindia.com') || u.includes('www.mcxindia.com')) {
      return {
        ok: false,
        status: 403,
        headers: { get: () => 'text/html' },
        text: async () => '<html>Access Denied</html>',
      };
    }
    if (u.includes('api.upstox.com/v2/market/holidays')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () =>
          JSON.stringify({
            status: 'success',
            data: [
              {
                date: '2027-01-26',
                description: 'Republic Day',
                holiday_type: 'TRADING_HOLIDAY',
                closed_exchanges: ['NSE', 'NFO', 'BSE', 'BFO', 'MCX'],
                open_exchanges: [],
              },
            ],
          }),
      };
    }
    if (u.includes('fo_secban.csv')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'text/csv' },
        text: async () => 'Securities in Ban For Trade Date 24-DEC-2026:\n1,SAIL\n2,AMBUJACEM\n',
      };
    }
    if (u.includes('fo_mktlots.csv')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'text/csv' },
        text: async () => 'UNDERLYING,SYMBOL,DEC-26,JAN-27\nNIFTY 50,NIFTY,65,65\n',
      };
    }
    return {
      ok: false,
      status: 404,
      headers: { get: () => 'text/plain' },
      text: async () => 'Not found',
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };

  const result = await runDailyRulesSync({
    fetchImpl: mockFetch,
    existingRules: { exchangeHolidays: [], mcxHolidays: [], contractCalendar: [], foBanList: [] },
    nowIso: '2026-12-24T02:00:00Z',
    usePublicFallbacks: true,
  });

  assert.equal(result.anyBlockedOrFailed, false);
  assert.equal(result.nextStatus.sources.NSE.status, 'ok');
  assert.equal(result.nextStatus.sources.BSE.status, 'ok');
  assert.equal(result.nextStatus.sources.MCX.status, 'ok');
  assert.match(result.nextStatus.sources.NSE.message, /Upstox public holidays API/i);
  assert.match(result.nextStatus.sources.NSE.message, /403/);
  assert.equal(result.parsedData.exchangeHolidays.length, 1);
  assert.equal(result.parsedData.mcxHolidays.length, 1);
  assert.deepEqual(result.parsedData.foBan.symbols, ['SAIL', 'AMBUJACEM']);
  assert.equal(result.parsedData.lotSnapshots[0].instrument, 'NIFTY');

  const freshness = evaluateRulesFreshness(result.nextStatus, { nowDateIso: '2026-12-24' });
  assert.equal(freshness.entriesBlocked, false);
});

test('manual emergency override requires valid public http(s) sourceUrl and can be added/removed', async () => {
  assert.equal(validateHttpSourceUrl('').ok, false);
  assert.equal(validateHttpSourceUrl('javascript:alert(1)').ok, false);
  assert.equal(validateHttpSourceUrl('http://127.0.0.1/test').ok, false);
  assert.equal(validateHttpSourceUrl('https://www.nseindia.com/circulars/emergency').ok, true);

  const bad = await addEmergencyOverride({
    date: '2026-12-30',
    exchange: 'NSE',
    name: 'Unscheduled Halt',
    sourceUrl: 'not-a-url',
    reason: 'Testing missing source link',
  });
  assert.equal(bad.ok, false);

  const added = await addEmergencyOverride({
    date: '2026-12-30',
    exchange: 'NSE',
    name: 'Test Emergency Closure',
    sourceUrl: 'https://www.nseindia.com/circulars/test-closure',
    reason: 'Test urgent circular override',
  });
  assert.equal(added.ok, true);
  const eff = loadEffectiveMarketRules().rules;
  assert.ok(eff.exchangeHolidays.some((h) => h.date === '2026-12-30' && h.sourceUrl === 'https://www.nseindia.com/circulars/test-closure'));

  const removed = await removeEmergencyOverride(added.override.id);
  assert.equal(removed.ok, true);
});

test('CSV upload validates holidays, contracts, corporateActions, and foBan and rejects invalid rows', async () => {
  const hol = parseAndValidateRulesCsv(
    'holidays',
    'date,name,exchange,sourceUrl\n2027-03-08,Test Holiday,NSE,https://www.nseindia.com/holidays\n'
  );
  assert.equal(hol.ok, true);
  assert.equal(hol.rows.length, 1);

  const badHol = parseAndValidateRulesCsv('holidays', 'date,name\nnot-a-date,Oops\n');
  assert.equal(badHol.ok, false);

  const ca = parseAndValidateRulesCsv(
    'corporateActions',
    'id,symbol,exchange,type,exDate,ratioNum,ratioDen,foAdjusted,sourceUrl\nca_test_1,INFY,NSE,SPLIT,2027-01-10,5,1,true,https://www.nseindia.com/ca\n'
  );
  assert.equal(ca.ok, true);

  const ban = parseAndValidateRulesCsv(
    'foBan',
    'date,symbols,sourceUrl\n2026-12-23,SAIL;PNB,https://www.nseindia.com/ban\n'
  );
  assert.equal(ban.ok, true);

  const ingested = await ingestRulesCsv(
    'contracts',
    'instrument,exchange,expiry,contractType,lotSize,effectiveFrom,sourceUrl\nNIFTY,NSE,2027-01-26,MONTHLY,65,2027-01-01,https://www.nseindia.com/contracts\n'
  );
  assert.equal(ingested.ok, true);
  assert.equal(ingested.addedCount, 1);

  // Re-uploading the same contract row must skip duplicate cleanly (no doubling)
  const ingestedAgain = await ingestRulesCsv(
    'contracts',
    'instrument,exchange,expiry,contractType,lotSize,effectiveFrom,sourceUrl\nNIFTY,NSE,2027-01-26,MONTHLY,65,2027-01-01,https://www.nseindia.com/contracts\n'
  );
  assert.equal(ingestedAgain.ok, true);
  assert.equal(ingestedAgain.addedCount, 0);
  assert.equal(ingestedAgain.skippedDuplicates, 1);
});

test('GitHub Actions workflow schedules before 08:00 IST and after market close via PR', () => {
  const wfPath = path.resolve(process.cwd(), '.github/workflows/daily-market-rules.yml');
  const yml = fs.readFileSync(wfPath, 'utf8');
  assert.match(yml, /'0 2 \* \* 1-5'/, 'Expected 07:30 IST (02:00 UTC) weekday cron');
  assert.match(yml, /'30 12 \* \* 1-5'/, 'Expected 18:00 IST (12:30 UTC) weekday cron');
  assert.match(yml, /create-pull-request/, 'Must open a PR instead of auto-merging to main');
});
