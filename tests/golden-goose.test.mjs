import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeBb21Median,
  computeHedgeStrike,
  getMonthlyHedgeExpiry,
  getQuarterlyLeapsExpiry,
  goldenGooseTradesToCsv,
  normalizeVaultRows,
  runGoldenGooseBacktest,
} from '../src/lib/goldenGooseEngine.ts';
import { loadGoldenGooseConfig, saveGoldenGooseConfig } from '../server/goldenGooseConfig.ts';

test('Golden Goose: quarterly LEAPS expiry skips current expiry month (Mar/Jun/Sep/Dec)', () => {
  assert.equal(getQuarterlyLeapsExpiry('2026-01-10').slice(0, 7), '2026-03');
  assert.equal(getQuarterlyLeapsExpiry('2026-02-20').slice(0, 7), '2026-03');
  assert.equal(getQuarterlyLeapsExpiry('2026-03-01').slice(0, 7), '2026-06');
  assert.equal(getQuarterlyLeapsExpiry('2026-04-15').slice(0, 7), '2026-06');
  assert.equal(getQuarterlyLeapsExpiry('2026-06-05').slice(0, 7), '2026-09');
  assert.equal(getQuarterlyLeapsExpiry('2026-09-12').slice(0, 7), '2026-12');
  assert.equal(getQuarterlyLeapsExpiry('2026-12-02').slice(0, 7), '2027-03');
});

test('Golden Goose: ~2% OTM hedge strike rounds to nearest 500 and stays strictly OTM', () => {
  assert.equal(computeHedgeStrike(24000, 'PE', 2), 23500);
  assert.equal(computeHedgeStrike(24000, 'CE', 2), 24500);
  assert.equal(computeHedgeStrike(20000, 'PE', 0.5), 19500);
  assert.equal(computeHedgeStrike(20000, 'CE', 0.5), 20500);
  assert.equal(getMonthlyHedgeExpiry('2026-04-17', 18).slice(0, 7), '2026-04');
  assert.equal(getMonthlyHedgeExpiry('2026-04-18', 18).slice(0, 7), '2026-05');
});

test('Golden Goose: BB21 median, 18th monthly roll, flip deduplication, blackout gate, and CSV source labeling', () => {
  // Build synthetic daily spot series (Jan -> Mar 2026) with an uptrend then a sharp flip
  const bars = [];
  const start = new Date(Date.UTC(2026, 0, 1));
  for (let i = 0; i < 85; i++) {
    const dt = new Date(start.getTime() + i * 86_400_000);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const date = dt.toISOString().slice(0, 10);
    const close = i < 55 ? 23000 + i * 25 : 24400 - (i - 54) * 140;
    bars.push({ date, open: close, high: close + 50, low: close - 50, close, vix: 14 });
  }

  const bb = computeBb21Median(bars.map((b) => b.close), 21);
  assert.equal(bb[19], null);
  assert.ok(typeof bb[20] === 'number');

  // Run with explicitly labeled simulated_bs fallback
  const res = runGoldenGooseBacktest(bars, {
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
  });

  assert.ok(res.trades.length >= 2, 'expected at least one regime flip');
  assert.equal(res.trades[0].lotSize, 65);
  assert.equal(res.trades[0].qty, 65);
  assert.equal(res.trades[0].shortStrike % 500, 0);
  assert.equal(res.trades[0].hedgeStrike % 500, 0);
  assert.equal(res.trades[0].dataSource, 'Simulated (Black-Scholes)');
  assert.ok(res.kpis.totalRollovers >= 1, 'expected at least one 18th-of-month rollover');
  assert.ok(res.kpis.totalCostsRs > 0, 'expected brokerage/STT/slippage costs deducted');

  const csv = goldenGooseTradesToCsv(res.trades);
  assert.match(csv, /data_source/);
  assert.match(csv, /Simulated \(Black-Scholes\)/);

  // Verify blackout gate blocks entry on the first active BB21 date
  const firstSignalDate = bars[20].date;
  const resBlocked = runGoldenGooseBacktest(bars, {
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
    useBlackoutDates: true,
    blackoutDates: [firstSignalDate],
    dataMode: 'simulated_bs',
  });
  assert.ok(resBlocked.kpis.blockedEntries >= 1, 'expected blackout date to block entry');
});

test('Golden Goose: vault normalizer parses UDiFF, legacy Bhavcopy, and vault sync schemas', () => {
  const rows = [
    { TradDt: '2026-01-15', TckrSymb: 'NIFTY', XpryDt: '2026-03-26', StrkPric: 23500, OptnTp: 'PE', ClsPric: 280 },
    { TIMESTAMP: '15-JAN-2026', SYMBOL: 'NIFTY', EXPIRY_DT: '29-JAN-2026', STRIKE_PR: 23000, OPTION_TYP: 'PE', CLOSE: 42 },
    { date: '2026-01-16', symbol: 'BANKNIFTY', expiry: '2026-03-26', strike: 50000, option_type: 'CE', close: 310 },
  ];
  const out = normalizeVaultRows(rows, 'NIFTY');
  assert.equal(out.bars.length, 2);
  assert.deepEqual(out.detectedSymbols, ['BANKNIFTY', 'NIFTY']);
  assert.equal(out.bars[1].expiry, '2026-01-29');
});

test('Golden Goose: config file persists Drive Parquet ref and rejects invalid fileId', () => {
  const cfgPath = path.resolve(process.cwd(), 'config', 'golden-goose.json');
  const backup = fs.readFileSync(cfgPath, 'utf-8');
  try {
    const bad = saveGoldenGooseConfig({ driveParquet: { fileId: '../bad/id', fileName: 'x.parquet' } });
    assert.equal(bad.ok, false);

    const good = saveGoldenGooseConfig({
      driveParquet: {
        fileId: '1AbCdEf_123456',
        fileName: 'nifty_vault.parquet',
        drivePath: 'My Drive/Vault/nifty_vault.parquet',
        mimeType: 'application/octet-stream',
        sizeBytes: 1024,
      },
    });
    assert.equal(good.ok, true);
    const reloaded = loadGoldenGooseConfig();
    assert.equal(reloaded.driveParquet?.drivePath, 'My Drive/Vault/nifty_vault.parquet');
  } finally {
    fs.writeFileSync(cfgPath, backup, 'utf-8');
  }
});
