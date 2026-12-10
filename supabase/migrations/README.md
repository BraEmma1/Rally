# Migration history — repository vs Supabase

The version numbers in this directory **do not match** the versions recorded in
the Supabase project. The schemas agree; the numbering does not. This file is
the mapping, and it exists so that nobody tries to "fix" the difference with a
command that would re-run 50 migrations against production.

Verified 2026-10-15 by comparing every repository file against the `statements`
column of `supabase_migrations.schema_migrations`, normalised identically on
both sides (unescape `\r`/`\n`, strip block and line comments, drop semicolons,
collapse whitespace). "Identical" below means the normalised SQL hashes match.

## Rules

1. **Never run `supabase db push` against production.** The CLI applies local
   versions the remote has not recorded. 51 of the files here carry a version
   production has never seen, so a push would attempt to re-run them all.
2. **Never run `db reset` or `migration repair` against production.**
3. New migrations are forward-only. Do not edit a file that has already been
   applied anywhere — add a new one.
4. A migration provisions schema and controlled data. It never creates a
   reusable login, never writes an account past its approval state, and never
   disables a trigger.

## B03 task management

`20261202000100_task_management.sql` follows B01 department management.
The migration adds organization tasks, checklist items, and an immutable
activity log that includes comments and progress updates. The client reads
through RLS and writes through `change_organization_task`. New task writes
take their actor from the authenticated session.

- Owners and admins manage tasks for their organization. Event managers manage
  tasks for events they can manage. The event selected on creation fixes the
  audience for the task and its history.
- Active members can start, comment on, and update their assigned tasks. An
  event-linked task also requires existing event access. Department membership
  and leadership grant no task visibility. Direct assignment requires active
  organization membership. Combining department and staff also requires
  membership in that department.
- Assignment pickers use an active staff projection scoped to the chosen event
  and department. Owners and admins may see eligible department members. Event
  managers may check their own department eligibility through the picker.
- Removing a member from a department or organization clears the affected
  individual assignment and records the change. Archived departments retain
  existing links and reject new assignments. Archived events preserve task
  history and make their tasks read-only. Restoring an event restores ordinary
  task operations for authorized members.
- B03 allows starting a To Do task and lets managers move In Progress back
  to To Do. Submission, review, and approval remain reserved for B04.

Keep `VITE_RALLY_LIVE_TASKS=0` until the migration is applied and verified in
the intended environment. The loopback sample task scenarios have their own
routes when the flag is enabled.

## B04 task submissions and approvals

`20261203000000_task_submissions.sql` adds versioned submissions to B03.
The current assignee submits completed work or a correction. A different
authorized reviewer can approve it or request changes with feedback. The RPC
locks the same authority rows as B03 before locking the task and latest
submission. A partial unique index permits one pending version per task.
Each resubmission inserts a new version and retains the previous decision.

Pending submissions stay reviewable by an independent owner, admin, or scoped
event manager after the assignee loses access. A reviewer can request changes,
after which management can reassign the task and the replacement can submit a
new version. Self-review remains prohibited. Archived events remain read-only
until restored. Department leadership confers no review authority.

Supporting materials are HTTPS links. Rally protects their visibility with task
RLS. File access remains under the source provider's sharing settings. The
existing private partnership buckets retain their partnership policies.
Enable `VITE_RALLY_LIVE_APPROVALS` only after applying and verifying B04 in the
intended environment, with `VITE_RALLY_LIVE_TASKS=1`. Standalone demo approvals
remain isolated.

B05 Event Operations adds no migration. It reads the B01–B04 tables through
their existing RLS and the existing `event_team_list` and
`organization_member_directory` RPCs. Enable `VITE_RALLY_LIVE_OPERATIONS` only
with `VITE_RALLY_LIVE_DEPARTMENTS`, `VITE_RALLY_LIVE_TASKS` and
`VITE_RALLY_LIVE_APPROVALS` enabled in an environment where B01–B04 are applied.

## B06 finance management

`20261204000000_finance_management.sql` follows B04 and needs B01 (it attributes
spending to departments). It adds six tables, all in GHS, with amounts as
integer pesewas between 1 and 100,000,000,000 (GHS 1,000,000,000.00):

- `event_budgets`: one approved budget per event, with a `version` for
  optimistic concurrency.
- `event_budget_allocations`: one row per department and category, from the
  existing Finance categories. A deferred constraint trigger keeps the total
  allocated at or below the event budget.
