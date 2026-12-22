# Ohio backup readiness

The proposed destination is the existing ringer-secure-backups bucket in US East (Ohio). Leave the Canadian template dormant. No region policy change is needed for this plan.

1. Review the US processing, contracts and retention decisions in [launch review](launch-review.md). Keep production transfers off.
2. With an authorized project session and AWS CLI v2, run `node ops/ohio-preflight.cjs` from the application directory. It reads account and bucket metadata only. It stops before S3 if the account differs. Review any failure without weakening safeguards or changing encryption automatically.
3. Review IAM, bucket policies, access points and lifecycle settings separately. Require least privilege, HTTPS, restricted recovery access and a documented expiration policy for current and noncurrent versions. Keep the private age key separate. This check does not validate identity policies or data residency across other services.
4. Run the [local preparation checks](README.md). After separate approval for a synthetic transfer, record the encrypted file digest independently, upload only synthetic ciphertext, capture the version ID, retrieve that exact version and compare the digest. Restore in isolation with synthetic identities and disabled integrations. Check shop isolation, booking links and the notification outbox before considering activation.
5. Require a separate go-live decision. The tests use simulated AWS responses and disposable local databases only.
