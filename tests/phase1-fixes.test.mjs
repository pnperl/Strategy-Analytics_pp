import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_SLIPPAGE_PCT_PER_SIDE,
  backupLocalPaperState,
  computeSlippageFillPrice,
  isLeaseExpired,
  mergeById,
  runWithSingleSchedulerLock,
} from '../src/lib/paperSyncHelpers.ts';
import { computeChainMetrics } from '../server/algoEngine.ts';
import { DatabaseStorageAdapter } from '../server/storage.ts';
import { getOptionChain } from '../server/alternateFeeds.ts';

function makeChain(pcr, netPeMinusCeOiChg) {
  const totalCeOi = 100000;
  const totalPeOi = Math.round(totalCeOi * pcr);
  return {
    symbol: 'NIFTY',
    displayName: 'NIFTY 50',
    exchange: 'NSE',
    marketGroup: 'INDEX',
    spot: 24000,
    spotPrevClose: 23950,
    dayChg: 50,
    dayChgPct: 0.21,
    lotSize: 65,
    expiry: '2026-12-29',
    expiryLabel: '29 Dec',
    expiryDates: ['2026-12-29'],
    dteDays: 6,
    atm: 24000,
    pcr,
    totalCeOi,
    totalPeOi,
    netPeMinusCeOiChg,
    maxPainStrike: 24000,
    callWallStrike: 24500,
    putWallStrike: 23500,
    maxCeOi: totalCeOi,
    maxPeOi: totalPeOi,
    rows: [],
    synthetic: false,
    sourceLabel: 'Test',
    updatedAt: new Date().toISOString(),
  };
}

test('Phase 1.2 & 1.6: package.json uses Node-22 compatible firebase and includes pg', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  assert.ok(pkg.dependencies.pg, 'pg must be listed in dependencies');
  const fbMajor = Number(String(pkg.dependencies.firebase || '').replace(/^[^\d]*/, '').split('.')[0]);
  assert.ok(fbMajor <= 12, `firebase major must be <= 12 for Node 22 compatibility (got ${pkg.dependencies.firebase})`);
  const appPkg = JSON.parse(fs.readFileSync(path.resolve('node_modules/@firebase/app/package.json'), 'utf8'));
  assert.match(String(appPkg.engines?.node || ''), />=20\.0\.0|>=18\.0\.0/);
});

test('Phase 1.3: mergeById preserves local history and unions local + remote; backup writes once before merge', () => {
  const local = [
    { id: 't1', closedAt: '2026-12-20T10:00:00Z', pnl: 100 },
    { id: 't2', closedAt: '2026-12-21T10:00:00Z', pnl: -50 },
    { id: 't_local_only_old', closedAt: '2026-01-05T10:00:00Z', pnl: 300 },
  ];
  const remote = [
    { id: 't2', closedAt: '2026-12-21T10:00:00Z', pnl: -50, fromCloud: true },
    { id: 't3', closedAt: '2026-12-22T10:00:00Z', pnl: 250 },
  ];
  const { merged, localOnly, remoteOnly } = mergeById(local, remote, {
    sortBy: (a, b) => b.closedAt.localeCompare(a.closedAt),
  });
  assert.equal(merged.length, 4);
  assert.deepEqual(localOnly.map((x) => x.id), ['t1', 't_local_only_old']);
  assert.deepEqual(remoteOnly.map((x) => x.id), ['t3']);
  assert.equal(merged[0].id, 't3');
  assert.equal(merged[3].id, 't_local_only_old');

  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };
  const first = backupLocalPaperState(mockStorage, { trades: local }, { uid: 'u123' });
  assert.equal(first.backedUp, true);
  const second = backupLocalPaperState(mockStorage, { trades: [] }, { uid: 'u123' });
  assert.equal(second.backedUp, false);
  const saved = JSON.parse(store.get(first.backupKey));
  assert.equal(saved.state.trades.length, 3);

  const cloudSyncSrc = fs.readFileSync(path.resolve('src/lib/paperCloudSync.ts'), 'utf8');
  assert.equal(cloudSyncSrc.includes('.slice(0, 100)'), false, 'seedCloudFromLocal must not slice to 100');
  assert.equal(cloudSyncSrc.includes('limit(100)'), false, 'positions subscription must not cap at 100');
  assert.equal(cloudSyncSrc.includes('limit(200)'), false, 'trades subscription must not cap at 200');
});

