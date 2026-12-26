# Customer SMS integration: release gates

Status: draft PR #17; **not production-deployed**. Tracked SMS is enabled only when
`RINGER_TRACKED_CUSTOMER_SMS=sandbox-only` and `RINGER_DEPLOYMENT_ENV=sandbox`.
Never set these values in production. No paid SMS has been authorized.

## Verified as of 2026-12-25
- GitHub Actions run #315: **155 tests passed, 0 failed**, including six mocked HTTP callback tests and early-inbox sender tests.
- Sandbox schema: tracking columns, status constraint, indexes, service-role-only claim and transition RPCs.
- Sandbox durable callback inbox migration applied; rollback-only tests confirmed terminal callback precedence and invalid-SID rejection, with zero test records left.
- Sandbox independent-session contention test: two competing claim RPCs returned exactly one true and one false; competing sending→delivered/failed transition RPCs returned exactly one true and one false. Test row removed and zero leftovers verified.
- Callback handler rejects unsigned requests, malformed/duplicate fields; signed unknown-SID callbacks are persisted to inbox; sender consults inbox after SID persistence.
- Ambiguous submission timeouts never trigger automatic resends.
- Atomic missed-call reservation RPC applied to sandbox only; tracked wrapper uses it without falling through on failure. Rollback-only SQL assertions confirmed normalization, tenant isolation, 24-hour cutoff, settings, demo guard, and grants. Two independent sessions returned one reserved/one suppressed in both trials; connector serialized execution, so true overlapping contention is not yet proven. Both synthetic rows removed; zero SMS rows remain. No provider sends.

## Still required before any production rollout
1. **Completed in sandbox:** competing independent claim and transition requests verified exactly one winner. Repeat after production schema deployment with feature flag off.
2. Real signed Twilio callback URL verification behind the deployed reverse proxy (canonical URL, signature, host mismatch, body limits, and provider-specific fields). Mock tests alone do not prove this.
3. Complete inbox lifecycle: retention, rotating queue scan, and read-only stale-callback health counters are implemented and sandbox-tested. Retention remains operator-triggered; operator inspection, external alert delivery, and Vercel runtime verification are still required. A sandbox-only reconciliation endpoint exists but is not runtime-verified or enabled; its Vercel cron schedule was removed pending approval.
4. Verify opt-outs, end-to-end company isolation and overlapping missed-call reservation contention. The tracked path now uses the sandbox-only atomic RPC; legacy path remains non-atomic and unchanged until rollout. Interleaving with other kinds of service text is not coordinated by this missed-call-only advisory lock. Stage the RPC before the tracked app release.
5. Review and order production migrations; deploy DB first, app second, with flag **off**; verify rollback plan and observability.
6. Verify Twilio compliance and messaging configuration; require separate explicit authorization before any paid SMS.
7. Production environment/security review, monitoring, and final approval before merging/deploying PR #17.

## Known limitations
- Insert-first dedupe conservatively blocks retries after definite failure or ambiguous submission.
- Inbox is durable and a sandbox-gated scheduled reconciliation endpoint is coded, but it has not been runtime-verified; oldest-row starvation is mitigated by scan rotation; retention is manual-only, and alerting remains unresolved.
- No customer-visible delivery dashboard or complete operator reconciliation workflow.
- Green CI and sandbox tests do **not** establish production readiness.

## Retention validation (sandbox, 2026-12-25)
- Rollback-only test: one matched 40-day-old delivered callback was removed; an old accepted callback, an unmatched old callback, and a 10-day-old callback were preserved.
- Rejected cleanup limit 201 and minimum age 29 days. All test inserts rolled back.
- No automated retention job or customer SMS was run.

## Runtime acceptance checklist (not yet executed)
1. Deploy the draft branch to an isolated Vercel preview with sandbox Supabase credentials only; confirm `VERCEL_ENV=preview` and no production Twilio credentials.
2. Without an Authorization header, GET `/api/cron/sms-reconcile` must return 401. With cron authorization but feature flags off, it must return 503.
3. Manually invoke the isolated preview endpoint (there is no automatic Vercel schedule). With all three sandbox-only flags enabled, authenticated GET must return integer `processed`, `unmatched`, `staleUnmatched`, `staleUnknown` fields; verify logs for stale counts and no SMS API calls.
4. Confirm production environment hard stop returns 503 in automated tests; do not enable the endpoint on production to test this.
5. Disable `RINGER_SMS_RECONCILE_CRON` immediately after verification; verify endpoint returns 503.
6. Verify callback canonical URL and Twilio signature through the actual preview proxy with an approved non-paid fixture; no live SMS or production migration.

## Deployment schedule safety
- Do not restore `/api/cron/sms-reconcile` to `vercel.json` until an isolated preview runtime test passes and a separate rollout review approves scheduling. The endpoint is disabled by default and hard-stopped on Vercel production.
