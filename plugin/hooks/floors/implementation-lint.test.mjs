// Unit tests for the implementation lint — the checks that catch what a green
// verify.sh cannot, because the implementer wrote both the code and the tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filesNamedByCheckedTasks, deletedFilesNamedByCheckedTasks, missingWorkViolations,
  planFileActionViolations, stubViolations, checkboxConsistency,
} from './implementation-lint.mjs';

const TASKS = `---
feature: auth
---

## Plan

- [x] **T1** scaffold the route at \`src/pages/login.astro\`
  - covers: "User can sign in with email and password"
- [ ] **T2** wire the session cookie in \`src/lib/session.ts\`
  - covers: "User can sign in with email and password"
- [x] **T3** add the logout handler in \`src/pages/logout.ts\`
  - covers: "User can sign out"
`;

test('only CHECKED tasks contribute the files we expect to exist', () => {
  assert.deepEqual(filesNamedByCheckedTasks(TASKS), [
    { id: 'T1', path: 'src/pages/login.astro' },
    { id: 'T3', path: 'src/pages/logout.ts' },
  ]);
});

test('a backticked npm package is not mistaken for a repo file', () => {
  // This ended a 12-hour, $136 dogfood run at its final gate. The plan said
  // "...re-implementing Rule: ScalingFactor with `fraction.js`", and the lint
  // reported `fraction.js` as a checked task's missing file. It is a dependency,
  // so no file could ever appear there: the implementer cannot satisfy the
  // finding, the self-heal round reports it again, and the stage dies as "not
  // converging" — with no way forward from inside the tool.
  const tasks = '- [x] **T5** build `web/src/lib/scaling.ts` with `fraction.js` and `chart.js`\n';
  assert.deepEqual(filesNamedByCheckedTasks(tasks), [{ id: 'T5', path: 'web/src/lib/scaling.ts' }]);
  assert.deepEqual(missingWorkViolations('tasks.md', tasks, new Set(['web/src/lib/scaling.ts'])), []);
});

test('the package-name escape is narrow — it never covers a real path', () => {
  // Only a BARE `.js` token is ambiguous. A `.js` file named with its path is
  // still checked, and so are the root-level files plans genuinely name, because
  // no ecosystem publishes packages called `verify.sh` or `package.json`.
  const named = (text) => filesNamedByCheckedTasks(text).map((f) => f.path);
  assert.deepEqual(named('- [x] **T1** the config at `eslint.config.js`'), [], 'bare .js is left alone');
  assert.deepEqual(named('- [x] **T1** the config at `web/eslint.config.js`'), ['web/eslint.config.js']);
  assert.deepEqual(named('- [x] **T1** generate `verify.sh`'), ['verify.sh']);
  assert.deepEqual(named('- [x] **T1** the manifest `package.json`'), ['package.json']);
  assert.deepEqual(named('- [x] **T1** the entry `src/main.ts`'), ['src/main.ts']);
});

test('a checked task whose file was never written is caught', () => {
  const present = new Set(['src/pages/login.astro']);
  const v = missingWorkViolations('a/tasks.md', TASKS, present);
  assert.equal(v.length, 1);
  assert.match(v[0], /T3 is checked but src\/pages\/logout\.ts does not exist/);

  assert.deepEqual(
    missingWorkViolations('a/tasks.md', TASKS, new Set(['src/pages/login.astro', 'src/pages/logout.ts'])), []);
});

test('stub markers in finished work are flagged', () => {
  assert.deepEqual(stubViolations('src/a.ts', 'export const f = () => 1;\n'), []);
  assert.match(stubViolations('src/a.ts', '// TODO: wire this up\n', 'T1')[0], /unfinished-work marker \(claimed complete by T1\)/);
  assert.match(stubViolations('src/a.ts', 'def f(): raise NotImplementedError\n')[0], /unfinished-work marker/);
  assert.match(stubViolations('src/a.ts', 'throw new Error("stub")\n')[0], /unfinished-work marker/);
  // A UI string that merely contains the word is not an annotation.
  assert.deepEqual(stubViolations('src/a.ts', 'const label = "Your todo list";\n'), []);
});

