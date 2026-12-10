# Browser suites (stubbed API)

Automated browser checks for the attendee experience. They drive a real Chrome
against the app, with **every Supabase request intercepted and answered from
fixtures** in each suite file.

- No real project is contacted, no database state changes, and **no credentials
  are used or stored**. The "signed-in" session is a fabricated token for a fake
  user id, and the stub treats it as valid.
- These are **mocked** checks. They prove the UI behaves correctly against the
  API contract the fixtures encode. They do not prove the backend (RLS, RPCs)
  behaves that way, so they are not a substitute for a signed-in check against a
  development project.
- Not covered: camera / QR scanning, Safari / WebKit, real devices.

## Run

```bash
npm install
npm run test:browser
```

Needs Google Chrome (or set `CHROME_PATH` to a Chrome / Chromium / Edge binary).
`BASE_URL=http://localhost:5173 npm run test:browser` tests a server you already
started (it must have been started with `VITE_SUPABASE_URL=http://localhost:54321`,
otherwise the stub will not see the traffic). `SHOTS_DIR` sets where screenshots go.

## Suites

| File | Covers |
| --- | --- |
| `events-and-invitations.cjs` | Events search / filter / sort / pagination / counts; invitation Accept and Decline including in-flight, failure and partial success |
| `event-mode-shell.cjs` | Event Mode sidebar, bottom nav, More drawer, tablet layout, signed-out and wrong-account access |
| `dashboard-and-event-mode-pages.cjs` | Dashboard, Event Home (phone), Agenda and Schedule, Speakers, Exhibitors, Directory |
| `connection-requests.cjs` | Connection requests: Connect choice (scan or send a request), send / accept / decline / cancel, the Requests tab, Connections page, notifications, and the fallback when the backend feature is missing |
| `event-registration.cjs` | Registration dialog: organizer-defined form (all five question kinds), validation, the exact answers sent, confirmation, capacity -> waitlist, leaving the waitlist, cancelling, server error mapping, keyboard handling, the Event Detail waitlisted state, phone layout |
| `event-manager-assignment.cjs` | Organizer Team page: assigning and removing a manager's events (payloads, in-flight state, success and error messages, archived events), no controls on owner/admin rows or for a manager caller, failed assignment lookup, phone layout |
| `event-manager-access.cjs` | Organizer event pages (Event detail, Edit, Partner detail) for owner, admin, assigned manager, unassigned manager and a suspended account: the controls offered, direct links vs navigation, archived events (Restore only), a failed and a slow `can_manage_event` check (fail closed, retry), creating events stays owner/admin, no organizer data requested without access, phone layout |
| `event-capacity-counts.cjs` | Edit event form, Capacity field: confirmed and waitlisted counts from the `event_attendee_page` totals (exact request), help text on the confirmed-only minimum, a warning below the confirmed count that does not block saving, the database's refusal shown, counts unavailable, zero counts, no counts on the create form, phone layout |
| `workspace-switcher.cjs` | Organization workspace switching: the list is exactly the memberships `get_my_organization_access` returns, with the person's own role; selecting opens that organization's dashboard / section with its data and nothing of the previous one (including a deliberately slow previous response); sections kept, event pages left; a direct link to an event follows its organization, also when the membership was granted after the list loaded; refresh keeps the choice (stored per person); a membership revoked while the tab was away, or while moving between pages, is noticed and the workspace moves on with a notice; losing every membership; a re-check that finds nothing new changes nothing (an unsaved Settings edit survives, the dashboard reloads nothing); a failed first load and a failed or rejected background re-check; an expired session; two tabs (switching in one, returning to the other, a tab opened later); signing out in another tab; a different person signing in in another tab (each person's workspace and stored choice kept apart, no screen mixing the two); another person's token arriving without a sign-out (the tab follows the new person by itself, nothing of the first); accepting an invitation selects the new organization; Personal for an attendee account; all 9 organizer routes on direct links; keyboard; phone at 390 and 320px (top-bar sheet, More drawer, bottom nav, 44px targets, top bar fits) |
| `auth-session-sync.cjs` | Q-33, every area (personal, organizer, admin): each tab follows the session actually stored. A sign-out or a different person signing in elsewhere, with and without supabase-js's cross-tab message reaching the tab; a stale message that no longer matches storage; rapid switching while the previous person's answers are deliberately slow (they never appear, notifications included); a token refresh or return to the tab for the same person (page and unsaved edit kept); an expired session at start and while open; each person's remembered organization kept apart; no screen showing two people, no request for one person's rows with another's token (profile reads included, since the policy is owner-only); a password-recovery grant relayed from another tab opens the reset screen rather than the marketing page, and the tab that opened the link itself is unchanged |
| `partnership-packages.cjs` | Organizer Partners tab, Packages view: the Partners / Packages switch (Partners and Add Partner stay the default, nothing requested until Packages opens); the list for this event only, in order, with value, deliverable and usage counts, archived packages collapsed; reordering (whole order sent, archived last); creating a package (validation before saving, exact payload, no creator or archive state) and then its deliverables through the shared deliverable form (exact payloads, order); editing details (Save only on a real change, the unsaved-changes guard), editing and removing a template deliverable; Archive / Restore, Delete offered only when unused, the database refusal shown as written; another event and an archived event (read-only, nothing written); phone at 390 and 320px (list, package sheet and nested form fit) |
| `partner-package-selection.cjs` | Add Partner with a package (each wizard adds its company as a new partner on the Partner step): the Package dropdown (this event's active packages only, plus Custom partnership); the prefill of tier label, value, currency and deliverables, read fresh when chosen; editing the terms for one partner; switching packages with and without changes (the replace question, Keep and Escape keep every edit, focus returned); Custom keeps the terms and Clear is explicit; a package archived before it is chosen, or archived / removed between choosing and saving (nothing written, edits kept, Custom saves them); the exact partnership and obligation payloads (package_id plus the organizer's own deliverables, apply_partnership_package never called); the commercial-value wording; Edit Partner unchanged (no dropdown, never sends package_id); phone at 390 and 320px; keyboard and labels |
| `organization-partners.cjs` | The organization partner list: Partners after People in the sidebar, the More drawer and the bottom nav (six items fit at 390 and 320px, each at least 44px); the Partners page (most recent event first, then name, partners without events last; event tags with lifecycle badges; search by name or industry; Show archived; a manager sees only the events they manage and "No events you manage"; empty and failed-load states); New partner (validation before saving, the exact eight-field payload, normalized; the duplicate-name message); the partner page (details, every event the viewer manages, most recent first, with tier, status and "x/y delivered", each opening that event's partnership; Edit with the every-event and archived-events notes and the exact seven-field payload; Archive and Restore, the restore conflict shown as written; managers see their events only and no controls; not found); Add Partner's Partner step (the organization's active partners by name with industry and event counts, those already on the event disabled, "+ New partner" only for a name not already a partner whatever its case or spacing; choosing shows the partner's details read-only with the representative from its contact email; the exact saves: partner_id for a chosen partner, a new partner created first and then linked; a name taken meanwhile, found before creating or refused by the database, returns to the list; a partner saved without its partnership is reused on the next Save, never created twice; an event without an organization keeps the company step and saves unlinked); a linked partnership: the event partner page and Edit Partner show the company details read-only as "Managed on the partner.", with an Edit partner link for owners and admins only, and the save sends none of the six partner fields (an unlinked partnership is unchanged), also when the partner is archived; phone layouts |
| `attendee-sweep.cjs` | Every attendee route at 320 / 390 / 820 / 1440px, Event Detail flows, Messages regression, Follow-ups, Opportunities, Notifications, Profile, Scan, keyboard focus, role access |

Each suite prints `PASS` / `FAIL` lines; `run.cjs` totals them and exits non-zero
on any failure or crash.

## Department Management preview

For B03 Tasks and My Tasks, run
`node tests/browser/departments-preview.cjs --live-tasks`. To test the
production bundle locally, build with `VITE_RALLY_LIVE_TASKS=1`,
`VITE_SUPABASE_URL=http://localhost:54321`, and
`VITE_SUPABASE_ANON_KEY=department-preview-stub`, then run
`node tests/browser/departments-preview.cjs --live-tasks-production`.
The `--production` suite checks that a build with the live flags disabled
keeps the task routes out of production.

For B04, run `node tests/browser/departments-preview.cjs --live-approvals`.
Use `--live-approvals-production` against a local production build with both
`VITE_RALLY_LIVE_APPROVALS=1` and `VITE_RALLY_LIVE_TASKS=1`, using the same
loopback Supabase settings.

For B05 Event Operations, run
`node tests/browser/departments-preview.cjs --live-operations`. It covers the
dashboard summary, Operations Overview, the event Operations tab (assigned,
empty and archived events), an event manager's restricted view, organization
switching, a failed load and sample isolation. Use
`--live-operations-production` against a local production build with
`VITE_RALLY_LIVE_DEPARTMENTS=1`, `VITE_RALLY_LIVE_TASKS=1`,
`VITE_RALLY_LIVE_APPROVALS=1` and `VITE_RALLY_LIVE_OPERATIONS=1`, using the
same loopback Supabase settings. A build with `VITE_RALLY_LIVE_OPERATIONS=1`
and the B01–B04 flags disabled must still pass `--production`.

For B06 Finance, run `node tests/browser/live-finance.cjs`. It starts its own
Vite server with `VITE_RALLY_LIVE_DEPARTMENTS=1` and `VITE_RALLY_LIVE_FINANCE=1`
and covers the owner's budget, expense (record, correct, void), request (no
self-review, approve, settle) and revenue (add, receive) flows with their exact
payloads (no actor fields), the totals afterwards, reports and history, the
event Finance tab (including an archived event), an event manager's restricted
view (no reads of budgets, expenses or revenue), a failed load with Retry, a
refused write, empty states, sample isolation and the 320px layout. It reads
finances only through `get_finance_snapshot` (a direct table read fails the
suite). It checks the correction payload in full, including a deterministic
focus check: a field focused before a sheet's first frame keeps focus, which is
what once sent an old amount. It checks the settlement wording, reports that
flag unbudgeted spending per event, the Ghana business date in a UTC+14 browser,
and network faults: a lost response confirmed from a fresh snapshot, a dropped
request retried with the same id, a lost response whose confirmation also fails
and is retried safely, and a lost settlement response. A slow confirming read
must keep the form saving and refuse a second submission until it finishes, and
a record already saved under the form's id with other details must never be
confirmed as the new attempt.
`node tests/browser/live-finance.cjs --production` builds the app with the flag
on and off and checks the live route, navigation, event tab and bundled RPC.

For B07 Procurement, run `node tests/browser/live-procurement.cjs`. It starts its
own Vite server with `VITE_RALLY_LIVE_DEPARTMENTS=1`, `VITE_RALLY_LIVE_FINANCE=1`
and `VITE_RALLY_LIVE_PROCUREMENT=1`. It covers the owner's flows with their exact
payloads (no actor fields):

- the overview and its seven sections
- suppliers: validation, an idempotent creation id, deactivation with a reason
  and kept history
- the quotation comparison and selection
- approval, which sends the request version, the selected quotation and the
  comment, with no self-review offered
- issuing a purchase order
- a partial delivery and a deposit before delivery, with overdelivery and
  overpayment refused before sending
- voiding a payment and cancelling an order, both with reasons; an order with
  a recorded delivery offers no cancellation and says why

It then checks that an issued order becomes a Finance commitment, and that each
supplier payment shows in Finance as one expense, which can only be changed in
Procurement. It also covers:

- the event Procurement tab, including an archived event (read-only)
- an event manager's restricted view: own requests only, no pricing, no
  supplier or order data
- a lost payment response, confirmed from reloaded records while the write lock
  is held
- a retry with the same id
- reconciliation that never confirms different details stored under the same id
- a failed load with Retry, and a refused write
- empty states, sample isolation and the phone layout

It reads Procurement and Finance only through `get_procurement_snapshot` and
`get_finance_snapshot`, so a direct table read fails the suite.
`node tests/browser/live-procurement.cjs --production` builds the app with the
flag on and off. With the flag off, it checks that there is no Procurement route,
link, tab, read or RPC.

From the feature worktree, install the locked dependencies with `npm ci`.
Run `node tests/browser/departments-preview.cjs --review` to open the guarded
organizer workspace in a local Chrome window with a synthetic sign-in. Use
**Departments** in the desktop sidebar or the mobile **More** drawer. Close
the review window to stop its Vite server. Set `CHROME_PATH` if using Edge
or a nonstandard Chrome installation.

Run the following in PowerShell from the same worktree for automated checks:

```powershell
node tests/browser/departments-preview.cjs --test
node tests/browser/departments-preview.cjs --disabled
$env:VITE_SUPABASE_URL = 'http://localhost:54321'
$env:VITE_SUPABASE_ANON_KEY = 'department-preview-stub'
$env:VITE_RALLY_DEPARTMENTS_PREVIEW = '1'
npm run build
if ($LASTEXITCODE -eq 0) { node tests/browser/departments-preview.cjs --production }
```

The test captures D01?D06 at 1440px, 820px, 390px and 320px. Set `SHOTS_DIR`
to choose the screenshot directory. The runner intercepts the loopback API
and blocks external browser requests. The production check uses the build
created with the flag enabled and verifies its rendered navigation and
bundled JavaScript. The preview session resets department changes when the
organization or signed-in identity changes, or when the page is reloaded.

## Known failures (pre-existing)

These fail on `development` without any change, and are tracked separately. A run that shows them has **not** passed; a run that shows anything else has a new failure.

| Suite | Failure | Since |
| --- | --- | --- |
| `attendee-sweep.cjs` | *no horizontal overflow on 29 routes x 4 widths*: at 320px, `/events/:id` (by 56px) and `/events/:id/network` (by 15px) overflow sideways | Before PR #91; identical on `development` |
| `event-registration.cjs` | Intermittent: *[keyboard] an event with no questions still shows a confirmation step* reads the dialog immediately after it opens, sometimes before its content renders | Before PR #91; failed in 6 of 8 runs on unchanged `development` |
| `event-manager-access.cjs` | Crashes (timeout) at *clicking the event in the list gives the same refusal*, after 54 passing checks: an event manager's Events list shows assigned events only (read from `event_team`), the suite's stub serves no `event_team` rows, so the list is empty and there is no "Beta Forum" to click | Before PR #91; identical on `development` |

Also observed, not asserted by any suite: the organizer dashboard's content is 339px wide at a 320px viewport when events are listed.

## Writing a check

Prefer asserting on `aria-current`, roles and labels over class names: an earlier
version matched `bg-primary-600` in `className` and broke when a hover style
containing that substring was added.
