# Rally architecture

## Implemented on development

[Product](../PRODUCT.md) describes the product intent. Rally connects event
attendance to relationships through QR capture, notes, follow-ups, messaging and
opportunities. It is a React and strict TypeScript SPA with Vite, Tailwind,
React Router and Supabase Auth, Postgres, Storage and Realtime. Package versions
and scripts live in [package.json](../package.json). TypeScript also checks
unused locals and parameters.

[App.tsx](../src/App.tsx) is the route authority. Public routes include auth,
recovery and public profiles. The root sends an authenticated user to their home.
SPA fallbacks are configured in [Vercel rewrites](../vercel.json) and
[static redirects](../public/_redirects).

| Surface | Current behavior |
| --- | --- |
| Attendee | Personal dashboard, QR scanning, connections, follow-ups, opportunities, messages and notifications. Event Mode adds registration, networking, agenda, schedule, speakers and exhibitor discovery. Info, map and deal room have placeholder routes. |
| Organizer | Membership-based workspace switching, setup, invitations, people, team, settings, events, registrations, check-in, and partners. Owners and admins have broader access. Managers are scoped to assigned events. The organization partner directory supplies reusable records across events. |
| Sponsor | Sponsor home and partnership views, with private partnership data gated by accepted membership and active status. |
| Exhibitor | Organizer-managed exhibitor data and attendee directory/detail views. The vendor account type currently lands at the account-status route. A standalone exhibitor workspace is outstanding. |
| Platform administration | Approvals, users, organizations, events, settings and audit log. Analytics has a placeholder. Organizer-private partnership details remain outside the admin surface. |

Pages and guards are under `src/pages` and `src/App.tsx`. Shared UI primitives
are under `src/components/ui`. Auth, organizer, event-mode and notification
contexts hold shared client state. Typed RPC wrappers in `src/lib` are the
preferred data access path. Some paths use direct Supabase calls. Read shared
type rationale in [supabase.ts](../src/lib/supabase.ts). Public profile
projections omit email and phone. The frontend reads the two public client
settings described in the setup guide. Server configuration stays private.

The [event lifecycle](../src/lib/events.ts) derives from visibility
(draft, published, unlisted), status (upcoming, live, past) and archive time.
Preserve the derivation. [Tailwind](../tailwind.config.js) defines primary,
accent, success, warning and error tokens. Success intentionally aliases accent.
[AuthContext](../src/context/AuthContext.tsx) keeps same-user UI mounted during
routine revalidation, including session events on visibility regain.

## Identity transition and approved direction

The approved direction separates a person's platform roles, organization
capabilities and membership authority from fixed account and organization
types. This summarizes the transition visible in the repository. The private
decision history remains authoritative for approved decisions and timing.

- Legacy account types are attendee, organizer, platform admin, vendor and
  sponsor. Signup establishes the initial type through trusted database logic.
  Changes use an audited administrative RPC. Account status can be
  `pending_approval`, `active` or `suspended`. Retain data for suspended
  accounts and enforce applicable active-account checks.
- Legacy organization types are organizer, vendor and sponsor. Membership roles
  are owner, admin and manager. The legacy compatibility helper allows attendees
  into any organization type, excludes platform admins, and requires the
  corresponding organization type for other accounts.
- Identity S1 expanded the schema with roles, capabilities and capability history.
  Existing account and organization fields still drive the mirrors. The sequence
  privilege patch tightened client grants. Platform admin database reads now
  require an active account and an unrevoked platform role. Platform role writes
  still originate through the account-type path.
- The SPA still uses account type for primary home and admin routing. The
  organization switcher uses memberships returned by `get_my_organization_access`.
  Database authorization still applies per request. Further capability-based
  cutovers, write transitions and legacy retirement are outstanding.

The [account-type design](account-type-architecture.md) and
[organizer authorization design](organizer-authorization-architecture.md)
capture historical proposals. Verify their assumptions against the current
migrations, routing and applicable private decisions before relying on them.

## Data boundaries

The [migrations](../supabase/migrations/README.md) describe historical version
divergence. Repository SQL, policy definitions, function bodies and grants
establish source behavior. Hosted application status needs separate evidence.

Compose `can_manage_event`, `is_org_admin`, `is_org_member`, `is_org_owner`,
`require_org_authority`, `account_is_active`, `account_type_may_join_org`,
`my_sponsor_partnership_ids`, `is_my_sponsor_partnership`,
`is_partnership_sponsor_member` and `current_user_confirmed_email` where appropriate.

Sponsor data requires a linked sponsor organization, acknowledged invitation,
eligible partnership state (active, completed or cancelled), active account and
membership in that organization. `my_sponsor_partnership_ids()` is the common gate
for the workspace projections, including `my_sponsor_partnerships()`.
`is_my_sponsor_partnership(uuid)` wraps it for single-partnership checks.
Organizer notes, raw role, obligation and evidence tables, organizer package
templates, and other organizations' partnerships stay private. Sponsor document
access requires shared visibility and an active sponsor-organization member.

Avatars, event assets and event banners use public buckets. Partnership assets
and documents use private buckets. The Deno invitation function drains queues
for organization and partnership invitations through Resend. It requires trusted
server authentication. Queueing, delivery and acceptance are separate states.