test('a capability cannot be checked while a covering task is open', () => {
  const prd = `# Auth

- [x] **P0**: User can sign in with email and password
- [x] **P1**: User can sign out
`;
  const v = checkboxConsistency('a/prd.md', prd, TASKS);
  assert.equal(v.length, 1, v.join('\n'));
  assert.match(v[0], /"User can sign in with email and password" is checked but T2 still is not/);
});

test('an unchecked capability, or one with no plan coverage, is not this check\'s business', () => {
  const prd = '- [ ] **P0**: User can sign in with email and password\n- [x] **P2**: Something nothing covers\n';
  assert.deepEqual(checkboxConsistency('a/prd.md', prd, TASKS), []);
});

test('every covering task checked means the capability may be checked', () => {
  const done = TASKS.replace('- [ ] **T2**', '- [x] **T2**');
  const prd = '- [x] **P0**: User can sign in with email and password\n';
  assert.deepEqual(checkboxConsistency('a/prd.md', prd, done), []);
});

test('the metadata bullet is optional — a bullet-only pattern verified nothing', () => {
  // Found by dogfooding: a real plan indented `covers:` without a bullet, so a
  // bullet-only pattern matched NONE of 88 tasks and passed every capability
  // vacuously. A check that matches nothing reports clean, which is the worst
  // outcome available.
  const plain = `## Plan

- [x] **T1** build it in \`src/a.ts\`
  covers: "User can do the thing"
- [ ] **T2** finish it
  covers: "User can do the thing"
`;
  assert.deepEqual(filesNamedByCheckedTasks(plain), [{ id: 'T1', path: 'src/a.ts' }]);

  const prd = '- [x] **P0**: User can do the thing\n';
  const v = checkboxConsistency('a/prd.md', prd, plain);
  assert.equal(v.length, 1, 'the open covering task must still be caught');
  assert.match(v[0], /T2 still is not/);
});

test('a backticked API reference is not a file path', () => {
  // The first real run of this gate produced six findings, three of which were
  // JavaScript methods: a `word.word` pattern matches `AbortSignal.timeout`,
  // `jwt.encode`, `res.json`. This gate BLOCKS, so it sent the implementer off
  // to create files for methods. Only a real source extension counts.
  const tasks = '- [x] **T1** wire `jwt.encode` and `AbortSignal.timeout` in `packages/core/src/jwt.ts`\n';
  assert.deepEqual(filesNamedByCheckedTasks(tasks), [{ id: 'T1', path: 'packages/core/src/jwt.ts' }]);
});

test('the extension list covers the frameworks we actually target', () => {
  // An early cut of that list omitted .astro and called an existing route
  // missing — the failure mode of narrowing is worse than the one it fixes.
  for (const ext of ['astro', 'vue', 'svelte', 'py', 'go', 'prisma', 'sql', 'yml']) {
    const tasks = `- [x] **T1** add \`src/thing.${ext}\`\n`;
    assert.deepEqual(filesNamedByCheckedTasks(tasks), [{ id: 'T1', path: `src/thing.${ext}` }], ext);
  }
});

test('a path named relative to its module resolves against the real one', () => {
  // Tasks name paths the way people do — `(library)/layout.tsx` for what lives
  // at `apps/web/src/app/(library)/layout.tsx`. Exact-match called two such
  // files missing on a real build and would have sent the implementer to
  // re-create them. The match is on a SEGMENT boundary, so a suffix that only
  // happens to share trailing characters does not count.
  const tasks = '- [x] **T1** add `(library)/layout.tsx`\n';
  assert.deepEqual(missingWorkViolations('a/t.md', tasks, new Set(['apps/web/src/app/(library)/layout.tsx'])), []);

  const near = missingWorkViolations('a/t.md', tasks, new Set(['apps/web/src/app/my(library)/layout.tsx']));
  assert.equal(near.length, 1, 'a mid-segment match is not a resolution');

  assert.match(missingWorkViolations('a/t.md', tasks, new Set())[0], /does not exist/);
});

