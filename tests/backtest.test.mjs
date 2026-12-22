import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTdEngine, sliceSeries } from './engine-helpers.mjs';

const { TD } = loadTdEngine({ withData: true });
const niftyFull = TD.data.series('NIFTY50', '1D');

function makeCutPoints(totalLen, minLen, count = 50) {
  const span = totalLen - 1 - minLen;
  const cuts = [];
  for (let k = 0; k < count; k++) {
    cuts.push(Math.floor(minLen + (span * k) / (count - 1)));
  }
  const unique = [...new Set(cuts)];
  assert.equal(unique.length, count, `Expected ${count} unique cut points`);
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
      assert.equal(
        fArr[i],
        tArr[i],
        `${name}: look-ahead diff in ${key}[${i}] at cut ${len} (full=${fArr[i]}, trunc=${tArr[i]})`
      );
    }
  }
  if (fullSig.stop || truncSig.stop) {
    assert.ok(fullSig.stop && truncSig.stop, `${name}: mismatch presence of stop at cut ${len}`);
    for (let i = 0; i < len; i++) {
      assert.ok(
        sameVal(fullSig.stop[i], truncSig.stop[i]),
        `${name}: look-ahead diff in stop[${i}] at cut ${len} (full=${fullSig.stop[i]}, trunc=${truncSig.stop[i]})`
      );
    }
  }
}

test('1. Look-ahead: every strategy matches full vs truncated data at 50 cut points', () => {
  const slowLen = Math.min(niftyFull.n, 260);
  const niftySlow = sliceSeries(niftyFull, slowLen);
  const strategies = TD.bt.STRATEGIES.filter((st) => !st.custom);
  assert.ok(strategies.length >= 6, 'Expected at least 6 built-in strategies');

  for (const st of strategies) {
    const isSlow = st.id === 'pattern_breakout' || st.id === 'signal_engine' || st.id === 'sr_breakout';
    const baseSeries = isSlow ? niftySlow : niftyFull;
    const minCut = st.id === 'signal_engine' ? 140 : st.id === 'pattern_breakout' ? 90 : 80;
    const cuts = makeCutPoints(baseSeries.n, minCut, 50);

    const paramVariants = st.id === 'pattern_breakout'
      ? [
          { ...TD.bt.defaults(st), confirm: 1 },
          { ...TD.bt.defaults(st), confirm: 0 },
        ]
      : [TD.bt.defaults(st)];

    for (const params of paramVariants) {
      const fullSig = st.gen(baseSeries, params);
      assert.ok(fullSig.exitLong && fullSig.exitShort, `${st.id}: must return exitLong & exitShort separately`);
      assert.equal(fullSig.exit, undefined, `${st.id}: must not return combined exit`);
      for (const cut of cuts) {
        const truncSig = st.gen(sliceSeries(baseSeries, cut), params);
        compareSignals(st.id, fullSig, truncSig, cut);
      }
    }
  }
});

test('2. Supertrend takes long trades on NIFTY50; no strategy stays stuck open for whole sample', () => {
  const stStrat = TD.bt.byId('supertrend');
  const stDel = TD.bt.run(niftyFull, stStrat, TD.bt.defaults(stStrat), { product: 'delivery', capital: 1_000_000 });
  const longs = stDel.trades.filter((t) => t.dir > 0);
  const shorts = stDel.trades.filter((t) => t.dir < 0);
  assert.ok(longs.length > 0, `Supertrend must take long trades on NIFTY50, got ${longs.length}`);
  assert.equal(shorts.length, 0, 'Delivery mode must disallow shorts');

  // Verify no strategy (excluding buyhold) enters once near the start and stays open the entire sample
  for (const st of TD.bt.STRATEGIES) {
    if (st.custom || st.id === 'buyhold' || st.id === 'signal_engine') continue;
    const res = TD.bt.run(niftyFull, st, TD.bt.defaults(st), { product: 'delivery', capital: 1_000_000 });
    const stuckWholeSample = res.trades.length === 1 && res.trades[0].open && res.trades[0].bars > niftyFull.n * 0.8;
    assert.equal(stuckWholeSample, false, `${st.id} stayed open for nearly the entire sample (missing exit)`);
  }
});

