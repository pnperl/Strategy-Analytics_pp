import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Load td-core.js minimal sandbox with TD_CHARGE_RATES to verify TD.bt.charges parity & short-leg sides
const chargeRatesSource = fs.readFileSync(new URL('../public/engine/charge-rates.js', import.meta.url), 'utf8');
const tdCoreSource = fs.readFileSync(new URL('../public/engine/td-core.js', import.meta.url), 'utf8');

function mockEl(tag = 'div') {
  return {
    tagName: String(tag).toUpperCase(),
    className: '',
    style: {},
    children: [],
    dataset: {},
    attributes: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); return c; },
    append(...k) { this.children.push(...k); },
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getContext() { return null; },
  };
}
const sandbox = {
  console, Math, Date, JSON, Array, Object, Number, String, Boolean, Set, Map,
  Float64Array, Int8Array, Uint8Array, Uint16Array, Int32Array, Uint32Array,
  ArrayBuffer, DataView, TextEncoder, TextDecoder, URL, atob, btoa,
  Error, TypeError, RangeError, RegExp, Promise, setTimeout, clearTimeout,
  parseFloat, parseInt, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { userAgent: 'node-test' },
  location: { hash: '', href: 'http://localhost/', search: '', pathname: '/' },
  history: { replaceState() {}, pushState() {} },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
  cancelAnimationFrame: clearTimeout,
  fetch: async () => { throw new Error('offline'); },
  document: {
    readyState: 'complete',
    body: mockEl('body'),
    head: mockEl('head'),
    documentElement: mockEl('html'),
    createElement: (t) => mockEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
    createDocumentFragment: () => mockEl('fragment'),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  },
};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(chargeRatesSource, sandbox, { filename: 'public/engine/charge-rates.js' });
vm.runInContext(tdCoreSource, sandbox, { filename: 'public/engine/td-core.js' });

const CR = sandbox.TD_CHARGE_RATES;
const TD = sandbox.TD;

console.log('=== Worked Broker Contract-Note Examples (Buy + Sell per segment, within ₹1.00) ===\n');

