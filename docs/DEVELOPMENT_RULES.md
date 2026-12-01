# Rally development rules

## Git and ownership

- Use `development` as the integration branch and normal PR base. Protect it.
  Ask the owner before branching from or merging the historical `main` branch.
- Use scoped `feat/*`, `fix/*`, `chore/*`, `docs/*` or `design/*` branches.
  Keep each PR to one concern. Split unrelated work. Commit messages explain why.
- The repository owner retains control of the merge process, including whether
  and when to merge. Every merge requires explicit owner approval. Never enable
  or use automatic merging.
- Never force-push or rewrite shared history. Never publish a private governance
  commit or branch.
- Only one agent may edit a given branch or worktree at a time. Use separate
  branches and worktrees for independent concurrent work. Establish who owns
  dirty paths before editing. Obtain approval before overwriting, discarding,
  stashing or resetting another agent's changes.

## Approval and prohibited operations

- Before any operation capable of modifying hosted systems or data, positively
  identify the target environment and the specific project, service or
  deployment the operation will reach. This applies to SQL, API requests,
  terminal commands, Supabase tools, Edge Functions, browser interactions and
  deployment operations. Never assume the current environment variables, linked
  project or deployment target point to development. Stop before writing if the
  target cannot be positively identified. All existing approval requirements
  still apply.

- Get specific owner approval before any production modification, destructive SQL
  in any environment, or application of any migration. Destructive SQL includes
  dropping schema objects, policies or buckets, deleting or truncating rows, and
  disabling triggers. Authorized read-only inspection is a separate operation.
- Never run `supabase db push`, `supabase db reset` or `supabase migration repair`.
  Never manually edit the migration history table. Never edit an already-applied
  migration. Add a new forward migration.
- Never weaken authorization or disable RLS to get a feature working. Never
  bypass denied permissions. For a risky or ambiguous change, summarize the
  concern, propose the smallest correction and wait for the required decision.
- Keep credentials, tokens, service keys, passwords, private governance and
  operational details out of commits, scripts, migrations, docs and PR text.
  Migrations may provision controlled data and must never create reusable logins.
  Keep server-only values in the hosting secret store. Use only the public client
  key in the frontend. Keep private decisions in their canonical private records
  and raise unresolved conflicts with the owner.

## Database and authorization

- Read the [migration history](../supabase/migrations/README.md) before touching
  migrations. Preserve recorded ordering and consolidated files. Keep the
  forward-dated partnership phases in dependency order and the test-account
  tombstone empty.
- Maintain RLS on public tables and preserve isolation. Compose established
  authorization helpers listed in the [architecture](ARCHITECTURE.md).
- Pin definer search paths to `public, pg_temp`. Revoke default EXECUTE from
  `PUBLIC`, `anon` and `authenticated` before granting only the intended callers.
  The standard authenticated RPC grants EXECUTE to `authenticated`; internal
  helpers and explicit exceptions follow the reviewed inventory. Update the
  inventory when the reviewed API surface changes.
- Use `to_regclass('public.name') IS NOT NULL` for guarded existence checks.
  Preserve view dependency order. `CREATE OR REPLACE VIEW` can append columns
  and cannot drop them. See the migration history for F-01 and F-02.
- Preserve accepted-membership sponsor gating and the restricted projections.
  Build on `my_sponsor_partnership_ids()` for sponsor reads. Never restore
  `can_read_partnership()` as a SELECT policy.

## Frontend and verification

- Follow [Rally's design system](../DESIGN.md) and shared UI primitives. Keep the
  path alias synchronized between Vite and TypeScript. Prefer typed helpers in
  `src/lib` for new data access. Read the privacy rationale before changing
  shared types. Preserve derived event lifecycle and same-user revalidation.
  Keep token refresh enabled.
- Use the [local setup guide](../README.md) for install, dev, build and preview.
  Verify the target before browser actions that can write data. Run
  `npx tsc --noEmit -p tsconfig.json` and `npm run build` for applicable app
  changes and exercise observable behavior in a browser when applicable.
  Build can rewrite tracked `tsconfig.tsbuildinfo`. Account for that diff
  without discarding another editor's changes.
- Use `npm run test:unit` and the [SQL](../tests/sql/README.md) and
  [browser](../tests/browser/README.md) guides for relevant behavior. The
  [CI workflow](../.github/workflows/ci.yml) defines external coverage.
  Report the command, SHA or dirty state, outcome and evidence. Attribute CI
  results to CI and mark unexecuted checks explicitly. SQL replay and stubbed
  browser checks have different coverage from hosted verification.
- In status updates, track implementation, commit, push, merge, deployment,
  migration application and verified live behavior as distinct milestones.
