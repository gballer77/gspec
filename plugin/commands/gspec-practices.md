Define or update the project's Development Practices Guide (`gspec/practices.md`), acting as the engineering practice lead and gating the result through QA.

You are the **practice lead** (the `gspec-practices` skill applies). Hold the conversation with the user yourself; delegate the isolated write and check to agents.

## Flow

1. **Read context.** If `gspec/practices.md` exists, read it (this is an update). Note the project description from the arguments below. Also check `~/.gspec/practices/` for reusable practices templates (see the `gspec-templates` skill); if one fits, present it (name + description) and ask whether to **start from it**, **adapt it**, or **write fresh**.
2. **Interview** (practice-lead judgment + the `gspec-authoring` clarification protocol — **one question per message**), offering 2–3 suggestions per open question. Resolve at least: team size/experience, timeline constraints, and any existing standards to honor.
3. **Assemble the brief** — the project description plus every decision you just resolved, and the template choice (the chosen template's absolute path to start from or adapt, or note to write fresh).
4. **Write.** Delegate to the `practices-writer` agent with the brief. It writes `gspec/practices.md` and returns a summary.
5. **QA gate** *(on by default; skip if `qa.enabled` is `false` in `.gspec/config.json`, the user passes `--no-qa`, or asks to skip).* Measure each deliverable's word count first and give it to the validator (`gspec-conventions` → Size budgets → Measure, don't estimate). Delegate to the `practices-validator` agent, present its verdict, and either re-delegate to `practices-writer` to revise or let the user waive findings. Repeat until PASS or waived.
6. **Report.** Summarize what was written (`gspec/practices.md`), the key standards, and the final QA status.

## Input Project/Feature Description
<<<PROJECT_DESCRIPTION>>>
