import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadTdEngine } from './engine-helpers.mjs';
import {
  FNO_SYMBOL_MAP,
  getEffectiveLotSize,
  setRuntimeMarketRules,
  pickSlightItmOption,
  evaluateEntryGuardrails,
} from '../src/lib/fnoCore.ts';

const { TD, TD_CHARGE_RATES } = loadTdEngine({ withData: false });

test('4. Charges match hand-calculated examples before and after 2026-04-01 across segments', () => {
  const cases = [
    {
      label: 'Equity Delivery (pre-Apr 2026)',
      segment: 'EQUITY_DELIVERY', tdProduct: 'delivery', isOption: false, tradeDate: '2026-03-15',
      buyPx: 1000, sellPx: 1050, qty: 100,
      expected: { stt: 205.00, exchangeTxn: 6.09, sebi: 0.21, stampDuty: 15.00, gst: 1.13, total: 227.43 },
    },
    {
      label: 'Equity Delivery (post-Apr 2026)',
      segment: 'EQUITY_DELIVERY', tdProduct: 'delivery', isOption: false, tradeDate: '2026-05-15',
      buyPx: 1000, sellPx: 1050, qty: 100,
      expected: { stt: 205.00, exchangeTxn: 6.09, sebi: 0.21, stampDuty: 15.00, gst: 1.13, total: 227.43 },
    },
    {
      label: 'Equity Intraday (pre-Apr 2026)',
      segment: 'EQUITY_INTRADAY', tdProduct: 'intraday', isOption: false, tradeDate: '2026-03-15',
      buyPx: 500, sellPx: 510, qty: 200,
      expected: { brokerage: 40.00, stt: 25.50, exchangeTxn: 6.00, sebi: 0.20, stampDuty: 3.00, gst: 8.32, total: 83.02 },
    },
    {
      label: 'Index Futures (pre-Apr 2026: STT 0.02% sell)',
      segment: 'INDEX', tdProduct: 'futures', isOption: false, tradeDate: '2026-03-15',
      buyPx: 25000, sellPx: 25100, qty: 75,
      // Sell=1,882,500 * 0.0002 = 376.50; Exch=65.00; SEBI=3.76; Stamp=37.50; GST=19.58; Total=542.34
      expected: { brokerage: 40.00, stt: 376.50, exchangeTxn: 65.00, sebi: 3.76, stampDuty: 37.50, gst: 19.58, total: 542.34 },
    },
    {
      label: 'Index Futures (post-Apr 2026: STT 0.05% sell)',
      segment: 'INDEX', tdProduct: 'futures', isOption: false, tradeDate: '2026-05-15',
      buyPx: 25000, sellPx: 25100, qty: 75,
      // Sell=1,882,500 * 0.0005 = 941.25; Total=1107.09
      expected: { brokerage: 40.00, stt: 941.25, exchangeTxn: 65.00, sebi: 3.76, stampDuty: 37.50, gst: 19.58, total: 1107.09 },
    },
    {
      label: 'Index Options (pre-Apr 2026: STT 0.10% sell)',
      segment: 'INDEX', tdProduct: 'options', isOption: true, tradeDate: '2026-03-15',
      buyPx: 200, sellPx: 250, qty: 75,
      // Sell=18,750 * 0.001 = 18.75; Exch=11.82; SEBI=0.03; Stamp=0.45; GST=9.33; Total=80.38
      expected: { brokerage: 40.00, stt: 18.75, exchangeTxn: 11.82, sebi: 0.03, stampDuty: 0.45, gst: 9.33, total: 80.38 },
    },
    {
      label: 'Index Options (post-Apr 2026: STT 0.15% sell)',
      segment: 'INDEX', tdProduct: 'options', isOption: true, tradeDate: '2026-05-15',
      buyPx: 200, sellPx: 250, qty: 75,
      // Sell=18,750 * 0.0015 = 28.13; Total=89.76
      expected: { brokerage: 40.00, stt: 28.13, exchangeTxn: 11.82, sebi: 0.03, stampDuty: 0.45, gst: 9.33, total: 89.76 },
    },
  ];

  for (const c of cases) {
    const rt = TD_CHARGE_RATES.computeRoundTripCharges(c.segment, c.buyPx * c.qty, c.sellPx * c.qty, c.isOption, {
      tradeDate: c.tradeDate,
      exchange: 'NSE',
    });
    const tdBuy = TD.bt.charges(c.buyPx, c.qty, 'B', c.tdProduct, undefined, { tradeDate: c.tradeDate, exchange: 'NSE' });
    const tdSell = TD.bt.charges(c.sellPx, c.qty, 'S', c.tdProduct, undefined, { tradeDate: c.tradeDate, exchange: 'NSE' });
    const tdTotal = Number((tdBuy.total + tdSell.total).toFixed(2));

    assert.equal(rt.stt, c.expected.stt, `${c.label}: STT mismatch`);
    assert.ok(Math.abs(rt.total - c.expected.total) <= 0.05, `${c.label}: total ${rt.total} vs expected ${c.expected.total}`);
    assert.ok(Math.abs(tdTotal - rt.total) <= 0.02, `${c.label}: TD.bt.charges ${tdTotal} != rate table ${rt.total}`);
  }

  // Exercise STT regime switch on 2026-04-01
  const exOld = TD_CHARGE_RATES.computeLegCharges(10_000, 'S', 'options', { tradeDate: '2026-03-15', exchange: 'NSE', isExercise: true, intrinsicValue: 100_000 });
  const exNew = TD_CHARGE_RATES.computeLegCharges(10_000, 'S', 'options', { tradeDate: '2026-05-15', exchange: 'NSE', isExercise: true, intrinsicValue: 100_000 });
  assert.equal(exOld.stt, 125.00);
  assert.equal(exNew.stt, 150.00);

  // MCX CTT separation
  const mcxFut = TD_CHARGE_RATES.computeRoundTripCharges('MCX_ENERGY', 600_000, 605_000, false, { tradeDate: '2026-05-15', exchange: 'MCX' });
  assert.equal(mcxFut.stt, 0);
  assert.equal(mcxFut.ctt, 60.50);

  // Short-leg STT on sell entry, stamp on buy cover
  const sEntry = TD.bt.charges(1000, 100, 'S', 'futures', undefined, { tradeDate: '2026-05-15', exchange: 'NSE' });
  const sExit = TD.bt.charges(1000, 100, 'B', 'futures', undefined, { tradeDate: '2026-05-15', exchange: 'NSE' });
  assert.ok(sEntry.stt > 0 && sEntry.stamp === 0);
  assert.ok(sExit.stt === 0 && sExit.stamp > 0);
});

