# Implementation Review Rubric and Template

Use this template for each numbered implementation review in the [agent development workflow](../agent-development-workflow.md).
Link the exact handoff and candidate reviewed, and replace the example rows with the checks actually performed.

## Rubric

| Criterion          | Passing evidence                                                                        |
| ------------------ | --------------------------------------------------------------------------------------- |
| Candidate identity | The checked source matches the numbered handoff's commit or snapshot.                   |
| Code quality       | The diff meets project standards, with relevant failure paths and regressions checked.  |
| Product acceptance | Every required outcome passes on this candidate, with observations and evidence linked. |
| UI acceptance      | Screenshots and live interaction support the visual and interaction checks.             |
| Prior findings     | Every prior blocking finding has an outcome and linked recheck evidence.                |

Give separate `PASS`, `FAIL`, or `BLOCKED` verdicts for code quality and acceptance.
For each verdict, use `FAIL` for an observed blocking violation, `BLOCKED` if there is no observed violation but required verification is incomplete, and `PASS` only when the required evidence supports it.
If the candidate cannot be reproduced, mark both verdicts `BLOCKED` and identify the prerequisite and who can restore it.
An unavailable required check is `BLOCKED`; use `Excluded` only when a check is outside the task's scope and explain why.
For each blocked check, state the missing prerequisite, who can restore it, and what lets the reviewer retry.
For UI checks, apply the workflow's [visual criteria](../agent-development-workflow.md#review-the-implemented-ui) and link the [agent-testing report](../../.agents/skills/agent-testing/SKILL.md#evidence-and-handoff) and screenshot evidence rather than duplicating the run log.

## Template

```markdown
# Implementation review

- Reviewer and date:
- Numbered handoff:
- Verified candidate commit or snapshot:
- Code quality: PASS / FAIL / BLOCKED
- Acceptance: PASS / FAIL / BLOCKED
- Agent-testing report or reason UI acceptance is out of scope:

| Check ID or standard | Expected | Observed | Result                           | Evidence or blocker |
| -------------------- | -------- | -------- | -------------------------------- | ------------------- |
|                      |          |          | PASS / FAIL / BLOCKED / Excluded |                     |

## Findings

- Finding ID, violated requirement or standard, consequence, and evidence.
- List non-blocking observations separately.

## Prior findings

| Finding ID | Outcome                | Recheck evidence |
| ---------- | ---------------------- | ---------------- |
|            | Fixed / Open / Blocked |                  |

## Next actor or resume condition
```
