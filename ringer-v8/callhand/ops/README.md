# RINGER application data backup

Run `bash ops/backup.sh` from a trusted host with Bash, PostgreSQL client tools matching the server major version and age. The script creates an encrypted PostgreSQL archive of the public schema. It does not configure a schedule or send files to a third party.

1. Generate an age identity offline and keep the private identity in separate protected storage. Set BACKUP_RECIPIENT to the verified public age recipient. Never store the private identity with the archive.
2. Set PGHOST, PGUSER, PGDATABASE, PGPORT and PGSSLMODE=verify-full. Provide the trusted CA with PGSSLROOTCERT and a mode 0600 PGPASSFILE via your secret manager. Use a direct or session connection with access to all application rows. Keep credentials out of shell history and Git.
3. Set BACKUP_DIR to a private absolute directory outside the repository on a durable filesystem supporting hard links. Schedule only after a successful restore rehearsal. Check exit status, alert on a missed run and maintain an independent protected copy with an approved retention period.
4. For a drill, use a new isolated PostgreSQL target with matching Supabase roles, auth schema, user references, extensions and an empty public schema. Disable external workers and outgoing integrations. Decrypt with age into a private temporary directory on encrypted storage. Check the archive with pg_restore --list and restore with pg_restore --exit-on-error --single-transaction. Verify tenant access, job counts, call links and unprocessed notifications before enabling any workers. Reconcile meter reservations and message receipts first to avoid replaying charges or alerts. Remove the temporary plaintext after verification.

This contains private customer records. It excludes Supabase Auth accounts, file storage, external recordings, provider settings and credentials. Maintain a separate recovery path for those dependencies. The automated drill uses synthetic users and no production secrets.

# Stripe sandbox

Use a dedicated sandbox and Node 24 with installed app dependencies. Load a sandbox STRIPE_SECRET_KEY via a secret manager into the process. Run `node ops/stripe-sandbox.cjs` for a read-only check. Run `node ops/stripe-sandbox.cjs --apply` only in the intended sandbox to create missing RINGER catalog entries. The output includes price IDs and a meter event name. Repeat the read-only check to verify. Never paste credentials into tickets or commit them.

Use an isolated test deployment with a separate database. Register its /api/stripe/webhook endpoint for checkout.session.completed and customer.subscription.created, updated and deleted events. Store the signing secret as STRIPE_WEBHOOK_SECRET and set the sandbox key, returned STRIPE_PRICE_* settings, STRIPE_METER_EVENT_NAME and NEXT_PUBLIC_APP_URL only on that test deployment. The meter ID itself is informational. Keep tax settings consistent with the business configuration.

Before a live rollout verify checkout, cancellation, renewal, duplicate webhook handling and invoice totals in the sandbox. Check the Pro and Crew minute thresholds and reconcile any pending usage submissions with Stripe before retrying stale events. Live checkout requires an independent live catalog, confirmed account activation and production credentials.
