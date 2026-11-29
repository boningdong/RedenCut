# Agent development workflow

A user request becomes an agreed contract, a reviewed change, and a record of the decisions and evidence.

All roles follow [AGENTS.md](../AGENTS.md), the [coding standards](coding-standards.md), and the [architecture standards](architecture-standards.md).

## Roles

- The [planner](../.agents/roles/planner.md) confirms the product spec with the user and handles product questions.
- The [implementer](../.agents/roles/implementer.md) owns the contract, technical plan, implementation, and fixes.
- The [reviewer](../.agents/roles/reviewer.md) reviews the contract, checks code quality, and independently verifies acceptance.

## Start the task

### Set up the worktree and sessions

The main conversation with the user owns coordination.
When the task needs a planner, that same session takes the planner role and stays the user's point of contact through sign-off, any later product questions, and final delivery.
The coordinator creates a worktree using the workspace rules.
The task directory is `<worktree>/.agent-workspace/<task-name>/`, the folder containing `contract.md`, `review-state.yaml`, and `history/` for that task.
Initialize `review-state.yaml` there with the request and first actor.

The coordinator starts separate subagent sessions named **Implementer** and **Reviewer** and gives each agent its role file, absolute worktree and task paths, and the original request or a link.
If the launch tool has no name field, put the exact role name in its visible label or description, such as the `description` field of OpenCode's subagent tool.
If the agent tool cannot load local files, the coordinator forwards the contents of the role file when bootstrapping the agents.
Each role reads its instructions, this workflow, and existing task records on startup.

### Two roles

For a fix with a clear expected result, start the implementer and reviewer.
The original request defines the requirement, so the implementer drafts the contract directly from it.

If either role flags a product choice, the coordinator pauses the affected work and takes the choice to the user.
If the scope or expected behavior needs a spec, the main session takes the planner role and follows the three-role path.

### Three roles

For a feature or a change with product decisions to make, the main session reads the planner role file and leads requirements discussion directly with the user.
The implementer and reviewer wait for the requirements handoff in their separate sessions.

### Confirm requirements with the user

For tasks with a planner, the planner discusses requirements with the user over as many rounds as needed and updates `product-spec.md` as decisions are made.
The planner and user can revise the spec and UI mocks together throughout those rounds.
When ready for sign-off, the planner presents the current spec and any UI mocks or other visual references together.
The user explicitly approves them as one package and confirms implementation can proceed.
Answering the last open question does not count as a go-ahead.

For work that changes the UI design, keep the working visual reference in the task directory beside `product-spec.md` and link it from the spec.
Use a mockup, prototype, or annotated screenshot, and identify the surfaces and states it covers.
Name an HTML mock `ui-mock.html` when no label is needed, or `ui-mock-<label>.html` to distinguish mocks, for example `ui-mock-timeline.html`.

The reference guides the visual implementation; `product-spec.md` governs the intended behavior.
Get fresh approval if the intended design materially changes.

After confirmation, the planner creates one numbered product approval directory in `history/`, such as `001-product-approval/`.
Keep `approval.md` and byte-for-byte copies of the approved spec, visual references, and any local assets required to render them together in that directory.
In `approval.md`, link to or quote the user's confirmation and record each file's task-relative working path, retained copy, and SHA-256 hash.
The copies let the implementer and reviewer verify the agreed version and let later reviews recover the exact spec and design after the working files change.
Keep prior approval directories intact when revising the working files.
The planner updates `review-state.yaml` to the `contract` stage, sets the implementer as the next actor, clears `wait_condition`, and sends the implementer and reviewer the spec and approval entry.
The task stays in `requirements` until this handoff, and the implementer verifies the current spec and UI reference files against the approval hashes before drafting the contract.

## Coordinate work through delivery

The main session coordinates the Implementer and Reviewer from the approved requirements handoff, or from the start of the contract stage for a two-role fix, through final delivery.
It monitors proposal, review, and implementation handoffs and routes the next action after each one.

