import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tradedesk-test-state-'));
const testFiles = fs
  .readdirSync(path.resolve('tests'))
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => path.join('tests', f));

try {
  const result = spawnSync('tsx', ['--test', ...testFiles], {
    stdio: 'inherit',
    env: {
      ...process.env,
      APP_STORAGE_DIR: tmpDir,
    },
    shell: process.platform === 'win32',
  });
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
