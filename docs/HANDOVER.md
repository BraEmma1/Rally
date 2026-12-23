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

## B05 Event Operations integration — 2026-12-10 UTC

- **Agent and handoff state** — Claude Code implemented B05 and released the
  branch for independent review. No other editor was active on it.
- **Branch and base** — `feat/event-operations-integration` from `development`
  at `45f01f33865ae0d5c2ca45e4725891b8a7736147` (B04 merged as #112). No
  earlier B05 branch or PR existed locally or on GitHub. Verify the current
  HEAD with Git.
- **Worktree** — primary checkout. `.impeccable/config.json`,
  `design-reference/` and `docs/test-data/` predate this task, belong to the
  owner and stay uncommitted.
- **Completed** — the event Operations tab, Operations Overview and dashboard
  summary read live B01–B04 records behind `VITE_RALLY_LIVE_OPERATIONS`, which
  also requires the Departments, Tasks and Approvals flags. No migration and no
  new database function. Sample Operations moves to `/organizer/sample-operations`
  when the flag is on; sample events are no longer bound to real events' Operations tab.
- **Verification** — unit, TypeScript, builds with the flag on, off and alone,
  27 PGlite SQL suites, B03 and B04 native PostgreSQL race schedules, every
  `departments-preview.cjs` mode and the full browser suite. Four
  `workspace-switcher` `[account]` checks, the `event-manager-access` "Beta
  Forum" crash and intermittent `event-manager-assignment` checks also fail on
  unmodified `development`. Hosted behavior is unverified.
- **Delivery state** — implementation committed and pushed in a draft PR to
  `development`. Not merged or deployed. No hosted migration is required.
- **Exact next action** — independently review the draft PR. Then, with owner
  approval, enable the four live flags in the development deployment and
  verify Event Operations as an owner, an admin and an assigned event manager.

## B06 Finance Management backend — 2026-12-10 UTC

- **Agent and handoff state** — Claude Code implemented B06 and released the
  branch for independent review. No other editor was active on it.
- **Branch and base** — `feat/finance-management` from `development` at
  `916e24c` (B05 merged as #113). No earlier B06 branch or PR existed locally
  or on GitHub; the only earlier Finance work is the sample module (#104).
  Verify the current HEAD with Git.
- **Worktree** — primary checkout. `.impeccable/config.json`,
  `design-reference/` and `docs/test-data/` predate this task, belong to the
  owner and stay uncommitted.
- **Completed** — migration `20261204000000_finance_management.sql` (budgets,
  allocations, expense requests and decisions, expenses and settlements,
  revenue, append-only history) with RLS reads and one write RPC,
  `change_event_finance`. The six Finance screens and the event Finance tab
  read live records behind `VITE_RALLY_LIVE_FINANCE`, which also requires
  `VITE_RALLY_LIVE_DEPARTMENTS`. Sample Finance moves to
  `/organizer/sample-finance` when the flag is on. B07 Procurement was not
  started.
- **Verification** — unit tests, TypeScript, builds with the flag on and off,
  28 PGlite SQL suites (11 B06 groups), the B03, B04 and B06 native PostgreSQL
  race suites, `tests/browser/live-finance.cjs` in dev and `--production`
  modes, the `departments-preview.cjs` modes and the full browser suite (see
  the PR for results and known pre-existing failures). Hosted behavior is
  unverified.
- **Delivery state** — implementation committed and pushed in a draft PR to
  `development`. Not merged or deployed. The migration is not applied to any
  hosted project.
- **Exact next action** — independently review the draft PR. Then, with owner
  approval, apply the B06 migration to rally-dev, enable
  `VITE_RALLY_LIVE_FINANCE` with `VITE_RALLY_LIVE_DEPARTMENTS` in the
  development deployment, and verify Finance as an owner, a second admin and an
  assigned event manager.

## B06 review corrections — 2026-12-10 UTC

- **Agent and handoff state** — Claude Code addressed the six findings of the
  independent review of draft PR #114 on `feat/finance-management` and released
  the branch for another independent review. No other editor was active on it.
- **Base** — the B06 commit `1d683f6` on `feat/finance-management`; the
  corrections are a follow-up commit on the same branch. Verify the current
  HEAD with Git.
- **Worktree** — primary checkout. `.impeccable/config.json`,
  `design-reference/` and `docs/test-data/` belong to the owner and stay
  uncommitted.
- **Completed** — the unapplied B06 migration was corrected in place:
  `get_finance_snapshot(uuid)` (SECURITY INVOKER, STABLE) returns every finance
  record set from one statement, and the app reads finances only through it;
  creations are idempotent per client-chosen id (forms keep one id per record
  and reconcile unconfirmed writes from a fresh snapshot); payment and receipt
  dates follow `finance_business_date()` (Ghana, Africa/Accra) instead of
  `current_date + 1`; settlement wording now says a settlement always records
  the approved amount; overspending and unbudgeted spending are judged per
  event before events are combined. The correction flake was traced to dialog
  focus moving after open (including the StrictMode effect re-run returning
  focus to the opener) and fixed in the shared preview dialog, with a
  deterministic regression check.
- **Verification** — see the PR for results. Hosted behavior is unverified.
- **Delivery state** — committed and pushed to draft PR #114. Not merged or
  deployed. The migration is not applied to any hosted project.
- **Exact next action** — independently review the corrections. Then, with
  owner approval, apply the B06 migration to rally-dev, enable
  `VITE_RALLY_LIVE_FINANCE` with `VITE_RALLY_LIVE_DEPARTMENTS` in the
  development deployment, and verify Finance as an owner, a second admin and an
  assigned event manager.

## B06 review round 2 — 2026-12-10 UTC

- **Agent and handoff state** — Claude Code resolved the one remaining finding
  of the second independent review of draft PR #114 and released
  `feat/finance-management` for review. No other editor was active on it.
- **Base** — the review-correction commit `d28a885`; the fix is a follow-up
  commit on the same branch. Verify the current HEAD with Git.
- **Completed** — `useFinanceWorkspace` now awaits reconciliation inside the
  write lock, so the lock and pending state stay held until an unconfirmed
  write's outcome is established. Creation reconciliation confirms a write only
  when this person's creation history entry (or, outside the loaded history,
  the stored record and its creator) matches the payload's details, as the
  database's replay check does; an id already used with other details is
  reported, not confirmed. The browser stub records creation details as the
  database does, and two regression checks use a delayed confirming read.
  No migration, financial rule or authorization change.
- **Delivery state** — committed and pushed to draft PR #114. Not merged or
  deployed. The migration is not applied to any hosted project.
- **Exact next action** — independent review; then, with owner approval, the
  rally-dev steps listed in the previous entry.

## B07 Procurement Management backend — 2026-12-10 UTC

- **Agent and handoff state** — Claude Code built B07 on
  `feat/procurement-management` from `development` at `bc868db` (B06 merged)
  and released the branch for independent review. No other editor was active on
  it. No B07 branch existed locally or on the remote before this work.
- **Worktree** — the B07 files are committed. The owner's own uncommitted files
  (`.impeccable/config.json`, `design-reference/`, `docs/test-data/`) are left
  as they were and are not part of the branch.
- **Completed** — migration `20261205000000_procurement_management.sql`
  (suppliers, requests, quotations, decisions, purchase orders with
  organization-scoped numbers, deliveries, payments, counters and history; one
  definer write `change_procurement`; the invoker read
  `get_procurement_snapshot`; `get_finance_snapshot` extended with purchase
  orders; `guard_finance_update` extended). A supplier payment is one B06
  finance expense, and voiding the payment voids that expense in the same
  transaction. Seven live Procurement screens and the event Procurement tab are
  behind `VITE_RALLY_LIVE_PROCUREMENT`, which also needs the Departments and
  Finance flags. Finance lists supplier payments, links to them, and counts open
  orders' unpaid balances as commitments. See `supabase/migrations/README.md`.
- **Tests** — on the dirty tree before commit:
  - every PGlite SQL suite, including `procurement-management.test.mjs` and the
    definer inventory, now at 114
  - all seven native PostgreSQL suites, including
    `procurement-management-concurrency.pg.mjs` (27 checks)
  - `npm run test:unit` (175)
  - `live-procurement.cjs` (17) and `--production` (3)
  - `live-finance.cjs` (19) and `--production` (3)
  - production builds with every live flag on and with every flag off
- **Known limitations** —
  - one purchase order per request
  - no refunds for cancelled orders: payments already made stay as actual
    expenses
  - event managers cannot correct or cancel their submitted requests
- **Delivery state** — committed and pushed to a draft PR targeting
  `development`. Not merged or deployed. The migration is not applied to any
  hosted project.
- **Exact next action** — independent review. Applying the migration to
  rally-dev, enabling the flag, merging and starting B08 each need owner
  approval.

## B07 review corrections — 2026-12-10 UTC

- **Agent and handoff state** — Claude Code fixed the three required findings
  from the independent review of draft PR #115 (at `ea4a3c1`) and released
  `feat/procurement-management` for review again. No other editor was active.
- **Completed** — in the unapplied B07 migration:
  - every recorded or voided delivery or payment advances the purchase order's
    version exactly once, closing or reopening it in the same update, so a
    stale cancellation is refused
  - an order with any unvoided delivery cannot be cancelled; this is checked
    by `change_procurement` and by the deferred order check at commit, and
    deposits still stay actual expenses
  - PO numbers keep at least four digits without truncation (`PO-9999`, then
    `PO-10000`)
- **Interface and scope** — the order screen explains why an order with
  deliveries cannot be cancelled. No refunds, returns or partial cancellation were added. Authorization,
  approval, Finance, idempotency and history rules are unchanged.
- **Delivery state** — committed and pushed to draft PR #115. Not merged or
  deployed. The migration is not applied to any hosted project.
- **Exact next action** — independent review.

## Login page redesign — 2026-12-23 UTC

- **Agent and handoff state** — Claude Code built the redesign on
  `design/login-redesign` from `development` at `92b16f1`, in its own worktree,
  and released the branch for review. No other editor was active on it.
- **Completed** — the login page is a split screen: the sign-in form on the
  left and an event photograph with the "Bring people together." message on
  the right (hidden below the `lg` breakpoint). The photo is served from
  `public/auth/` as WebP. At the owner's direction LinkedIn sign-in is removed
  from login, sign-up and `AuthContext`, and `LinkedInButton` is deleted;
  Google is the only social sign-in. LinkedIn profile-link fields are
  unchanged. Sign-in, invitation and organizer sign-up behaviour is unchanged.
- **Verification** — TypeScript and a production build pass. The page was
  checked in a browser at 1440×900 and 390px against a placeholder Supabase
  URL. Sign-in itself and the unit and browser suites were not run.
- **Delivery state** — committed and pushed in a draft PR to `development`.
  Not merged or deployed. No migration.
- **Exact next action** — review. Disabling the LinkedIn provider in the
  hosted Supabase project is a separate owner action.
