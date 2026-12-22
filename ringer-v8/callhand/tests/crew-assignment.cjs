const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {stripTypeScriptTypes}=require("node:module");
const source=stripTypeScriptTypes(fs.readFileSync("src/app/dashboard/actions.ts","utf8"))
  .replace(/^import .*$/gm,"").replace(/export /g,"");

function fixture(options={}){
  const writes=[], sent=[];
  const job={id:"job",company_id:"shop",worker_id:null,status:"scheduled",
    scheduled_start:"2027-03-01T14:00:00Z",scheduled_end:"2027-03-01T15:00:00Z",...options.job};
  const worker={id:"tech",company_id:"shop",active:true,phone:"+14165550123"};
  const db={from(table){
    let patch;
    const filters={};
    return {
      select(){return this},eq(k,v){filters[k]=v;return this},is(k,v){filters[k]=v;return this},
      update(value){patch=value;return this},
      async maybeSingle(){
        if(table==="workers"){
          if(options.offline)throw Error("private");
          return {data:{...worker,...options.worker}};
        }
        assert.equal(table,"jobs");
        if(!Object.entries(filters).every(([key,value])=>job[key]===value))return {data:null};
        if(patch){
          writes.push(patch.worker_id);
          Object.assign(job,patch);
          if(options.lost)throw Error("private");
          return {data:{...job,...options.saved}};
        }
        return {data:{...job,customer:{company_id:"shop"},worker,...options.card}};
      }
    };
  }};
  const deps={getCtx:async()=>({company:{id:"shop",is_demo:!!options.demo}}),
    blockInPreview(){},supabaseServer:async()=>db,redirect:url=>{throw Error(url)},revalidatePath(){},
    getTradePack:()=>({}),getJobType:()=>({label:"Fixture"}),
    sendJobCard:async phone=>{sent.push(phone);if(options.timeout)throw Error("private");return "accepted"}};
  const action=Function(...Object.keys(deps),source+"\nreturn assignWorker")(...Object.values(deps));
  const form={id:"job",worker_id:"tech",original_worker:"",previous:"scheduled",notify:"on",
    original_start:"2027-03-01T14:00:00Z",original_end:"2027-03-01T15:00:00Z"};
  function submit(fields={}){
    const data=new FormData();
    for(const [k,v] of Object.entries({...form,...fields}))if(v!==undefined)data.set(k,v);
    return action(data);
  }
  return {submit,writes,sent};
}

test("simultaneous saves assign one technician and invoke the mock once",async()=>{
  const f=fixture();
  const results=await Promise.allSettled([f.submit(),f.submit()]);
  const messages=results.map(r=>r.reason.message);
  assert.equal(messages.filter(m=>m.endsWith("?sms=accepted")).length,1);
  assert.equal(messages.filter(m=>m.includes("Assignment unconfirmed")).length,1);
  assert.deepEqual(f.writes,["tech"]);
  assert.deepEqual(f.sent,["+14165550123"]);
});

test("a different worker, status or appointment interval invalidates stale dispatch forms",async()=>{
  for(const job of [{worker_id:"other"},{status:"cancelled"},{status:"done"},
    {scheduled_start:"later"},{scheduled_end:"extended"}]){
    const f=fixture({job});
    await assert.rejects(f.submit(),/Assignment unconfirmed/);
    assert.deepEqual([f.writes,f.sent],[[],[]]);
  }
});

test("unassignment must be explicit and unchanged assignments cannot resend",async()=>{
  const f=fixture({job:{worker_id:"tech"}});
  await assert.rejects(f.submit({original_worker:"tech",worker_id:undefined}),/Refresh/);
  await assert.rejects(f.submit({original_worker:"tech"}),/unchanged/);
  await assert.rejects(f.submit({original_worker:"tech",worker_id:""}),/saved=1/);
  assert.deepEqual(f.writes,[null]);
  assert.deepEqual(f.sent,[]);
});

test("failed crew checks and foreign or inactive workers never reach the assignment write",async()=>{
  for(const options of [{offline:true},{worker:{id:"other"}},{worker:{company_id:"other"}},{worker:{active:false}}]){
    const f=fixture(options);
    await assert.rejects(f.submit(),/Could not verify/);
    assert.deepEqual([f.writes,f.sent],[[],[]]);
  }
});

test("an ambiguous assignment response never initiates a notification or repeat write",async()=>{
  for(const options of [{lost:true},{saved:{worker_id:"other"}},{saved:{id:"other"}},{saved:{company_id:"other"}}]){
    const f=fixture(options);
    await assert.rejects(f.submit(),/Assignment unconfirmed/);
    await assert.rejects(f.submit(),/Assignment unconfirmed/);
    assert.deepEqual(f.writes,["tech"]);
    assert.deepEqual(f.sent,[]);
  }
});

test("job card requires current appointment and scoped customer and technician after saving",async()=>{
  for(const card of [{worker:{id:"tech",active:true,company_id:"other"}},{customer:{company_id:"other"}},
    {worker:{id:"other",active:true,company_id:"shop"}},{status:"done"},{scheduled_end:"later"}]){
    const f=fixture({card});
    await assert.rejects(f.submit(),/sms=failed/);
    assert.deepEqual(f.sent,[]);
  }
  const f=fixture({timeout:true});
  await assert.rejects(f.submit(),/sms=failed/);
  await assert.rejects(f.submit(),/Assignment unconfirmed/);
  assert.equal(f.sent.length,1);
  const demo=fixture({demo:true});
  await assert.rejects(demo.submit(),/saved=1/);
  assert.deepEqual(demo.sent,[]);
});

test("job detail stays readable while a failed roster hides assignment controls",async()=>{
  const ts=require("typescript"),render=require("react-dom/server").renderToStaticMarkup;
  const src=fs.readFileSync("src/app/dashboard/jobs/[id]/page.tsx","utf8");
  const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const out={}, empty=()=>null;
  const deps={"react/jsx-runtime":require("react/jsx-runtime"),"next/link":{default:"a"},
    "./status-button":{StatusButton:empty},"./crew-message":{CrewMessage:()=>"ASSIGNMENT"},
    "../../ui":new Proxy({},{get:()=>empty}),"@/lib/notify":{smsConfigured:()=>false,jobCardText:empty},
    "@/lib/trade-packs":{getJobType:()=>({label:"Fixture"}),getTradePack:empty},
    "@/lib/dashboard/data":{getCtx:async()=>({company:{id:"shop",timezone:"America/Toronto"}}),
      listWorkers:async()=>{throw Error("private")},
      getJob:async()=>({job:{id:"job",status:"new",summary:"Synthetic leak",source:"manual"},calls:[],texts:[],threads:[]})}};
  Function("require","exports",js)(key=>deps[key]??{},out);
  const html=render(await out.default({params:{id:"job"},searchParams:{}}));
  assert.match(html,/Synthetic leak/);
  assert.match(html,/Crew list unavailable/);
  assert.doesNotMatch(html,/ASSIGNMENT|private|No crew yet/);
});
