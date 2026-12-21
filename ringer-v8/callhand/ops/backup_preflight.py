"""Run in the bucket account with python3 backup_preflight.py ACCOUNT_ID BUCKET.
Read-only. No object access, credentials, policy documents or customer data printed.
Use --self-test for offline checks. Requires boto3 only for AWS checks.
"""
import json
import re
import sys
from urllib.parse import unquote

REGION = "ca-central-1"
ISSUER = "token.actions.githubusercontent.com"
ROLE = "RingerBackupUpload"
SUBJECT = "repo:lgreener09@313178349/Ringer@1476822111:ref:refs/heads/main"
FLAGS = ("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets")


def expected(account, bucket):
    provider = f"arn:aws:iam::{account}:oidc-provider/{ISSUER}"
    trust = {"Effect": "Allow", "Principal": {"Federated": provider},
             "Action": "sts:AssumeRoleWithWebIdentity",
             "Condition": {"StringEquals": {ISSUER + ":aud": "sts.amazonaws.com",
                                            ISSUER + ":sub": SUBJECT}}}
    upload = {"Effect": "Allow", "Action": "s3:PutObject",
              "Resource": f"arn:aws:s3:::{bucket}/ringer/*.dump.age",
              "Condition": {"Bool": {"aws:SecureTransport": "true"},
                            "StringEquals": {"s3:if-none-match": "*"}}}
    return provider, trust, upload


def exact(doc, statement):
    if isinstance(doc, str):
        doc = json.loads(unquote(doc))
    rows = doc.get("Statement")
    if isinstance(rows, dict):
        rows = [rows]
    return (isinstance(rows, list) and len(rows) == 1 and
            {k: v for k, v in rows[0].items() if k != "Sid"} == statement)


def audit(client, account, bucket):
    if client("sts").get_caller_identity()["Account"] != account:
        raise ValueError("Wrong AWS account. Open CloudShell in the bucket project.")
    s3 = client("s3")
    args = dict(Bucket=bucket, ExpectedBucketOwner=account)
    provider, trust, upload = expected(account, bucket)
    iam = client("iam")

    def block():
        flags = s3.get_public_access_block(**args)["PublicAccessBlockConfiguration"]
        return all(flags.get(k) is True for k in FLAGS)

    def permissions():
        names = iam.list_role_policies(RoleName=ROLE)
        attached = iam.list_attached_role_policies(RoleName=ROLE)
        if (names.get("IsTruncated") or attached.get("IsTruncated") or
                attached["AttachedPolicies"] or len(names["PolicyNames"]) != 1):
            return False
        policy = iam.get_role_policy(RoleName=ROLE, PolicyName=names["PolicyNames"][0])
        return exact(policy["PolicyDocument"], upload)

    checks = {
        "Canada Central": lambda: s3.get_bucket_location(**args)["LocationConstraint"] == REGION,
        "All public access blocks": block,
        "Versioning enabled": lambda: s3.get_bucket_versioning(**args).get("Status") == "Enabled",
        "ACLs disabled": lambda: s3.get_bucket_ownership_controls(**args)["OwnershipControls"]["Rules"]
            == [{"ObjectOwnership": "BucketOwnerEnforced"}],
        "GitHub OIDC audience": lambda: "sts.amazonaws.com" in iam.get_open_id_connect_provider(
            OpenIDConnectProviderArn=provider)["ClientIDList"],
        "Exact main branch trust template": lambda: exact(
            iam.get_role(RoleName=ROLE)["Role"]["AssumeRolePolicyDocument"], trust),
        "Only conditional archive uploads": permissions,
    }
    results = {}
    for name, check in checks.items():
        try:
            results[name] = "PASS" if check() else "REVIEW"
        except Exception as error:
            code = getattr(error, "response", {}).get("Error", {}).get("Code", type(error).__name__)
            results[name] = f"UNVERIFIED ({code})"
    return results


def self_test():
    from unittest.mock import Mock
    account, bucket = "123456789012", "example-fixture"
    _, trust, upload = expected(account, bucket)
    fake = Mock()
    fake.get_caller_identity.return_value = {"Account": account}
    fake.get_bucket_location.return_value = {"LocationConstraint": REGION}
    flags = dict.fromkeys(FLAGS, True)
    fake.get_public_access_block.return_value = {"PublicAccessBlockConfiguration": flags}
    fake.get_bucket_versioning.return_value = {"Status": "Enabled"}
    fake.get_bucket_ownership_controls.return_value = {"OwnershipControls": {
        "Rules": [{"ObjectOwnership": "BucketOwnerEnforced"}]}}
    fake.get_open_id_connect_provider.return_value = {"ClientIDList": ["sts.amazonaws.com"]}
    fake.get_role.return_value = {"Role": {"AssumeRolePolicyDocument": {"Statement": [trust]}}}
    fake.list_role_policies.return_value = {"PolicyNames": ["write"]}
    fake.list_attached_role_policies.return_value = {"AttachedPolicies": []}
    fake.get_role_policy.return_value = {"PolicyDocument": {"Statement": [upload]}}
    run = lambda: audit(lambda _: fake, account, bucket)
    assert list(run().values()) == ["PASS"] * 7
    fake.get_bucket_location.assert_called_once_with(Bucket=bucket, ExpectedBucketOwner=account)
    flags[FLAGS[0]] = False
    fake.get_bucket_versioning.side_effect = RuntimeError("private details")
    trust["Condition"]["StringEquals"][ISSUER + ":sub"] = "*"
    upload["Action"] = "s3:*"
    result = run()
    assert list(result.values()).count("REVIEW") == 3
    assert result["Versioning enabled"] == "UNVERIFIED (RuntimeError)"
    fake.get_caller_identity.return_value = {"Account": "000000000000"}
    fake.reset_mock()
    try:
        run()
    except ValueError:
        assert len(fake.mock_calls) == 1
    else:
        raise AssertionError("account mismatch accepted")
    print("Offline preflight checks passed")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif len(sys.argv) == 3 and re.fullmatch(r"[0-9]{12}", sys.argv[1]):
        import boto3
        results = audit(lambda service: boto3.client(service, region_name=REGION), *sys.argv[1:])
        for label, status in results.items():
            print(label, status)
        print("Template checks only. Verify OIDC claims, upload and isolated recovery separately.")
        sys.exit(0 if all(v == "PASS" for v in results.values()) else 1)
    else:
        sys.exit(__doc__)
