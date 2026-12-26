# December 27 production release review — RINGER

**This is a review plan, not deployment authorization.** PR #17 is open and draft. Do not merge or run production SQL merely because CI is green. This document consolidates the previously separate SMS, Stripe and weekly-report gates.

## Starting point, December 26 Toronto

- PR #17 prior verified head 079820f0874d9dbb5109049c94e5a028aeca1d0c: 187/187 automated tests, two isolated PostgreSQL restores, zero known npm audit findings, TypeScript and full credential-free build; PR run #366 green. Check the final head's newest run before release.
- Read-only schema check: production has 4 companies, 3 auth users, zero customer-text rows, and none of the seven SMS tracking columns, callback inbox, weekly-report reservation, Stripe revision or eight new RPCs. This is a point-in-time snapshot, not an instruction to blindly run migrations. Re-read schema, grants, counts and backup evidence immediately before any approved rollout.
- Ringer-Test has two companies, one auth user, zero customer-text rows, all seven tracked SMS columns, default unknown, callback inbox, weekly reservation, Stripe revision and eight draft RPCs. Actual two-synthetic-user onboarding, tenant membership, own job visibility, cross-tenant read and write denial tested in Ringer-Test and rolled back. No auth signup email or SMS was sent.
- Production customer-text history has RLS with only an authenticated member-read policy, but legacy table grants include authenticated INSERT/UPDATE/DELETE and anon SELECT. The draft delivery migration revokes those unnecessary grants while preserving authenticated member read and service-role operations; CI deliberately recreates the legacy grants and verifies denial, and sandbox rollout remains separate. Production company-level Stripe write permissions are already restricted. Existing production security advisories: three intentionally backend-oriented RLS/no-policy infos, btree_gist extension in public, three authenticated SECURITY DEFINER RPCs (create_company, is_member, accept_terms), and leaked-password protection disabled. Do not revoke onboarding/membership RPCs or relocate an extension without dependency and role tests. Review the password setting and plan eligibility; do not purchase a plan automatically.

## Exact ordered schema rehearsal

CI clones the restored disposable database, creates one legacy SMS marker, then applies the **actual recorded SQL files**, in this order:

1. `docs/customer-sms-delivery-migration.draft.sql`
2. `docs/customer-sms-claim.draft.sql`
3. `docs/customer-sms-transition.draft.sql`
4. `docs/customer-sms-callback-inbox.draft.sql`
5. `docs/customer-sms-inbox-reconcile.draft.sql`
6. `docs/customer-sms-inbox-monitor.draft.sql`
7. `docs/customer-sms-inbox-retention.draft.sql`
8. `docs/customer-sms-missed-call-reservation.draft.sql`
9. `docs/stripe-webhook-revision.draft.sql`
10. `docs/weekly-report-reservation.draft.sql`

The delivery migration commits its own transaction, so the rehearsal uses a disposable clone rather than claiming that the whole sequence can be transactionally rolled back. Tests check legacy uncertain rows, effective privileges/RLS, two-tenant customer-text visibility, missed-call reservations, claim replay, callback terminal precedence/reconciliation, bounded retention, health counters, Stripe revision CAS and weekly reservation. Do not use this as a production migration runner. Production migration execution requires separate authorization, change review and backup.

## Controlled rollout, only after approval

1. Freeze the draft head; run and record full CI, confirm intended RINGER preview project and sandbox database credentials. Verify preview never uses live provider secrets. Test signed provider callbacks and no-sends in preview using controlled fixtures.
2. Verify a current encrypted production backup and recovery key custody. An isolated synthetic restore is not proof of current production recovery. Confirm backup storage/restore target and rehearse rollback; AWS access/verification remains an independent gate.
3. Recheck production schema and roles. Review the ordered SQL and assess each migration, index lock, existing rows, constraints, role grants and rollback. Do not reapply non-idempotent weekly SQL to the sandbox (already installed). Keep SMS flags OFF in production, Stripe webhook disabled, and live checkout flag OFF until appropriate approvals and provider verification.
4. Apply only approved additive DB migrations before approved dependent app release. Validate exact expected columns/defaults, invoker/RPC grants, RLS, legacy rows, and Stripe revision. Do not run synthetic fixture tasks against production.
5. Confirm canonical RINGER production Vercel project, cron schedule and secret; a separate legacy project reported a Hobby cron-frequency error. Verify intended project's minute notification retry schedule, not the wrong project. Keep preview provider-send guard. No hosting upgrade without approval.
6. Deploy the approved app only after the DB preconditions pass. Verify read-only health, booking/dashboard tenant scope, provider configuration and existing inbound routing. Keep nonproduction tests isolated.
7. Stripe: live RINGER account/product prices and founding coupon were previously checked. Production restricted Stripe credential still not confirmed/stored due sign-in blocker; webhook still disabled and billing gate off. Verify exact live IDs/meter, product metadata minute allowances, restricted key scope, secret storage and signed webhook endpoint/test environment; no live charge or subscription until separate authorization.
8. Twilio: compliance documents previously submitted Dec 22; approval and SMS delivery not established. Check actual compliance response and Canadian number messaging setup. Hourly email watch remains configured, but connected inbox search did not independently confirm the relevant thread today. No real outbound SMS until explicit authorized provider test; signed callback, opt-out, ambiguous delivery, reconciliation and health/retention walkthrough mandatory. Tracked SMS production path is deliberately disabled; do not treat schema presence as activation.
9. Controlled end-to-end call test after approval, check durable job and notification status, no claim of delivery without provider evidence. Verify billing only in test/sandbox unless explicit approval for live.
10. Founder acceptance: confirm deployment and operational checklist, document final known risks and stop if any mandatory gate fails.

## Rollback

- Stop new activation/checkout and outbound scheduler if unexpected provider effects, failed bookings, billing identity errors or data isolation failures occur. Keep webhook disabled unless verified. Coordinate any production route/number changes before interruption.
- Roll back the app to its verified previous deployment; preserve additive schema and reservation/inbox/SID records so ambiguous submissions cannot be replayed. For weekly report rollback, pause its scheduler first; legacy route lacks weekly dedupe.
- Never delete unknown/accepted SMS records, webhook identity data or weekly claims merely to retry. Investigate provider evidence. Never drop a live column/table without separate reviewed restoration plan.
- Preserve pre-change backup and logs; document rollback, confirm inbound service and investigate before reactivation.

## Known limitations

Real provider traffic, production restore, Twilio compliance/opt-outs, Stripe production credentials/webhook activation, and deployed runtime isolation are not proven by passing CI. Exact-count batch caps fail closed pending scale design; SQL reserve and external provider submission cannot be one atomic transaction. True concurrent missed-call contention and mixed SMS-kind interleavings need further review.
