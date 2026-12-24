import test from 'node:test';
import assert from 'node:assert/strict';

import {
  loadEffectiveMarketRules,
  resolveExpiryDate,
  rulesAsOf,
  validateMarketRules,
} from '../server/marketRules.ts';
import {
  getContractCloseMinutesIst,
  getMarketSession,
  setRuntimeHolidays,
  setRuntimeMarketRules,
} from '../src/lib/fnoCore.ts';
import {
  getMonthlyHedgeExpiryInfo,
  getQuarterlyLeapsExpiryInfo,
  runGoldenGooseBacktest,
} from '../src/lib/goldenGooseEngine.ts';
import {
  adjustFoContractForCorporateAction,
  adjustOpenPaperPositionForCorporateAction,
  adjustPriceHistoryForCorporateActions,
} from '../src/lib/corporateActions.ts';

test('Phase 2.12: CAS session regimes before 3 Aug 2026, 3 Aug–6 Dec 2026, and from 7 Dec 2026', () => {
  const { rules } = loadEffectiveMarketRules();
  setRuntimeMarketRules(rules);

  // Pre-3 Aug 2026 (e.g. 2026-07-15 Wednesday)
  const preCas = rulesAsOf('2026-07-15', 'NIFTY', { rules });
  assert.equal(preCas.session.casEnabled, false);
  assert.equal(preCas.session.cashCloseMinIst, 930); // 15:30
  assert.equal(preCas.session.foNormalCloseMinIst, 930); // 15:30
  assert.equal(preCas.session.foExpiringIndexCloseMinIst, 930); // 15:30

  // 3 Aug – 6 Dec 2026 (CAS Phase 1, marked unverified detail)
  const phase1 = rulesAsOf('2026-09-10', 'NIFTY', { rules });
  assert.equal(phase1.session.casEnabled, true);
  assert.equal(phase1.session.cashCloseMinIst, 915); // 15:15
  assert.equal(phase1.session.casStartMinIst, 915);
  assert.equal(phase1.session.casEndMinIst, 935); // 15:35
  assert.equal(phase1.session.verified, false, 'CAS Phase 1 must remain marked unverified until circular confirmed');

  // On/after 7 Dec 2026 (e.g. 2026-12-08 Tuesday)
  const postDec7 = rulesAsOf('2026-12-08', 'NIFTY', { rules });
  assert.equal(postDec7.session.casEnabled, true);
  assert.equal(postDec7.session.cashCloseMinIst, 930); // 15:30
  assert.equal(postDec7.session.casStartMinIst, 930);
  assert.equal(postDec7.session.casEndMinIst, 940); // 15:40
  assert.equal(postDec7.session.foNormalCloseMinIst, 945); // 15:45
  assert.equal(postDec7.session.foExpiringIndexCloseMinIst, 930); // 15:30
  assert.equal(postDec7.session.expirySettlementMethod, 'LAST_30M_VWAP_1500_1530');
  assert.equal(postDec7.session.verified, true);

  // Trades on BOTH sides of 7 Dec 2026:
  // Friday 4 Dec 2026 at 15:32 IST (10:02 UTC) -> CLOSED (old close 15:30)
  const dec4At1532 = new Date('2026-12-04T10:02:00.000Z');
  assert.equal(getMarketSession('INDEX', dec4At1532, 'NSE', { symbol: 'NIFTY', isExpiringContract: false }).isOpen, false);

  // Monday 7 Dec 2026 at 15:32 IST (10:02 UTC):
  // - Non-expiring NIFTY F&O: OPEN (closes 15:45; EOD square-off starts 15:30!)
  // - Expiring NIFTY index contract: CLOSED (closes 15:30!)
  const dec7At1532 = new Date('2026-12-07T10:02:00.000Z');
  const nonExp = getMarketSession('INDEX', dec7At1532, 'NSE', { symbol: 'NIFTY', isExpiringContract: false });
  const expIdx = getMarketSession('INDEX', dec7At1532, 'NSE', { symbol: 'NIFTY', isExpiringContract: true });
  assert.equal(nonExp.isOpen, true);
  assert.equal(nonExp.closeMin, 945);
  assert.equal(nonExp.lateEntryMin, 920); // 15:20
  assert.equal(nonExp.eodSquareOffMin, 930); // 15:30
  assert.equal(nonExp.isEodSquareOff, true);
  assert.equal(expIdx.isOpen, false);
  assert.equal(expIdx.closeMin, 930);

  // Also check 15:22 IST on 7 Dec 2026: non-expiring is in LATE_ENTRY_CUTOFF (15:20..15:30)
  const dec7At1522 = new Date('2026-12-07T09:52:00.000Z');
  const nonExp1522 = getMarketSession('INDEX', dec7At1522, 'NSE', { symbol: 'NIFTY', isExpiringContract: false });
  assert.equal(nonExp1522.isLateEntryCutoff, true);
  assert.equal(nonExp1522.isEodSquareOff, false);

  // Cash session closes 15:30 on 7 Dec 2026
  const cashTiming = getContractCloseMinutesIst('INDEX', '2026-12-07', { isCash: true });
  assert.equal(cashTiming.closeMin, 930);
  assert.equal(cashTiming.casWindow, '15:30–15:40 IST');
});

