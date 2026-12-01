# Rally project status

## Verified integration baseline — 2026-12-01 UTC

GitHub `development` is at `81eda94b460e1cc06c2ba4210d60b4132b7e0789`
through #97. Identity expansion and the platform-admin read switch (#88–#90),
workspace switching (#91) and organizer packages, package-link integrity and
partner directory (#93–#97) are merged source. Their database application and
live behavior require separate evidence. Historical `main` was 169 commits
behind and two ahead at this snapshot.

| Milestone | PR #92 | PR #98 |
| --- | --- | --- |
| Implementation | Shared cross-tab auth and notification identity synchronization | Organizer partnership invitation preparation, queueing, lifecycle controls and recipient response route using existing RPCs |
| Commit and push | GitHub head `5da180faea59ad25e4cfc81c198152769a30790f` | GitHub head `7630dc90669bbaf85ab3c00cd5772c140eb0838b` |
| Automated tests | GitHub Actions CI succeeded. PR reports 138/138 unit, 44/44 focused auth, 95/95 workspace switcher and 997/1,000 full browser checks. | GitHub Actions CI succeeded. Newly authored stubbed invitation browser cases remain unexecuted per PR. |
| Preview deployment | Vercel bot reported ready | Vercel bot reported ready |
| Database application | No SQL change in this PR. Identity rollout is separate. | No SQL change in this PR. Development backend RPC availability and permissions need verification. |
| Live functional verification | Real-account and cross-browser checks outstanding | Development walkthrough, email delivery and recipient flow outstanding |
| Merge and review | Open, ready for review, unmerged | Open draft, unmerged |

[PR #92](https://github.com/BraEmma1/Rally/pull/92) · [PR #98](https://github.com/BraEmma1/Rally/pull/98)

### Open verification and implementation

- #92 reports three baseline browser failures. Attendee event pages overflow
  horizontally at 320 px. The event-manager access suite times out looking
  for Beta Forum after 54 checks. The registration keyboard confirmation
  scenario for an event without questions fails intermittently. The PR also
  reports an intermittent package-template deletion test under full-suite load.
- #92 real-account checks include sign-out and identity switches in shared
  browser profiles, organizer and admin routes, routine refresh with unsaved
  work, and relayed password recovery on Chrome, Safari and Firefox. A brief
  cross-tab write-attribution window remains documented in the PR.
- #98 adds the missing `/partner/invitations` route at its PR head. Run its
  browser cases and verify development RPCs, authorization, email queue and
  delivery, link handling and acceptance/decline with controlled recipients
  under applicable approval. Signed-out recipients must reopen their original
  link after authentication and email confirmation. Review displays mutable
  saved terms and a concurrent edit can race the send. Resolve #92 before
  completing #98 review.
- Department Management is the next proposed organizer module. Keep it pending
  until the outstanding authentication and partnership invitation work is resolved.
- Verify hosted migration state separately before further identity cutovers.

### Historical findings and repository follow-ups

The October audit recorded successful ordered migration checks, historical
schema comparisons, legacy prototype differences and an outstanding uninterrupted
clean-room rebuild. The counts and parity findings require re-verification.
A cosmetic metrics-string difference was also reported. Use the migration
history for details. Re-measure the historical single-chunk bundle and check
the large PNG asset before scheduling performance work.

The setup README, environment example and Node 22 CI exist. The setup README's
staging statement conflicts with the separate development setup documented in
the Vercel guide. Active bindings were outside this documentation task. Build
metadata is tracked and Supabase CLI project configuration is absent. Review
remaining ignore entries, lint and formatting tooling as separate scoped work.
