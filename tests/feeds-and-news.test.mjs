import test from 'node:test';
import assert from 'node:assert/strict';
import { getAll14GrowwQuotes, getOptionChain, getCandles } from '../server/alternateFeeds.ts';
import { classifyHeadline } from '../server/newsCalendar.ts';

test('6. With fetch failing, feed functions return ok:false or synthetic:true — never live-looking numbers', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('Simulated total network outage');
  };
  try {
    const quotes = await getAll14GrowwQuotes(true);
    assert.equal(quotes.ok, false, 'getAll14GrowwQuotes must return ok:false when all fetches fail');
    assert.equal(quotes.liveCount, 0);
    assert.equal(Object.keys(quotes.quotes).length, 0);

    await assert.rejects(
      () => getOptionChain('NIFTY', { mode: 'groww', forceFresh: true }),
      /unavailable/i,
      'Live option chain must reject instead of returning fake live numbers'
    );

    const sampleChain = await getOptionChain('NIFTY', { mode: 'sample', forceFresh: true });
    assert.equal(sampleChain.synthetic, true, 'Sample option chain must be flagged synthetic:true');

    const sampleCandles = await getCandles('NIFTY', { mode: 'sample' });
    assert.equal(sampleCandles.synthetic, true, 'Sample candles must be flagged synthetic:true');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('8. News classifier does not false-match report/Federal or profit after loss provisions', () => {
  const r1 = classifyHeadline('Company Q3 report beats estimates', 'india');
  assert.notEqual(r1.category, 'policy', `"report" must not match "repo" (got category=${r1.category})`);

  const r2 = classifyHeadline('Federal Bank posts higher profit after loss provisions', 'india');
  assert.notEqual(r2.category, 'policy', `"Federal Bank" must not match "fed" (got category=${r2.category})`);
  assert.notEqual(r2.sentiment, 'bear', `"profit after loss provisions" must not be tagged bear (got sentiment=${r2.sentiment})`);
  assert.equal(r1.sentimentMethod, 'keyword-based');
  assert.equal(r2.sentimentMethod, 'keyword-based');
});
