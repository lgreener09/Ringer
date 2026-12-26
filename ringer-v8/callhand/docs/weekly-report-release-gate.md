# Weekly owner report — draft rollout gate

This change stops preview/local sends, requires SMS configuration, checks exact-count query completeness, uses the prior complete local Monday–Sunday (including daylight saving), and reserves one submission per tenant/week. It reports provider acceptance rather than delivery. Emergency counts describe recorded requests, not verified dispatch.

Before deploying:
1. Review and apply `weekly-report-reservation.draft.sql` on the intended database before activating the new route. Check RLS, client-role denial, service-role grant and RPC visibility.
2. Verify the intended RINGER production scheduler and production-only CRON_SECRET, Supabase connection and Twilio authorization; never reuse production credentials for preview. The duplicate legacy Vercel project reports a Hobby cron-frequency failure; it is not evidence about the intended RINGER project. Do not alter billing or the scheduler without separate review.
3. Verify a controlled provider event with explicit approval; no real SMS was sent during automated tests.
4. Review `weekly_report_deliveries` rows with state `sending`, `failed` or `unknown`. A reserve-before-send failure can leave an ambiguous row, intentionally preventing automatic duplicates. Do not delete claims or retry without provider reconciliation and owner authorization. `accepted` does not prove delivery.
5. Exact-count checks fail closed if a query exceeds the configured row limit rather than publishing partial counts. Add a tested server-side aggregate/pagination strategy before scaling beyond that limit. Calls/jobs are queried separately, so last-minute edits can change the snapshot. Settings are rechecked at reservation, but a change after reservation and before submission cannot be made atomic with the external provider.
6. Review retention of the minimal reservation records before scale. No phone numbers, message bodies or customer details are stored in the new table.

Rollback: disable the scheduler before reverting to the legacy route; failing to do so risks repeated sends. Keep the reservation records for manual audit. Never drop the table to resolve a duplicate. All SQL regression fixtures roll back in isolated Postgres.
