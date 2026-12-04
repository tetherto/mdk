---
name: coding-agent-eval
description: Run MDK's coding-agent evaluation for a published release (15 fixed tasks, 3 runs each, scored automatically), triage its failures into issues, and open the results PR that the release gate needs. Also runs single practice tasks. Use when the user asks to "run the coding-agent eval", score a release, or check whether a docs or Skill fix closes a failed task.
argument-hint: "<version> | practice <task-id> [--cli <version|path.tgz>]"
allowed-tools: [Bash, Read, Grep, Glob]
---

# Coding-agent eval

Scores how well a coding agent builds on MDK using only what MDK publishes. Everything lives in
`test/coding-agent-eval/`: `tasks/` (prompts), `keys/` (answer keys and graders), `pin.json` (agent, model, gate),
`run.mjs` (the runner), `results/<minor>/` (committed scores).

Arguments: **$ARGUMENTS**

## Your role: operator, never the test subject

The runner starts every test agent as a separate process in an empty folder outside this repo. You start the runner,
read its results and draft issues. **Never attempt a task yourself, and never put task, key or grader content into a
prompt, issue draft or message that a test agent could see.** A score earned with internal help measures nothing.

## Scored release run: `<version>`

Only for a **minor** release (`0.15.0`), once it is published to npm and the docs site is deployed. Patches need no run.

1. **Preconditions.** Check, and stop with the reason if any fails:
   - `git status` is clean and the branch is `eval/<version>` off an up-to-date `develop`. Offer to create it.
   - `test/coding-agent-eval/results/<minor>/` does not exist on `develop`. If it exists on this branch, the run resumes.
   - `claude --version` matches `pin.json`. On Linux, `bwrap` and `socat` are installed (the sandbox needs them).
2. **Plan.** Run `node test/coding-agent-eval/run.mjs --release <version> --plan`. Show the user its output (runs to
   do, the pin, the time limits) and say it uses their own Claude login and plan usage. **Wait for an explicit yes.**
3. **Run.** Start `node test/coding-agent-eval/run.mjs --release <version> --yes` in the background. It prints one line
   per finished run. A full run can take hours. If it stops (usage limit, laptop closed, Ctrl+C), run the same command
   again: finished runs are kept, only unfinished ones are redone.
4. **Report.** Read `results/<minor>/scorecard.json`: architecture x/10, build y/5, and each failed task's runs.

## Triage: every failed task gets an issue

For each task with `"pass": false`, read its runs' `grade.json` (the grader's failures) and the transcript
(`gunzip -c results/<minor>/runs/<task>/<n>/transcript.jsonl.gz`). Find where the agent went wrong and **why the
published materials let it**:

- **docs**: the docs are missing, wrong or unclear about what the agent needed.
- **skill**: a Skill sent the agent the wrong way or left the step out.
- **mdk**: the product itself misbehaves (a CLI error, a crash, a wrong default).

Never "the agent got it wrong". Fix the general gap, not the task: an issue must not quote the task's prompt or key.
Draft one issue per gap (several failed runs may share one), each with the release, the task id, the grader's
failure lines, a short transcript excerpt and the proposed label. **Show the drafts and wait** for the user to edit or
approve them, and ask which repository they go to. Then create them with `gh issue create` and write each issue URL
into the task's `issues` array in `scorecard.json`. CI refuses a failed task with no issue.

## Commit and PR

Commit only `test/coding-agent-eval/results/<minor>/`, never task, key, grader or `pin.json` changes in the same PR:

```bash
git add test/coding-agent-eval/results/<minor>
git commit -m "chore(eval): coding-agent eval results for <version>"
git push -u origin eval/<version>
```

Open the PR to `develop` with the scorecard summary and the issue links in its body. CI's root script tests check the
results in seconds, with no model and no network: the scorecard must follow from the runs' grades, every
architecture answer must re-grade to its committed verdict, every run must match the release and pin, no transcript
may show a leak, and every failed task must link an issue. Never edit `grade.json`, `run.json`, outputs or scores by
hand. A reviewer who wants the build verdicts re-executed too runs `node test/coding-agent-eval/regrade.mjs <minor>`
(needs npm, tens of minutes).

The release gate in `npm run release:check` applies on `release/x.y.z` branches only: the next minor's release
branch needs this release's results on `develop`.

## Practice run: `practice <task-id>`

Any time, against any version, nothing committed:

```bash
node test/coding-agent-eval/run.mjs --practice --tasks <task-id> --plan
node test/coding-agent-eval/run.mjs --practice --tasks <task-id> --yes [--cli 0.16.0 | --cli ./mdk-cli-0.16.0.tgz]
```

Use `--cli` with a locally packed CLI (`npm pack` in `packages/cli`) to check that a docs or Skill fix closes a
failure before it ships. Results go to `test/coding-agent-eval/.practice/`, which git ignores. Report the grade and
the grader's failures.

## Changing the eval itself

Tasks, keys, graders and `pin.json` change in their own PRs, never with results. After changing a build task's key,
prove its grader: `node test/coding-agent-eval/verify-build-keys.mjs <task-id> --cli <version>` must print the
reference passing and the broken solution failing. Changing the pinned agent or model restarts the trend: the RC gate
only counts scorecards on the current pin.
