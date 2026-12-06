# Agent development workflow

A user request becomes an agreed contract, a reviewed change, and a record of the decisions and evidence.

All roles follow [AGENTS.md](../AGENTS.md), the [coding standards](coding-standards.md), and the [architecture standards](architecture-standards.md).

## Roles

- The coordinator keeps one ticket moving through engineering review. For a standalone ticket, it also acts as [planner](../.agents/roles/planner.md) when requirements need discussion.
- The [Batch Coordinator](../.agents/roles/batch-coordinator.md) owns requirements, approvals, and delivery status across tickets. Each batch ticket runs the existing coordinator role in a dedicated session.
- The [implementer](../.agents/roles/implementer.md) owns the contract, technical plan, implementation, and fixes.
- The [reviewer](../.agents/roles/reviewer.md) reviews the contract, checks code quality, and independently verifies acceptance.

## Start the task

### Set up the worktree and sessions

For a standalone ticket, the main conversation with the user owns coordination.
When the task needs a planner, that same session takes the planner role and stays the user's point of contact through sign-off, any later product questions, and final delivery.
The coordinator creates a worktree using the workspace rules.
The task directory is `<worktree>/.agent-workspace/<task-name>/`, the folder containing `contract.md`, `review-state.yaml`, and `history/` for that task.
Initialize `review-state.yaml` there with the request and first actor.

The coordinator starts separate sessions visibly identified as **Implementer** and **Reviewer** and gives each agent its role instructions, the worktree and task paths, and the request.
Each role follows this workflow and uses the existing task records.

### Start a ticket from batch

The Batch Coordinator sends the ticket ID, original request, worktree and task paths, numbered approval path, and any user-requested pause after contract review.
The task starts at `contract` with the implementer as next actor.
The Ticket Coordinator checks the approval and file hashes before starting the pair and confirms startup to the Batch Coordinator.
If the package is missing or does not match, pause and report the problem instead.

The Ticket Coordinator owns the engineering loop and starts the implementer and reviewer as its own child sessions in the ticket worktree.
The implementer and reviewer exchange routine handoffs directly, and their session notifications go to the Ticket Coordinator.
The Ticket Coordinator reports the final result and any decisions or blockers requiring help to the Batch Coordinator.

For an escalation, record the pause in `review-state.yaml` and report the ticket ID, current approval and relevant record, decision or prerequisite needed, and what would let work resume.
For a product change, pause at `requirements`. The Batch Coordinator gets the user's approval and sends the exact approved files and evidence to the Ticket Coordinator, who records the new approval and resumes the workflow.
For a requested pause after contract review, send the exact accepted proposal to the Batch Coordinator and record the user's decision before releasing that gate.

### Two roles

For a standalone fix with a clear expected result, start the implementer and reviewer.
The original request defines the requirement, so the implementer drafts the contract directly from it.

If either role flags a product choice, the coordinator pauses the affected work and takes the choice to the user.
If the scope or expected behavior needs a spec, the main session takes the planner role and follows the three-role path.

### Three roles

For a standalone feature or a change with product decisions to make, the main session reads the planner role file and leads requirements discussion directly with the user.
The implementer and reviewer wait for the requirements handoff in their separate sessions.

### Confirm requirements with the user

For tasks with a planner or Batch Coordinator, start `product-spec.md` from the [product spec template](templates/product-spec.md).
The user-facing coordinator discusses requirements with the user and updates the spec and any UI mocks as decisions are made.
When ready for sign-off, present the current spec and any UI mocks or other visual references together.
The user explicitly approves them as one package and confirms implementation can proceed.
Answering the last open question does not count as a go-ahead.

For work that changes the UI design, keep the visual reference beside `product-spec.md` and link it from the spec.
Place the approved working files in the task directory for the engineering handoff.
Use a mockup, prototype, or annotated screenshot, and identify the surfaces and states it covers.
When mocking RedenCut’s UI, match the current app exactly wherever the design does not propose a change, including the theme, UI elements, typography, spacing, and styling. Reuse the app’s components, theme tokens, and styles where practical.
Name an HTML mock `ui-mock.html` when no label is needed, or `ui-mock-<label>.html` to distinguish mocks, for example `ui-mock-timeline.html`.