const examples = [
  {
    name: 'Equity Delivery (NSE) — 100 qty buy ₹1,000, sell ₹1,050',
    segment: 'EQUITY_DELIVERY',
    exchange: 'NSE',
    tdProduct: 'delivery',
    isOption: false,
    tradeDate: '2026-06-15',
    buyPx: 1000,
    sellPx: 1050,
    qty: 100,
    // Hand-computed from official circulars:
    // Buy=100,000; Sell=105,000; Total=205,000
    // Brokerage = 0 (delivery free)
    // STT = 0.1% * 100,000 + 0.1% * 105,000 = 100 + 105 = 205.00
    // Exchange = 0.00297% * 205,000 = 6.0885 -> 6.09
    // SEBI = 0.0001% * 205,000 = 0.205 -> 0.21
    // Stamp (buy only) = 0.015% * 100,000 = 15.00
    // GST = 18% * (0 + 6.09 + 0.21) = 1.13
    expected: { brokerage: 0, stt: 205.00, ctt: 0, exchangeTxn: 6.09, sebi: 0.21, stampDuty: 15.00, gst: 1.13, total: 227.43 },
  },
  {
    name: 'Equity Intraday (NSE) — 200 qty buy ₹500, sell ₹510',
    segment: 'EQUITY_INTRADAY',
    exchange: 'NSE',
    tdProduct: 'intraday',
    isOption: false,
    tradeDate: '2026-06-15',
    buyPx: 500,
    sellPx: 510,
    qty: 200,
    // Buy=100,000; Sell=102,000; Total=202,000
    // Brokerage = min(20, 30) + min(20, 30.6) = 40.00
    // STT (sell only) = 0.025% * 102,000 = 25.50
    // Exchange = 0.00297% * 202,000 = 5.9994 -> 6.00
    // SEBI = 0.0001% * 202,000 = 0.202 -> 0.20
    // Stamp (buy only) = 0.003% * 100,000 = 3.00
    // GST = 18% * (40 + 6.00 + 0.20) = 8.32
    expected: { brokerage: 40.00, stt: 25.50, ctt: 0, exchangeTxn: 6.00, sebi: 0.20, stampDuty: 3.00, gst: 8.32, total: 83.02 },
  },
  {
    name: 'NSE Index Futures (NIFTY, post-1 Apr 2026) — 75 qty buy ₹25,000, sell ₹25,100',
    segment: 'INDEX',
    exchange: 'NSE',
    tdProduct: 'futures',
    isOption: false,
    tradeDate: '2026-06-15',
    buyPx: 25000,
    sellPx: 25100,
    qty: 75,
    // Buy=1,875,000; Sell=1,882,500; Total=3,757,500
    // Brokerage = 20 + 20 = 40.00
    // STT (sell only, 0.05% eff 2026-04-01) = 0.0005 * 1,882,500 = 941.25
    // Exchange = 0.00173% * 3,757,500 = 65.00475 -> 65.00
    // SEBI = 0.0001% * 3,757,500 = 3.7575 -> 3.76
    // Stamp (buy only) = 0.002% * 1,875,000 = 37.50
    // GST = 18% * (40 + 65.00 + 3.76) = 19.58
    expected: { brokerage: 40.00, stt: 941.25, ctt: 0, exchangeTxn: 65.00, sebi: 3.76, stampDuty: 37.50, gst: 19.58, total: 1107.09 },
  },
  {
    name: 'NSE Index Options (NIFTY, post-1 Apr 2026) — 75 qty buy ₹200, sell ₹250',
    segment: 'INDEX',
    exchange: 'NSE',
    tdProduct: 'options',
    isOption: true,
    tradeDate: '2026-06-15',
    buyPx: 200,
    sellPx: 250,
    qty: 75,
    // Buy=15,000; Sell=18,750; Total=33,750
    // Brokerage = 20 + 20 = 40.00
    // STT (sell only, 0.15% eff 2026-04-01) = 0.0015 * 18,750 = 28.125 -> 28.13
    // Exchange = 0.03503% * 33,750 = 11.8226 -> 11.82
    // SEBI = 0.0001% * 33,750 = 0.03375 -> 0.03
    // Stamp (buy only) = 0.003% * 15,000 = 0.45
    // GST = 18% * (40 + 11.82 + 0.03) = 9.33
    expected: { brokerage: 40.00, stt: 28.13, ctt: 0, exchangeTxn: 11.82, sebi: 0.03, stampDuty: 0.45, gst: 9.33, total: 89.76 },
  },
  {
    name: 'BSE Sensex Options (2026-12-21, rate 0.0325%) — 20 qty buy ₹500, sell ₹600',
    segment: 'INDEX',
    exchange: 'BSE',
    tdProduct: 'options',
    isOption: true,
    tradeDate: '2026-12-21',
    buyPx: 500,
    sellPx: 600,
    qty: 20,
    // Buy=10,000; Sell=12,000; Total=22,000
    // Brokerage = 40.00
    // STT = 0.15% * 12,000 = 18.00
    // Exchange = 0.0325% * 22,000 = 7.15
    // SEBI = 0.0001% * 22,000 = 0.02
    // Stamp = 0.003% * 10,000 = 0.30
    // GST = 18% * (40 + 7.15 + 0.02) = 8.49
    expected: { brokerage: 40.00, stt: 18.00, ctt: 0, exchangeTxn: 7.15, sebi: 0.02, stampDuty: 0.30, gst: 8.49, total: 73.96 },
  },
  {
    name: 'MCX Futures (CRUDEOIL, non-agri CTT) — 100 qty buy ₹6,000, sell ₹6,050',
    segment: 'MCX_ENERGY',
    exchange: 'MCX',
    tdProduct: 'futures',
    isOption: false,
    tradeDate: '2026-06-15',
    buyPx: 6000,
    sellPx: 6050,
    qty: 100,
    // Buy=600,000; Sell=605,000; Total=1,205,000
    // Brokerage = 40.00
    // STT = 0.00 (MCX uses CTT)
    // CTT (sell only, 0.01%) = 60.50
    // Exchange (MCX Fut 0.0021%) = 25.305 -> 25.31
    // SEBI = 1.205 -> 1.21
    // Stamp (buy only 0.002%) = 12.00
    // GST = 18% * (40 + 25.31 + 1.21) = 11.97
    expected: { brokerage: 40.00, stt: 0, ctt: 60.50, exchangeTxn: 25.31, sebi: 1.21, stampDuty: 12.00, gst: 11.97, total: 150.99 },
  },
  {
    name: 'MCX Options (CRUDEOIL, non-agri CTT) — 100 qty buy ₹180, sell ₹220',
    segment: 'MCX_ENERGY',
    exchange: 'MCX',
    tdProduct: 'options',
    isOption: true,
    tradeDate: '2026-06-15',
    buyPx: 180,
    sellPx: 220,
    qty: 100,
    // Buy=18,000; Sell=22,000; Total=40,000
    // Brokerage = 40.00
    // STT = 0.00
    // CTT (sell only, 0.05%) = 11.00
    // Exchange (MCX Opt 0.0418%) = 16.72
    // SEBI = 0.04
    // Stamp (buy only 0.003%) = 0.54
    // GST = 18% * (40 + 16.72 + 0.04) = 10.22
    expected: { brokerage: 40.00, stt: 0, ctt: 11.00, exchangeTxn: 16.72, sebi: 0.04, stampDuty: 0.54, gst: 10.22, total: 78.52 },
  },
];