test('a checked task that deletes or removes a file is not flagged as missing work', () => {
  const tasks = `## Plan
- [x] **T1** **P0** Delete \`src/old-export.ts\`
- [x] **T2** **P0** Remove \`src/legacy-a.ts\` and \`src/legacy-b.ts\`
`;
  assert.deepEqual(filesNamedByCheckedTasks(tasks), []);
  assert.deepEqual(missingWorkViolations('gspec/features/x/tasks.md', tasks, new Set()), []);
});

test('rename/move tasks skip the old path and still require the new path', () => {
  const tasks = `## Plan
- [x] **T1** Rename \`src/old.ts\` to \`src/new.ts\`
- [x] **T2** Move \`src/a.ts\` -> \`src/b.ts\`
`;
  assert.deepEqual(filesNamedByCheckedTasks(tasks), [
    { id: 'T1', path: 'src/new.ts' },
    { id: 'T2', path: 'src/b.ts' },
  ]);
  assert.deepEqual(
    missingWorkViolations('tasks.md', tasks, new Set(['src/new.ts', 'src/b.ts'])),
    [],
  );
  const missing = missingWorkViolations('tasks.md', tasks, new Set(['src/new.ts']));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /T2 is checked but src\/b\.ts does not exist/);
});

test('delete followed by an edit clause still requires the edited file, and editing inside a file is not a deletion', () => {
  const tasks = `## Plan
- [x] **T1** Delete \`src/old.ts\` and update \`src/index.ts\`
- [x] **T2** Remove unused helper from \`src/utils.ts\`
- [x] **T3** Delete dead code in \`src/routes.ts\`
`;
  assert.deepEqual(filesNamedByCheckedTasks(tasks), [
    { id: 'T1', path: 'src/index.ts' },
    { id: 'T2', path: 'src/utils.ts' },
    { id: 'T3', path: 'src/routes.ts' },
  ]);
  const v = missingWorkViolations('tasks.md', tasks, new Set(['src/index.ts']));
  assert.equal(v.length, 2);
  assert.match(v[0], /src\/utils\.ts does not exist/);
  assert.match(v[1], /src\/routes\.ts does not exist/);
});

test('explicit files: actions require created/changed files to exist and deleted files to be gone', () => {
  const tasks = `## Plan
- [x] **T1** **P0** Replace legacy export
  - files: create src/a.ts, change src/b.ts, delete src/c.ts
`;
  assert.deepEqual(filesNamedByCheckedTasks(tasks), [
    { id: 'T1', path: 'src/a.ts' },
    { id: 'T1', path: 'src/b.ts' },
  ]);
  assert.deepEqual(deletedFilesNamedByCheckedTasks(tasks), [
    { id: 'T1', path: 'src/c.ts' },
  ]);
  assert.deepEqual(
    missingWorkViolations('tasks.md', tasks, new Set(['src/a.ts', 'src/b.ts'])),
    [],
  );
  // Still-present deleted file is flagged.
  const stillThere = missingWorkViolations('tasks.md', tasks, new Set(['src/a.ts', 'src/b.ts', 'src/c.ts']));
  assert.equal(stillThere.length, 1);
  assert.match(stillThere[0], /T1 is checked and deletes src\/c\.ts, but src\/c\.ts still exists/);
  // Missing created/changed file is still flagged.
  const missingCreated = missingWorkViolations('tasks.md', tasks, new Set(['src/b.ts']));
  assert.equal(missingCreated.length, 1);
  assert.match(missingCreated[0], /T1 is checked but src\/a\.ts does not exist/);
});

test('a file created by an earlier checked task and deleted by a later checked task is not flagged missing', () => {
  const tasks = `## Plan
- [x] **T1** Create \`src/temp.ts\`
- [x] **T2** Delete \`src/temp.ts\`
`;
  assert.deepEqual(missingWorkViolations('tasks.md', tasks, new Set()), []);
});

