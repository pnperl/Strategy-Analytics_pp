import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadTdEngine } from './engine-helpers.mjs';
import {
  FNO_SYMBOLS,
  FNO_SYMBOL_MAP,
  getEffectiveLotSize,
  setRuntimeMarketRules,
} from '../src/lib/fnoCore.ts';
import {
  fetchAndApplyMarketRules,
  getMarketRulesState,
  clearMarketRulesFromRuntime,
} from '../src/lib/marketRulesClient.ts';
import { runConfigAudit } from '../server/configAudit.ts';
import {
  FileStorageAdapter,
  TEMP_STORAGE_WARNING,
  getStorageStatus,
  setStorageAdapterForTest,
} from '../server/storage.ts';
import {
  initBracketSafetyStorage,
  simulateRestartForTest,
  syncTrackedPositions,
} from '../server/bracketSafetyNet.ts';

test('1. Calendar JSON has official RBI MPC & 2027-2028 FOMC dates, no 2027-12-08, unverified 2027 holidays', () => {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'config/calendar-events.json'), 'utf8'));
  const events = raw.events;

  const rbiExpected = ['2026-04-08', '2026-06-05', '2026-08-05', '2026-10-07', '2026-12-04', '2027-02-05'];
  for (const endDate of rbiExpected) {
    const ev = events.find((e) => e.region === 'INDIA' && (e.endDate === endDate || e.date === endDate));
    assert.ok(ev, `Missing RBI MPC decision date ${endDate}`);
    assert.equal(ev.source, 'official');
    assert.equal(ev.lastVerified, '2026-12-22');
    assert.ok(ev.url && ev.url.includes('rbi.org.in'));
  }

  const fomcExpected = ['2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-11-17', '2028-01-26'];
  for (const endDate of fomcExpected) {
    const ev = events.find((e) => e.region === 'US' && e.endDate === endDate);
    assert.ok(ev, `Missing FOMC decision date ${endDate}`);
    assert.equal(ev.source, 'official');
    assert.equal(ev.lastVerified, '2026-12-22');
    assert.ok(ev.url && ev.url.includes('federalreserve.gov'));
  }

  const oct27 = events.find((e) => e.region === 'US' && e.date === '2027-10-27');
  assert.ok(oct27, 'Missing 2027-10-27 FOMC strategy meeting');
  assert.equal(oct27.title, 'FOMC strategy meeting, no rate decision');
  assert.equal(oct27.source, 'official');

  assert.equal(
    events.find((e) => e.date === '2027-12-08' || e.endDate === '2027-12-08'),
    undefined,
    '2027-12-08 entry must be removed'
  );

  const holidays2027 = raw.exchangeHolidays.filter((h) => String(h.date).startsWith('2027-'));
  assert.ok(holidays2027.length >= 1, 'Expected 2027 holiday entries');
  for (const h of holidays2027) {
    assert.equal(h.source, 'unverified', `2027 holiday ${h.date} must remain unverified`);
  }
});

test('2 & 3. Rules endpoint blocked: no built-in lot sizes, no patternStats 0.0005 fallback, error state active', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('down', { status: 503 });
  try {
    clearMarketRulesFromRuntime('Initial reset');
    const res = await fetchAndApplyMarketRules();
    assert.equal(res, null);

    const st = getMarketRulesState();
    assert.equal(st.status, 'error');
    assert.equal(st.loaded, false);

    // Every F&O symbol must have null lotSize — no built-in numbers!
    for (const spec of FNO_SYMBOLS) {
      assert.equal(spec.lotSize, null, `${spec.id} must not expose built-in lotSize`);
    }
    assert.equal(getEffectiveLotSize('NIFTY', '2026-12-22'), null);
    assert.equal(getEffectiveLotSize('SENSEX', '2026-12-30'), null);
    assert.equal(getEffectiveLotSize('SENSEX', '2027-01-01'), null);

    // td-core.js B.patternStats must not use 0.0005 when TD_MARKET_RULES is missing
    const { TD } = loadTdEngine({ withData: true });
    const rows = await TD.bt.patternStats(['NIFTY50'], { bars: 120 });
    assert.equal(rows.length, 0);
    assert.ok(rows.rulesError && rows.rulesError.includes('Market rules not loaded'));

    // Verify FnoHub/PaperTrader check blocks rules-unloaded state
    assert.equal(FNO_SYMBOL_MAP.MCX_SILVERM.lotSize, null);
  } finally {
    globalThis.fetch = origFetch;
    setRuntimeMarketRules(null);
  }
});

test('4. Config audit flags lastVerified >90d and passed effectiveFrom with no newer row', () => {
  const futureReport = runConfigAudit('2027-06-01');
  assert.ok(futureReport.warnings.some((w) => w.type === 'stale_verified' && w.file === 'config/market-rules.json'));
  assert.ok(futureReport.warnings.some((w) => w.type === 'stale_verified' && w.file === 'config/calendar-events.json'));
  assert.ok(futureReport.warnings.some((w) => w.type === 'effective_no_newer' && w.file === 'config/market-rules.json'));
});

test('5. Storage adapter defaults to temporary file warning; simulated restart restores saved bracket and flags missing one', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-storage-test-'));
  try {
    setStorageAdapterForTest(new FileStorageAdapter(tmpDir));
    const status = getStorageStatus();
    assert.equal(status.mode, 'file');
    assert.equal(status.isTemporary, true);
    assert.equal(status.warning, TEMP_STORAGE_WARNING);

    await initBracketSafetyStorage();
    // Save pos-1 with a real bracket
    const firstSync = await syncTrackedPositions('userA', [
      {
        id: 'pos-1',
        symbol: 'NIFTY',
        side: 'BUY',
        qty: 65,
        entryPrice: 120,
        sl: 100,
        target: 155,
        openedAt: new Date().toISOString(),
      },
    ]);
    assert.equal(firstSync.trackedCount, 1);

    // Simulate full process restart: clears in-memory state and reloads from FileStorageAdapter
    await simulateRestartForTest();

    // Sync pos-1 (with empty bracket to prove restore) and pos-2 (never had a saved bracket)
    const afterRestart = await syncTrackedPositions('userA', [
      {
        id: 'pos-1',
        symbol: 'NIFTY',
        side: 'BUY',
        qty: 65,
        entryPrice: 120,
        sl: null,
        target: null,
        openedAt: new Date().toISOString(),
      },
      {
        id: 'pos-2',
        symbol: 'BANKNIFTY',
        side: 'BUY',
        qty: 30,
        entryPrice: 250,
        sl: null,
        target: null,
        openedAt: new Date().toISOString(),
      },
    ]);

    assert.ok(afterRestart.reconciliation, 'First sync after restart must return reconciliation report');
    assert.equal(afterRestart.reconciliation.restoredCount, 1);
    assert.equal(afterRestart.reconciliation.restored[0].positionId, 'pos-1');
    assert.equal(afterRestart.reconciliation.restored[0].sl, 100);
    assert.equal(afterRestart.reconciliation.restored[0].target, 155);
    assert.deepEqual(afterRestart.missingBracketIds, ['pos-2']);
  } finally {
    setStorageAdapterForTest(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
