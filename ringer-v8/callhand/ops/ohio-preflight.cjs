// Metadata only. No object operations, backup activation or permission changes.
const {execFileSync} = require("node:child_process");
const account = "286323987436";
const region = "us-east-2";
const bucket = "ringer-secure-backups";

function read(service, action, args) {
  const out = execFileSync("aws", [service, action, ...args, "--region", region,
    "--output", "json", "--no-cli-pager"], {encoding:"utf8", stdio:"pipe"});
  return JSON.parse(out);
}

function verify(request) {
  if (request("sts", "get-caller-identity", [])?.Account !== account)
    throw Error("Wrong or unverified project account");
  const get = action => request("s3api", action, ["--bucket", bucket, "--expected-bucket-owner", account]);
  if (get("get-bucket-location")?.LocationConstraint !== region) throw Error("Unexpected bucket region");
  const flags = get("get-public-access-block")?.PublicAccessBlockConfiguration;
  for (const key of ["BlockPublicAcls","IgnorePublicAcls","BlockPublicPolicy","RestrictPublicBuckets"]) {
    if (flags?.[key] !== true) throw Error("Incomplete public access protection");
  }
  if (get("get-bucket-versioning")?.Status !== "Enabled") throw Error("Versioning unavailable");
  const rules = get("get-bucket-encryption")?.ServerSideEncryptionConfiguration?.Rules;
  if (!Array.isArray(rules) || rules.length !== 1 ||
      rules[0]?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm !== "AES256")
    throw Error("Encryption differs from the reviewed SSE-S3 configuration");
  const owner = get("get-bucket-ownership-controls")?.OwnershipControls?.Rules;
  if (!Array.isArray(owner) || owner.length !== 1 || owner[0]?.ObjectOwnership !== "BucketOwnerEnforced")
    throw Error("Bucket ownership controls require review");
  return true;
}

module.exports = {verify};
if (require.main === module) {
  try {
    verify((service,action,args)=>{
      try { return read(service,action,args); }
      catch { throw Error("Could not verify " + action); }
    });
    console.log("Ohio bucket settings match. No objects read or written. Access policies and restore still require review.");
  } catch (error) {
    console.error("Storage check stopped:", error.message);
    process.exitCode = 1;
  }
}