- `finance_expense_requests`: Pending, Approved, Rejected or Settled. A
  decision records its reviewer, time and comment. The reviewer must differ
  from the requester.
- `finance_expenses`: direct expenses, and settlements of approved requests
  (`source = 'request'`). A partial unique index allows one live settlement per
  request. A deferred trigger keeps a Settled request and its live settlement in
  step, so settlement converts the commitment into an actual expense in one
  transaction and never counts it twice.
- `finance_revenue`: expected revenue from the existing revenue sources, and
  receipt confirmation.
- `finance_activity`: an append-only history of every change, with the actor,
  reason or comment, and the record before and after.

Every relationship (event, department, request) uses a composite foreign key
that includes `organization_id`, so a record cannot point into another
organization. Payment and receipt dates use the Ghana business date
(`finance_business_date()`, Africa/Accra, UTC+0 without daylight saving): they
may be today or earlier there, whatever the server or session time zone. Expected
revenue dates may be in the future. Nothing is deleted: expenses and revenue are
corrected (with a reason) or voided (with a reason and the voider), and voided
records stay visible but count in no total. A settlement always records the
approved amount, department and category, and a correction may change only its
description and payment date. Voiding a settlement returns its request to
Approved, and settling it again records the same approved amount; there are no
partial settlements and an approved request is never changed. Guard triggers refuse
deletes, edits to a voided record, changes to a decided request, edits to the
history, and every update that does not advance `version` by one.

Clients have SELECT on the six tables under RLS. Owners and administrators read
their organization's finances. Everyone else reads only the expense requests
they submitted, and those requests' history. The app reads through
`get_finance_snapshot(uuid)`, a `SECURITY INVOKER` function (so the same
policies decide every row) that returns all six record sets from one statement,
and therefore one MVCC snapshot: a settlement or void committing during the read
cannot make the totals count an amount twice or not at all. Every write goes through
`change_event_finance(uuid, text, jsonb)`, which takes the actor from the session,
locks the authority rows in the B03/B04 order (department, event, account,
membership, department link, event assignment) before the finance record, and
refuses archived events. Creating an expense, request or revenue record is
idempotent per client-chosen id: the same person resending the same creation (for
example after a lost response, or concurrently) gets the original id back with no
second record or history entry, and any other reuse of the id is refused. Owners
and administrators manage budgets, expenses,
reviews, settlements and revenue. An event manager may submit a request for an
event they manage, against a department assigned to that event. Department
leadership grants nothing.

Enable `VITE_RALLY_LIVE_FINANCE` only with `VITE_RALLY_LIVE_DEPARTMENTS`, in an
environment where B01 and B06 are applied and verified. The sample Finance module
stays on `/organizer/sample-finance` in the loopback unified workspace.

## B07 procurement management

`20261205000000_procurement_management.sql` follows B06 and needs B01 and B06.
It adds nine tables. Amounts are GHS integer pesewas between 1 and
100,000,000,000, and quantities are whole units between 1 and 1,000,000. The
service categories stay the existing eight (Catering, Audiovisual, Venues,
Printing, Branding, Security, Photography, Logistics), and each maps to its
existing Finance category.

- `procurement_suppliers`: the organization's suppliers. Names are unique among
  active suppliers, ignoring case and repeated spaces. A supplier is deactivated with a
  reason, never deleted, and can be reactivated.
- `procurement_requests`: Pending, Approved, Rejected, Ordered or Cancelled. Each
  request names an event, a department assigned to that event, a category, a
  quantity, an estimated total and a required date. It also records the selected
  quotation.
- `procurement_quotes`: quotations from active suppliers in the request's
  category. Each has a quantity, total, delivery date and terms. A quotation is
  corrected or voided with a reason.
- `procurement_decisions`: approvals and rejections, each with a comment. An
  approval stores the exact quotation, supplier, quantity and amount it
  authorizes. A partial unique index allows one standing decision per request.
  Changing a request, its selected quotation or the selection supersedes the
  approval (the decision row stays, marked superseded) and returns the request
  to Pending. A new decision is then needed. The reviewer must differ from the
  requester.
