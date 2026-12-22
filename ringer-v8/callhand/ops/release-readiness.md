# RINGER release decision

Hold paid onboarding until each item has dated evidence for the candidate commit. Record only sanitized results, the reviewer and a link to the relevant check. Leave unchecked items open. No customer data, tokens or provider payloads belong here.

## Offline review

- [ ] Run `node ops/release-check.cjs` from callhand. Exit 1 identifies blockers. Exit 0 checks only file presence, draft markers, terms version and the three scheduled routes and their timing.
- [ ] Verify the candidate SHA against GitHub Actions. Require passing tests, build and mobile checks. Keep rehearsal branch deployments disabled.
- [ ] With a synthetic shop, repeat signup after a lost response. Confirm one shop, correct owner and hours. Test a broken on-call number with a valid owner. Setup should stay incomplete until corrected or cleared. Check the owner fallback. Number format alone cannot prove routing.
- [ ] Simulate a failed emergency dispatch. Check a matched SMTP receipt, a rejected message pending retry and an ambiguous receipt marked unknown for manual review. Confirm a cancelled or downgraded job suppresses stale escalation.
- [ ] Verify the weekly report response counts. Investigate any nonzero `failed` count even on HTTP 200. Reconcile individual outcomes before any replay. `sent` measures provider acceptance only.

## Manual gates before launch

- [ ] Owner and counsel complete [launch review](launch-review.md), including retention, US backup location, final terms version, disclosures and price consistency.
- [ ] Verify Twilio approval, authorized routing and SMS readiness separately. After separate authorization, rehearse forwarding, a missed call, duplicate booking, Toronto time readback and cancellation using a controlled test line. Compare carrier logs for calls that never reach RINGER.
- [ ] Assign a monitored inbox and a human backup. Verify worker execution and receipt through an authorized test. SMTP acceptance alone cannot prove anyone saw an alert. For unknown outcomes check the current job and provider evidence before resending. Escalate unresolved urgent jobs directly to the designated operator.
- [ ] Confirm storage ownership, public access blocks, encryption, versioning, key recovery and retention. Require a timed synthetic restore in isolation. Separately verify a recent successful production backup before relying on recovery.
- [ ] Confirm the approved plan, currency, checkout, cancellation and duplicate charge safeguards in an authorized sandbox review. Require separate approval for live billing.
- [ ] Record the last known good release and accountable operator. Require explicit release approval.

## Stop conditions

On a duplicate booking, missing urgent alert, wrong shop, or failed recovery check, hold rollout. If already released, have the authorized operator pause new signups, route affected work to manual coverage and revert to the recorded good release. Reconcile outstanding jobs and notifications before any replay. Repeat the failed check before resuming.
