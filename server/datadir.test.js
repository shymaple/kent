/**
 * The desktop app is a read-only bundle that each update replaces wholesale.
 * If the database followed the code it would be lost on the first update, so
 * the app sets MYBOT_DATA_DIR and everything Kent writes must land there.
 *
 * Runs db.js in a child process: the data path is fixed at import time, and
 * this test must not touch the database the other tests are using.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

test('with MYBOT_DATA_DIR set, the database is created there', () => {
  const dataDir = join(mkdtempSync(join(tmpdir(), 'kent-datadir-')), 'Application Support', 'Kent');
  const env = { ...process.env, MYBOT_DATA_DIR: dataDir, MYBOT_NO_KEYCHAIN: '1' };
  delete env.MYBOT_DB;

  execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(join(here, 'db.js'))})`], {
    env,
  });

  assert.ok(existsSync(join(dataDir, 'app.db')), 'app.db should be inside MYBOT_DATA_DIR');
});
