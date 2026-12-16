# Google Calendar preview

Each owner can connect a Google account in **Settings → Google Calendar**. Ringer checks its primary calendar for busy times and publishes upcoming scheduled jobs, including customer contact details, address and job description. Changes flow from Ringer to Google. Edit, move and cancel appointments in Ringer. External events block availability. Changes made in Google do not update Ringer jobs. Only connect a calendar whose readers are authorized to see the job details.

## Test setup

1. Use a separate Supabase project with synthetic data and a stable HTTPS preview origin. Configure the usual Ringer Supabase variables and server-only service role there. Use a signed-in shop owner. Sample dashboard mode and dispatcher accounts cannot connect.
2. Apply `supabase/migrations/0005_google_calendar.sql` after migrations 0001 through 0004. Check for overlapping jobs first. The trigger serializes overlapping appointment writes in each connected shop.
3. In Google Cloud, enable Google Calendar API, configure OAuth consent and add a test user. Create a Web application OAuth client and register the exact preview origin plus `/api/google/calendar` as its authorized redirect URI. Use the same origin to open Settings. Google access is requested for `https://www.googleapis.com/auth/calendar.events.owned`. The app uses only primary calendar events.
4. Set branch-scoped server variables in Vercel. Keep secrets out of Git and chat.

| Variable | Value |
|---|---|
| GOOGLE_CLIENT_ID | Web client ID |
| GOOGLE_CLIENT_SECRET | Matching client secret |
| GOOGLE_REDIRECT_URI | Exact registered HTTPS callback URL |
| GOOGLE_CALENDAR_KEY | Independent 32 random bytes encoded as base64, such as the output of `openssl rand -base64 32` |
| CRON_SECRET | Existing server cron secret for retry requests |
| RINGER_GOOGLE_CALENDAR | 1 |

5. Redeploy the preview. Use **Connect Google Calendar** with a test account. Upcoming scheduled and dispatched appointments are queued on connection. New writes trigger a sync attempt after the request. **Retry sync** runs up to eight pending items. Refresh to see the count. For an isolated test of background retries, call GET `/api/cron/calendar` with the configured Bearer cron secret. The scheduled retry runs every five minutes on a production deployment.
6. Keep the encryption key stable. Losing it requires disconnecting and connecting again. Disconnect deletes the stored credential and stops new syncs. It leaves published events in Google. Revoke the app separately in the Google account to remove the grant.

## Preview sign-in

Set NEXT_PUBLIC_APP_URL to the stable HTTPS branch origin without a trailing slash. In the isolated Supabase project, set Site URL to that origin and add the same origin followed by /auth/callback to Redirect URLs. Keep the Google OAuth callback on /api/google/calendar. After a preview rebuild, use the branch URL for both sign-in and Settings. Stop if you see live customers or jobs.

## Checks

Run `node --test tests/*.cjs` on Node 24. The tests use mocks. Then verify these cases against the isolated project.

- Confirm a second shop has no access to the first shop's connection. Confirm non-owners cannot start OAuth.
- Add a busy event, a recurring meeting, an all-day event and an event marked free. Check phone, email and manual availability. A move should ignore its own event and respect all others.
- Book a job, change its time and cancel it. Check that only one private event exists before cancellation and none afterwards. Check the original Ringer job remains in history.
- Try simultaneous overlapping Ringer bookings. Only one should succeed. Google can still receive a separate external write between availability check and sync. There is no cross-system transaction.
- Test revoked access. Availability checks should fail closed. Check pending updates, reconnect and retry. Existing Google events are not continuously reconciled if someone edits or deletes them directly.
- Use the same isolated shop for the return-call test. Phone rescheduling and cancellation remain demo-only.

Leave the feature flag unset until configuration is complete. To pause new Google traffic, disable it and redeploy. This also stops Google availability checks. Clearing a connection does not remove customer information already published to Google.
