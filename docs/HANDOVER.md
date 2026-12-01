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

- **Agent and handoff state** — Codex prepared the documentation for final
  independent review.
- **Branch and reviewed reference** — `docs/multi-agent-development`. The first
  independent review covered commit
  `9309bbfef159ac513d8a8e3b67d43257c5c952fd`. Verify the current HEAD and
  working tree with Git. Use the current PR head for final review.
- **Completed** — the initial documentation was committed and pushed in
  [draft PR #99](https://github.com/BraEmma1/Rally/pull/99). The private local
  checkpoint mechanism is established. Codex verified local read and write
  access. Claude Code access remains unverified.
- **Review corrections** — independent review identified three documentation
  corrections. This checkpoint reflects the delivery state, the architecture
  uses source-defined account statuses, and the development rules require
  positive hosted-environment identification and confirm owner merge control.
- **Scope and approvals** — the follow-up covers these three documentation files.
  Merge approval remains outstanding.
- **Exact next action** — independently review the three corrections at the
  current PR head and report findings to the owner. Keep the PR in draft
  pending that review and the owner's decision.