test('Phase 1.4: single scheduler lock blocks concurrent tab and unexpired device lease, allows expired takeover', async () => {
  let tabBusy = false;
  const mockLocks = {
    async request(_name, _opts, cb) {
      if (tabBusy) return cb(null);
      tabBusy = true;
      try {
        return await cb({ held: true });
      } finally {
        tabBusy = false;
      }
    },
  };

  let lease = { holder: null, expiresAtMs: 0 };
  const acquireLease = async (token, ttlMs) => {
    const now = Date.now();
    if (lease.holder && lease.holder !== token && !isLeaseExpired(lease.expiresAtMs, now)) {
      return { acquired: false, holder: lease.holder, expiresAt: lease.expiresAtMs };
    }
    lease = { holder: token, expiresAtMs: now + ttlMs };
    return { acquired: true, holder: token, expiresAt: lease.expiresAtMs };
  };
  const releaseLease = async (token) => {
    if (lease.holder === token) lease = { holder: token, expiresAtMs: 0 };
  };

  let runs = 0;
  let releaseGate;
  const gate = new Promise((r) => { releaseGate = r; });

  const firstRun = runWithSingleSchedulerLock(
    { scope: 'acct1', ownerToken: 'tabA', locks: mockLocks, acquireLease, releaseLease },
    async () => {
      runs++;
      await gate;
      return 'done';
    }
  );
  // Concurrent second tab is blocked by navigator.locks
  const secondTab = await runWithSingleSchedulerLock(
    { scope: 'acct1', ownerToken: 'tabB', locks: mockLocks, acquireLease, releaseLease },
    async () => {
      runs++;
      return 'should-not-run';
    }
  );
  assert.equal(secondTab.ran, false);
  assert.equal(secondTab.skippedReason, 'tab_lock_held');

  releaseGate();
  const firstRes = await firstRun;
  assert.equal(firstRes.ran, true);
  assert.equal(runs, 1);

  // Another device with unexpired lease blocks this device
  lease = { holder: 'phoneDevice', expiresAtMs: Date.now() + 60_000 };
  const blockedByDevice = await runWithSingleSchedulerLock(
    { scope: 'acct1', ownerToken: 'desktopDevice', locks: mockLocks, acquireLease, releaseLease },
    async () => {
      runs++;
      return 'blocked';
    }
  );
  assert.equal(blockedByDevice.ran, false);
  assert.equal(blockedByDevice.skippedReason, 'device_lease_held');

  // Expired lease allows takeover
  lease = { holder: 'phoneDevice', expiresAtMs: Date.now() - 1000 };
  const takeover = await runWithSingleSchedulerLock(
    { scope: 'acct1', ownerToken: 'desktopDevice', locks: mockLocks, acquireLease, releaseLease },
    async () => {
      runs++;
      return 'taken-over';
    }
  );
  assert.equal(takeover.ran, true);
  assert.equal(takeover.result, 'taken-over');
  assert.equal(runs, 2);

  // Unavailable lease (e.g., Firestore permission-denied) falls back to local tab lock instead of freezing algo
  const unavailableFallback = await runWithSingleSchedulerLock(
    {
      scope: 'acct1',
      ownerToken: 'desktopDevice',
      locks: mockLocks,
      acquireLease: async () => ({
        acquired: false,
        holder: null,
        expiresAt: null,
        unavailable: true,
        error: 'permission-denied: Missing or insufficient permissions.',
      }),
      releaseLease,
    },
    async () => {
      runs++;
      return 'tab-lock-fallback';
    }
  );
  assert.equal(unavailableFallback.ran, true);
  assert.equal(unavailableFallback.leaseUnavailable, true);
  assert.match(String(unavailableFallback.leaseError || ''), /permission-denied/);
  assert.equal(unavailableFallback.result, 'tab-lock-fallback');
  assert.equal(runs, 3);

  // Thrown acquireLease also falls back cleanly to local tab lock
  const thrownFallback = await runWithSingleSchedulerLock(
    {
      scope: 'acct1',
      ownerToken: 'desktopDevice',
      locks: mockLocks,
      acquireLease: async () => {
        throw new Error('network offline');
      },
      releaseLease,
    },
    async () => {
      runs++;
      return 'thrown-fallback';
    }
  );
  assert.equal(thrownFallback.ran, true);
  assert.equal(thrownFallback.leaseUnavailable, true);
  assert.match(String(thrownFallback.leaseError || ''), /network offline/);
  assert.equal(thrownFallback.result, 'thrown-fallback');
  assert.equal(runs, 4);
});