test('Phase 2.13: NIFTY expiry before and after 1 Sep 2025, holiday-shifted expiry, and contract/bhavcopy override', () => {
  const { rules } = loadEffectiveMarketRules();
  setRuntimeMarketRules(rules);

  // Before 1 Sep 2025: NIFTY monthly expiry weekday = Thursday (4)
  // Aug 2025 last Thursday is 2025-08-28
  const preSep = resolveExpiryDate('NIFTY', 2025, 8, { rules });
  assert.equal(preSep.expiry, '2025-08-28');
  assert.equal(new Date(`${preSep.expiry}T00:00:00Z`).getUTCDay(), 4);
  assert.equal(preSep.estimated, true, 'Weekday fallback must be marked estimated');

  // After 1 Sep 2025: NIFTY monthly expiry weekday = Tuesday (2)
  // Sep 2025 last Tuesday is 2025-09-30
  const postSep = resolveExpiryDate('NIFTY', 2025, 9, { rules });
  assert.equal(postSep.expiry, '2025-09-30');
  assert.equal(new Date(`${postSep.expiry}T00:00:00Z`).getUTCDay(), 2);
  assert.equal(postSep.estimated, true);

  // Holiday-shifted expiry: make 2025-09-30 (Tuesday) a holiday -> shifts backward to Monday 2025-09-29!
  const withHoliday = {
    ...rules,
    exchangeHolidays: [
      ...rules.exchangeHolidays,
      { date: '2025-09-30', name: 'Test Exchange Holiday', exchange: 'NSE/BSE' },
    ],
  };
  setRuntimeHolidays({ exchangeHolidays: withHoliday.exchangeHolidays });
  const shifted = resolveExpiryDate('NIFTY', 2025, 9, { rules: withHoliday });
  assert.equal(shifted.expiry, '2025-09-29');
  assert.equal(shifted.holidayShifted, true);
  assert.equal(shifted.estimated, true);
  assert.ok(shifted.reason?.includes('Test Exchange Holiday'));

  // Contract calendar / bhavcopy overrides weekday fallback and is NOT marked estimated
  const withContractCal = {
    ...rules,
    contractCalendar: [
      {
        instrument: 'NIFTY',
        exchange: 'NSE',
        expiry: '2026-03-27',
        contractType: 'QUARTERLY',
        lotSize: 65,
        effectiveFrom: '2026-01-01',
        source: 'bhavcopy',
        verified: true,
      },
    ],
  };
  const qInfo = getQuarterlyLeapsExpiryInfo('2026-01-15', { instrument: 'NIFTY', rules: withContractCal });
  assert.equal(qInfo.expiry, '2026-03-27');
  assert.equal(qInfo.estimated, false);
  assert.equal(qInfo.source, 'bhavcopy');

  // Vault expiries in monthly hedge selector also override weekday fallback
  const mInfo = getMonthlyHedgeExpiryInfo('2026-04-10', 18, {
    instrument: 'NIFTY',
    rules,
    vaultExpiries: ['2026-04-21', '2026-04-27'],
  });
  assert.equal(mInfo.expiry, '2026-04-27');
  assert.equal(mInfo.estimated, false);
  assert.equal(mInfo.source, 'bhavcopy');
});

