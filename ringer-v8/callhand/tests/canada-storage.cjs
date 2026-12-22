const test = require("node:test");
const assert = require("node:assert/strict");
const template = require("../ops/canada-storage.json");

test("Canadian storage plan only targets the RINGER project in Canada Central", () => {
  assert.deepEqual(Object.keys(template.Resources), ["RingerBackup"]);
  const resource = template.Resources.RingerBackup;
  assert.equal(resource.Type, "AWS::S3::Bucket");
  assert.equal(resource.Condition, "ProjectInCanada");
  const checks = template.Conditions.ProjectInCanada["Fn::And"];
  const matches = (account, region) => checks.every(check => {
    const [left, right] = check["Fn::Equals"];
    return {"AWS::Region": region, "AWS::AccountId": account}[left.Ref] === right;
  });
  assert.equal(matches("286323987436", "ca-central-1"), true);
  assert.equal(matches("000000000000", "ca-central-1"), false);
  assert.equal(matches("286323987436", "us-east-2"), false);
  assert.equal(template.Outputs.BackupBucket.Condition, resource.Condition);
});

test("Canadian bucket plan blocks public access, retains versions and omits automatic deletion", () => {
  const bucket = template.Resources.RingerBackup;
  const p = bucket.Properties;
  assert.equal(bucket.DeletionPolicy, "Retain");
  assert.equal(bucket.UpdateReplacePolicy, "Retain");
  assert.equal(p.BucketName["Fn::Sub"], "ringer-backups-ca-${AWS::AccountId}-${AWS::Region}");
  assert.deepEqual(p.PublicAccessBlockConfiguration, {
    BlockPublicAcls:true, IgnorePublicAcls:true, BlockPublicPolicy:true, RestrictPublicBuckets:true
  });
  assert.equal(p.OwnershipControls.Rules[0].ObjectOwnership, "BucketOwnerEnforced");
  assert.equal(p.VersioningConfiguration.Status, "Enabled");
  assert.equal(p.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm, "AES256");
  for (const key of ["LifecycleConfiguration","ReplicationConfiguration","NotificationConfiguration","AccessControl","WebsiteConfiguration"]) {
    assert.equal(p[key], undefined);
  }
});
