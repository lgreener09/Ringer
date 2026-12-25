# Customer SMS integration: release gates

Status: draft PR #17; **not production-deployed**. Tracked SMS is enabled only when
`RINGER_TRACKED_CUSTOMER_SMS=sandbox-only` and `RINGER_DEPLOYMENT_ENV=sandbox`.
Never set these values in production. No paid SMS has been authorized.

## Verified as of 2026-12-25
- GitHub Actions run #288: **143 tests passed, 0 failed**, including six mocked HTTP callback tests and early-inbox sender tests.
- Sandbox schema: tracking columns, status constraint, indexes, service-role-only claim and transition RPCs.
- Sandbox durable callback inbox migration applied; rollback-only tests confirmed terminal callback precedence and invalid-SID rejection, with zero test records left.
- Sandbox independent-session contention test: two competing claim RPCs returned exactly one true and one false; competing sending→delivered/failed transition RPCs returned exactly one true and one false. Test row removed and zero leftovers verified.
- Callback handler rejects unsigned requests, malformed/duplicate fields; signed unknown-SID callbacks are persisted to inbox; sender consults inbox after SID persistence.
- Ambiguous submission timeouts never trigger automatic resends.

## Still required before any production rollout
1. **Completed in sandbox:** competing independent claim and transition requests verified exactly one winner. Repeat after production schema deployment with feature flag off.
2. Real signed Twilio callback URL verification behind the deployed reverse proxy (canonical URL, signature, host mismatch, body limits, and provider-specific fields). Mock tests alone do not prove this.
3. Complete inbox lifecycle: retention/cleanup policy, operator inspection, durable reconciliation worker for callbacks that arrive after the sender's one-time inbox read, and alerts for unresolved states.
4. Verify RLS/grants, company isolation, opt-outs, and missed-call dedupe race (`job_id IS NULL` currently uses non-atomic lookup/insert).
5. Review and order production migrations; deploy DB first, app second, with flag **off**; verify rollback plan and observability.
6. Verify Twilio compliance and messaging configuration; require separate explicit authorization before any paid SMS.
7. Production environment/security review, monitoring, and final approval before merging/deploying PR #17.

## Known limitations
- Insert-first dedupe conservatively blocks retries after definite failure or ambiguous submission.
- Inbox is durable but lacks an asynchronous reconciliation worker; a callback arriving after the sender's single read may remain unresolved.
- No customer-visible delivery dashboard or complete operator reconciliation workflow.
- Green CI and sandbox tests do **not** establish production readiness.