- `purchase_orders`: issued only from the current approval, and only once per
  request. Each order gets a reference number, unique within the organization
  (`PO-0001`, `PO-0002`, ...; at least four digits, so `PO-9999` is followed by
  `PO-10000`). Numbers are allocated under a row lock in
  `procurement_counters`, so they have no gaps or duplicates.
  - An order is Open, Closed or Cancelled. It closes once fully delivered and
    fully paid, and reopens if a delivery or payment is voided.
  - Cancelling an Open order needs a reason, and is allowed only while the order
    has no recorded (unvoided) delivery, because goods or services already
    received are owed for. This is checked by `change_procurement` and again at
    commit. Deposits already paid stay as actual expenses. There are no refunds,
    returns or partial cancellations.
  - Every recorded or voided delivery or payment advances the order's `version`
    exactly once, closing or reopening it in the same update. A cancellation
    prepared against the earlier version is refused as stale.
- `procurement_deliveries`, `procurement_payments`: partial or complete, in any
  order, so deposits before delivery are allowed. Deferred constraint triggers
  keep the live totals at or below the ordered quantity and the order total, and
  keep the order's status in step with them. Each is voided with a reason.
- `procurement_activity`: an append-only history of every change, with the
  actor, the reason or comment, and the record before and after.

**Finance integration (B06).**

- Requests and quotations are not commitments.
- An Open order's unpaid balance is an outstanding commitment.
- Each supplier payment inserts one `finance_expenses` row in the same
  transaction, so the commitment falls and actual expenses rise by the same
  amount:
  - `source = 'purchase_order'`, with the order's event, department and Finance
    category.
  - `purchase_order_id` and `supplier_payment_id` point back to the order and
    payment. A unique index on `supplier_payment_id` stops the same payment from
    being counted twice.
- Voiding the payment voids that expense atomically. A constraint trigger keeps
  the two in step.
- `guard_finance_update` refuses Finance corrections and voids of these
  expenses. They change only through Procurement.
- `get_finance_snapshot` now also returns `purchase_orders`, with each order's
  paid amount, from the same statement snapshot.
- B06 expense requests and settlement are unchanged.
- There is no separate procurement ledger.

**Access.**

- Clients have SELECT on the tables under RLS:
  - Owners and administrators read their organization's procurement.
  - Everyone else reads only the requests they submitted, and the history of
    those requests. They see no suppliers, quotations, decisions, orders,
    deliveries or payments.
- The app reads through `get_procurement_snapshot(uuid)`, which is
  `SECURITY INVOKER` and returns every record set from one statement.
- Every write goes through `change_procurement(uuid, text, jsonb)`:
  - It takes the actor from the session.
  - It locks the authority rows in the B03–B06 order (departments, event,
    account, membership, department link, event team), then the procurement
    rows.
  - It refuses archived events.
- Owners and administrators may do everything except review their own request.
- An assigned event manager may only submit requests, for events they manage
  and for departments assigned to that event. Department leadership grants
  nothing.
- Creation is idempotent per client-chosen id. The same person resending the
  same creation gets the original back. Any other reuse of the id is refused.
- Edits carry the record's `version`, so a stale correction or review is
  refused.
- Delivery and payment dates are Ghana business dates
  (`finance_business_date()`), and may not be later than today in Ghana.
- Guard triggers refuse deletes, edits to the history, and updates that do not
  advance `version` by one.

Enable `VITE_RALLY_LIVE_PROCUREMENT` only together with
`VITE_RALLY_LIVE_DEPARTMENTS` and `VITE_RALLY_LIVE_FINANCE`, in an environment
where B01, B06 and B07 are applied and verified. The sample Procurement module
moves to `/organizer/sample-procurement` in the loopback unified workspace.

## Why the numbering diverged

The early history was renumbered in the repository into a tidy ladder
(`20260919120000`, `20260919130000`, …) while the database kept its original
wall-clock versions. The re-sequencing is **order-preserving**: sort both sides
and the pairs line up one-to-one in the same relative order, so a fresh
environment applies the same changes in the same sequence.

The partnership phases diverge for a different reason. Phases 3B, 5A, 5B and 6A
were developed on stacked branches that never reached `development`, and their
files are dated *after* phase 1 and 3A **as this repository numbers them**
(`20261004000000` / `20261005000000`). Production numbers phase 1 and 3A
earlier (`20261002124140` / `20261002131727`), so the production versions of
3B–6A sort *before* their own prerequisites here. **They therefore keep their
forward-dated repository versions** — renaming them to the production versions
would break a fresh deployment.

## Mapping

