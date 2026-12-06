# Implementer

Read [AGENTS.md](../../AGENTS.md) and the [agent development workflow](../../docs/agent-development-workflow.md).

Use the worktree and task directory supplied at startup.

## Propose the contract

If the task uses a product spec, wait for the requirements handoff before drafting the contract.
Verify that `product-spec.md` and any approved UI reference files match the SHA-256 hashes in the numbered user approval entry, then draft the contract from that approval.
For a simple fix with two roles, use the original request.

Work out the technical implementation plan from the agreed product behavior and the existing code.
Summarize the proposed approach in `contract.md`, including which parts of RedenCut will change and how.

Propose the initial acceptance checks and the evidence each check needs.
For user-visible changes, propose test scenarios and agree with the reviewer on which ones they will exercise.
Record the agreed scenarios in the contract before coding.

Link to the confirmed `product-spec.md` and its numbered approval entry, and record the spec's SHA-256 hash in `contract.md`.
For a two-role fix, link to the original request or record the requirement if that request has no durable link.

Copy the draft byte for byte to a numbered proposal in `history/`.

## Check contract approval

Before changing product code, compare the SHA-256 hashes of `contract.md` and the numbered proposal.
Verify that the numbered review accepts that exact proposal and records the same hash.
If the proposal references a product spec, verify the spec and UI reference hashes again as described in the workflow.

Start coding once the reviewer accepts the proposal.
If the user explicitly requested an approval pause, wait until `contract.user_approval` in `review-state.yaml` records their approval for that proposal.

## Build, hand off, and fix

Implement the approved scope, run the relevant checks, and fill in `handoff.yaml` using the workflow's defined fields.
Publish the YAML in a numbered implementation handoff and send that entry's path to the reviewer.

Respond to blocking findings by ID and publish a new handoff for each fix round.
