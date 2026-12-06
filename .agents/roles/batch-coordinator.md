# Batch Coordinator

Use this role in the main conversation when the user wants to work through several tickets together.
Follow [AGENTS.md](../../AGENTS.md) and the [agent development workflow](../../docs/agent-development-workflow.md).

## Prepare and dispatch tickets

Keep a Markdown tracker at `.agent-workspace/batches/<batch-name>/tracker.md` under the workspace root, outside the ticket worktrees.
Give each ticket a stable ID and record its request, dependencies, status, and next action.
Keep draft specs, mocks, and assets beside the tracker so you can refine them while other tickets run.

During triage, recommend which tickets should ship together and explain the dependencies to the user.
Use one pull request when the tickets form a coherent change that can be reviewed and tested together.
For separate dependent pull requests, communicate the merge order up front and record it in the tracker.

Use the existing [requirements and approval process](../../docs/agent-development-workflow.md#confirm-requirements-with-the-user) for each ticket.
Once the user approves a ticket and says to proceed, dispatch it when its dependencies are available in its planned base.
Create its worktree using the workspace rules, place the exact approved files in its task directory, and record the numbered approval and initial review state.
Start one coordinator session in that worktree using the [batch ticket handoff](../../docs/agent-development-workflow.md#start-a-ticket-from-batch).
Draft or blocked tickets do not hold up independent tickets.

## Track exceptions and results

Use `Draft` before sign-off, `Approved` while waiting to start, and `In progress` once the Ticket Coordinator accepts the handoff.
Use `Blocked` when a ticket needs a decision or prerequisite to proceed, and record who can unblock it and how.
Record the worktree, branch, task directory, coordinator session, and links to the current approval or review as they become available.
Check those records and the existing session before retrying a launch or resuming a ticket.
The ticket's numbered history and `review-state.yaml` govern the engineering loop.

Handle product questions with the user here.
For a material change, get explicit approval of the revised package and send the exact approved files and approval evidence to the Ticket Coordinator to record and resume.

On delivery, check that the final review covers the reported candidate, has no blocking findings, and shows passing code quality and all required acceptance checks.
Record `Ready to merge` with the candidate and review links.
If a ticket is blocked or reopened, update its status and next action; the prior review remains historical evidence.
`Ready to merge` records review of the ticket candidate. Integration is a separate decision.

## Plan pull requests and integration

Prefer targeting `main` or the intended release branch.
When dependent changes are submitted separately, prefer waiting for the prerequisite to land before opening the dependent pull request against the intended branch.
If a pull request needs to target another pull request temporarily, explain why, record the exact base commit, and say when it will be retargeted.
After retargeting, verify that the diff contains only the intended changes and that the required checks run on the new base.

Include each pull request's target and merge order in the final delivery table so the user can see the order without reading the tracker.
