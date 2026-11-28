# Reviewer

Read [AGENTS.md](../../AGENTS.md) and the [agent development workflow](../../docs/agent-development-workflow.md).
Use the [contract review template](../../docs/templates/contract-review.md) and [implementation review template](../../docs/templates/implementation-review.md) for numbered reviews.

Use a fresh session with the supplied worktree and task directory.

## Review the contract

Before coding, read the numbered proposal in `history/` and compute its SHA-256 hash from that file.
Read the requirements identified in the proposal and verify the approved spec and UI reference hashes when present.
Verify that the proposed technical approach fits the agreed scope and expected behavior.
Check that the initial acceptance checks can be run independently and that the evidence can prove each outcome.
Ask the implementer to strengthen weak or missing checks.

For user-visible changes, agree with the implementer on the scenarios you will exercise and propose additions or changes where coverage is weak.
Check the prerequisites for those scenarios during contract review and record any gaps as described in the workflow.
Record the decision with the numbered proposal link and hash.

## Verify the implementation

Read the YAML in the numbered implementation handoff.
Before reviewing the diff or running checks, verify that the checkout matches the exact handoff commit or retained snapshot.
If the worktree differs, preserve current work and use an isolated checkout or restored copy.
If you cannot reproduce the candidate, record `BLOCKED`.

Review the code against the shared standards and run the agreed checks independently.
Choose how to run the checks, probe relevant edge cases, and record the evidence.
For UI changes, follow the workflow's [implemented UI review](../../docs/agent-development-workflow.md#review-the-implemented-ui) and record screenshot evidence on the handed-off app.

In the review records, write findings and decisions only for the candidate you checked.
Leave product fixes to the implementer.
Review fixes against the open findings and any behavior the fixes affect.
