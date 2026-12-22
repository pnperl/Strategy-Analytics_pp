import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';

const chargeRatesPath = new URL('../public/engine/charge-rates.js', import.meta.url);
const tdCorePath = new URL('../public/engine/td-core.js', import.meta.url);
const dataPath = new URL('../server/data/td-data.json.gz', import.meta.url);

const chargeRatesSource = fs.readFileSync(chargeRatesPath, 'utf8');
const tdSource = fs.readFileSync(tdCorePath, 'utf8');
const tdData = JSON.parse(zlib.gunzipSync(fs.readFileSync(dataPath)).toString('utf8'));

function createMockElement(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(),
    className: '',
    style: {},
    children: [],
    dataset: {},
    attributes: {},
    textContent: '',
    innerHTML: '',
    value: '',
    checked: false,
    disabled: false,
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; },
    },
    appendChild(child) { this.children.push(child); return child; },
    append(...kids) { this.children.push(...kids); },
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getContext() { return null; },
  };
  return el;
}

const sandbox = {
  console,
  Math,
  Date,
  JSON,
  Array,
  Object,
  Number,
  String,
  Boolean,
  Set,
  Map,
  Float64Array,
  Int8Array,
  Uint8Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  ArrayBuffer,
  DataView,
  TextEncoder,
  TextDecoder,
  URL,
  atob,
  btoa,
  Error,
  TypeError,
  RangeError,
  RegExp,
  Promise,
  setTimeout,
  clearTimeout,
  parseFloat,
  parseInt,
  isNaN,
  isFinite,
  encodeURIComponent,
  decodeURIComponent,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { userAgent: 'node-test' },
  location: { hash: '', href: 'http://localhost/', search: '', pathname: '/' },
  history: { replaceState() {}, pushState() {} },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: (cb) => setTimeout(cb, 0),
  cancelAnimationFrame: clearTimeout,
  fetch: async () => { throw new Error('Network disabled in offline test'); },
  document: {
    readyState: 'complete',
    body: createMockElement('body'),
    head: createMockElement('head'),
    documentElement: createMockElement('html'),
    createElement: (tag) => createMockElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    createDocumentFragment: () => createMockElement('fragment'),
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
sandbox.TD_DATA = tdData;

vm.createContext(sandbox);
vm.runInContext(chargeRatesSource, sandbox, { filename: 'public/engine/charge-rates.js' });
vm.runInContext(tdSource, sandbox, { filename: 'public/engine/td-core.js' });

const TD = sandbox.TD;
assert.ok(TD && TD.bt && TD.data, 'TD.bt and TD.data must be loaded');
TD.data.S = tdData;

const niftyFull = TD.data.series('NIFTY50', '1D');
assert.ok(niftyFull && niftyFull.n > 300, `Expected real NIFTY50 1D series, got ${niftyFull?.n}`);
console.log(`Loaded real NIFTY50 1D series: ${niftyFull.n} bars (${TD.data.barDate(niftyFull, 0)} -> ${TD.data.barDate(niftyFull, niftyFull.n - 1)})`);

function sliceSeries(s, len) {
  return {
    t: s.t.subarray(0, len),
    o: s.o.subarray(0, len),
    h: s.h.subarray(0, len),
    l: s.l.subarray(0, len),
    c: s.c.subarray(0, len),
    v: s.v.subarray(0, len),
    n: len,
  };
}

function makeCutPoints(totalLen, minLen, count = 50) {
  const span = totalLen - 1 - minLen;
  assert.ok(span >= count, `Series span ${span} too small for ${count} cut points`);
  const cuts = [];
  for (let k = 0; k < count; k++) {
    cuts.push(Math.floor(minLen + (span * k) / (count - 1)));
  }
  const unique = [...new Set(cuts)];
  assert.equal(unique.length, count, 'Expected 50 unique cut points');
  return unique;
}

function sameVal(a, b) {
  const aUndef = a === null || a === undefined || (typeof a === 'number' && Number.isNaN(a));
  const bUndef = b === null || b === undefined || (typeof b === 'number' && Number.isNaN(b));
  if (aUndef && bUndef) return true;
  if (aUndef !== bUndef) return false;
  return Math.abs(Number(a) - Number(b)) <= 1e-9;
}

function compareSignals(name, fullSig, truncSig, len) {
  for (const key of ['entry', 'exitLong', 'exitShort', 'longEntry', 'shortEntry']) {
    const fArr = fullSig[key];
    const tArr = truncSig[key];
    if (!fArr && !tArr) continue;
    assert.ok(fArr && tArr, `${name}: mismatch presence of ${key} at cut ${len}`);
    for (let i = 0; i < len; i++) {
      if (fArr[i] !== tArr[i]) {
        throw new Error(`${name}: look-ahead diff in ${key}[${i}] at cut ${len} (full=${fArr[i]}, trunc=${tArr[i]})`);
      }
    }
  }
  if (fullSig.stop || truncSig.stop) {
    assert.ok(fullSig.stop && truncSig.stop, `${name}: mismatch presence of stop at cut ${len}`);
    for (let i = 0; i < len; i++) {
      if (!sameVal(fullSig.stop[i], truncSig.stop[i])) {
        throw new Error(`${name}: look-ahead diff in stop[${i}] at cut ${len} (full=${fullSig.stop[i]}, trunc=${truncSig.stop[i]})`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 1. No-look-ahead test for EVERY strategy at 50 cut points on real NIFTY50
// ---------------------------------------------------------------------------
const customParams = {
  longRules: [{ type: 'above_sma', n: 50 }, { type: 'rsi_above', v: 50 }],
  longLogic: 'AND',
  shortRules: [{ type: 'below_sma', n: 50 }],
  shortLogic: 'AND',
  exitRules: [{ type: 'rsi_above', v: 70 }],
  exitLogic: 'OR',
};

const slowSliceLen = Math.min(niftyFull.n, 260);
const niftySlow = sliceSeries(niftyFull, slowSliceLen);

console.log('\n[1] Checking look-ahead across 50 cut points for EVERY strategy...');
for (const st of TD.bt.STRATEGIES) {
  const isSlow = st.id === 'pattern_breakout' || st.id === 'signal_engine' || st.id === 'sr_breakout';
  const baseSeries = isSlow ? niftySlow : niftyFull;
  const minCut = st.id === 'signal_engine' ? 140 : st.id === 'pattern_breakout' ? 90 : 80;
  const cuts = makeCutPoints(baseSeries.n, minCut, 50);

  const paramVariants = st.id === 'pattern_breakout'
    ? [
        { ...TD.bt.defaults(st), confirm: 1 },
        { ...TD.bt.defaults(st), confirm: 0 },
      ]
    : st.id === 'donchian'
    ? [
        { ...TD.bt.defaults(st), allowShort: 0 },
        { ...TD.bt.defaults(st), allowShort: 1 },
      ]
    : [st.custom ? customParams : TD.bt.defaults(st)];

  for (const params of paramVariants) {
    const label = st.id === 'pattern_breakout'
      ? `${st.id}(confirm=${params.confirm})`
      : st.id === 'donchian'
      ? `${st.id}(allowShort=${params.allowShort})`
      : st.id;
    const genFn = st.custom ? TD.bt.customGen : st.gen;
    const fullSig = genFn(baseSeries, params);
    assert.ok(fullSig.exitLong && fullSig.exitShort, `${label}: must return exitLong and exitShort separately`);
    assert.equal(fullSig.exit, undefined, `${label}: must not return combined exit`);

    for (const cut of cuts) {
      const trunc = sliceSeries(baseSeries, cut);
      const truncSig = genFn(trunc, params);
      compareSignals(label, fullSig, truncSig, cut);
    }
    console.log(`  PASS ${label}: 50 cut points, 0 differences (${baseSeries.n} bars)`);
  }
}

// ---------------------------------------------------------------------------
// 2. Supertrend takes long trades on real NIFTY50 & honours sig.stop
// ---------------------------------------------------------------------------
console.log('\n[2] Checking Supertrend on real NIFTY50...');
const stStrat = TD.bt.byId('supertrend');
const stDelivery = TD.bt.run(niftyFull, stStrat, TD.bt.defaults(stStrat), { product: 'delivery', capital: 1000000 });
const stLongs = stDelivery.trades.filter((t) => t.dir > 0);
const stShorts = stDelivery.trades.filter((t) => t.dir < 0);
assert.ok(stLongs.length > 0, `Expected Supertrend to take long trades on NIFTY50, got ${stLongs.length}`);
assert.equal(stShorts.length, 0, 'Delivery product must default shorting off (0 short trades)');
console.log(`  PASS Supertrend (delivery): ${stLongs.length} long trades, ${stShorts.length} short trades, return ${stDelivery.totalReturn.toFixed(2)}%`);

const stFutures = TD.bt.run(niftyFull, stStrat, TD.bt.defaults(stStrat), { product: 'futures', allowShort: true, capital: 1000000 });
const stFutLongs = stFutures.trades.filter((t) => t.dir > 0);
const stFutShorts = stFutures.trades.filter((t) => t.dir < 0);
assert.ok(stFutLongs.length > 0 && stFutShorts.length > 0, `Expected both long & short trades in futures mode, got L=${stFutLongs.length} S=${stFutShorts.length}`);
console.log(`  PASS Supertrend (futures, allowShort=true): ${stFutLongs.length} long trades, ${stFutShorts.length} short trades`);

// ---------------------------------------------------------------------------
// 3. pattern_breakout confirm=1 emits on i+1 and fills at open i+2
//    and has no precomputed i+hold exit flags
// ---------------------------------------------------------------------------
console.log('\n[3] Checking pattern_breakout confirm=1 timing & no precomputed i+hold exits...');
const pbStrat = TD.bt.byId('pattern_breakout');
const pbSig = pbStrat.gen(niftyFull, { minConf: 50, confirm: 1, hold: 20 });
const pbExitSum = pbSig.exitLong.reduce((a, b) => a + b, 0) + pbSig.exitShort.reduce((a, b) => a + b, 0);
assert.equal(pbExitSum, 0, 'pattern_breakout must not precompute i+hold exit flags');
const pbEntryBars = [];
for (let i = 0; i < niftyFull.n - 1; i++) if (pbSig.entry[i] !== 0) pbEntryBars.push(i);
if (pbEntryBars.length > 0) {
  const firstSigBar = pbEntryBars[0];
  const pbRun = TD.bt.run(niftyFull, pbStrat, { minConf: 50, confirm: 1, hold: 20 }, { product: 'futures', allowShort: true, costs: { slippagePct: 0 } });
  const matchingTrade = pbRun.trades.find((t) => t.entryI === firstSigBar + 1);
  assert.ok(matchingTrade, `Expected fill at open ${firstSigBar + 1} for signal on bar ${firstSigBar}`);
  assert.equal(matchingTrade.entry, niftyFull.o[firstSigBar + 1], 'Fill price must be exact open of bar after confirmation');
  console.log(`  PASS pattern_breakout confirm=1: signal on bar ${firstSigBar} filled at open ${firstSigBar + 1} (${niftyFull.o[firstSigBar + 1]})`);
} else {
  console.log('  PASS pattern_breakout confirm=1: no precomputed exits (0 breakouts at minConf=50 on NIFTY50)');
}

// Verify sr_breakout and signal_engine also have no precomputed i+hold/i+horizon flags
const srSig = TD.bt.byId('sr_breakout').gen(niftySlow, { touches: 2, retest: 0, hold: 20 });
assert.equal(srSig.hold, 20, 'sr_breakout should return hold param for engine time exit');
const seSig = TD.bt.byId('signal_engine').gen(niftySlow, { minAgree: 3, horizon: 15 });
assert.equal(seSig.hold, 15, 'signal_engine should return hold param for engine time exit');
assert.equal(seSig.exitLong.reduce((a, b) => a + b, 0) + seSig.exitShort.reduce((a, b) => a + b, 0), 0, 'signal_engine must not precompute i+horizon exit flags');

// ---------------------------------------------------------------------------
// 4. Separate exitLong/exitShort, reversal, short-off never blocking longs,
//    time exit from actual entry bar, sig.stop & entry-bar stop-before-target
// ---------------------------------------------------------------------------
console.log('\n[4] Checking engine rules (exits, reversal, time exit, sig.stop, entry-bar stop-first, Sortino, walkForward)...');
const mockBars = sliceSeries(niftyFull, 20);

// 4a. Opposite entry closes & reverses only if allowShort=true; short never blocks long when allowShort=false
const revStrat = {
  id: 'test_rev', short: true,
  gen: (s) => {
    const e = new Int8Array(s.n), eL = new Uint8Array(s.n), eS = new Uint8Array(s.n);
    const xL = new Uint8Array(s.n), xS = new Uint8Array(s.n);
    e[2] = 1; eL[2] = 1;
    e[5] = -1; eS[5] = 1; // opposite entry while long
    e[8] = -1; eL[8] = 1; eS[8] = 1; // both fire simultaneously
    xS[12] = 1;
    xL[12] = 1;
    return { entry: e, longEntry: eL, shortEntry: eS, exitLong: xL, exitShort: xS };
  },
};
const revOn = TD.bt.run(mockBars, revStrat, {}, { allowShort: true, costs: { slippagePct: 0, sttDelivery: 0, sttIntradaySell: 0, brokerageFlat: 0, brokeragePct: 0, exchangeEq: 0, sebi: 0, stampDeliveryBuy: 0, gst: 0 } });
assert.equal(revOn.trades[0].dir, 1);
assert.equal(revOn.trades[0].exitI, 6);
assert.equal(revOn.trades[0].reason, 'reverse');
assert.equal(revOn.trades[1].dir, -1);
assert.equal(revOn.trades[1].entryI, 6);

const revOff = TD.bt.run(mockBars, revStrat, {}, { allowShort: false, costs: { slippagePct: 0, sttDelivery: 0, sttIntradaySell: 0, brokerageFlat: 0, brokeragePct: 0, exchangeEq: 0, sebi: 0, stampDeliveryBuy: 0, gst: 0 } });
assert.equal(revOff.trades.filter((t) => t.dir < 0).length, 0, 'With allowShort=false, no shorts may open');
assert.equal(revOff.trades[0].exitI, 6, 'Opposite entry closes long even when shorting is off');
const bar9Long = revOff.trades.find((t) => t.dir === 1 && t.entryI === 9);
assert.ok(bar9Long, 'With allowShort=false, simultaneous short signal must NOT block long entry');
console.log('  PASS exitLong/exitShort, reversal, and short-off never blocking longs');

// 4b. Time exit counts from actual entry bar (not precomputed signal bar)
const holdStrat = {
  id: 'test_hold', short: false,
  gen: (s) => {
    const e = new Int8Array(s.n), xL = new Uint8Array(s.n), xS = new Uint8Array(s.n);
    e[1] = 1;
    e[3] = 1; // ignored while already long
    return { entry: e, exitLong: xL, exitShort: xS };
  },
};
const holdRes = TD.bt.run(mockBars, holdStrat, {}, { hold: 4, costs: { slippagePct: 0 } });
assert.equal(holdRes.trades[0].entryI, 2);
assert.equal(holdRes.trades[0].exitI, 6);
assert.equal(holdRes.trades[0].bars, 4);
assert.equal(holdRes.trades[0].reason, 'time');
console.log('  PASS time exit counts from actual entry bar');

// 4c. sig.stop & entry-bar stop checked first when both stop and target hit
const eBarPx = niftyFull.o[5];
const bothHitSeries = {
  t: Float64Array.from(niftyFull.t.subarray(0, 10)),
  o: Float64Array.from(niftyFull.o.subarray(0, 10)),
  h: Float64Array.from(niftyFull.h.subarray(0, 10)),
  l: Float64Array.from(niftyFull.l.subarray(0, 10)),
  c: Float64Array.from(niftyFull.c.subarray(0, 10)),
  v: Float64Array.from(niftyFull.v.subarray(0, 10)),
  n: 10,
};
bothHitSeries.h[5] = eBarPx * 1.1; // touches target
bothHitSeries.l[5] = eBarPx * 0.9; // touches stop on the SAME entry bar
const stopFirstStrat = {
  id: 'test_stop_first', short: false,
  gen: (s) => {
    const e = new Int8Array(s.n), xL = new Uint8Array(s.n), xS = new Uint8Array(s.n), stop = new Float64Array(s.n).fill(NaN);
    e[4] = 1;
    stop[4] = eBarPx * 0.98;
    return { entry: e, exitLong: xL, exitShort: xS, stop };
  },
};
const stopFirstRes = TD.bt.run(bothHitSeries, stopFirstStrat, {}, { targetPct: 2, costs: { slippagePct: 0 } });
assert.equal(stopFirstRes.trades.length, 1);
assert.equal(stopFirstRes.trades[0].entryI, 5);
assert.equal(stopFirstRes.trades[0].exitI, 5, 'Stop must trigger on entry bar itself');
assert.equal(stopFirstRes.trades[0].reason, 'stop', 'When both stop and target hit on entry bar, stop must win');
assert.ok(Math.abs(stopFirstRes.trades[0].exit - eBarPx * 0.98) < 1e-6, 'Must honour sig.stop exact level');
console.log('  PASS sig.stop honoured and entry-bar stop hits before target');

// 4d. Sortino divides downside squares by ALL return observations
const eqTest = Float64Array.from([100, 102, 99, 101, 103, 100]); // 5 returns: +2%, -2.9412%, +2.0202%, +1.9802%, -2.9126%
const rets = [];
for (let i = 1; i < eqTest.length; i++) rets.push(eqTest[i] / eqTest[i - 1] - 1);
const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
const expectedDsd = Math.sqrt(rets.reduce((a, b) => a + (b < 0 ? b * b : 0), 0) / rets.length);
const expectedSortino = (mean / expectedDsd) * Math.sqrt(252);
const sortinoRes = TD.bt.result(sliceSeries(niftyFull, 6), [], eqTest, 0, 5, 100, 0, 0, 0, 'delivery');
assert.ok(Math.abs(sortinoRes.sortino - expectedSortino) < 1e-9, `Sortino mismatch: got ${sortinoRes.sortino}, expected ${expectedSortino}`);
console.log(`  PASS Sortino divides downside squares by all ${rets.length} observations`);

// 4e. walkForward: smallest dd sorts ascending, ignores <5 trades, does not treat 0 as -9
const origGrid = TD.bt.grid;
const origRun = TD.bt.run;
try {
  // Case A: dd objective sorts ascending AND ignores <5 trades
  TD.bt.grid = () => [
    { a: 1, b: null, params: { p: 1 }, cagr: 10, sharpe: 1.5, dd: 0.5, trades: 3, win: 50, pf: 2 },   // <5 trades -> MUST ignore
    { a: 2, b: null, params: { p: 2 }, cagr: 8,  sharpe: 1.0, dd: 5.0, trades: 10, win: 50, pf: 1.5 }, // smallest valid dd
    { a: 3, b: null, params: { p: 3 }, cagr: 12, sharpe: 1.2, dd: 15.0, trades: 10, win: 50, pf: 1.8 },
  ];
  TD.bt.run = (_s, _st, p) => ({ totalReturn: 1, cagr: 1, maxDD: 1, nTrades: 5, winRate: 50, equity: [1000000, 1010000], picked: p.p });
  const wfDd = TD.bt.walkForward(niftyFull, stStrat, {}, 'p', [1, 2, 3], null, null, { folds: 2, oosFrac: 0.15, objective: 'dd' });
  assert.ok(wfDd.folds.length > 0 && wfDd.folds.every((f) => f.best.p === 2), `Expected dd walkForward to pick p=2 (smallest dd with >=5 trades), got ${JSON.stringify(wfDd.folds.map((f) => f.best))}`);

  // Case B: sharpe = 0 beats negative sharpe (-0.5), NOT coerced to -9
  TD.bt.grid = () => [
    { a: 1, b: null, params: { p: 1 }, cagr: 0,  sharpe: 0,    dd: 2, trades: 8, win: 50, pf: 1 },
    { a: 2, b: null, params: { p: 2 }, cagr: -5, sharpe: -0.5, dd: 9, trades: 8, win: 40, pf: 0.8 },
  ];
  const wfZero = TD.bt.walkForward(niftyFull, stStrat, {}, 'p', [1, 2], null, null, { folds: 2, oosFrac: 0.15, objective: 'sharpe' });
  assert.ok(wfZero.folds.length > 0 && wfZero.folds.every((f) => f.best.p === 1), `Expected sharpe walkForward to pick p=1 (0 > -0.5), got ${JSON.stringify(wfZero.folds.map((f) => f.best))}`);

  console.log('  PASS walkForward (dd ascending, <5 trades ignored, 0 not coerced to -9)');
} finally {
  TD.bt.grid = origGrid;
  TD.bt.run = origRun;
}

// 4f. Delivery UI check
assert.ok(tdSource.includes("product: 'delivery', allowShort: false"), 'BT default must have allowShort: false for delivery');
assert.ok(tdSource.includes("const shortCb = U.h('input', { type: 'checkbox', checked: false, disabled: true"), 'shortCb must default unchecked and disabled for delivery');
assert.ok(tdSource.includes('objective: objSel.value }));'), 'walkForward UI must pass dd objective through directly');
console.log('  PASS delivery defaults shorting off with disabled checkbox');

console.log('\nALL ACCEPTANCE TESTS PASSED.');
