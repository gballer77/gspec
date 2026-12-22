// gspec-skill-write-guard: an agent must not write a gspec-installed skill, and
// — since every committed memory is composed into one on the next install — must
// not write the committed memory store either. Writing there would commit a
// memory without review, which is the same defect by a slower route.
//
// Project-owned (non-gspec) skills under .claude/skills/ are NOT gspec artifacts
// and must remain editable.
//
// Fails OPEN by contract: a buggy guard must never break an unrelated write.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers.mjs';

const HOOKS = join(REPO_ROOT, 'plugin', 'hooks', 'claude');

// Run a hook with a PreToolUse event on stdin. Exit 2 = blocked, 0 = allowed.
function runHook(file, event) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(HOOKS, file)]);
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
    child.stdin.end(JSON.stringify(event));
  });
}

const write = (file_path, content) => ({ tool_name: 'Write', tool_input: { file_path, content } });

const MEMORY = '## Always require a root README\nOtherwise a reader guesses which folder to open.\n';

// --- skill / memory-store write guard ---

const GUARD = 'gspec-skill-write-guard.mjs';

test('an installed gspec skill is blocked', async () => {
  for (const p of [
    '/p/.claude/skills/gspec-practices/SKILL.md',
    '.claude/skills/gspec-architect/SKILL.md',
    '/p/.claude/skills/gspec-qa/references/checklist.md',
    'C:\\proj\\.claude\\skills\\gspec-engineer\\SKILL.md',
  ]) {
    const r = await runHook(GUARD, write(p, 'anything'));
    assert.equal(r.code, 2, `${p} must be blocked`);
    assert.match(r.stderr, /gspec-generated skill/);
  }
});

// Project-owned skills share .claude/skills/ with gspec's installed skills, but
// gspec never installs or overwrites them. Blocking them stalls project tasks.
test('a project-owned (non-gspec) skill under .claude/skills/ is allowed', async () => {
  for (const p of [
    '/p/.claude/skills/run-local/SKILL.md',
    '/p/.claude/skills/run-local/scripts/start.mjs',
    '.claude/skills/domain-audit/SKILL.md',
    '/p/.claude/skills/my-gspec-helper/SKILL.md',
    'C:\\proj\\.claude\\skills\\deploy\\scripts\\push.mjs',
  ]) {
    const r = await runHook(GUARD, write(p, 'anything'));
    assert.equal(r.code, 0, `${p} must be allowed, got: ${r.stderr}`);
  }
});

// The gap this closes: .gspec/memory/<skill>.md is composed into the skill on
// every install, so an agent writing it commits a memory with nobody reviewing it.
test('the committed memory store is blocked, and names the reviewed path', async () => {
  for (const p of ['/p/.gspec/memory/gspec-practices.md', '/home/u/.gspec/memory/gspec-architect.md']) {
    const r = await runHook(GUARD, write(p, MEMORY));
    assert.equal(r.code, 2, `${p} must be blocked`);
    assert.match(r.stderr, /COMMITTED memory store/);
    assert.match(r.stderr, /\/gspec-teach/, 'a block that does not say what to do instead just stalls the agent');
    assert.doesNotMatch(r.stderr, /pending|gspec-memorize/, 'never points at the retired recording path');
  }
});

// Bug reports live in memory/gspec/ and are never composed into anything, so
// they are not the committed store and must not be caught by its pattern.
test('a gspec bug report is not treated as the committed store', async () => {
  const r = await runHook(GUARD, write('/home/u/.gspec/memory/gspec/lint-false-positive.md', 'report body'));
  assert.equal(r.code, 0, r.stderr);
});

test('an ordinary source write passes', async () => {
  const r = await runHook(GUARD, write('/p/src/index.js', 'export const x = 1;'));
  assert.equal(r.code, 0, r.stderr);
});

test('the write guard fails open on malformed input', async () => {
  const r = await runHook(GUARD, 'not-an-event');
  assert.equal(r.code, 0);
});
