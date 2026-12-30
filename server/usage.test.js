/**
 * Kent runs on the user's own Claude plan, so the Settings screen shows what it
 * has spent this month. Last month's calls must not inflate that number, and a
 * call that reports nonsense must not corrupt it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.MYBOT_DB = join(mkdtempSync(join(tmpdir(), 'kent-usage-')), 'test.db');
process.env.MYBOT_NO_KEYCHAIN = '1';
const { db, recordModelUsage, modelUsageThisMonth } = await import('./db.js');

test('this month counts every call since the 1st and nothing before it', () => {
  db.prepare(
    "INSERT INTO llm_usage (at, purpose, input_tokens, output_tokens) VALUES (datetime('now', 'start of month', '-2 days'), 'classify', 99999, 99999)"
  ).run();

  recordModelUsage({ purpose: 'classify', inputTokens: 3400, outputTokens: 150 });
  recordModelUsage({ purpose: 'draft', inputTokens: 900, outputTokens: 60 });

  assert.deepEqual({ ...modelUsageThisMonth() }, { calls: 2, input_tokens: 4300, output_tokens: 210 });
});

test('missing or negative token counts are stored as zero', () => {
  const before = modelUsageThisMonth();
  recordModelUsage({ purpose: 'tone', inputTokens: undefined, outputTokens: -5 });
  const after = modelUsageThisMonth();

  assert.equal(after.calls, before.calls + 1);
  assert.equal(after.input_tokens, before.input_tokens);
  assert.equal(after.output_tokens, before.output_tokens);
});
