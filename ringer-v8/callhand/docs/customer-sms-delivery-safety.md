# Customer SMS delivery safety — implementation plan (Dec 25, 2026)

Status: **design only; not deployed**. Do not enable automatic retries or change the production database until a migration, worker, and integration tests are reviewed.

## Current failure mode
`src/lib/customer-texts.ts` inserts into `customer_texts` before calling `sendSms`. The unique index `customer_texts_once` blocks repeat submissions for the same job/kind/appointment start. If Twilio rejects the send or the network times out, the inserted row remains, and subsequent attempts return false. A timeout may mean Twilio accepted the request even though RINGER did not receive a SID. Neither the row nor the boolean returned by `sendSms` proves delivery.

## Required states
`pending` (no send attempted), `sending` (claimed atomically), `accepted` (Twilio SID recorded), `delivered` (Twilio delivery callback confirmed), `failed` (definitive rejection), `unknown` (ambiguous result; **manual reconciliation, no automatic resend**), `cancelled` (opt-out or superseded appointment). Preserve `customer_texts_once` and historical rows; never interpret existing records as delivered.

## Schema proposal
Add nullable `twilio_sid text` (unique when non-null), `delivery_status text`, `attempted_at timestamptz`, `resolved_at timestamptz`, `last_error_code text`, `claim_token uuid`, and `claim_expires_at timestamptz` to `customer_texts`. New rows default to `pending`; legacy rows should be explicitly classified `unknown`, not `delivered`. Index unresolved rows by company/status/created_at. Store only necessary error codes, never auth tokens or message bodies in application logs.

## Atomic worker contract
1. Recheck company SMS eligibility, opt-out, job status, appointment start, and phone number immediately before claiming.
2. Claim a pending row in a single database transaction using `FOR UPDATE SKIP LOCKED`, assigning a unique claim token. Prevent concurrent sends by checking the token on all transitions.
3. Call Twilio **once** per claimed row. Persist the SID and initial provider status if Twilio responds.
4. On explicit provider rejection, record `failed` and expose a human-readable dashboard alert. On timeout, process crash, or missing SID, transition to `unknown` and require operator reconciliation; never automatically retry the unknown state.
5. Verify Twilio callback signatures, match by SID, and allow only monotonic status transitions. Duplicate/out-of-order callbacks must be idempotent.
6. On confirmed undelivered/failed messages with a known SID, support a deliberate operator retry that creates a separate auditable attempt, after verifying no conflicting delivered attempt exists. No silent retry of ambiguous sends.
7. Expose unresolved/failed records in a per-company dashboard with access controls and a manual resolution workflow.

## Before any rollout
- Migration dry-run and rollback on sandbox database; confirm historical rows, indexes, RLS, and tenant isolation.
- Unit/integration tests: duplicate webhook, concurrent claims, worker crash before/after Twilio response, Twilio timeout with unknown outcome, callback spoofing, opt-out before send, rescheduled/cancelled job, wrong-tenant reads, legacy row classification, and failed delivery.
- Mock Twilio for tests; **no paid calls or customer SMS**. Stage rollout with sends disabled, then approve a controlled live test only after Twilio verification.
- Confirm the current unique key's handling of `job_id IS NULL` for missed-call texts: enforce the existing 24-hour throttle under concurrency, not only via a read-before-insert check.
