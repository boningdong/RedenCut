# Contract Review Rubric and Template

Use this template for each numbered contract review in the [agent development workflow](../agent-development-workflow.md).
Link the exact proposal reviewed and cite evidence for each criterion.

## Rubric

| Criterion          | Ready when                                                                             |
| ------------------ | -------------------------------------------------------------------------------------- |
| Proposal identity  | The proposal and any approved spec and UI reference hashes are verified.               |
| Scope and approach | The approach fits the requirements and settles all material decisions.                 |
| Architecture       | The approach fits the app, reuses suitable code, and justifies added complexity.       |
| Acceptance design  | Every required outcome has a runnable check that defines the setup, action, and proof. |
| Test prerequisites | Tools, runtimes, and fixtures were checked; gaps have an owner and retry condition.    |
| UI coverage        | Agreed scenarios cover visible changes and name any visual reference to compare.       |

Use `ACCEPT` when all applicable criteria are met.
Use `CHANGES_REQUESTED` when a criterion is unmet or a required input cannot be verified, and state what must change or become available for re-review.
Explain any scope-based exclusion.
If the architecture adds unnecessary complexity, identify what it adds and why a simpler approach would still meet the requirements.

## Template

```markdown
# Contract review

- Reviewer and date:
- Numbered proposal:
- Computed proposal SHA-256:
- Requirements source and, if applicable, approval entry and verified spec and UI reference hashes:
- Decision: ACCEPT / CHANGES_REQUESTED

| Criterion          | Result                 | Evidence or reason |
| ------------------ | ---------------------- | ------------------ |
| Proposal identity  | Met / Unmet            |                    |
| Scope and approach | Met / Unmet            |                    |
| Architecture       | Met / Unmet            |                    |
| Acceptance design  | Met / Unmet            |                    |
| Test prerequisites | Met / Unmet            |                    |
| UI coverage        | Met / Unmet / Excluded |                    |

## Findings

- Finding ID, unmet requirement or standard, consequence, evidence, and what needs to change.

## Next actor or resume condition
```