test('planFileActionViolations catches change/delete of files that do not exist and are not created earlier', () => {
  const tasks = `## Plan
- [ ] **T1** Scaffold module
  files: create src/new.ts
- [ ] **T2** Wire and clean up
  - files: change src/new.ts, change src/existing.ts, delete src/missing.ts
`;
  const v = planFileActionViolations('tasks.md', tasks, new Set(['src/existing.ts']));
  assert.equal(v.length, 1);
  assert.match(v[0], /T2 plans to delete src\/missing\.ts, which does not exist and is not created by an earlier task/);

  assert.deepEqual(
    planFileActionViolations('tasks.md', tasks, new Set(['src/existing.ts', 'src/missing.ts'])),
    [],
  );

  // Plans without explicit files: lines produce no findings (backward compatible).
  assert.deepEqual(planFileActionViolations('tasks.md', TASKS, new Set()), []);
});

test('a later task that mentions a deleted file in prose does not demand it back', () => {
  const tasks = `## Plan
- [x] **T1** Delete the legacy module
  - files: delete \`src/legacy.ts\`
- [x] **T2** Remove imports of \`src/legacy.ts\` from \`src/index.ts\`
`;
  // legacy.ts is gone, index.ts is there: nothing is missing.
  assert.deepEqual(missingWorkViolations('tasks.md', tasks, new Set(['src/index.ts'])), []);
  // index.ts missing is still caught.
  const v = missingWorkViolations('tasks.md', tasks, new Set());
  assert.equal(v.length, 1);
  assert.match(v[0], /T2 is checked but src\/index\.ts does not exist/);
});

test('an explicit files: change after a delete still requires the file', () => {
  const tasks = `## Plan
- [x] **T1** Drop the old module
  - files: delete \`src/a.ts\`
- [x] **T2** Bring it back with the new shape
  - files: create \`src/a.ts\`
`;
  assert.match(missingWorkViolations('tasks.md', tasks, new Set())[0], /T2 is checked but src\/a\.ts does not exist/);
  assert.deepEqual(missingWorkViolations('tasks.md', tasks, new Set(['src/a.ts'])), []);
});

test('deletions are judged against stillPresent, not the fuzzy present set', () => {
  const tasks = `## Plan
- [x] **T1** Scaffold
  - files: create \`src/tmp/index.ts\`
- [x] **T2** Clean up
  - files: delete \`src/tmp/index.ts\`
`;
  // The caller's present set resolved src/tmp/index.ts by basename to some
  // other index.ts; the exact/suffix set says it is gone.
  assert.deepEqual(missingWorkViolations('tasks.md', tasks, new Set(['src/tmp/index.ts']), new Set()), []);
  assert.match(
    missingWorkViolations('tasks.md', tasks, new Set(), new Set(['src/tmp/index.ts']))[0],
    /T2 is checked and deletes src\/tmp\/index\.ts, but src\/tmp\/index\.ts still exists/,
  );
});

test('files: accepts the same emphasis as the other task fields', () => {
  for (const line of [
    '  - **files:** delete `src/old.ts`',
    '  - files: delete `src/old.ts`',
    '  * _files_: delete src/old.ts',
    '  files: delete src/old.ts',
  ]) {
    const tasks = `## Plan\n- [x] **T1** Clean up\n${line}\n`;
    assert.deepEqual(deletedFilesNamedByCheckedTasks(tasks), [{ id: 'T1', path: 'src/old.ts' }], line);
  }
});

test('a files: line under a later heading belongs to no task', () => {
  const tasks = `## Plan
- [x] **T1** Touch \`src/a.ts\`

## Notes
files: delete src/a.ts
`;
  assert.deepEqual(deletedFilesNamedByCheckedTasks(tasks), []);
  assert.deepEqual(filesNamedByCheckedTasks(tasks), [{ id: 'T1', path: 'src/a.ts' }]);
});

test('a delete verb past a clause break or another token does not turn off the existence check', () => {
  const tasks = `## Plan
- [x] **T1** Remove dead code; tidy \`src/api.ts\`
- [x] **T2** Rename \`userId\` to \`accountId\` across \`src/user.ts\`
- [x] **T3** Delete the now unused legacy shim \`src/shim.ts\`
`;
  assert.deepEqual(filesNamedByCheckedTasks(tasks), [
    { id: 'T1', path: 'src/api.ts' },
    { id: 'T2', path: 'src/user.ts' },
  ]);
});