Use the harness's handoff or session outcome notifications, including idle events, or its native wait when supported and allowed.
In OpenCode, background subagent callbacks automatically re-enter the parent session when a worker goes idle.
The coordinator can end the current turn to await a callback without marking the task complete or asking the user to resume it.
Do not poll for worker status in OpenCode or use polling where the harness forbids it.

On a handoff, session outcome, or recorded resume trigger, read `review-state.yaml` and the [numbered history](#write-the-numbered-history).
If they disagree, use the numbered history to recover the current stage, next actor, and exact entry for the next action.
Honor a deliberate pause, such as a requested user approval or a blocked prerequisite, until its recorded `wait_condition` or resume trigger is met.

For a runnable next action, leave any queued or running dispatch in place, even if a notification is repeated.
If the action has no active dispatch, send it to the recorded next actor.
Resume that actor's worker session if it went idle unexpectedly and can be resumed.
If the worker session is missing, ended, or cannot be resumed, recreate it under the same **Implementer** or **Reviewer** name or visible label, with the original role and task context, the relevant numbered entry links, and the next action.
Handle these recoveries without user intervention.
An idle session by itself does not establish completion; apply the [final review gate](#fix-findings-and-finish).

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

`product-spec.md` is the source of truth for scope and expected behavior on three-role tasks.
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

If the user explicitly requests an approval pause, the coordinator presents the accepted proposal before coding and records the user's approval for that exact proposal in `review-state.yaml`.
The implementer waits for that approval only on tasks with a requested pause.

### Handle changes to the proposal

Every changed proposal needs a fresh reviewer decision.
If the work reveals a change to the agreed scope or expected behavior, return that question to requirement definition using the two-role or three-role path above.
On the three-role path, return the task to `requirements` and pause the affected work until the user explicitly confirms the revised requirements and the planner records a new approval entry.
Then update the contract's spec reference and hash and submit a fresh proposal for review.

## Implement and review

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

If the agreed scenarios reveal a gap in the repository's reusable scenario coverage, the reviewer relays the gap and a proposed update to the main session to share with the user.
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

The planner reports the outcome and verification limits to the user on the three-role path.
On the two-role path, the implementer reports them to the coordinator for delivery to the user.

### Reopen after delivery

If the user requests a change to the agreed behavior or visual design after delivery, return the task to `requirements` and keep the prior approval, proposal, handoff, reviews, and evidence.
The planner revises the working spec and any UI references with the user, obtains explicit approval of the new versions, and records a new numbered approval before the next contract and implementation cycle.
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

The main session handles product questions.
On the three-role path, it acts as planner: it applies the agreed spec or asks the user for a new decision.
On the two-role path, it follows the product choice rule above.

For technical disagreements, the coordinator helps the implementer and reviewer resolve the finding using the agreed requirements and the evidence.
If they cannot resolve it, record the technical blocker and what would let them resume.

Keep the affected gate paused until the resolution is linked in a new proposal or handoff and the reviewer clears that gate.

## Preserve and resume the task

### Write the numbered history

Use one increasing sequence across all history file types.

```text
.agent-workspace/<task-name>/
├── product-spec.md                  # Three-role tasks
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

Save each numbered entry before updating `review-state.yaml`.
The author reports the entry link and next action to the coordinator, including any deliberate pause or handoff already sent directly to the next actor.
When the harness returns a background result to the coordinator, include that information in the worker's result.
The coordinator routes the handoff if it has not already been dispatched.

Preserve earlier entries and include the author, date, change or decision, exact entry answered, evidence links, and next actor or resume trigger in each new entry.

Save snapshots and evidence under the task directory or link to them from the numbered entries.

### Resume after an interruption

On return, compare `review-state.yaml` with numbered history, which takes precedence if the state is stale or missing.
Rebuild the state from the latest entry and its links to the exact proposal, handoff, and review it depends on.
If no entries exist, the coordinator can restore the initial state from the original request.
On tasks with a planner, verify the current spec and UI reference files against the latest numbered approval before resuming contract drafting or coding.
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

While the planner is waiting for the user's explicit confirmation of the current spec, set `stage: requirements`, `next_actor: user`, and a `wait_condition` describing the confirmation needed.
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