for (const ex of examples) {
  const buyTurnover = ex.buyPx * ex.qty;
  const sellTurnover = ex.sellPx * ex.qty;
  const rt = CR.computeRoundTripCharges(ex.segment, buyTurnover, sellTurnover, ex.isOption, {
    tradeDate: ex.tradeDate,
    exchange: ex.exchange,
  });
  const tdBuy = TD.bt.charges(ex.buyPx, ex.qty, 'B', ex.tdProduct, undefined, { tradeDate: ex.tradeDate, exchange: ex.exchange });
  const tdSell = TD.bt.charges(ex.sellPx, ex.qty, 'S', ex.tdProduct, undefined, { tradeDate: ex.tradeDate, exchange: ex.exchange });
  const tdTotal = Number((tdBuy.total + tdSell.total).toFixed(2));

  const diff = Math.abs(rt.total - ex.expected.total);
  const tdDiff = Math.abs(tdTotal - rt.total);
  console.log(`${ex.name}`);
  console.log(`  Brok ₹${rt.brokerage.toFixed(2)} | STT ₹${rt.stt.toFixed(2)} | CTT ₹${rt.ctt.toFixed(2)} | Exch ₹${rt.exchangeTxn.toFixed(2)} | SEBI ₹${rt.sebi.toFixed(2)} | Stamp ₹${rt.stampDuty.toFixed(2)} | GST ₹${rt.gst.toFixed(2)} => Total ₹${rt.total.toFixed(2)} (ref ₹${ex.expected.total.toFixed(2)}, diff ₹${diff.toFixed(2)})`);
  assert.ok(diff <= 1.0, `${ex.name}: diff ${diff} exceeds ₹1.00`);
  assert.ok(tdDiff <= 0.02, `${ex.name}: TD.bt.charges total ₹${tdTotal} != charge-rates ₹${rt.total}`);
  if (ex.exchange === 'MCX') {
    assert.equal(rt.stt, 0, 'MCX must keep STT at 0');
    assert.ok(rt.ctt > 0, 'MCX must record CTT separately');
  } else {
    assert.equal(rt.ctt, 0, 'NSE/BSE must keep CTT at 0');
    assert.ok(rt.stt > 0, 'NSE/BSE must record STT');
  }
}

// 2. Historical date regimes check
console.log('\n=== Historical Date Regimes & Exercise STT ===');
const futPreOct24 = CR.computeLegCharges(1_000_000, 'S', 'futures', { tradeDate: '2024-09-30', exchange: 'NSE' });
const futOct24 = CR.computeLegCharges(1_000_000, 'S', 'futures', { tradeDate: '2025-05-01', exchange: 'NSE' });
const futApr26 = CR.computeLegCharges(1_000_000, 'S', 'futures', { tradeDate: '2026-04-01', exchange: 'NSE' });
assert.equal(futPreOct24.stt, 125.00, 'Pre-Oct 2024 futures STT = 0.0125%');
assert.equal(futOct24.stt, 200.00, 'Oct 2024 - Mar 2026 futures STT = 0.02%');
assert.equal(futApr26.stt, 500.00, 'From 1 Apr 2026 futures STT = 0.05%');

const optExOld = CR.computeLegCharges(10_000, 'S', 'options', { tradeDate: '2026-03-31', exchange: 'NSE', isExercise: true, intrinsicValue: 100_000 });
const optExNew = CR.computeLegCharges(10_000, 'S', 'options', { tradeDate: '2026-04-01', exchange: 'NSE', isExercise: true, intrinsicValue: 100_000 });
assert.equal(optExOld.stt, 125.00, 'Pre-Apr 2026 exercise STT = 0.125% of intrinsic');
assert.equal(optExNew.stt, 150.00, 'From 1 Apr 2026 exercise STT = 0.15% of intrinsic');