test('Prompt 7: SENSEX effective lot size switches from 20 to 25 on 2027-01-01 from market-rules.json; MCX_ZINC has no fake ticker', () => {
  const rules = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/market-rules.json'), 'utf8'));
  setRuntimeMarketRules(rules);
  try {
    assert.equal(getEffectiveLotSize('SENSEX', '2026-12-30'), 20);
    assert.equal(getEffectiveLotSize('SENSEX', '2027-01-01'), 25);
    assert.equal(FNO_SYMBOL_MAP.MCX_ZINC.yahooTicker, '');
  } finally {
    setRuntimeMarketRules(null);
  }
});

test('Algo strike selection falls back to OI when feed omits volume (Groww MCX) and never emits CLEAR: undefined', () => {
  const spec = FNO_SYMBOL_MAP.MCX_SILVERM;
  const makeLeg = (strike, type, delta, ltp, volume, oi) => ({
    contractSymbol: `${spec.id}28DEC26${strike}${type}`,
    strike,
    type,
    ltp,
    bid: ltp,
    ask: ltp,
    chg: 0,
    chgPct: 0,
    iv: 25,
    delta,
    gamma: 0,
    theta: 0,
    vega: 0,
    oi,
    oiChg: 0,
    volume,
    buildup: 'Short Buildup',
  });
  const baseChain = {
    symbol: 'MCX_SILVERM',
    spec,
    spot: 148392,
    prevClose: 148500,
    dayChgPct: -0.07,
    expiry: { dateIso: '2026-12-28', label: '28 Dec 2026', shortLabel: '28DEC', dte: 6, isLowDte: false },
    source: 'Groww MCX Live',
    updatedAt: new Date().toISOString(),
    atmStrike: 148000,
    rows: [
      { strike: 148000, isAtm: true, ce: makeLeg(148000, 'CE', 0.54, 2900, 0, 5000), pe: makeLeg(148000, 'PE', -0.46, 2730, 0, 6360) },
      { strike: 150000, isAtm: false, ce: makeLeg(150000, 'CE', 0.43, 1800, 0, 4200), pe: makeLeg(150000, 'PE', -0.57, 3794.5, 0, 23710) },
    ],
    totalCeOi: 9200,
    totalPeOi: 30070,
    totalCeOiChg: 0,
    totalPeOiChg: 0,
    pcr: 0.77,
    oiChgPcr: 0,
    netPeMinusCeOiChg: 0,
    maxPainStrike: 148000,
    callWallStrike: 150000,
    putWallStrike: 146000,
    maxCeOi: 5000,
    maxPeOi: 23710,
    freshCallWriteStrikes: [],
    freshPutWriteStrikes: [],
  };

  // MCX volume=0 chain still selects the slight-ITM PE (~-0.56 delta) via OI
  const picked = pickSlightItmOption(baseChain, 'PE');
  assert.equal(picked?.contractSymbol, 'MCX_SILVERM28DEC26150000PE');

  // Empty-liquidity chain (volume=0 AND oi=0) blocks entry with clear FAIL note, never "CLEAR: undefined"
  const deadChain = {
    ...baseChain,
    rows: [
      { strike: 148000, isAtm: true, ce: makeLeg(148000, 'CE', 0.54, 2900, 0, 0), pe: makeLeg(148000, 'PE', -0.46, 2730, 0, 0) },
    ],
  };
  const evalDead = evaluateEntryGuardrails({
    chain: deadChain,
    direction: {
      bias: 'BEAR',
      score: -4,
      confidence: 80,
      oiFlowLabel: 'Call Writing Dominance',
      directionNote: 'BEAR (-4/5)',
      rsi14: 45,
      ema9: 148200,
      ema21: 148400,
      macdHist: -10,
      vwap: 148500,
      factors: [],
    },
    sr: { supports: [], resistances: [], nearestSupport: null, nearestResistance: null, distToS1Pct: null, distToR1Pct: null, hasVerified: false, summary: '' },
    session: { isOpen: true, label: 'MCX Live', detail: '', isOpeningChop: false, isLateEntryCutoff: false, minutesToClose: 300, marketGroup: 'MCX', istTimeLabel: '14:44' },
    memory: { lastStopOutBySide: {}, strikeLosses: {}, lastOppositeFlip: {} },
    configuredSlPct: 18,
    configuredTargetPct: 32,
    configuredMaxHoldMin: 90,
    minConfidence: 65,
  });
  assert.equal(evalDead.canEnter, false);
  assert.ok(!evalDead.guardrailNote.includes('undefined'), `guardrailNote must not contain undefined: ${evalDead.guardrailNote}`);
  assert.ok(evalDead.guardrailNote.startsWith('WAIT'), `Expected WAIT note when no contract found, got: ${evalDead.guardrailNote}`);
});
