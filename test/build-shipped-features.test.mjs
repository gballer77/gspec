// Already-shipped features are the one sideways read a feature architect is
// allowed (#28, #21). The agent prose says so; these pin that the build
// runtime says the same thing, resolves which features count as shipped, and
// hands an implementer the base of a delta written against one.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers.mjs';
import { shippedFeatureArchs } from '../lib/build.js';
import { remainingBriefFor, formatRemainingBrief } from '../lib/scope-brief.js';

const src = await readFile(join(REPO_ROOT, 'lib', 'build.js'), 'utf-8');

test('the runtime prompts no longer forbid reading every other feature', () => {
  assert.doesNotMatch(src, /Do NOT read another feature\\'s arch\.md/);
  assert.match(src, /Do NOT read an in-flight sibling feature\\'s arch\.md/);
  assert.match(src, /SHIPPED FEATURES are settled/);
});

test('the runtime prompts no longer ask for a prose-free uses: stub', () => {
  assert.doesNotMatch(src, /write either a `uses:` stub/);
  assert.match(src, /never a prose-free stub/);
});

test('a feature is shipped when its tasks.md exists with no unchecked task', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gspec-shipped-'));
  try {
    const feat = async (slug, tasks) => {
      await mkdir(join(dir, 'gspec', 'features', slug), { recursive: true });
      await writeFile(join(dir, 'gspec', 'features', slug, 'arch.md'), '# arch\n');
      if (tasks !== null) await writeFile(join(dir, 'gspec', 'features', slug, 'tasks.md'), tasks);
    };
    await feat('auth', '## Plan\n- [x] **T1** a\n- [X] **T2** b\n');
    await feat('billing', '## Plan\n- [x] **T1** a\n- [ ] **T2** b\n');
    await feat('cart', null);
    await feat('search', '## Plan\n* [x] **T1** a\n');
    assert.deepEqual(await shippedFeatureArchs(dir, 'search'), ['gspec/features/auth/arch.md']);
    assert.deepEqual(await shippedFeatureArchs(dir, 'cart'), ['gspec/features/auth/arch.md', 'gspec/features/search/arch.md']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a delta against a shipped feature arrives with its base in the continuation brief', () => {
  const arch = [
    '---', 'feature: checkout', 'module: api', '---', '', '## Logic', '',
    '### Rule: Session Timeout', '- **module:** api', '- **amends:** gspec/features/auth/arch.md', '', '#### Changed', '- 15 minutes, not 30', '',
  ].join('\n');
  const tasks = '## Plan\n- [ ] **T1** Shorten the timeout\n  - arch: #rule-session-timeout\n';
  const base = '## Logic\n\n### Rule: Session Timeout\n- **module:** api\n- **defined-in:** gspec/features/auth/arch.md\n\nSessions expire after 30 minutes idle.\n';
  const b = remainingBriefFor({
    tasksRel: 'gspec/features/checkout/tasks.md', tasksText: tasks,
    archRel: 'gspec/features/checkout/arch.md', archText: arch,
    moduleTexts: { 'gspec/features/auth/arch.md': base },
  });
  assert.ok(b.files.includes('gspec/features/auth/arch.md'));
  assert.match(formatRemainingBrief(b), /--- gspec\/features\/auth\/arch\.md → ### Rule: Session Timeout ---[\s\S]*30 minutes idle/);
});
