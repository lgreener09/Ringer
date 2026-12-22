# Canadian backup storage preparation

The proposed bucket is `ringer-backups-ca-286323987436-ca-central-1`. This is a plan only. No existing bucket or backup schedule is part of the template.

1. Verify the operator is in New Project ending in 7436 and Canada (Central). Check the S3 bucket list for existing Canadian storage before considering creation. Do not use the management account or modify the Ohio bucket.
2. Review `ops/canada-storage.json` as a CloudFormation change set only after infrastructure approval. Expect one new S3 bucket. Stop on an empty plan, a name collision, any replacement or any unexpected resource. The condition skips creation outside the target account and region.
3. After approved creation, independently confirm ownership, region, all four public access blocks, ACLs disabled, versioning enabled and SSE-S3. Review any existing policies and access paths. The template grants no access. Stack removal retains the bucket. Storage and requests can incur charges.
4. Before real data, agree on retention, recovery objectives, key custody, separate operator access and expiration of old versions. No automatic expiry is configured. Keep the age identity separate from storage. See [local checks](README.md).
5. With transfer approval, use a synthetic encrypted export, record its digest independently, upload only the ciphertext and capture the version ID. Retrieve that exact version, check its digest, then run an isolated restore with synthetic auth dependencies. Record elapsed time, ownership checks, booking links and outbox results. Keep outbound integrations disabled.
6. Production activation requires a separate decision. The local CI rehearsal cannot prove S3 permissions, object recovery or a complete Supabase Auth restore.
