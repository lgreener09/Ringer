# Ringer (working name): V1 scaffold

AI front office for trade shops. It answers calls and emails 24/7, gives callers safe "what to do until we arrive" steps, books the job, and texts the crew a job card with the address and a map link. Plumbing first; other trades are added as **trade packs**.

## How it fits together

```
Customer calls shop's number ──(forward when busy/no answer)──▶ Vapi number
   Vapi ──▶ POST /api/voice/vapi
            assistant-request → assistant built from company + trade pack
            tool-calls        → check_availability / book_job
            end-of-call-report→ transcript, summary, recording saved

Customer emails shop ──(forwarded)──▶ jobs+<slug>@in.getringer.ca (Postmark inbound)
   Postmark ──▶ POST /api/email/inbound → Claude triage → reply / book / escalate

book (either channel) ──▶ lib/jobs.ts createJobFromIntake
   → customer + job rows → SMS job card to worker (or on-call for emergencies) → owner summary text
```

| Path | What it is |
|---|---|
| `trade-packs/plumbing.json` | Job types, durations, safe interim advice, emergency signals, safety redirects |
| `src/lib/trade-packs.ts` | Loads packs; add new trades here |
| `src/lib/voice/assistant.ts` | Vapi assistant config (prompt, tools, transfer to on-call) |
| `src/lib/ai/triage.ts` | Claude email triage → JSON decision, with a guard that only offered slots can be booked |
| `src/lib/scheduling.ts` | Open-slot finder in the shop's timezone + double-booking check |
| `src/lib/jobs.ts` | One code path for creating jobs from calls and emails |
| `src/lib/notify.ts` | Twilio SMS job cards |
| `src/lib/email.ts` | Postmark send; replies come from your domain (no Gmail restricted-scope audit needed) |
| `src/lib/plans.ts` | Starter / Pro / Crew: prices, included minutes, overage, feature limits (one place to change pricing) |
| `src/lib/usage.ts` | Minutes per billing period, 80/100/150% owner texts, Starter call-shortening, Stripe overage reporting |
| `src/lib/billing/stripe.ts` | Stripe client, price lookup, meter events |
| `src/app/api/billing/*`, `src/app/api/stripe/webhook` | Checkout, customer portal, subscription sync |
| `supabase/migrations/0001_init.sql` | Schema + RLS |
| `supabase/migrations/0002_plans_billing_pilots.sql` | Plans, usage tables, pilot requests, demo shop, column-level lock on billing fields |
| `src/app/page.tsx`, `marketing.css`, `PilotForm.tsx`, `pilot-actions.ts` | Marketing site + pilot signup (saves the lead, texts `FOUNDER_PHONE`) |
| `src/app/privacy` | PIPEDA privacy policy starting point: fill the [brackets] and have a lawyer review it |
| `src/app/dashboard/*` | Shop dashboard: Overview, Jobs (open/today/upcoming/done, search, new job, detail with reassign/reschedule/status), Calls, Inbox (with manual reply), Customers (history), Crew, Settings, Plan & billing, Help |
| `src/lib/dashboard/data.ts` | Every dashboard read goes through here; returns sample data in demo mode |
| `src/lib/dashboard/fixtures.ts` | Sample shop, jobs, calls, emails and customers for demo mode |
| `src/app/dashboard/actions.ts` | Server actions behind dashboard buttons; no-ops in demo mode |
| `src/app/features/page.tsx` | Full feature list and plan comparison table |
| `src/lib/profile.ts`, `src/app/dashboard/profile` | Shop profile (services, pricing policy, warranty, extra emergencies, FAQ) fed into each shop's call and email prompts |
| `src/app/terms`, `src/lib/terms.ts` | Draft terms of service (lawyer review needed) and the version shops accept at sign-up |
| `supabase/migrations/0003_profile_terms.sql` | Profile columns, terms acceptance record, updated `create_company` |
| `src/lib/customer-texts.ts` | Texts to homeowners: confirmation, emergency received, day-before reminder, on the way, review request, missed-call text-back. Plan- and setting-gated, deduplicated, opt-out line on the first text |
| `src/app/api/cron/reminders`, `src/app/api/cron/weekly-report`, `vercel.json` | Hourly reminder job and Monday weekly-results text to owners (protected by `CRON_SECRET`) |
| `supabase/migrations/0004_customer_texts.sql` | Text settings per shop and the `customer_texts` log |

## Setup

1. `npm install`
2. **Supabase:** create a project (choose the Canada region if offered), run `0001_init.sql`, `0002_plans_billing_pilots.sql`, `0003_profile_terms.sql` and `0004_customer_texts.sql` in the SQL editor, and enable email magic-link auth with `NEXT_PUBLIC_APP_URL/auth/callback` as a redirect URL.
3. **Env:** copy `.env.example` to `.env.local` and fill it in.
4. **Twilio:** buy one Canadian number for sending job texts (`TWILIO_SMS_FROM`).
5. **Vapi:** for each shop, buy or import a Canadian number in Vapi. Set its **Server URL** to `https://<app>/api/voice/vapi` with your `VAPI_SERVER_SECRET`, and leave the assistant empty so Vapi asks your server for it. Put that number in the shop's `companies.ai_phone_number` (E.164, e.g. `+14165550100`).
6. **Postmark:** set up an inbound domain (MX for `INBOUND_EMAIL_DOMAIN`), webhook `https://USER:PASS@<app>/api/email/inbound`, and a verified sender domain for `EMAIL_FROM_DOMAIN`.
7. **Demo line:** buy one more Vapi number, point it at the same Server URL, and run the `update companies ... where slug = 'demo'` line at the bottom of migration 0002 with that number and your mobile. Put the number in `NEXT_PUBLIC_DEMO_NUMBER` so the homepage shows it.
8. **Stripe:** see Billing setup below.
9. `npm run dev`, sign up, create a shop, add hours and crew, then call the number.