const bse2026 = CR.computeLegCharges(100_000, 'B', 'options', { tradeDate: '2026-12-31', exchange: 'BSE' });
const bse2027 = CR.computeLegCharges(100_000, 'B', 'options', { tradeDate: '2027-01-01', exchange: 'BSE' });
assert.equal(bse2026.exchange, 32.50, 'BSE Sensex Opt through 2026-12-31 = 0.0325%');
assert.equal(bse2027.exchange, 35.50, 'BSE Sensex Opt eff 2027-01-01 = 0.0355%');
console.log('Historical schedules & exercise STT checks PASSED.');

// 3. Short-leg STT & Stamp duty direction test in TD.bt.run
console.log('\n=== Short-leg STT / Stamp Duty Direction Check (TD.bt.run) ===');
const len = 10;
const tArr = Array.from({ length: len }, (_, i) => Date.parse('2026-06-01T00:00:00Z') + i * 86400_000);
const shortSeries = {
  n: len,
  t: tArr,
  o: Array(len).fill(1000),
  h: Array(len).fill(1005),
  l: Array(len).fill(995),
  c: Array(len).fill(1000),
  v: Array(len).fill(10000),
};
const shortStrat = {
  id: 'test_short',
  name: 'Test Short',
  short: true,
  gen: (s) => {
    const e = new Int8Array(s.n), xL = new Uint8Array(s.n), xS = new Uint8Array(s.n);
    e[1] = -1; // short entry at open bar 2 (sell 1000)
    xS[4] = 1; // exit short at open bar 5 (buy 1000)
    return { entry: e, exitLong: xL, exitShort: xS };
  },
};
const shortRes = TD.bt.run(shortSeries, shortStrat, {}, {
  product: 'futures',
  exchange: 'NSE',
  allowShort: true,
  qty: 100,
  capital: 500000,
  costs: { slippagePct: 0 },
});
assert.equal(shortRes.trades.length, 1);
const expEntrySell = TD.bt.charges(1000, 100, 'S', 'futures', undefined, { tradeDate: tArr[2], exchange: 'NSE' });
const expExitBuy = TD.bt.charges(1000, 100, 'B', 'futures', undefined, { tradeDate: tArr[5], exchange: 'NSE' });
assert.ok(expEntrySell.stt > 0 && expEntrySell.stamp === 0, 'Short entry (sell) must pay STT and no stamp');
assert.ok(expExitBuy.stt === 0 && expExitBuy.stamp > 0, 'Short exit (buy) must pay stamp and no STT');
assert.ok(Math.abs(shortRes.trades[0].charges - (expEntrySell.total + expExitBuy.total)) < 0.02, 'Short trade charges must match S-entry + B-exit');
console.log(`Short entry (S): STT ₹${expEntrySell.stt.toFixed(2)}, Stamp ₹${expEntrySell.stamp.toFixed(2)} | Short exit (B): STT ₹${expExitBuy.stt.toFixed(2)}, Stamp ₹${expExitBuy.stamp.toFixed(2)} => PASSED.`);

// 4. Black-76 put-call parity check for MCX options on futures
console.log('\n=== Black-76 Put-Call Parity Check ===');
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
function black76(F, K, T, r, sigma, type) {
  const df = Math.exp(-r * T);
  const s = sigma * Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / s;
  const d2 = d1 - s;
  return type === 'CE' ? df * (F * normCdf(d1) - K * normCdf(d2)) : df * (K * normCdf(-d2) - F * normCdf(-d1));
}
const F = 6050, K = 6000, T = 30 / 365, r = 0.065, sigma = 0.32;
const call = black76(F, K, T, r, sigma, 'CE');
const put = black76(F, K, T, r, sigma, 'PE');
const parityRhs = Math.exp(-r * T) * (F - K);
assert.ok(Math.abs((call - put) - parityRhs) < 1e-6, 'Black-76 put-call parity failed');
console.log(`F=${F}, K=${K}, Call=₹${call.toFixed(2)}, Put=₹${put.toFixed(2)}, C-P=₹${(call - put).toFixed(4)} vs e^(-rT)(F-K)=₹${parityRhs.toFixed(4)} => PASSED.`);

console.log('\nALL CHARGE, SHORT-LEG, DATE-SCHEDULE & BLACK-76 TESTS PASSED!');