test('Phase 2.14: split, bonus, and dividend adjustments on prices, F&O contract, and open paper positions', () => {
  // 1:5 Stock SPLIT (1 share becomes 5 -> k = 5)
  const splitAction = {
    id: 'ca-split-1',
    symbol: 'TESTCO',
    exchange: 'NSE',
    type: 'SPLIT',
    exDate: '2026-10-01',
    announcedOn: '2026-09-01',
    ratioNum: 5,
    ratioDen: 1,
    sourceUrl: 'https://www.nseindia.com/',
    verified: true,
  };
  const posForSplit = {
    id: 'p-split',
    symbol: 'TESTCO',
    side: 'BUY',
    qty: 10,
    lotSize: 10,
    entryPrice: 1000,
    rawEntryPrice: 995,
    sl: 900,
    target: 1200,
    strike: 1000,
    openedAt: '2026-09-15T05:00:00.000Z',
  };
  const splitRes = adjustOpenPaperPositionForCorporateAction(posForSplit, splitAction, '2026-10-01');
  assert.equal(splitRes.applied, true);
  assert.equal(splitRes.position.qty, 50);
  assert.equal(splitRes.position.lotSize, 50);
  assert.equal(splitRes.position.entryPrice, 200);
  assert.equal(splitRes.position.rawEntryPrice, 199);
  assert.equal(splitRes.position.sl, 180);
  assert.equal(splitRes.position.target, 240);
  assert.equal(splitRes.position.strike, 200);

  // Idempotent on re-run
  const splitAgain = adjustOpenPaperPositionForCorporateAction(splitRes.position, splitAction, '2026-10-02');
  assert.equal(splitAgain.applied, false);

  // 1:2 BONUS (1 bonus share per 2 held -> k = 1.5)
  const bonusAction = {
    id: 'ca-bonus-1',
    symbol: 'TESTCO',
    exchange: 'NSE',
    type: 'BONUS',
    exDate: '2026-11-01',
    announcedOn: '2026-10-05',
    ratioNum: 1,
    ratioDen: 2,
    sourceUrl: 'https://www.nseindia.com/',
    verified: true,
  };
  const bonusRes = adjustOpenPaperPositionForCorporateAction(
    { id: 'p-bonus', symbol: 'TESTCO', side: 'BUY', qty: 100, entryPrice: 300, sl: 270, target: 360, openedAt: '2026-10-20T05:00:00.000Z' },
    bonusAction,
    '2026-11-01'
  );
  assert.equal(bonusRes.applied, true);
  assert.equal(bonusRes.position.qty, 150);
  assert.equal(bonusRes.position.entryPrice, 200);
  assert.equal(bonusRes.position.sl, 180);
  assert.equal(bonusRes.position.target, 240);

  // Exchange F&O contract adjustment (strike / k, lotSize * k)
  const foAdj = adjustFoContractForCorporateAction({ strike: 1500, lotSize: 200 }, bonusAction);
  assert.equal(foAdj.adjusted, true);
  assert.equal(foAdj.strike, 1000);
  assert.equal(foAdj.lotSize, 300);

  // Historical OHLC adjustment (no look-ahead if decisionDate < announcedOn)
  const bars = [
    { date: '2026-09-30', open: 1000, high: 1050, low: 980, close: 1020, volume: 1000 },
    { date: '2026-10-01', open: 204, high: 210, low: 200, close: 208, volume: 5000 },
  ];
  const adjBars = adjustPriceHistoryForCorporateActions(bars, 'TESTCO', [splitAction], { asOfDate: '2026-10-02', decisionDate: '2026-10-02' });
  assert.equal(adjBars[0].close, 204);
  assert.equal(adjBars[0].volume, 5000);
  assert.equal(adjBars[1].close, 208);

  const noLookAhead = adjustPriceHistoryForCorporateActions(bars, 'TESTCO', [splitAction], { asOfDate: '2026-10-02', decisionDate: '2026-08-15' });
  assert.equal(noLookAhead[0].close, 1020);

  // Dividend entitlement on long equity opened before ex-date
  const divAction = {
    id: 'ca-div-1',
    symbol: 'TESTCO',
    exchange: 'NSE',
    type: 'DIVIDEND',
    exDate: '2026-12-01',
    dividendPerShare: 12.5,
    sourceUrl: 'https://www.nseindia.com/',
    verified: true,
  };
  const divRes = adjustOpenPaperPositionForCorporateAction(
    { id: 'p-div', symbol: 'TESTCO', side: 'BUY', qty: 20, entryPrice: 200, sl: null, target: null, isOption: false, openedAt: '2026-11-25T05:00:00.000Z' },
    divAction,
    '2026-12-01'
  );
  assert.equal(divRes.applied, true);
  assert.equal(divRes.dividendDelta, 250);
  assert.equal(divRes.position.dividendCredit, 250);
});

