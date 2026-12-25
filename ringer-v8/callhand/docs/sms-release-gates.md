# Customer SMS integration: release gates

As of 2026-12-25 this is development code on draft PR #17, not deployed.
The existing production SMS path remains unchanged unless BOTH
`RINGER_TRACKED_CUSTOMER_SMS=sandbox-only` and
`RINGER_DEPLOYMENT_ENV=sandbox` are explicitly set. Never set these
on production. The sandbox requires the claim RPC and delivery columns.

## Verified
- Sandbox database: five tracking fields, expanded state constraint, two indexes.
- Sandbox claim RPC: service_role can execute; anon/authenticated cannot.
- GitHub Actions #236: 122 tests passed before sandbox workflow gate.
- Sender and callback wiring exist in draft branch; no paid SMS sent.

## Mandatory before launch
1. Mock Twilio creation and callback end to end with a sandbox database row.
2. Exercise two concurrent claims for one row: exactly one may succeed.
3. Handle callback arriving before provider_sid persistence without losing
   final delivery status. Current callback responds 409 for an unknown SID;
   that is not sufficient proof of reliable replay or reconciliation.
4. Verify Twilio signature using the exact externally configured HTTPS
   callback URL behind any proxy; reject mismatched host, duplicate fields,
   invalid signatures and unknown SIDs.
5. Ensure ambiguous send timeouts never automatically resend, and provide
   operator reconciliation for unknown/sending-expired states.
6. Review RLS, grants, cross-company isolation, throttling race for missed-call
   texts (job_id NULL), opt-outs, and real Twilio callback error behavior.
7. Replace the draft migration with a reviewed, ordered migration and deploy
   database first, then app. Keep feature flag off until runtime verification.
8. Confirm Twilio compliance approval, messaging configuration and sender
   registration. Any live SMS needs separate explicit authorization.
9. Verify production environment settings and monitoring, and document
   rollback before merging PR #17.

## Known limitations
- Current customer-text insert-first dedupe still prevents automatic retry
  after failed or uncertain submission; this is intentionally conservative.
- Missed-call lookup and insert are not atomic across concurrent calls.
- No operational reconciliation worker or customer-visible delivery dashboard.
- CI success is not a substitute for runtime integration verification.
