const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");

function load(path, name, deps) {
  const source = stripTypeScriptTypes(fs.readFileSync("src/"+path+".ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  return Function(...Object.keys(deps),source+"\nreturn "+name)(...Object.values(deps));
}
const NextResponse = {json:(body,opts)=>({body,status:opts?.status??200})};
const request = token => new Request("https://fixture.invalid", {headers:token?{authorization:token}:{}});
function route(name, secret, deps){
  const process = {env:{CRON_SECRET:secret}};
  const cronAuthorized = load("lib/cron","cronAuthorized",{process});
  return load("app/api/cron/"+name+"/route","GET",{process,cronAuthorized,NextResponse,...deps});
}

test("all scheduled routes reject missing or incorrect authorization before doing work",async()=>{
  let work=0;
  function unexpected(){work++;throw Error("unexpected work")}
  for(const name of ["notification-retries","reminders","weekly-report"]){
    for(const [secret,token] of [[undefined,"Bearer undefined"],["fixture",null],["fixture","Bearer wrong"],["fixture","fixture"]]){
      const get=route(name,secret,{supabaseAdmin:unexpected,checkAlertChannel:unexpected,
        processNotificationOutbox:unexpected,sendSms:unexpected,sendCustomerText:unexpected});
      assert.equal((await get(request(token))).status,401);
    }
  }
  assert.equal(work,0);
});

async function run(change=()=>{}, outcome="accepted"){
  const sent=[];
  const shops=["one","two"].map(id=>({id,name:id,is_demo:false,owner_phone:"fixture-"+id}));
  const db={from(table){
    let shop;
    return {
      select(fields,opts){assert.equal(opts.count,"exact");return this},
      eq(key,id){
        if(table==="companies"){
          assert.deepEqual([key,id],["is_demo",false]);
          const result={data:shops,count:shops.length};
          change(table,result);
          return result;
        }
        assert.equal(key,"company_id");
        shop=id;
        return this;
      },
      gte(){
        const result={data:[{id:"record",company_id:shop,created_at:"2026-12-22T12:00:00Z",urgency:"emergency"}],count:1};
        if(shop==="one")change(table,result);
        return result;
      }
    };
  }};
  const get=route("weekly-report","fixture",{APP_NAME:"Fixture",supabaseAdmin:()=>db,
    isServiceActive:()=>true,isAfterHours:()=>false,sendSms:async(to,body)=>{
      sent.push({to,body});
      return to==="fixture-one"?outcome:"accepted";
    }});
  return {response:await get(request("Bearer fixture")),sent};
}

test("weekly summaries skip partial, failed, duplicate or mixed-shop reads and continue independently",async()=>{
  for(const target of ["calls","jobs"]){
    for(const corrupt of [r=>r.count++,r=>r.data[0].company_id="two",r=>r.error="private",
      r=>{r.data.push(r.data[0]);r.count++},()=>{throw Error("private")}]){
      const {response,sent}=await run((table,r)=>{if(table===target)corrupt(r)});
      assert.deepEqual(response.body,{sent:1,failed:1});
      assert.deepEqual(sent.map(m=>m.to),["fixture-two"]);
      assert.match(sent[0].body,/1 emergency recorded/);
      assert.doesNotMatch(sent[0].body,/sent to on-call/);
    }
  }
});

test("weekly summaries stop before delivery for unreliable shop lists",async()=>{
  for(const corrupt of [r=>r.count++,r=>r.data[0].is_demo=true,r=>r.data[0].id="two",()=>{throw Error("private")}]){
    const {response,sent}=await run((table,r)=>{if(table==="companies")corrupt(r)});
    assert.equal(response.status,503);
    assert.deepEqual(sent,[]);
    assert.doesNotMatch(JSON.stringify(response),/private/);
  }
});

test("weekly sent count requires explicit acceptance",async()=>{
  for(const status of ["failed","unconfigured","accepted"]){
    const {response}=await run(undefined,status);
    assert.deepEqual(response.body,status==="accepted"?{sent:2,failed:0}:{sent:1,failed:1});
  }
});