The reference guides the visual implementation; `product-spec.md` governs the intended behavior.
Get fresh approval if the intended design materially changes.

After confirmation, the coordinator making the requirements handoff creates one numbered product approval directory in `history/`, such as `001-product-approval/`.
Keep `approval.md` and byte-for-byte copies of the approved spec, visual references, and any local assets required to render them together in that directory.
In `approval.md`, link to or quote the user's confirmation and record each file's task-relative working path, retained copy, and SHA-256 hash.
The copies let the implementer and reviewer verify the agreed version and let later reviews recover the exact spec and design after the working files change.
Keep prior approval directories intact when revising the working files.
The same coordinator updates `review-state.yaml` to the `contract` stage, sets the implementer as the next actor, and clears `wait_condition`.
Send the implementer and reviewer the spec and approval entry, or pass them through the Ticket Coordinator at batch startup.
The task stays in `requirements` until this handoff, and the implementer verifies the current spec and UI reference files against the approval hashes before drafting the contract.

## Coordinate work through delivery

The ticket's coordinator monitors progress and keeps the loop moving from contract drafting through the [final review gate](#fix-findings-and-finish) and delivery.

If an agent goes idle unexpectedly or becomes unavailable, use the [task records](#resume-after-an-interruption) to identify what is still pending and resume or replace the agent without waiting for the user to notice.
Preserve the role and task context, avoid duplicate work, and honor recorded pauses for decisions or prerequisites.

## Agree on the contract

### Draft and publish the proposal

The implementer proposes the technical approach in `contract.md`, outlining which parts of RedenCut will change and how.
Scale the detail to the size of the change.
Explain how the approach fits the existing architecture, what it reuses, and why any new abstraction, state, or dependency is needed.

The implementer also proposes one acceptance check per independently testable outcome.
For user-visible changes, propose scenarios for the reviewer to exercise, including the starting state, user actions, expected results, and evidence.
When the task has a UI reference, link it from the contract and identify which visual details and states the reviewer should compare.
Link to existing scenario checkpoints where they cover the agreed behavior.
Together, the technical approach and acceptance checks define what the implementer will build and how success will be verified.

When present, `product-spec.md` is the source of truth for scope and expected behavior.
The contract links to the confirmed spec and its numbered approval entry, and records the spec's SHA-256 hash.

For a two-role fix, the contract links to the original request or records the requirement if that request has no durable link.

The implementer copies `contract.md` byte for byte to a numbered proposal in `history/`.

### Review the proposal

The reviewer reads the numbered proposal and computes its SHA-256 hash with `shasum -a 256` on that file.
The reviewer reads the referenced requirements and checks whether the proposed approach fits the agreed scope and expected behavior.
The reviewer checks whether a simpler approach using existing code would meet the same requirements without losing correctness or maintainability.
When the proposal references a product spec, the reviewer verifies the spec against the proposal hash for that spec and the latest numbered approval.
Verify that the proposal links to that approval and that its UI reference files match the hashes in the entry.
The reviewer also checks whether material decisions are settled.
The reviewer also checks whether the acceptance checks can be run independently and whether the proposed evidence can prove each outcome.

Before coding, the implementer and reviewer agree on which scenarios the reviewer will exercise.
The reviewer proposes additions or changes when the scenarios or checks leave gaps, and the implementer records the agreed scenarios in the contract.
During contract review, the reviewer checks the availability of required verification tools, runtime, and fixtures for those scenarios.
For a missing prerequisite, record the affected checks, who will restore it, and how to confirm readiness.
The implementation review still marks any required check that cannot be run `BLOCKED`.
The reviewer records `ACCEPT` or `CHANGES_REQUESTED` with the exact proposal link and hash.
Use the [contract review rubric and template](templates/contract-review.md) for the numbered review.

### Start coding after acceptance

Before coding, the implementer compares the SHA-256 hashes of `contract.md` and the numbered proposal and verifies that the numbered review accepts that proposal with the same hash.
If the proposal references a product spec, verify that it still matches the hash in both the proposal and the latest numbered approval, and that the approved UI reference files still match that approval's hashes.
Once those checks pass, the implementer starts coding.

If the user explicitly requests an approval pause, the user-facing coordinator presents the accepted proposal before coding. The ticket's coordinator records the user's approval for that exact proposal in `review-state.yaml`.
The implementer waits for that approval only on tasks with a requested pause.

### Handle changes to the proposal

Every changed proposal needs a fresh reviewer decision.
If the work reveals a change to the agreed scope or expected behavior, return that question to requirements. For a batch ticket, use the [escalation path](#start-a-ticket-from-batch).
For a task with a product spec, return the task to `requirements` and pause the affected work until the user explicitly confirms the revised requirements and the coordinator records a new approval entry.
Then update the contract's spec reference and hash and submit a fresh proposal for review.

## Implement and review

### Run the app during development

Use the [Docker MCP harness](../harness/container/README.md) for development checks that launch or drive RedenCut.
If Docker blocks a check that requires the host, use an isolated run and record the blocker and result in the handoff; this does not replace [Docker acceptance](#verify-user-visible-changes-in-docker).

### Hand off the code

The implementer builds the change, runs relevant checks, and writes `handoff.yaml`.
Copy its YAML into a fenced block in a new numbered implementation handoff, then [report the entry](#write-the-numbered-history) for the reviewer's next action.
Record the Git base and link to a candidate commit kept by a Git ref or to a snapshot that preserves the full diff (including binary changes), relevant untracked files, and restoration steps.

### Review the code and run acceptance checks

Before reviewing the diff or running checks, the reviewer verifies that the checkout matches the exact handoff commit or retained snapshot.
If the worktree differs, the reviewer preserves current work and uses an isolated checkout or restored copy.
If the candidate cannot be reproduced, the reviewer records `BLOCKED`.

The reviewer inspects the diff, chooses how to run the agreed checks, runs them independently, and probes relevant edge cases.
The reviewer alone records separate code quality and acceptance verdicts for the candidate they checked and links to the exact handoff.
Use the [implementation review rubric and template](templates/implementation-review.md) for the numbered review.

### Review the implemented UI

For changes that affect visible UI, the reviewer operates the handed-off app and inspects screenshots as part of acceptance.
Compare the changed UI with both the approved visual reference from the contract's numbered approval, when present, and comparable controls in the existing app.
Verify the reference against the recorded hash before using it as review evidence.
Use the [UI consistency and interaction scenario](../e2e/scenarios/ui-consistency-workflow.md) for the checks and evidence, including these visual criteria:

| Criterion                          | What to compare                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Layout and hierarchy               | Placement, order, spacing, alignment, and readability at normal and narrow supported widths.                           |
| UI consistency and design elements | Control sizes, typography, icons, borders, and interaction states compared with the reference and existing app patterns. |
| Color and themes                   | Color roles, contrast, and state legibility across supported themes. Use app theme conventions for themes the mock omits. |

Record expected versus observed results for applicable criteria and link screenshots of the implemented states.
Record material mismatches as findings with the affected state, reference, and evidence so the implementer can fix them and the reviewer can recheck them.

### Verify user-visible changes in Docker

Before final delivery of a user-visible change, the reviewer runs the baseline and changed-behavior checks through Docker MCP and links the report from the [agent-testing skill](../.agents/skills/agent-testing/SKILL.md).

If the agreed scenarios reveal a gap in the repository's reusable scenario coverage, the reviewer relays the gap and a proposed update to the ticket's coordinator for delivery.
The reviewer still runs the agreed task-specific checks where possible and records `BLOCKED` for any required check they cannot run.

The reviewer may reuse a Docker container if it is reachable through MCP, is compatible with the checks, and its startup copy matches the candidate.
If the source changed, the reviewer starts a new container.

The reviewer controls an isolated test run for this task, starts from fresh or reset scenario state, and bases acceptance on their own observations.

### Fix findings and finish

The reviewer gives each blocking finding a stable ID, violated requirement or standard, consequence, and evidence.
The implementer answers findings by ID and links to the review in the next handoff.
The reviewer checks fixes and affected behavior and records each finding's outcome in the next review.

Finish when the reviewer approves code quality and records passing evidence for every required acceptance check on the same candidate.
The coordinator verifies those results in the numbered review before final delivery.

For a standalone ticket, the coordinator reports the outcome and verification limits to the user.
For a batch ticket, the Ticket Coordinator reports the ticket ID, approval, exact candidate and handoff, final review, and evidence or verification limits to the Batch Coordinator for delivery.

### Reopen after delivery

If the user requests a change to the agreed behavior or visual design after delivery, return the task to `requirements` and keep the prior approval, proposal, handoff, reviews, and evidence.
Use the [requirements and approval process](#confirm-requirements-with-the-user) again before the next contract and implementation cycle. For a batch ticket, use the [escalation path](#start-a-ticket-from-batch).
Continue the existing history sequence so each cycle can be traced to the requirements and design the user approved.

## Resolve a blocked check or disagreement

### Blocked verification

The reviewer records `BLOCKED` for each affected check, names who can restore the prerequisite, and states what must be available to retry.
That owner notifies the reviewer when the prerequisite is ready.
The reviewer resumes on the recorded candidate or reviews a new handoff if the candidate changed.

### Material disagreements

Either role flags the disagreement in the task record.
A round consists of a written response to the finding and the reviewer's follow-up review.
After two rounds on the same unresolved finding, the reviewer records the options, evidence, and decision needed and alerts the coordinator.

The coordinator applies the agreed requirements. If a new product decision is needed, ask the user on a standalone ticket or [escalate to the Batch Coordinator](#start-a-ticket-from-batch) on a batch ticket.

For technical disagreements, the coordinator helps the implementer and reviewer resolve the finding using the agreed requirements and the evidence.
If they cannot resolve it, record the technical blocker and what would let them resume.

Keep the affected gate paused until the resolution is linked in a new proposal or handoff and the reviewer clears that gate.

## Preserve and resume the task

### Write the numbered history

Use one increasing sequence across all history file types.

```text
.agent-workspace/<task-name>/
├── product-spec.md                  # Tasks with a product spec
├── ui-mock.html                     # Example visual reference for UI design work
├── contract.md
├── handoff.yaml                     # Code version and verification setup
├── review-state.yaml                # Current stage, decisions, and next action
└── history/
    ├── 001-product-approval/        # One user sign-off, including the approved files
    │   ├── approval.md
    │   ├── product-spec.md
    │   └── ui-mock.html             # When included in the approval
    ├── 002-contract-proposal.md
    ├── 003-contract-review.md
    ├── 004-implementation-handoff.md
    └── 005-implementation-review.md
```

Save each numbered entry before updating `review-state.yaml`, and keep the coordinator informed of the handoff or the condition for resuming work.

Preserve earlier entries and include the author, date, change or decision, exact entry answered, evidence links, and next actor or resume trigger in each new entry.

Save snapshots and evidence under the task directory or link to them from the numbered entries.

### Resume after an interruption

On return, compare `review-state.yaml` with numbered history, which takes precedence if the state is stale or missing.
Rebuild the state from the latest entry and its links to the exact proposal, handoff, and review it depends on.
If no entries exist, the coordinator can restore the initial state from the original request.
On tasks with a product spec, verify the current spec and UI reference files against the latest numbered approval before resuming contract drafting or coding.
If the approval is missing or any of those files no longer match, return the task to `requirements`.
If an approved file was lost or changed unintentionally, recover the exact approved version from the retained copy.
If the differences are intended, get explicit user approval of the revised version before proceeding.

The author can resume from any unpublished draft and submit it through the usual review gate.
Only numbered review entries establish the reviewer's approval of an exact proposal or handoff.

Verify hashes and reproduce the recorded candidate as needed.
If evidence or the candidate is missing, record the blocker and ask its author to recover it or resubmit.

### Archive records before removing the worktree

The task directory is removed with its worktree.
If the user wants to retain the history, the coordinator copies the task directory and any needed candidate snapshots and test evidence outside the worktree before removal.
Check that visual references, candidate references, and evidence links still resolve from the archive.

### Task file contents

| File                | Record                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `product-spec.md`   | Original request, user goal, expected behavior, scope, agreed product decisions, and open questions for the user.                                                         |
| `contract.md`       | Revision, requirements source, spec hash when applicable, technical approach, open decisions, and each check's ID, starting state, action, expected result, and evidence. |
| `handoff.yaml`      | Code version and verification setup supplied by the implementer.                                                                                                          |
| `review-state.yaml` | Current stage, decisions, and next action.                                                                                                                                |

### Paths in YAML

Resolve relative paths from `<worktree>/.agent-workspace/<task-name>/`.
For example, in the `transcript-export` task, `history/001-contract-proposal.md` means `<worktree>/.agent-workspace/transcript-export/history/001-contract-proposal.md`.
Use the same base when reading YAML copied into a history entry.
Use absolute paths for files outside the task directory.

### Implementation handoff fields

```yaml
proposal: history/001-contract-proposal.md
contract_review: history/002-contract-review.md
worktree: /absolute/path/to/feature-worktree
base_commit: "<Git SHA>"
candidate:
  commit: "<Git SHA>"
  snapshot: null
checks:
  - command: npm run typecheck
    result: PASS
    evidence: evidence/typecheck.txt
known_gaps: []
findings_addressed: []
docker: null
```

Set exactly one of `candidate.commit` and `candidate.snapshot`.
For a snapshot, link to the saved files and restoration steps.
Use `PASS`, `FAIL`, or `BLOCKED` for a check result and list checks still needed in `known_gaps`.
List the finding IDs addressed by this candidate in `findings_addressed`.

When offering a Docker container for reuse, set `docker` to a mapping with `mcp_connection`, `container_id`, `run_id`, `startup_source`, and `reset_steps`.

### Review state fields

At startup, record the request, stage, next actor, and next action.
Use `requirements`, `contract`, `implementation`, `implementation_review`, or `complete` for `stage`.
Set `next_actor` to a role name, `coordinator`, or `user`.
Add `wait_condition` only while work is paused.

#### Requirements stage

While waiting for the user's explicit confirmation of the current spec, set `stage: requirements`, `next_actor: user`, and a `wait_condition` describing the confirmation needed.
Use the `approval.md` entry in the numbered product approval directory to verify the handoff when resuming the task.

#### Contract stage

Add a `contract` section when a proposal exists.
Add the review fields when the reviewer records `ACCEPT` or `CHANGES_REQUESTED`.
Keep this section through the start of implementation until the first numbered handoff links to the accepted proposal and review.

```yaml
request: "<original request or link>"
stage: contract
next_actor: implementer
next_action: Start coding the accepted proposal.
contract:
  proposal: history/001-contract-proposal.md
  review: history/002-contract-review.md
  decision: ACCEPT
  sha256: "<SHA-256>"
```

If the user explicitly requests an approval pause, set `contract.user_approval` after approval to a mapping with `proposal` and `evidence`.

#### Implementation and review stages

Once there is a numbered handoff, replace the `contract` section with `implementation` to track the handoff, its review, and open findings.
Follow the handoff's links to look up the accepted proposal and contract review.

```yaml
request: "<original request or link>"
stage: implementation
next_actor: implementer
next_action: Fix F-1 and publish a new handoff.
implementation:
  handoff: history/003-implementation-handoff.md
  review: history/004-implementation-review.md
  code_quality: PASS
  acceptance: FAIL
  open_findings: [F-1]
```

Add `review` and the verdict fields when the reviewer records a decision for the current handoff.
Use `PASS`, `FAIL`, or `BLOCKED` for code quality and acceptance.
Carry unresolved finding IDs forward until the reviewer closes them.
The linked implementation review records each acceptance checkpoint, its result, and the supporting evidence or reason.

### Example history

1. Contract review `002` asks for a reopen check, so proposal `003` adds it and review `004` accepts that hash.
2. Implementation review `006` finds the redaction disappears after reopen (`F-1`), and handoff `007` supplies a fix.
3. Review `008` records `BLOCKED` pending fixture restoration by the implementer.
4. After the implementer restores the fixture, review `009` records the retry on the candidate from `007`.
