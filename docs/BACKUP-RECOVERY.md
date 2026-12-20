# RINGER encrypted backup setup and recovery runbook

Status: **NOT ACTIVE**. The manual workflow at `.github/workflows/encrypted-supabase-backup.yml` is not a backup until the steps below have been configured and a restore has been verified. Stripe integration is separate.

## AWS setup (owner action required)
1. Create or select an AWS account. Set a modest AWS Budget with email alerts; AWS Budgets alerts are not a hard spending cap.
2. Create a private S3 bucket dedicated to RINGER backups in a chosen Canadian region if available and suitable. Enable **Block all public access**, disable public ACLs, and enable bucket versioning. Set lifecycle/retention rules appropriate for the recovery target; do not delete the only known-good backup.
3. In the bucket account, use the GitHub OIDC provider with audience `sts.amazonaws.com`. Create role `RingerBackupUpload` with only the following trust and permissions. Substitute the account ID and bucket name. Check the exact GitHub subject format before deploying. For legacy subjects use `repo:lgreener09/Ringer:ref:refs/heads/main` only if verified. Protect main and restrict workflow changes.

```json
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Federated":"arn:aws:iam::ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com"},"Action":"sts:AssumeRoleWithWebIdentity","Condition":{"StringEquals":{"token.actions.githubusercontent.com:aud":"sts.amazonaws.com","token.actions.githubusercontent.com:sub":"repo:lgreener09@313178349/Ringer@1476822111:ref:refs/heads/main"}}}]}
```

```json
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"s3:PutObject","Resource":"arn:aws:s3:::BUCKET/ringer/*.dump.age","Condition":{"Bool":{"aws:SecureTransport":"true"},"StringEquals":{"s3:if-none-match":"*"}}}]}
```

## GitHub Actions configuration

1. Set repository variables `RINGER_BACKUP_ROLE_ARN` and `RINGER_BACKUP_S3_BUCKET` for the Canada Central bucket. Run from main with upload unchecked to verify role assumption only.
2. Generate an age key locally with age-keygen. Store the private identity offline with a separate secure recovery copy. Add only its public age1 recipient as secret `RINGER_BACKUP_AGE_RECIPIENT`.
3. Set secret `RINGER_BACKUP_DATABASE_URL` to the PostgreSQL 17 session connection URI with percent-encoded credentials and sslmode=verify-full as its last parameter. Use a trusted certificate chain and a role that can read all intended rows. Never post credentials in chat. No static AWS keys are required.
4. Enable failure monitoring. Keep uploads manual until a restore succeeds.

## Test and recovery
1. Check the upload box and run the workflow manually from GitHub Actions. Confirm that the job succeeds and a nonempty `.dump.age` object appears in the **private** S3 bucket.
2. Download the object in a trusted environment; decrypt using the private age identity; validate the archive with `pg_restore --list`.
3. Restore into a **new, isolated, disposable** PostgreSQL database, not production. Check table counts, key relationships, and representative booking records without exposing customer information. Record the restoration date and duration.
4. Validate backup scope. A `pg_dump` of the application database does **not** automatically cover all external services, Supabase Storage objects, Twilio configuration, Vapi prompts, Vercel environment settings, or third-party account data. Back up those separately where appropriate.
5. Only after successful recovery testing, decide retention, rotation, notifications, and whether to enable a daily schedule. Periodically rehearse restoration.

## Security caveats
- Single PUT uploads require an encrypted file under 5 GB. Restore into a compatible isolated Supabase environment with matching roles and extensions. Verify grants and RLS before use.
- The workflow does not yet send failure notifications or verify restoration. Do not mark backups complete on the strength of a successful upload alone.
- Supabase Free may have resource and connectivity constraints. Test the backup connection and adjust safely.
- Avoid uploading decrypted dumps to GitHub artifacts or public buckets. Never place secrets in repository files or issue comments.
