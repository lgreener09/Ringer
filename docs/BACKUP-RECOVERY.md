# RINGER encrypted backup setup and recovery runbook

Status: **NOT ACTIVE**. The manual workflow at `.github/workflows/encrypted-supabase-backup.yml` is not a backup until the steps below have been configured and a restore has been verified. Stripe integration is separate.

## AWS setup (owner action required)
1. Create or select an AWS account. Set a modest AWS Budget with email alerts; AWS Budgets alerts are not a hard spending cap.
2. Create a private S3 bucket dedicated to RINGER backups in a chosen Canadian region if available and suitable. Enable **Block all public access**, disable public ACLs, and enable bucket versioning. Set lifecycle/retention rules appropriate for the recovery target; do not delete the only known-good backup.
3. Create a least-privilege IAM principal with write access only to the chosen `ringer/` prefix. Do not grant bucket administration, public access, or broad S3 permissions. Prefer short-lived credentials/OIDC over long-lived keys when updating the workflow.
4. Set up monitoring for backup failures and S3 access; confirm encryption and retention settings.

## Encryption and database credentials
1. Generate an age key pair **locally in a secure environment**. Store the private identity in a password manager or dedicated secret store separate from GitHub and S3; never commit it or paste it into a chat. Back up the private identity securely; without it, backups cannot be decrypted.
2. Store the public age recipient as a GitHub Actions secret `RINGER_BACKUP_AGE_RECIPIENT`.
3. Obtain a **database connection URL** from the correct RINGER production Supabase project. Prefer a dedicated minimally privileged backup role with sufficient read access. Never commit the URL or expose its password in logs.
4. Configure GitHub Actions repository secrets: `RINGER_BACKUP_DATABASE_URL`, `RINGER_BACKUP_AGE_RECIPIENT`, `RINGER_BACKUP_AWS_ACCESS_KEY_ID`, `RINGER_BACKUP_AWS_SECRET_ACCESS_KEY`, `RINGER_BACKUP_AWS_REGION`, `RINGER_BACKUP_S3_BUCKET`.
5. If the IAM setup uses OIDC instead of access keys, update the workflow first; do not leave unused static credentials configured.

## Test and recovery
1. Run the workflow manually from GitHub Actions. Confirm that the job succeeds and a nonempty `.dump.age` object appears in the **private** S3 bucket.
2. Download the object in a trusted environment; decrypt using the private age identity; validate the archive with `pg_restore --list`.
3. Restore into a **new, isolated, disposable** PostgreSQL database, not production. Check table counts, key relationships, and representative booking records without exposing customer information. Record the restoration date and duration.
4. Validate backup scope. A `pg_dump` of the application database does **not** automatically cover all external services, Supabase Storage objects, Twilio configuration, Vapi prompts, Vercel environment settings, or third-party account data. Back up those separately where appropriate.
5. Only after successful recovery testing, decide retention, rotation, notifications, and whether to enable a daily schedule. Periodically rehearse restoration.

## Security caveats
- The current GitHub workflow uses static AWS access keys; use narrowly scoped permissions and rotate keys. OIDC is preferable for production.
- The workflow does not yet send failure notifications or verify restoration. Do not mark backups complete on the strength of a successful upload alone.
- Supabase Free may have resource and connectivity constraints. Test the backup connection and adjust safely.
- Avoid uploading decrypted dumps to GitHub artifacts or public buckets. Never place secrets in repository files or issue comments.
