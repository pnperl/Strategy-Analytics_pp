import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateDailyEodRows, normalizeVaultRows } from '../src/lib/goldenGooseEngine.ts';
import { HF_OPTIONS_SOURCES, verifyOptionSources } from '../src/lib/hfOptionsSources.ts';

function makeSummary(id, bars) {
  return {
    id,
    label: id,
    repoId: id,
    license: 'other',
    granularity: '1d',
    independenceGroup:
      id === 'pavan2pk_daily' || id === 'rissin_daily'
        ? 'nse_bhavcopy_mirror'
        : id === 'trademarkk_1m'
          ? 'independent_trademarkk'
          : 'independent_optiondatashop',
    ok: true,
    filesLoaded: ['test.parquet'],
    rawRows: bars.length,
    dailyBars: bars.length,
    dateRange: bars.length ? [bars[0].date, bars[bars.length - 1].date] : null,
    hasOi: bars.some((b) => (b.oi ?? 0) > 0),
    elapsedMs: 10,
  };
}

test('HF_OPTIONS_SOURCES registers all 4 public repos with honest metadata', () => {
  assert.equal(HF_OPTIONS_SOURCES.length, 4);
  const repos = HF_OPTIONS_SOURCES.map((s) => s.repoId);
  assert.deepEqual(repos, [
    'Pavan2pk/nse-options-intraday',
    'rissin/nse-options-intraday',
    'thetrademarkk/india-index-options-1m',
    'Optiondatashop/nifty-options-1min-historical-data',
  ]);
  for (const s of HF_OPTIONS_SOURCES) {
    assert.equal(s.isCommunityThirdParty, true);
    assert.ok(s.license.length > 0);
    assert.ok(s.caveat.length > 0);
  }
  const pavan = HF_OPTIONS_SOURCES.find((s) => s.id === 'pavan2pk_daily');
  const rissin = HF_OPTIONS_SOURCES.find((s) => s.id === 'rissin_daily');
  const tm = HF_OPTIONS_SOURCES.find((s) => s.id === 'trademarkk_1m');
  const ods = HF_OPTIONS_SOURCES.find((s) => s.id === 'optiondatashop_1m');
  assert.equal(pavan.independenceGroup, rissin.independenceGroup);
  assert.notEqual(pavan.independenceGroup, tm.independenceGroup);
  assert.notEqual(pavan.independenceGroup, ods.independenceGroup);
});

test('normalizeVaultRows parses all 4 real Hugging Face schemas including bigint and DD-MMM-YYYY', () => {
  const rows = [
    // Pavan2pk / rissin
    {
      date: '2026-01-01T00:00:00.000Z',
      underlying: 'NIFTY',
      expiry: '2026-01-20',
      strike: 26950,
      option_type: 'CE',
      close: 135.45,
      volume: 0n,
      oi: 12500n,
      settle_price: 55.15,
    },
    // thetrademarkk
    {
      timestamp: '2026-06-24T09:59:00.000Z',
      trading_day: '2026-06-24',
      symbol: 'NIFTY',
      expiry: '2026-08-04',
      strike: 22700,
      option_type: 'PE',
      close: 68.45,
      volume: 260n,
      open_interest: 0n,
    },
    // Optiondatashop
    {
      datetime: '2026-09-15T09:59:00.000Z',
      stock_code: 'NIFTY',
      expiry_date: '15-SEP-2026',
      strike_price: 21650,
      right: 'Put',
      close: 0.35,
      open_interest: 1755n,
      volume: 22750n,
    },
  ];

  const { bars } = normalizeVaultRows(rows, 'NIFTY');
  assert.equal(bars.length, 3);
  assert.deepEqual(bars[0], {
    date: '2026-01-01',
    symbol: 'NIFTY',
    expiry: '2026-01-20',
    strike: 26950,
    optionType: 'CE',
    close: 135.45,
    settle: 55.15,
    oi: 12500,
  });
  assert.equal(bars[1].date, '2026-06-24');
  assert.equal(bars[1].expiry, '2026-08-04');
  assert.equal(bars[1].optionType, 'PE');
  assert.equal(bars[2].date, '2026-09-15');
  assert.equal(bars[2].expiry, '2026-09-15');
  assert.equal(bars[2].strike, 21650);
  assert.equal(bars[2].optionType, 'PE');
  assert.equal(bars[2].oi, 1755);
});

