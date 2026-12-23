// #36: a checked task that names a file which already existed passes the
// missing-work check whether or not the file was changed. The build compares
// the files checked tasks name with what changed since the implement stage
// started, and hands untouched ones to the validator as advisory.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { untouchedFileNotes } from '../plugin/hooks/floors/implementation-lint.mjs';
import { untouchedFileFindings } from '../lib/build.js';

const PLAN = (box) => `---\nfeature: limits\n---\n\n## Plan\n\n- [${box}] **T2** **P0** Raise the limit in \`src/limits.ts\`\n`;

test('a newly checked task whose existing file was not touched is reported', () => {
  const notes = untouchedFileNotes('gspec/features/limits/tasks.md', PLAN(' '), PLAN('x'), ['src/limits.ts'], new Set());
  assert.equal(notes.length, 1);
  assert.match(notes[0], /T2 is checked, but src\/limits\.ts, which it names and which already existed, has not changed/);
});

test('a touched file, a new file, or a task checked before the build is not reported', () => {
  const rel = 'gspec/features/limits/tasks.md';
  assert.deepEqual(untouchedFileNotes(rel, PLAN(' '), PLAN('x'), ['src/limits.ts'], new Set(['src/limits.ts'])), [], 'touched');
  assert.deepEqual(untouchedFileNotes(rel, PLAN(' '), PLAN('x'), [], new Set()), [], 'new file: the missing-work check owns it');
  assert.deepEqual(untouchedFileNotes(rel, PLAN('x'), PLAN('x'), ['src/limits.ts'], new Set()), [], 'checked before the build started');
  assert.deepEqual(untouchedFileNotes(rel, null, PLAN('x'), ['src/limits.ts'], new Set(['src/limits.ts'])), [], 'plan new since the base');
});

test('a short name resolves by trailing path, and an ambiguous one is left alone', () => {
  const rel = 'gspec/features/limits/tasks.md';
  const one = untouchedFileNotes(rel, '', PLAN('x'), ['apps/api/src/limits.ts'], new Set());
  assert.match(one[0], /apps\/api\/src\/limits\.ts/);
  assert.deepEqual(untouchedFileNotes(rel, '', PLAN('x'), ['apps/api/src/limits.ts', 'apps/web/src/limits.ts'], new Set()), []);
});

test('untouchedFileFindings reads git: committed and uncommitted changes count as touched', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gspec-untouched-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' }).toString().trim();
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 'T');
  await mkdir(join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, 'gspec', 'features', 'limits'), { recursive: true });
  await writeFile(join(dir, 'src', 'limits.ts'), 'export const LIMIT = 10;\n');
  await writeFile(join(dir, 'gspec', 'features', 'limits', 'prd.md'), '# Limits\n');
  await writeFile(join(dir, 'gspec', 'features', 'limits', 'tasks.md'), PLAN(' '));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');

  // The implementer checks the box without touching the file.
  await writeFile(join(dir, 'gspec', 'features', 'limits', 'tasks.md'), PLAN('x'));
  const found = await untouchedFileFindings(dir, base);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.match(found[0], /src\/limits\.ts/);

  // An uncommitted change to the file clears it.
  await writeFile(join(dir, 'src', 'limits.ts'), 'export const LIMIT = 20;\n');
  assert.deepEqual(await untouchedFileFindings(dir, base), []);

  // No base (not a repo, or a dry run): nothing, rather than a guess.
  assert.deepEqual(await untouchedFileFindings(dir, null), []);
});
