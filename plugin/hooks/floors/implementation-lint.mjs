// Floor: implementation mechanics (pure, I/O-free).
//
// The implement gate has two halves and both were producer==checker or
// judgment-only. `verify.sh` proves the code passes ITS AUTHOR'S OWN TESTS — the
// implementer writes both — so the deterministic half cannot see the failures
// that actually burn autonomous builds: a checked task whose file was never
// created, a stub behind a checked box, a capability ticked while its covering
// tasks are not. Those all fell to one broad agentic judgment.
//
// These checks are pure text. Running them BEFORE the validator turns a whole
// class of failure into a targeted revision at zero agent cost — and, because
// they are cheap, they also run between continuation runs, so a stubbed task is
// caught at run 2 instead of after more work has stacked on top of it.
//
// Text in, messages out. The driver does the I/O.

import { coversQuotes, TASK_FIELD } from './plan-lint.mjs';
import { PATHISH, looksLikePackageName } from './named-paths.mjs';

// Paths a task line names. Tasks write concrete files in backticks ("scaffold
// the route at `src/pages/index.astro`"), which makes "did the work land?"
// answerable without running anything.
//
// The extension list is NOT decoration. A pattern of `word.word` also matches
// every backticked API reference a task mentions — `AbortSignal.timeout`,
// `jwt.encode`, `res.json` — and this gate BLOCKS, so a run was observed sending
// the implementer off to create files for three JavaScript methods. Only real
// source extensions count.
// Broad on purpose. Too narrow and a real file is called missing (an early cut
// omitted .astro and flagged a route that existed); the job is only to exclude
// `word.method`, which no extension here resembles.
// The path regex and the package-name guard live in named-paths.mjs, shared
// with the plan floor.


