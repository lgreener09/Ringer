# Isolated Stripe sandbox webhook test (RINGER)

Status: preparation only. Do not enable the live webhook or send test events to production.

## Verified
- Stripe sandbox account: `acct_1UonooHLJlYQkpvt` (separate from live).
- Test Supabase project: `hciqazmsvjjtupcshmvf` (`https://hciqazmsvjjtupcshmvf.supabase.co`).
- Ringer-Test has a `public.companies` table and other application tables.
- Existing Vercel Preview Supabase URLs were reported not to match Ringer-Test. Preview is NOT verified isolated.

## Configure a dedicated Preview branch
- Target branch: `test/isolated-stripe-sandbox-20261225`.
- Scope all variables to Preview for this branch only, not Production or all Preview branches.
- `NEXT_PUBLIC_SUPABASE_URL=https://hciqazmsvjjtupcshmvf.supabase.co`.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: publishable/anon key from **Ringer-Test**.
- `SUPABASE_SERVICE_ROLE_KEY`: secret/service-role key from **Ringer-Test**; server-only.
- `STRIPE_SECRET_KEY`: secret key from **RINGER sandbox**, not live.
- `STRIPE_WEBHOOK_SECRET`: signing secret for a sandbox-only webhook destination or CLI listener, not live.
- `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_CREW`, and Pro/Crew overage price IDs: sandbox price IDs (never live IDs).
- `STRIPE_METER_EVENT_NAME`: exact sandbox meter event name.
- `NEXT_PUBLIC_APP_URL`: dedicated preview URL.

## Gate before sending any event
1. Inspect the resolved environment variables for the specific Vercel Preview deployment. Both public URL and server-side service role MUST reference Ringer-Test. Check there is no fallback to production from shared variables.
2. Confirm the test schema has the required billing columns and that the test company has a sandbox Stripe customer ID; never reuse a live Stripe customer ID.
3. Confirm all Stripe prices, meter, and signing secret are from sandbox.
4. Confirm deployment is protected and test webhook is not exposed to arbitrary callers beyond signature verification.
5. Verify test webhook signature using a sandbox-signed POST and inspect Vercel function logs. A GET 405 alone does not verify signatures or database synchronization.
6. Test a sandbox subscription event against a disposable test company and verify its database row, only after isolation checks pass.
7. Keep production webhook disabled until separate live delivery verification is complete.

Do not commit any secrets, copy production customer data into test, or trigger paid/live events.