test('3. walkForward drawdown sorts ascending, ignores <5 trades, and does not treat 0 as -9', () => {
  const stStrat = TD.bt.byId('supertrend');
  const origGrid = TD.bt.grid;
  const origRun = TD.bt.run;
  try {
    TD.bt.grid = () => [
      { a: 1, b: null, params: { p: 1 }, cagr: 10, sharpe: 1.5, dd: 0.5, trades: 3, win: 50, pf: 2 },
      { a: 2, b: null, params: { p: 2 }, cagr: 8, sharpe: 1.0, dd: 4.5, trades: 12, win: 50, pf: 1.5 },
      { a: 3, b: null, params: { p: 3 }, cagr: 15, sharpe: 1.3, dd: 14.0, trades: 12, win: 50, pf: 1.9 },
    ];
    TD.bt.run = (_s, _st, p) => ({ totalReturn: 1, cagr: 1, maxDD: 1, nTrades: 5, winRate: 50, equity: [1_000_000, 1_010_000], picked: p.p });
    const wfDd = TD.bt.walkForward(niftyFull, stStrat, {}, 'p', [1, 2, 3], null, null, { folds: 2, oosFrac: 0.15, objective: 'dd' });
    assert.ok(wfDd.folds.length > 0 && wfDd.folds.every((f) => f.best.p === 2), 'dd objective must pick smallest dd with >=5 trades');

    TD.bt.grid = () => [
      { a: 1, b: null, params: { p: 1 }, cagr: 0, sharpe: 0, dd: 2, trades: 8, win: 50, pf: 1 },
      { a: 2, b: null, params: { p: 2 }, cagr: -5, sharpe: -0.5, dd: 9, trades: 8, win: 40, pf: 0.8 },
    ];
    const wfZero = TD.bt.walkForward(niftyFull, stStrat, {}, 'p', [1, 2], null, null, { folds: 2, oosFrac: 0.15, objective: 'sharpe' });
    assert.ok(wfZero.folds.length > 0 && wfZero.folds.every((f) => f.best.p === 1), 'sharpe=0 must beat -0.5 (not coerced to -9)');
  } finally {
    TD.bt.grid = origGrid;
    TD.bt.run = origRun;
  }
});

test('7. MCX naming: applying an MCX_GOLD quote leaves global GOLD unchanged', () => {
  TD.data.clearLiveQuotes();
  const goldBefore = TD.data.series('GOLD', '1D');
  assert.ok(goldBefore && goldBefore.n > 0, 'Global GOLD series must exist');
  const goldCloseBefore = goldBefore.c[goldBefore.n - 1];

  const applied = TD.data.applyLiveQuotes(
    { MCX_GOLD: { ltp: 95000, prev: 94500, chg: 500, pct: 0.53, t: Date.now() } },
    'groww',
    new Date().toISOString()
  );
  assert.equal(applied, 1);
  assert.equal(TD.data.liveQuotes.MCX_GOLD.c, 95000);
  assert.equal(TD.data.liveQuotes.GOLD, undefined, 'Global GOLD liveQuotes must remain untouched');

  const goldAfter = TD.data.series('GOLD', '1D');
  assert.equal(goldAfter.c[goldAfter.n - 1], goldCloseBefore, 'Global GOLD close must remain unchanged');
  TD.data.clearLiveQuotes();
});

test('Prompt 6/8 helpers: floorPivots BC/TC, costSensitivity 0x/1x/2x, corporate action check', () => {
  const piv = TD.ind.floorPivots(120, 100, 115);
  assert.equal(piv.p, (120 + 100 + 115) / 3);
  assert.equal(piv.bc, 110);
  assert.ok(Math.abs(piv.tc - (2 * piv.p - piv.bc)) < 1e-9);

  const stStrat = TD.bt.byId('supertrend');
  const sens = TD.bt.costSensitivity(niftyFull, stStrat, TD.bt.defaults(stStrat), { product: 'delivery', capital: 1_000_000 });
  assert.equal(sens.length, 3);
  assert.equal(sens[0].charges, 0, '0x cost sensitivity must produce zero charges');
  assert.ok(sens[1].charges > 0, '1x cost sensitivity must charge real statutory fees');
  assert.ok(sens[2].charges > sens[1].charges, '2x cost sensitivity must exceed 1x charges');

  const jumpSeries = sliceSeries(niftyFull, 10);
  const cCopy = Float64Array.from(jumpSeries.c);
  cCopy[5] = cCopy[4] * 1.5; // +50% single-day jump
  const flags = TD.bt.checkCorporateActions({ ...jumpSeries, c: cCopy });
  assert.ok(flags.length >= 1 && flags[0].i === 5, 'Should flag >35% single-day move');
});