test('Phase 2.10, 2.15 & 2.16: rulesAsOf blocks look-ahead, preserves revisions, flags completeness, and runs deterministically', () => {
  const { rules } = loadEffectiveMarketRules();

  // Add a second revision on same effectiveFrom date — validator must accept higher revision and reject duplicate revision
  const clone = JSON.parse(JSON.stringify(rules));
  clone.groups.indexLots.push({
    key: 'NIFTY',
    label: 'NIFTY revision 2 announced later',
    value: 70,
    unit: 'qty',
    exchange: 'NSE',
    segment: 'INDEX',
    instrument: 'NIFTY',
    effectiveFrom: '2024-11-20',
    effectiveTo: null,
    announcedOn: '2026-12-10',
    source: 'https://www.nseindia.com/',
    sourceUrl: 'https://www.nseindia.com/',
    lastVerified: '2026-12-23',
    verified: true,
    revision: 2,
  });
  const validated = validateMarketRules(clone);
  assert.equal(validated.ok, true, 'Higher revision must be accepted without overwriting rev 1');

  if (validated.ok) {
    // Decision date BEFORE announcedOn sees rev 1 (65); ON/AFTER sees rev 2 (70)
    const beforeAnn = rulesAsOf('2026-12-01', 'NIFTY', { decisionDate: '2026-12-01', rules: validated.data });
    const afterAnn = rulesAsOf('2026-12-15', 'NIFTY', { decisionDate: '2026-12-15', rules: validated.data });
    assert.equal(beforeAnn.lotSize, 65);
    assert.equal(afterAnn.lotSize, 70);
  }

  // Backtest determinism & completeness check
  const bars = [];
  const start = new Date(Date.UTC(2024, 0, 1));
  for (let i = 0; i < 60; i++) {
    const dt = new Date(start.getTime() + i * 86_400_000);
    if (dt.getUTCDay() === 0 || dt.getUTCDay() === 6) continue;
    const close = 21500 + i * 20;
    bars.push({ date: dt.toISOString().slice(0, 10), open: close, high: close + 40, low: close - 40, close, vix: 14 });
  }
  const baseParams = {
    lotSize: 65,
    lots: 1,
    premiumMin: 200,
    premiumMax: 400,
    hedgeOtmPct: 2,
    rollDayOfMonth: 18,
    brokeragePerLegRs: 20,
    slippagePtsPerLeg: 1,
    sttSellPct: 0.1,
    otherChargesPct: 0.05,
    riskFreeRate: 0.065,
    defaultVixPct: 14,
    useBlackoutDates: false,
    blackoutDates: [],
    dataMode: 'simulated_bs',
    symbol: 'NIFTY',
    rules,
  };
  const run1 = runGoldenGooseBacktest(bars, baseParams);
  const run2 = runGoldenGooseBacktest(bars, baseParams);
  assert.equal(run1.rulesVersion, run2.rulesVersion);
  assert.deepEqual(run1.trades, run2.trades);
  assert.equal(run1.completeness?.complete, false, '2024-01-01 precedes indexLotSizes/expiryWeekdays complete dates');
  assert.ok((run1.reliedOnRules?.estimatedExpiries.length || 0) >= 1, 'Must list estimated weekday-fallback expiries');

  const refused = runGoldenGooseBacktest(bars, { ...baseParams, strictCompleteness: true });
  assert.equal(refused.refused, true);
  assert.equal(refused.trades.length, 0);
});
