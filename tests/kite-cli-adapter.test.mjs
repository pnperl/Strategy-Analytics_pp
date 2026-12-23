import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchKiteCliCandles,
  parseKiteCandlesJson,
  probeKiteCli,
  resolveKiteInstrument,
  resolveKiteToken,
} from '../server/kiteCliAdapter.ts';

test('Kite CLI adapter maps allowlisted Indian instruments and rejects global/unknown tickers', () => {
  assert.equal(resolveKiteInstrument('NIFTY'), 'NSE:NIFTY 50');
  assert.equal(resolveKiteInstrument('^NSEI'), 'NSE:NIFTY 50');
  assert.equal(resolveKiteInstrument('^NSEBANK'), 'NSE:NIFTY BANK');
  assert.equal(resolveKiteInstrument('SENSEX'), 'BSE:SENSEX');
  assert.equal(resolveKiteInstrument('^INDIAVIX'), 'NSE:INDIA VIX');
  assert.equal(resolveKiteInstrument('AAPL'), null);
  assert.equal(resolveKiteInstrument('^GSPC'), null);
  assert.equal(resolveKiteToken('NIFTY'), '256265');
  assert.equal(resolveKiteToken('^NSEBANK'), '260105');
  assert.equal(resolveKiteToken('FINNIFTY'), '257801');
  assert.equal(resolveKiteToken('SENSEX'), '265');
  assert.equal(resolveKiteToken('^INDIAVIX'), '264969');
  assert.equal(resolveKiteToken('AAPL'), null);
});

test('Kite CLI candle parser normalizes array and object JSON formats', () => {
  const fromArrays = parseKiteCandlesJson({
    candles: [
      ['2026-12-22T09:30:00+05:30', 24100, 24150, 24080, 24120, 12345],
      ['2026-12-22T09:15:00+05:30', 24050, 24110, 24040, 24100, 9999],
    ],
  });
  assert.equal(fromArrays.length, 2);
  assert.equal(fromArrays[0].c, 24100);
  assert.equal(fromArrays[1].c, 24120);

  const fromObjects = parseKiteCandlesJson({
    data: {
      candles: [{ date: '2026-12-22', open: 100, high: 110, low: 95, close: 105, volume: 500 }],
    },
  });
  assert.equal(fromObjects.length, 1);
  assert.equal(fromObjects[0].c, 105);
});

test('Kite CLI probe cleanly falls back when binary is absent or disabled', async () => {
  const prev = process.env.KITE_CLI_ENABLED;
  try {
    process.env.KITE_CLI_ENABLED = '0';
    const disabled = await probeKiteCli(true);
    assert.equal(disabled.active, false);
    assert.equal(await fetchKiteCliCandles('NIFTY', 15), null);

    delete process.env.KITE_CLI_ENABLED;
    const status = await probeKiteCli(true);
    assert.equal(typeof status.available, 'boolean');
    if (!status.active) {
      assert.equal(await fetchKiteCliCandles('NIFTY', 15), null);
    }
  } finally {
    if (prev === undefined) delete process.env.KITE_CLI_ENABLED;
    else process.env.KITE_CLI_ENABLED = prev;
  }
});