| Repository version | Supabase version | Migration | Content |
| --- | --- | --- | --- |
| `20260919120000` | `20260919100638` | add_profile_access_functions | consolidated |
| `20260919120100` | `20260919100704` | add_notification_functions | consolidated |
| `20260919120200` | `20260919100724` | add_event_id_foreign_keys | identical |
| `20260919120300` | `20260919100738` | add_event_registration_functions | consolidated |
| `20260919130000` | `20260919103223` | revoke_public_profile_read | identical |
| `20260919130100` | `20260919103229` | remove_permissive_notification_insert | identical |
| `20260919130200` | `20260919103237` | remove_auto_confirm_email | consolidated |
| `20260919130300` | `20260919103244` | enforce_safe_urls | identical |
| `20260919130400` | `20260919103252` | restrict_avatar_uploads | identical |
| `20260919130500` | `20260919103300` | restrict_event_registration_visibility | identical |
| `20260919140000` | `20260919185126` | org_core_tables | identical |
| `20260919140100` | `20260919185238` | event_organization_fields | identical |
| `20260919140200` | `20260919185304` | org_authorization_helpers | identical |
| `20260919140300` | `20260919185337` | org_rls_foundations | identical |
| `20260919150000` | `20260919194744` | account_type_foundation | identical |
| `20260919150100` | `20260919194807` | account_type_administration | identical |
| `20260919150200` | `20260919194841` | organization_access_rules | identical |
| `20260919150300` | `20260919194906` | authorization_hardening | identical |
| `20260919150400` | `20260919195006` | lock_contact_consent_columns | identical |
| `20260920000000` | `20260920002025` | organizer_phase_b_organization_rules | identical |
| `20260920000100` | `20260920002148` | organizer_phase_b_team_rpcs | identical |
| `20260921000000` | `20260920183623` | organizer_event_security | identical |
| `20260921000100` | `20260920183726` | organizer_event_rpcs | identical |
| `20260921000200` | `20260920183805` | organization_people | identical |
| `20260922000000` | `20260920200423` | event_check_in | identical |
| `20260922000100` | `20260920200442` | event_activity_counts | identical |
| `20260922000200` | `20260920200510` | event_networking_context | identical |
| `20260922000300` | `20260920202239` | undo_event_check_in | identical |
| `20260923000000` | `20260920213544` | event_manager_assignment | consolidated |
| `20260923000100` | `20260920213639` | email_organization_invitations | identical |
| `20260924000000` | `20260920215841` | attendees_may_join_organization_teams | identical |
| `20260925000000` | `20260920230758` | invitation_email_delivery | identical |
| `20260926000000` | `20260920234217` | event_networking_analytics | consolidated |
| `20260927000000` | `20260923142830` | messaging_foundation | consolidated |
| `20260928000000` | `20260923150301` | my_organization_access | consolidated |
| `20260929000000` | `20260923190355` | event_sessions | identical |
| `20260929000100` | `20260923215214` | revoke_truncate_and_grant_agenda_read | identical |
| `20260930000000` | `20260923221317` | event_session_bookmarks | identical |
| `20261001120000` | `20261001020524` | mark_conversation_read_only_when_new | identical |
| `20261001140000` | `20261001025508` | event_session_author_is_the_caller | identical |
| `20261002000000` | `20261001080031` | event_speakers | consolidated |
| `20261003000000` | `20261001104514` | event_exhibitors | consolidated |
| `20261004000000` | `20261002124140` | event_partnerships_phase_1 | consolidated |
| `20261005000000` | `20261002131727` | partnership_invitations_phase_3a | consolidated |
| `20261005000100` | `20261002131805` | partnership_invitation_email_payload_view | identical |
| `20261005000200` | `20261002133909` | partnership_invitation_payload_expose_queue_status | identical |
| `20261006000000` | `20261003003255` | partnership_invitation_review_phase_3b | identical |
| `20261007000000` | `20261003004933` | event_partnership_packages_phase_5a | identical |
| `20261008000000` | `20261003012225` | event_partnership_documents_phase_5b | identical |
| `20261009000000` | `20261003091251` | sponsor_partnership_workspace_phase_6a | identical |
| `20261009000100` | `20261003091919` | sponsor_membership_requires_active_account_phase_6a | identical |

Sixteen further migrations carry the **same version on both sides**: the
thirteen `20260918…`–`20260919015236` files that opened the project, plus
`20260920225452` (event banner bucket), `20261001012432` (broadcast read
receipts) and `20261003115854` (see below). All sixteen are content-identical
except the tombstone.

## "Consolidated" files

Twelve repository files hold the **final** state of a migration that production
reached in two or more steps. The end state is the same; the repository gets
there in one statement set. These production versions therefore have no file of
their own, by design:

