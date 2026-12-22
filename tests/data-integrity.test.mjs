import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTdEngine } from './engine-helpers.mjs';

const { TD } = loadTdEngine({ withData: true });

function pearson(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return num / Math.sqrt(dx * dy);
}

test('5a. Every equity series last date is within 3 days of meta.asof', () => {
  const res = TD.data.validateDates();
  assert.equal(res.ok, true, `Date validation failed: ${JSON.stringify(res.failures.slice(0, 5))}`);
  assert.ok(res.checked >= 500, `Expected >=500 checked symbols, got ${res.checked}`);
  assert.equal(res.failures.length, 0);
});

test('5b. Top 10 NIFTY stocks have matched-date daily return correlation > 0.4 with NIFTY50', () => {
  const nifty = TD.data.series('NIFTY50', '1D');
  assert.ok(nifty && nifty.n > 200);
  const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
  const niftyMap = new Map();
  for (let i = 1; i < nifty.n; i++) {
    if (nifty.c[i - 1] > 0) niftyMap.set(isoDay(nifty.t[i]), nifty.c[i] / nifty.c[i - 1] - 1);
  }

  const top10 = ['RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'INFY', 'ITC', 'LT', 'SBIN', 'BHARTIARTL', 'KOTAKBANK'];
  for (const sym of top10) {
    const s = TD.data.series(sym, '1D');
    assert.ok(s && s.n > 200, `Missing series for ${sym}`);
    const xs = [];
    const ys = [];
    for (let i = 1; i < s.n; i++) {
      const nr = niftyMap.get(isoDay(s.t[i]));
      if (nr !== undefined && s.c[i - 1] > 0 && s.c[i] > 0) {
        xs.push(nr);
        ys.push(s.c[i] / s.c[i - 1] - 1);
      }
    }
    assert.ok(xs.length > 200, `${sym}: insufficient overlapping dates (${xs.length})`);
    const r = pearson(xs, ys);
    assert.ok(r > 0.4, `${sym}: expected correlation > 0.4 with NIFTY50, got ${r.toFixed(4)}`);
  }
});