Local webhook testing: expose localhost with a tunnel (e.g. ngrok or cloudflared) and point Vapi/Postmark at it.

## Demo dashboard for sales calls

Deploy a second copy of the app (e.g. `demo.getringer.ca`) with `DASHBOARD_PREVIEW=1`. It shows a sample shop with jobs, calls, emails and customers, needs no login, and never writes anything. Send prospects there so they can click around. Never set it on the real app.

## Plans

| Plan | CAD/month | Minutes | Over the limit | Booking + email | Crew job texts |
|---|---|---|---|---|---|
| Starter | $79 | 150 | Owner texted at 80/100%; past 150% calls are kept to a 3-minute message-taking flow | No (takes the job, office calls back) | Owner/on-call only, 1 crew |
| Pro | $249 | 750 | $0.30/min, billed by Stripe | Yes | Up to 3 crew |
| Crew | $499 | 1,500 | $0.25/min, billed by Stripe | Yes | Unlimited |

New sign-ups start on Pro with `subscription_status = 'trialing'`. For a hand-run pilot, set `subscription_status = 'pilot'` on the shop in Supabase. Lapsed shops (`canceled`, `unpaid` etc.) get a polite "not taking calls on this line" message and a red banner in the dashboard.

## Billing setup (Stripe, test mode first)

1. Configure three CAD monthly base prices in the appropriate Stripe account: Starter $79, Pro $249, Crew $499 → `STRIPE_PRICE_STARTER/PRO/CREW`. Match the allowances above and `src/lib/plans.ts`.
2. Billing → Meters: configure `STRIPE_METER_EVENT_NAME` to match the actual active meter (the sandbox setup uses `ringer_overage_minutes_v1`), aggregation **sum**, customer key `stripe_customer_id`, value key `value`. Link the Pro ($0.30/min) and Crew ($0.25/min) CAD metered prices → `STRIPE_PRICE_PRO_OVERAGE`, `STRIPE_PRICE_CREW_OVERAGE`.
3. Webhook endpoint `https://<app>/api/stripe/webhook` with `checkout.session.completed` and `customer.subscription.created/updated/deleted` → `STRIPE_WEBHOOK_SECRET`.
4. Configure the customer portal for reviewed billing actions. Do not enable self-service plan switching until the base and overage subscription items are verified to remain correctly paired.
5. Configure applicable tax handling before launch; enable `STRIPE_AUTOMATIC_TAX=true` only after the required settings are verified.
6. Use separate restricted server credentials (`STRIPE_SECRET_KEY`) for sandbox and production. Never expose the key in frontend variables, source control or chat. Production checkout requires a live key and `RINGER_BILLING_LIVE_READY=verified`; leave that flag unset until the active webhook, signed-event processing, price IDs, usage meter, permissions and isolated billing tests are reviewed. Preview/local only accept test keys. Verify billing in sandbox before any live customer onboarding.

## Compliance

- Calls open with "you've reached our AI receptionist, and this call is recorded", and automatic emails end with an AI-receptionist footer. Anthropic's Usage Policy requires telling people they're talking to AI; don't remove these.
- Shops must accept the terms at sign-up. Change `TERMS_VERSION` whenever the terms text changes, and existing shops get a banner asking them to accept again.
- Before real calls: turn off provider data use for AI training (Vapi's privacy policy says recordings may be used to train its models), and have a lawyer finish `/terms` and `/privacy`.

## Things to verify before real customers

- Vapi field names (assistant schema, tool-call and end-of-call payloads) against Vapi's current docs. The handler reads them defensively, but confirm them with a test call.
- Make sure the model in `VAPI_MODEL` is one Vapi supports.
- Run 20+ messy test calls and emails: panicked callers, wrong numbers, spam, French, a gas smell.
- Disclosure line on calls (already in `firstMessage`) and a privacy policy page (PIPEDA).

## Deliberately not in V1

- Rate limiting on the pilot form (it has a honeypot; add Vercel's firewall or a captcha if spam shows up).
- Worker limits are enforced in the settings form, not in the database.
- Automatic number provisioning per shop (manual in Vapi for the first customers).
- Google/Outlook calendar sync: V1 uses its own calendar. Calendar-only OAuth is a lighter Google review than Gmail.
- Per-worker calendars, dispatch rules, French voice, mobile app.

## Adding a trade

Copy `trade-packs/plumbing.json` to `hvac.json`, rewrite the job types, advice, emergency signals and safety redirects, and register it in `src/lib/trade-packs.ts`. Have a licensed tradesperson review the interim advice before it goes live.
