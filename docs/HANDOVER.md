# Rally development handover

Use one repository-safe checkpoint per active task or branch. Update it at
meaningful milestones that should travel with the branch. Use the shared
private local checkpoint for routine switches, in-progress notes and sensitive
details. The owner supplies its location to both agents outside the repository.
Keep that location and its contents out of Git. Existing private decision
records remain canonical. Routine switches require no Git commit.

Before work, follow the startup list in [Claude Code](../CLAUDE.md) or
[Codex](../AGENTS.md). Verify Git and source against the record. Pause edits
if ownership or the active-editor state is unclear. Checkpoint before long
verification, after meaningful milestones and before ending. Record which
agent has released or acquired the branch and worktree.

## Checkpoint template

- **Date and agent** — UTC timestamp and Claude Code or Codex
- **Active editor and handoff state** — editing or released
- **Worktree status** — clean or staged, unstaged and untracked paths with ownership
- **Branch, HEAD and upstream** — verified branch and full commit SHA
- **Task and objective** — expected outcome
- **Approved scope** — authorized work and exclusions
- **Completed work** — concrete results
- **Outstanding implementation** — ordered remaining items
- **Files changed** — relevant paths and commits, if any
- **Tests and verification** — command, tested SHA or dirty state, outcome and evidence
- **Known risks and blockers** — impact and supporting evidence
- **Pending approvals** — specific actions awaiting approval
- **Delivery state** — implementation, commit, push, merge, deploy, migration application and live verification
- **Exact next action** — first action, target and expected result

## Documentation setup — 2026-12-01 UTC

- **Agent and handoff state** — Codex prepared documentation for owner review.
- **Branch and HEAD** — `docs/multi-agent-development` at
  `81eda94b460e1cc06c2ba4210d60b4132b7e0789`, based on `origin/development`.
- **Scope and worktree** — six authorized documentation paths only, with
  uncommitted edits in an isolated worktree.
- **Completed** — shared rules, architecture, status and handover, plus both agent entry points.
- **Remaining** — owner review and agreement on the shared private checkpoint location.
- **Files** — `CLAUDE.md`, `AGENTS.md`, and the four shared files under `docs/`.
- **Tests and evidence** — documentation review and relative link checks for the
  local diff. No application tests scheduled for this documentation change.
- **Risks and approvals** — hosted behavior is outside scope. No commit, push or
  merge in this assignment. Any follow-on delivery requires owner authorization.
- **Exact next action** — owner reviews the six-file local diff and identifies
  any documentation corrections before authorizing delivery.