test('aggregateDailyEodRows picks the latest timestamp bar for intraday 1m rows', () => {
  const rows = [
    {
      timestamp: '2026-06-24T04:00:00.000Z',
      trading_day: '2026-06-24',
      symbol: 'NIFTY',
      expiry: '2026-08-04',
      strike: 24000,
      option_type: 'CE',
      close: 112.0,
      open_interest: 100n,
    },
    {
      timestamp: '2026-06-24T09:59:00.000Z',
      trading_day: '2026-06-24',
      symbol: 'NIFTY',
      expiry: '2026-08-04',
      strike: 24000,
      option_type: 'CE',
      close: 125.75,
      open_interest: 550n,
    },
    {
      timestamp: '2026-06-24T06:30:00.000Z',
      trading_day: '2026-06-24',
      symbol: 'NIFTY',
      expiry: '2026-08-04',
      strike: 24000,
      option_type: 'CE',
      close: 118.2,
      open_interest: 320n,
    },
  ];
  const { bars, rawBarCount } = aggregateDailyEodRows(rows, 'NIFTY');
  assert.equal(rawBarCount, 3);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].close, 125.75);
  assert.equal(bars[0].oi, 550);
});

test('verifyOptionSources distinguishes mirror_match_only from verified_independent', () => {
  const makeBars = (offset = 0) =>
    Array.from({ length: 12 }, (_, i) => ({
      date: '2026-07-01',
      symbol: 'NIFTY',
      expiry: '2026-08-04',
      strike: 24000 + i * 100,
      optionType: i % 2 === 0 ? 'CE' : 'PE',
      close: Number((100 + i * 10 + offset).toFixed(2)),
      settle: null,
      oi: 1000,
    }));

  const primaryBars = makeBars(0);
  const mirrorBars = makeBars(0);
  const indepCloseBars = makeBars(0.5);
  const indepBadBars = makeBars(25);

  const mirrorOnly = verifyOptionSources(
    { id: 'pavan2pk_daily', bars: primaryBars, summary: makeSummary('pavan2pk_daily', primaryBars) },
    [{ id: 'rissin_daily', bars: mirrorBars, summary: makeSummary('rissin_daily', mirrorBars) }]
  );
  assert.equal(mirrorOnly.overallStatus, 'mirror_match_only');
  assert.equal(mirrorOnly.comparisons[0].independence, 'mirror');
  assert.equal(mirrorOnly.comparisons[0].status, 'mirror_exact');

  const verified = verifyOptionSources(
    { id: 'pavan2pk_daily', bars: primaryBars, summary: makeSummary('pavan2pk_daily', primaryBars) },
    [
      { id: 'rissin_daily', bars: mirrorBars, summary: makeSummary('rissin_daily', mirrorBars) },
      { id: 'trademarkk_1m', bars: indepCloseBars, summary: makeSummary('trademarkk_1m', indepCloseBars) },
    ]
  );
  assert.equal(verified.overallStatus, 'verified_independent');
  assert.equal(verified.comparisons[1].independence, 'independent');
  assert.equal(verified.comparisons[1].status, 'verified_independent');
  assert.equal(verified.comparisons[1].matchPct, 100);

  const diverged = verifyOptionSources(
    { id: 'pavan2pk_daily', bars: primaryBars, summary: makeSummary('pavan2pk_daily', primaryBars) },
    [{ id: 'trademarkk_1m', bars: indepBadBars, summary: makeSummary('trademarkk_1m', indepBadBars) }]
  );
  assert.equal(diverged.overallStatus, 'divergence_detected');
  assert.equal(diverged.comparisons[0].status, 'divergence_detected');
  assert.ok(diverged.comparisons[0].sampleDiffs.length > 0);

  const single = verifyOptionSources(
    { id: 'pavan2pk_daily', bars: primaryBars, summary: makeSummary('pavan2pk_daily', primaryBars) },
    []
  );
  assert.equal(single.overallStatus, 'single_source');

  const insufficient = verifyOptionSources(
    { id: 'pavan2pk_daily', bars: primaryBars, summary: makeSummary('pavan2pk_daily', primaryBars) },
    [{ id: 'optiondatashop_1m', bars: primaryBars.slice(0, 3), summary: makeSummary('optiondatashop_1m', primaryBars.slice(0, 3)) }]
  );
  assert.equal(insufficient.overallStatus, 'insufficient_overlap');
});
