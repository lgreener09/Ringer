const test=require("node:test");
const assert=require("node:assert/strict");
const {verify}=require("../ops/ohio-preflight.cjs");
function fixture(){
  const data={
    "get-caller-identity":{Account:"286323987436"},
    "get-bucket-location":{LocationConstraint:"us-east-2"},
    "get-public-access-block":{PublicAccessBlockConfiguration:{
      BlockPublicAcls:true, IgnorePublicAcls:true, BlockPublicPolicy:true, RestrictPublicBuckets:true}},
    "get-bucket-versioning":{Status:"Enabled"},
    "get-bucket-encryption":{ServerSideEncryptionConfiguration:{Rules:[
      {ApplyServerSideEncryptionByDefault:{SSEAlgorithm:"AES256"}}]}},
    "get-bucket-ownership-controls":{OwnershipControls:{Rules:[{ObjectOwnership:"BucketOwnerEnforced"}]}}
  };
  const calls=[];
  function request(service,action,args){
    calls.push(action);
    assert.ok(Object.hasOwn(data,action));
    if(service==="sts")assert.equal(action,"get-caller-identity");
    else {
      assert.equal(service,"s3api");
      assert.deepEqual(args,["--bucket","ringer-secure-backups","--expected-bucket-owner","286323987436"]);
    }
    return data[action];
  }
  return {data,calls,request};
}
test("Ohio preflight reads only the planned bucket settings and stops before S3 on wrong account",()=>{
  const f=fixture();
  assert.equal(verify(f.request),true);
  assert.deepEqual(f.calls,Object.keys(f.data));
  const bad=fixture();
  bad.data["get-caller-identity"].Account="000000000000";
  assert.throws(()=>verify(bad.request),/project account/);
  assert.deepEqual(bad.calls,["get-caller-identity"]);
});
test("Ohio preflight rejects incomplete responses, changed region and suspended versioning",()=>{
  for(const action of Object.keys(fixture().data)){
    const f=fixture();
    f.data[action]={};
    assert.throws(()=>verify(f.request));
  }
  const f=fixture();
  f.data["get-bucket-versioning"].Status="Suspended";
  assert.throws(()=>verify(f.request),/Versioning/);
  f.data["get-bucket-location"].LocationConstraint="ca-central-1";
  assert.throws(()=>verify(f.request),/region/);
});
test("all four public access safeguards must be explicitly enabled",()=>{
  for(const key of Object.keys(fixture().data["get-public-access-block"].PublicAccessBlockConfiguration)){
    for(const value of [false,undefined,"true"]){
      const f=fixture();
      f.data["get-public-access-block"].PublicAccessBlockConfiguration[key]=value;
      assert.throws(()=>verify(f.request),/public access/);
    }
  }
});