// Deliberately narrow: markers that mean "not finished", not every mention of
// the word. `TODO(nope)` in a comment is a stub; "todo list" in a UI string is
// not, so the marker must sit at a word boundary and read as an annotation.
const STUB_MARKERS = [
  /\bTODO\b/,
  /\bFIXME\b/,
  /\bnot\s+implemented\b/i,
  /\bunimplemented\b/i,
  /throw new Error\(\s*['"`](?:stub|todo|not implemented)/i,
  /\bNotImplementedError\b/,
  /\bpass\s*#\s*stub\b/i,
];

// Verbs in task prose that mean the named file is being deleted or moved away,
// rather than created or edited in place. Used only when a task carries no
// explicit `files:` metadata line.
const DELETE_VERB_RE = /\b(?:delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|drop(?:s|ped|ping)?|renam(?:e|es|ed|ing)|mov(?:e|es|ed|ing)|replac(?:e|es|ed|ing)|unlink(?:s|ed|ing)?|rm)\b/gi;
// Prepositions between a delete verb and a path ("remove unused helper from `a.ts`")
// mean editing *inside* that file, not deleting the file itself.
const EDIT_PREP_RE = /\b(?:from|in|inside|within|of|across|throughout)\b/i;
// A delete verb only governs a path that follows it closely in the same clause.
// Past a clause break, or past another backticked token, the verb's object was
// something else ("remove dead code; tidy `api.ts`", "rename `userId` to
// `accountId` across `api.ts`"), and reading the path as deleted would switch
// its existence check off. Erring toward `change` keeps the floor intact.
const CLAUSE_BREAK_RE = /[;:.`()]/;
const MAX_DELETE_GAP_WORDS = 6;
// Non-delete action verbs that start a fresh clause after a delete verb
// ("delete `old.ts` and update `index.ts`").
const KEEP_VERB_RE = /\b(?:creat(?:e|es|ed|ing)|add(?:s|ed|ing)?|updat(?:e|es|ed|ing)|edit(?:s|ed|ing)?|modif(?:y|ies|ied|ying)|chang(?:e|es|ed|ing)|writ(?:e|es|ing)|wrote|written|wir(?:e|es|ed|ing)|keep(?:s|ing)?|kept|implement(?:s|ed|ing)?|scaffold(?:s|ed|ing)?|refactor(?:s|ed|ing)?|fix(?:es|ed|ing)?|touch(?:es|ed|ing)?|build(?:s|ing)?|built|export(?:s|ed|ing)?|import(?:s|ed|ing)?|us(?:e|es|ed|ing))\b/i;
const RENAME_TARGET_RE = /^\s*(?:to|into|as|with|->|→|=>)\s*(?:the\s+)?$/i;
const LIST_CONN_RE = /^\s*(?:,|and|&|\+|\/)\s*(?:also\s+)?$/i;

function isIgnoredPath(p) {
  if (!p) return true;
  if (looksLikePackageName(p)) return true;
  // A glob names a SET of files, and no single file can ever match it. A
  // task that wrote `fixtures/pantry-*.json` was flagged as missing work
  // on every round, the implementer could not satisfy it, and the gate
  // failed the stage as "not converging" over a wildcard.
  if (/[*?{]/.test(p)) return true;
  return false;
}

// Parse an explicit `files: create src/a.ts, change src/b.ts, delete src/c.ts`
// metadata value into action entries.
function parseFilesLine(raw) {
  const entries = [];
  for (const part of String(raw).split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^(create|change|delete)\s+`?([^\s,`]+)`?$/i);
    if (!m) continue;
    const action = m[1].toLowerCase();
    const path = m[2];
    if (isIgnoredPath(path)) continue;
    entries.push({ path, action, explicit: true });
  }
  return entries;
}

// Infer per-path actions from task prose when no explicit `files:` line exists.
// Prose-inferred deletions are marked `explicit: false` so missingWorkViolations
// skips the existence check without false-failing ambiguous shims or re-exports.
function inferProseFileActions(taskBody) {
  const entries = [];
  let prevEnd = 0;
  let prevAction = null;
  for (const m of taskBody.matchAll(PATHISH)) {
    const path = m[1];
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (isIgnoredPath(path)) {
      prevEnd = end;
      continue;
    }
    const prefix = taskBody.slice(prevEnd, start);
    let action = 'change';
    if (prevAction === 'delete' && RENAME_TARGET_RE.test(prefix)) {
      action = 'change';
    } else if (prevAction === 'delete' && LIST_CONN_RE.test(prefix)) {
      action = 'delete';
    } else {
      let lastMatch = null;
      for (const dm of prefix.matchAll(DELETE_VERB_RE)) lastMatch = dm;
      if (lastMatch) {
        const tail = prefix.slice((lastMatch.index ?? 0) + lastMatch[0].length);
        const gapWords = tail.trim() ? tail.trim().split(/\s+/).length : 0;
        if (!EDIT_PREP_RE.test(tail) && !KEEP_VERB_RE.test(tail)
          && !CLAUSE_BREAK_RE.test(tail) && gapWords <= MAX_DELETE_GAP_WORDS) {
          action = 'delete';
        }
      }
    }
    entries.push({ path, action, explicit: false });
    prevAction = action;
    prevEnd = end;
  }
  return entries;
}

// Parse all tasks in order, associating each task with its explicit `files:`
// entries when present, or its prose-inferred backticked paths otherwise.
function parseTasksWithFileActions(tasksText) {
  const tasks = [];
  let current = null;
  for (const line of String(tasksText).split('\n')) {
    const task = line.match(/^\s*[-*]\s*\[([ xX])\]\s*\*\*T(\d+)\*\*(.*)$/);
    if (task) {
      current = {
        id: `T${task[2]}`,
        box: task[1],
        checked: task[1] !== ' ',
        body: task[3],
        explicitFiles: [],
      };
      tasks.push(current);
      continue;
    }
    // A heading ends the task list's current task: a `files:` line under a
    // later `## Notes` section belongs to no task.
    if (/^#{1,6}\s/.test(line)) { current = null; continue; }
    if (!current) continue;
    // Same tolerance as the other task fields (`arch:`, `deps:`): emphasis,
    // bullets and backticks around the key carry no meaning, and planners
    // routinely write `- **files:** …`.
    const filesMeta = line.match(TASK_FIELD.files);
    if (filesMeta) {
      current.explicitFiles.push(...parseFilesLine(filesMeta[1]));
    }
  }
  return tasks.map((t) => ({
    id: t.id,
    box: t.box,
    checked: t.checked,
    files: t.explicitFiles.length ? t.explicitFiles : inferProseFileActions(t.body),
  }));
}

/**
 * Every repo-relative path and its action (`create` | `change` | `delete`)
 * for tasks whose checkbox matches `box`.
 */
export function taskFileActions(tasksText, box = /[ xX]/) {
  const out = [];
  for (const task of parseTasksWithFileActions(tasksText)) {
    if (!box.test(task.box)) continue;
    for (const f of task.files) {
      out.push({ id: task.id, checked: task.checked, path: f.path, action: f.action, explicit: f.explicit });
    }
  }
  return out;
}

// Every repo-relative path expected to exist for tasks whose checkbox matches `box`.
function filesNamedByTasks(tasksText, box) {
  const out = [];
  for (const item of taskFileActions(tasksText, box)) {
    if (item.action === 'delete') continue;
    out.push({ id: item.id, path: item.path });
  }
  return out;
}

/** Every repo-relative path named by a CHECKED task (excluding deletions). */
export function filesNamedByCheckedTasks(tasksText) {
  return filesNamedByTasks(tasksText, /[xX]/);
}

/**
 * Every repo-relative path explicitly marked `delete` on a CHECKED task's
 * `files:` line — these must NOT exist on disk once the task is checked.
 */
export function deletedFilesNamedByCheckedTasks(tasksText) {
  const out = [];
  for (const item of taskFileActions(tasksText, /[xX]/)) {
    if (item.action === 'delete' && item.explicit) {
      out.push({ id: item.id, path: item.path });
    }
  }
  return out;
}

/**
 * Every repo-relative path named by an UNCHECKED task (excluding deletions).
 * A file among these that already exists is evidence of work an interrupted
 * run did but never recorded — the retry is told about it so it verifies
 * rather than recreates.
 */
export function filesNamedByUncheckedTasks(tasksText) {
  return filesNamedByTasks(tasksText, / /);
}

/**
 * A checked task that names a file which already existed proves nothing by the
 * file existing: `- [x] Raise the limit in src/limits.ts` passes the
 * missing-work check whether or not the limit was raised (#36). What the build
 * can show is whether the file was touched at all since it started.
 *
 * ADVISORY, not a violation: a task may name a file only for reference, and a
 * touched file is not proof the change was right. The caller hands these to
 * the implementation validator to judge.
 *
 * - `baseTasksText`: this plan as of the commit the implement stage started
 *   from (''/null when it did not exist). A task already checked there was
 *   finished before this build, so a resumed run does not flag old work.
 * - `baseFiles`: every path tracked at that commit.
 * - `touched`: a Set of paths changed since that commit — `git diff
 *   --name-only <base>` (working tree, so uncommitted work counts) plus
 *   untracked files.
 *
 * A named path is resolved against `baseFiles` by exact or trailing-path
 * match. No match means a new file (the missing-work check's job); more than
 * one means the name is ambiguous, and guessing would only add noise.
 */
export function untouchedFileNotes(rel, baseTasksText, tasksText, baseFiles, touched) {
  const before = new Set(filesNamedByCheckedTasks(baseTasksText || '').map((t) => t.id));
  const out = [];
  const seen = new Set();
  for (const { id, path } of filesNamedByCheckedTasks(tasksText)) {
    if (before.has(id) || seen.has(`${id} ${path}`)) continue;
    seen.add(`${id} ${path}`);
    const atBase = baseFiles.filter((f) => f === path || f.endsWith(`/${path}`));
    if (atBase.length !== 1 || touched.has(atBase[0])) continue;
    out.push(`${rel}: ${id} is checked, but ${atBase[0]}, which it names and which already existed, has not changed since this build started — confirm the change was made (a file named only for reference is fine)`);
  }
  return out;
}

/**
 * A checked task claims work is done and verified. If a file it created or
 * changed does not exist, the box is a lie the tests cannot catch — nothing
 * imports a file that was never written. Conversely, if a checked task's
 * explicit `files: delete <path>` still exists on disk, the deletion was not
 * finished.
 * `present` is a Set of the paths the caller found on disk for create/change
 * claims, which may include fuzzy matches (a file that landed under a
 * slightly different path). Deletions are checked against `stillPresent`
 * instead: it must hold exact or suffix matches only, because a basename
 * match on `src/old/index.ts` would find `src/new/index.ts` and call a
 * finished deletion unfinished. Defaults to `present` for callers that only
 * ever put exact paths in it.
 */
export function missingWorkViolations(rel, tasksText, present, stillPresent = present) {
  const out = [];
  const items = taskFileActions(tasksText, /[xX]/);
  for (let i = 0; i < items.length; i++) {
    const { id, path, action, explicit } = items[i];
    const earlier = items.slice(0, i);
    const later = items.slice(i + 1);
    if (action === 'delete') {
      if (!explicit) continue;
      // A later checked task that names the same path again — explicitly or
      // in prose — may have recreated it, so its presence is not proof the
      // deletion was skipped.
      if (later.some((l) => l.action !== 'delete' && l.path === path)) continue;
      if (resolves(path, stillPresent)) {
        out.push(`${rel}: ${id} is checked and deletes ${path}, but ${path} still exists — finish the deletion or leave the task unchecked`);
      }
      continue;
    }
    // If a later checked task deletes the same path, its absence is expected.
    if (later.some((l) => l.action === 'delete' && l.path === path)) continue;
    // A prose mention of a path an earlier checked task deleted is a reference
    // to the old file ("remove imports of `legacy.ts` from `index.ts`"), not a
    // claim that it exists. Only an explicit `files: create|change` line
    // brings a deleted path back into the existence check.
    if (!explicit && earlier.some((e) => e.action === 'delete' && e.path === path)) continue;
    if (!resolves(path, present)) {
      out.push(`${rel}: ${id} is checked but ${path} does not exist — a checked task is the record of work that was done and verified`);
    }
  }
  return out;
}

/**
 * Pre-build check for plans that declare explicit `files:` actions: a file
 * scheduled to `change` or `delete` in an unchecked task must either already
 * exist on disk (`present`) or be created by an earlier task in the plan.
 * Plans without explicit `files:` lines produce no findings.
 */
export function planFileActionViolations(rel, tasksText, present) {
  const out = [];
  const createdByEarlier = new Set();
  for (const task of parseTasksWithFileActions(tasksText)) {
    if (!task.checked) {
      for (const f of task.files) {
        if (!f.explicit) continue;
        if (f.action === 'change' || f.action === 'delete') {
          if (!resolves(f.path, present) && !resolves(f.path, createdByEarlier)) {
            out.push(`${rel}: ${task.id} plans to ${f.action} ${f.path}, which does not exist and is not created by an earlier task`);
          }
        }
      }
    }
    for (const f of task.files) {
      if (!f.explicit) continue;
      if (f.action === 'create') createdByEarlier.add(f.path);
      else if (f.action === 'delete') createdByEarlier.delete(f.path);
    }
  }
  return out;
}

// Does this named path correspond to something on disk?
//
// A task routinely names a path RELATIVE TO ITS MODULE — `(library)/layout.tsx`
// for what lives at `apps/web/src/app/(library)/layout.tsx` — because that is
// how a person refers to it. Treating the text as repo-relative flagged files
// that plainly exist, so match on suffix: the named path must be the tail of a
// real one, at a segment boundary.
function resolves(named, present) {
  if (present.has(named)) return true;
  const tail = `/${named}`;
  for (const p of present) if (p.endsWith(tail)) return true;
  return false;
}

/** Stub markers in a source file that a checked task claimed to finish. */
export function stubViolations(rel, content, claimedBy = '') {
  const hit = STUB_MARKERS.find((re) => re.test(String(content)));
  if (!hit) return [];
  const who = claimedBy ? ` (claimed complete by ${claimedBy})` : '';
  return [`${rel}: contains an unfinished-work marker${who} — finish it or leave its task unchecked`];
}

/**
 * A PRD capability may only be checked once EVERY task covering it is checked.
 * Both files live in one folder now, so this is a pure comparison — and it
 * catches the most common form of overclaiming, which no test can see.
 */
export function checkboxConsistency(prdRel, prdText, tasksText) {
  const out = [];
  const covered = new Map(); // capability text -> [{id, checked}]
  const lines = String(tasksText).split('\n');
  let current = null;
  for (const line of lines) {
    const task = line.match(/^\s*[-*]\s*\[([ xX])\]\s*\*\*T(\d+)\*\*/);
    if (task) { current = { id: `T${task[2]}`, checked: task[1] !== ' ' }; continue; }
    // Bullet OPTIONAL. A writer that indents `covers:` without a bullet produces
    // the same document; a bullet-only pattern matched none of 88 real tasks and
    // passed every capability vacuously — the exact check meant to catch a
    // capability ticked ahead of its plan, running blind.
    const covers = line.match(/^\s*[-*]?\s*covers:\s*(.+)$/);
    if (!covers || !current) continue;
    // One line may carry SEVERAL adjacent quoted capabilities — the form every
    // real plan used. Splitting on `;` made the whole line one bogus capability
    // that matched no PRD entry, so this check passed vacuously on exactly the
    // input it exists for. Shared parser, one definition of the format.
    for (const text of coversQuotes(covers[1])) {
      if (!covered.has(text)) covered.set(text, []);
      covered.get(text).push(current);
    }
  }

  for (const line of String(prdText).split('\n')) {
    const cap = line.match(/^\s*[-*]\s*\[([xX])\]\s*(?:\*\*[^*]+\*\*:?\s*)?(.+?)\s*$/);
    if (!cap) continue;
    const text = cap[2].trim();
    const tasks = covered.get(text);
    if (!tasks || !tasks.length) continue; // no plan coverage: not this check's business
    const open = tasks.filter((t) => !t.checked);
    if (open.length) {
      out.push(`${prdRel}: capability "${truncate(text)}" is checked but ${open.map((t) => t.id).join(', ')} still ${open.length === 1 ? 'is' : 'are'} not — flip a capability only when every covering task is done`);
    }
  }
  return out;
}

function truncate(s, n = 60) {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
