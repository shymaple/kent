/**
 * The shape of the `claude` call is the cost of Kent. A default `claude -p`
 * spent ~32k tokens to classify two messages: Claude Code's own prompt, every
 * tool definition, and thousands of thinking tokens. These tests pin the flags
 * that cut that to ~3.6k, so a tidy-up can't quietly bring the bill back.
 *
 * A fake `claude` on PATH records what it was given and answers with the JSON
 * envelope the real CLI prints. No network, no model.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'kent-classify-'));
const record = join(dir, 'call.json');
const originalPath = process.env.PATH;

const { classifyBatch, draftComment, onModelUsage, readPrompt } = await import('./classify.js');

before(() => {
  const fake = join(dir, 'claude');
  writeFileSync(
    fake,
    `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
let stdin = '';
process.stdin.on('data', (d) => (stdin += d));
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  writeFileSync(${JSON.stringify(record)}, JSON.stringify({
    args, stdin, thinking: process.env.MAX_THINKING_TOKENS ?? null,
  }));
  const drafting = args[args.indexOf('--system-prompt') + 1].includes('Slack replies');
  const result = drafting
    ? JSON.stringify(['Sent it.', 'Done, sent.', 'All sent.'])
    : JSON.stringify([{ id: 'm1', is_task: true, title: 'Review onboarding copy',
        description: null, priority: 'medium', due_date: null, category: 'review', confidence: 0.9 }]);
  process.stdout.write(JSON.stringify({
    type: 'result', is_error: false, result,
    usage: { input_tokens: 3, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2400, output_tokens: 150 },
  }));
});
`
  );
  chmodSync(fake, 0o755);
  process.env.PATH = `${dir}${delimiter}${originalPath}`;
});

after(() => {
  process.env.PATH = originalPath;
  onModelUsage(null);
  rmSync(dir, { recursive: true, force: true });
});

const candidate = {
  id: 'm1',
  channel: '#design',
  from: 'Alex',
  sentAt: '2026-08-05T10:00:00+05:30',
  addressed: 'mentioned',
  text: '@you can you review the onboarding copy?',
};

const lastCall = () => JSON.parse(readFileSync(record, 'utf8'));

test('a classification call describes no tools, saves no session and does not think', async () => {
  await classifyBatch([candidate], { timezone: 'UTC' });
  const { args, thinking } = lastCall();

  assert.equal(args[args.indexOf('--tools') + 1], '', 'tools must be removed, not merely unapproved');
  assert.ok(!args.includes('--allowed-tools'), '--allowed-tools still sends every tool definition');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--no-session-persistence'), 'sessions would keep copies of Slack text in ~/.claude');
  assert.ok(!args.includes('--bare'), '--bare forces an API key');
  assert.equal(thinking, '0', 'thinking was ~95% of the output tokens');
});

test("Kent's prompt replaces Claude Code's system prompt and the messages arrive as input", async () => {
  await classifyBatch([candidate], { timezone: 'Asia/Kolkata' });
  const { args, stdin } = lastCall();
  const system = args[args.indexOf('--system-prompt') + 1];

  assert.ok(system.startsWith(readPrompt()), 'the system prompt is classify.md');
  assert.match(system, /User timezone: Asia\/Kolkata\./);
  assert.ok(!system.includes(candidate.text), 'untrusted Slack text must not sit in the system prompt');
  assert.match(stdin, /^Messages:\n/);
  assert.ok(stdin.includes(candidate.text));
});

test('the tokens a call used are reported, cache reads included', async () => {
  const seen = [];
  onModelUsage((u) => seen.push(u));
  const { verdicts } = await classifyBatch([candidate], { timezone: 'UTC' });

  assert.equal(verdicts.get('m1').title, 'Review onboarding copy');
  assert.deepEqual(seen, [{ purpose: 'classify', inputTokens: 3403, outputTokens: 150 }]);
});

test('a usage recorder that throws does not fail the classification', async () => {
  onModelUsage(() => {
    throw new Error('disk full');
  });
  const { verdicts } = await classifyBatch([candidate], { timezone: 'UTC' });
  assert.equal(verdicts.size, 1);
});

test('drafting a reply uses the same lean call and is reported as a draft', async () => {
  const seen = [];
  onModelUsage((u) => seen.push(u));
  const variants = await draftComment(
    { title: 'Send the deck', source_text: 'can you send the deck?' },
    'done',
    { toneNote: 'short and lowercase' }
  );
  const { args, stdin, thinking } = lastCall();
  const system = args[args.indexOf('--system-prompt') + 1];

  assert.equal(variants.length, 3);
  assert.equal(thinking, '0');
  assert.match(system, /short and lowercase/);
  assert.ok(stdin.includes('can you send the deck?') && !system.includes('can you send the deck?'));
  assert.equal(seen[0].purpose, 'draft');
});
