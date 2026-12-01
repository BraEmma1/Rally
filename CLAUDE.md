# Rally instructions for Claude Code

Use this file as the Claude Code entry point in VS Code. Recheck the shared
instructions when a resumed or compacted session lacks the current task context.

## Start each task

1. Read this file.
2. Read the [development rules](docs/DEVELOPMENT_RULES.md).
3. Read the [project status](docs/PROJECT_STATUS.md).
4. Read the latest [handover](docs/HANDOVER.md) for the task and its private checkpoint, if one exists.
5. Before any write, verify the actual repository root, remote, branch, commit,
   working tree status and active worktree. Use git rev-parse --show-toplevel,
   git remote -v, git branch --show-current, git rev-parse HEAD,
   git status --short --branch and git worktree list. Confirm the intended
   remote is BraEmma1/Rally on GitHub. Stop before writing if this is the
   wrong repository or its identity cannot be established. The open VS Code
   folder alone does not establish repository identity.
6. Reconcile the handover with Git and source. Identify unfinished work and
   ownership of local changes. Check the shared checkpoint and coordinate with
   the other editor to establish whether anyone is editing this branch or
   worktree. Stop writes while ownership is unclear or another editor is active.
7. Check the task against the [architecture](docs/ARCHITECTURE.md) and applicable
   approved private decisions. Flag conflicts for the owner before changing the affected area.

Record a checkpoint before long verification, after meaningful milestones and
before ending or handing off. Follow the shared handover process and approval rules.
