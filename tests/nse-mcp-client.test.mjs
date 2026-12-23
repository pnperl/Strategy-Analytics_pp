import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchNseMcpCorporateActions,
  fetchNseMcpDailyBars,
  parseMcpRpcResponse,
  parseNseIndexHistoryPayload,
  resolveNseMcpIndexName,
} from '../server/nseMcpClient.ts';

test('NSE MCP maps allowlisted NSE indices and rejects BSE/unknown symbols', () => {
  assert.equal(resolveNseMcpIndexName('NIFTY'), 'Nifty 50');
  assert.equal(resolveNseMcpIndexName('^NSEI'), 'Nifty 50');
  assert.equal(resolveNseMcpIndexName('^NSEBANK'), 'Nifty Bank');
  assert.equal(resolveNseMcpIndexName('NIFTY_FIN_SERVICE.NS'), 'Nifty Fin Service');
  assert.equal(resolveNseMcpIndexName('^INDIAVIX'), 'India VIX');
  assert.equal(resolveNseMcpIndexName('^BSESN'), null);
  assert.equal(resolveNseMcpIndexName('AAPL'), null);
});

test('NSE MCP parser handles plain JSON and Streamable HTTP SSE envelopes', () => {
  const plain = parseMcpRpcResponse('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}');
  assert.equal(plain?.result?.ok, true);

  const sse = parseMcpRpcResponse(
    'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"value":42}}\n\n'
  );
  assert.equal(sse?.result?.value, 42);

  assert.equal(parseMcpRpcResponse('not-json'), null);
});

test('NSE MCP index history normalizer deduplicates, sorts, and keeps next_end_date', () => {
  const parsed = parseNseIndexHistoryPayload({
    next_end_date: '2025-12-22',
    data: [
      { date: '2026-12-22', open: 25400, high: 25500, low: 25300, close: 25465.2 },
      { date: '2026-12-21', open: 25300, high: 25450, low: 25280, close: 25400.5 },
      { date: 'bad-date', close: 100 },
      { date: '2026-12-22', open: 25400, high: 25510, low: 25300, close: 25470.0 },
    ],
  });
  assert.equal(parsed.nextEndDate, '2025-12-22');
  assert.equal(parsed.bars.length, 2);
  assert.equal(parsed.bars[0].date, '2026-12-21');
  assert.equal(parsed.bars[1].close, 25470);
});

test('NSE MCP cleanly falls back (returns null/error) for 10y range, SENSEX, and invalid symbols', async () => {
  assert.equal(await fetchNseMcpDailyBars('^NSEI', '10y'), null);
  assert.equal(await fetchNseMcpDailyBars('^BSESN', '5y'), null);
  const bad = await fetchNseMcpCorporateActions('../bad');
  assert.equal(bad.ok, false);
});