| Production version | Migration | Folded into |
| --- | --- | --- |
| `20260919101045` | revoke_anon_execute_on_scoped_functions | `20260919120000`, `20260919120100`, `20260919120300` |
| `20260923150423` | my_organization_access_full_row | `20260928000000_my_organization_access.sql` |
| `20261002132125` | partnership_representative_guard_precision | `20261005000000_partnership_invitations_phase_3a.sql` |
| `20261002132350` | partnership_link_guard_null_logic_fix | `20261005000000_partnership_invitations_phase_3a.sql` |

One production version is **superseded** rather than folded in:

| Production version | Migration | Superseded by |
| --- | --- | --- |
| `20260920213835` | event_read_policy_insert_returning_fix | `20261010000000_restore_event_read_policy_to_production_form.sql` |

`20260921000000_organizer_event_security.sql` still creates
`read_own_organization_events` in its original, looser form. Rather than edit a
migration that has already run, `20261010000000` recreates the policy in the
form production actually enforces. Against production it is a no-op.

## `20261003115854_create_test_sponsor_account.sql.sql`

A **deliberate tombstone**. It once provisioned two reusable identities with
hardcoded passwords and ran against production (audit finding R-03). The file is
emptied rather than deleted so that the version stays present on both sides;
emptying it also removed a fresh-environment failure, because the original
inserted into `event_partnerships` at a point in this repository's ordering
where that table does not yet exist. It is the one aligned version whose content
intentionally differs from production. Do not restore it.

## Development project (rally-dev) — recent migrations

Migrations applied to the **rally-dev** project through the Supabase MCP are
recorded under the wall-clock time they were applied, not the repository
version. The content is identical; only the recorded version differs, in the
same relative order. Production has **not** received either of these.

| Repository version | rally-dev recorded version | Migration | Content | Production |
| --- | --- | --- | --- | --- |
| `20261021000000` | `20261023141059` | restrict_admin_partnership_access | applied from this file | not applied |
| `20261022000000` | `20261023161508` | event_host_for_attendees | identical (verified by normalised-SQL comparison) | not applied |
| `20261024000000` | `20261023234941` | connection_requests | identical (verified by normalised-SQL hash) | not applied |

Do not rename the repository files to the recorded versions: the repository
number is the one fresh environments use, and it keeps the intended order. Apply
to production through the owner's own process, never with `supabase db push`
(rule 1 above).

### Applied outside migration history: `20261026000000_event_registration_flow.sql`

This migration is **not recorded** in rally-dev's migration history (checked
read-only with `list_migrations` on 2026-11-04), yet its schema **is present**.
The SQL was evidently run outside the tracked history (for example through the
Supabase SQL Editor).

On 2026-11-04, read-only catalog queries against rally-dev were compared with a
replay of this repository's migrations on PGlite. Hashes were identical for the
18 related function definitions (including `SECURITY DEFINER` and
`search_path`), and for the constraints, indexes and columns of
`event_registration_questions` and `event_registration_answers` and the triggers
on `event_registrations` and `events`. The policies on `events`,
`event_registrations` and `event_team`, the `notifications` type constraint, the
row-level-security flags, and the table, column and `EXECUTE` grants were
compared as listings and matched. The schema is therefore **equivalent to this
file**. Both registration tables hold no rows.

What this does and does not mean:

- The history row for this migration is **missing**. This table does not list it
  as recorded, and it must not be read as recorded.
- Do **not** re-apply the file blindly. It is not idempotent (its
  `CREATE TRIGGER` statements are not `IF NOT EXISTS`), so a second run fails or
  duplicates.
- A controlled reconciliation of the migration history is **pending**. Do not
  edit `supabase_migrations.schema_migrations` by hand or run
  `supabase migration repair` without the repository owner's approval (rule 1
  above).
- Production was not inspected, and nothing here says whether production has
  this migration.

### B01 Department Management

`20261202000000_department_management.sql` adds department, member, and event assignment
tables with organization-scoped foreign keys. Existing memberships and events remain
the source records.

The authenticated API grants SELECT on the three tables under RLS. Owners and admins
can read the full directory. Event managers can read departments linked to events
they manage and those event assignments. `change_organization_department(uuid, uuid,
text, jsonb)` is the authenticated write RPC, restricted to active organization
owners and admins. The frontend uses `VITE_RALLY_LIVE_DEPARTMENTS` as an opt-in after
migration application and verification.