test('Phase 1.5: slippage defaults to 0.5% per side on entry & exit and syntheticBidAsk legs are labeled estimated', async () => {
  assert.equal(DEFAULT_SLIPPAGE_PCT_PER_SIDE, 0.5);
  const buyEntry = computeSlippageFillPrice(100, 'BUY');
  assert.equal(buyEntry.fillPrice, 100.5);
  assert.equal(buyEntry.slippageAmt, 0.5);
  const sellExit = computeSlippageFillPrice(100, 'SELL');
  assert.equal(sellExit.fillPrice, 99.5);
  assert.equal(sellExit.slippageAmt, 0.5);
  const zeroSlip = computeSlippageFillPrice(100, 'BUY', 0);
  assert.equal(zeroSlip.fillPrice, 100);

  const sampleChain = await getOptionChain('NIFTY', { mode: 'sample', count: 3 });
  assert.ok(sampleChain.rows.length > 0);
  assert.equal(sampleChain.rows[0].ce.bidAskEstimated, true);
  assert.equal(sampleChain.rows[0].pe.bidAskEstimated, true);
});

test('Phase 1.6: DatabaseStorageAdapter records warning when DB connection/read/write fails', async () => {
  const adapter = new DatabaseStorageAdapter('postgres://invalid:invalid@127.0.0.1:1/nonexistent');
  await assert.rejects(() => adapter.get('test_key'));
  assert.ok(adapter.warning && /Database (connect|read) failed/i.test(adapter.warning));
  await assert.rejects(() => adapter.set('test_key', { ok: true }));
  assert.ok(adapter.lastError && /Database (connect|write) failed/i.test(adapter.lastError));
});

test('Phase 1.7: chain bias matches exact PCR + net PE-CE OI change rules', () => {
  assert.equal(computeChainMetrics(makeChain(1.12, -1000)).bias, 'BULL');
  assert.equal(computeChainMetrics(makeChain(1.02, 1)).bias, 'BULL');
  assert.equal(computeChainMetrics(makeChain(1.02, 0)).bias, 'NEUTRAL');
  assert.equal(computeChainMetrics(makeChain(1.01, 50000)).bias, 'NEUTRAL');
  assert.equal(computeChainMetrics(makeChain(0.85, 50000)).bias, 'BEAR');
  assert.equal(computeChainMetrics(makeChain(0.96, -1)).bias, 'BEAR');
  assert.equal(computeChainMetrics(makeChain(0.96, 0)).bias, 'NEUTRAL');
  assert.equal(computeChainMetrics(makeChain(0.97, -50000)).bias, 'NEUTRAL');
  assert.equal(computeChainMetrics(makeChain(1.0, 0)).bias, 'NEUTRAL');
});

test('Phase 1.8 & 1.9: MCX proxy candles labeled, .tradedesk-state ignored, no hardcoded IP, no public markdown, temp APP_STORAGE_DIR', () => {
  const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
  assert.match(gitignore, /^\.tradedesk-state\/?$/m);

  // Tests run under temp APP_STORAGE_DIR via scripts/run-tests.mjs
  const storageDir = process.env.APP_STORAGE_DIR || '';
  assert.ok(storageDir && storageDir.startsWith(os.tmpdir()), `APP_STORAGE_DIR must be in os.tmpdir() (got ${storageDir})`);

  // No hardcoded IP in src/ or server/
  const scanDirs = ['src', 'server'];
  for (const dir of scanDirs) {
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
          const txt = fs.readFileSync(full, 'utf8');
          assert.equal(txt.includes('140.245.0.246'), false, `Hardcoded IP found in ${full}`);
        }
      }
    };
    walk(path.resolve(dir));
  }

  // No .md files in public/assets/aistudio
  const pubDir = path.resolve('public/assets/aistudio');
  if (fs.existsSync(pubDir)) {
    const mdFiles = fs.readdirSync(pubDir).filter((f) => f.endsWith('.md'));
    assert.deepEqual(mdFiles, [], 'Prompt markdown files must not remain in public/assets/aistudio');
  }

  // MCX proxy candle labels present in server & UI
  const feedsSrc = fs.readFileSync(path.resolve('server/alternateFeeds.ts'), 'utf8');
  assert.match(feedsSrc, /Proxy Candles/i);
  const algoSrc = fs.readFileSync(path.resolve('server/algoEngine.ts'), 'utf8');
  assert.match(algoSrc, /isProxyCandles/);
  const chartSrc = fs.readFileSync(path.resolve('src/components/fno/MultiTfChartPanel.tsx'), 'utf8');
  assert.match(chartSrc, /proxy candles/i);
  const paperSrc = fs.readFileSync(path.resolve('src/components/PaperTraderView.tsx'), 'utf8');
  assert.match(paperSrc, /proxy candles/i);
});
