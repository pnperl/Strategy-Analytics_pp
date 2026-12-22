import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTdEngine } from './engine-helpers.mjs';
import { FNO_SYMBOL_MAP, getEffectiveLotSize } from '../src/lib/fnoCore.ts';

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

test('Prompt 7: SENSEX effective lot size switches from 20 to 25 on 2027-01-01; MCX_ZINC has no fake ticker', () => {
  assert.equal(getEffectiveLotSize('SENSEX', '2026-12-30'), 20);
  assert.equal(getEffectiveLotSize('SENSEX', '2027-01-01'), 25);
  assert.equal(FNO_SYMBOL_MAP.MCX_ZINC.yahooTicker, '');
});
