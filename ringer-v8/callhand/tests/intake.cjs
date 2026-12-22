const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");

function load(path, scope, names) {
  const src = stripTypeScriptTypes(fs.readFileSync("src/" + path + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
  return Function(...Object.keys(scope), src + "\nreturn {" + names + "} ")(...Object.values(scope));
}

function fixture(overrides = {}) {
  const jobs = new Map(), attempts = [];
  const fail = kind => async () => { attempts.push(kind); throw Error("offline"); };
  const db = { from(table) {
    const filters = {};
    let row;
    return {
      select(){return this}, eq(k,v){filters[k]=v;return this}, order(){return this}, limit(){return this},
      insert(v){row=v;return this}, upsert(values){if(table==="calls" && overrides.linkWrite)return overrides.linkWrite(values);return {}},
      async maybeSingle(){
        if(table !== "jobs") return {data:null};
        assert.ok(filters.company_id && filters.id && filters.source === "call");
        return {data:jobs.get(filters.id)};
      },
      async single(){
        if(table === "customers") return {data:{id:"customer"}};
        if(jobs.has(row.id)) return {error:{code:"23505"}};
        jobs.set(row.id,{...row,customer:{name:"Sam",phone:"+14165550123"}});
        return {data:row};
      }
    };
  }};
  const deps = {
    ...load("lib/voice/identity", {}, "phoneKey, normalizedName"),
    ...load("lib/voice/calendar", {}, "shopCalendar"),
    validCallerId:s=>s, createHash:require("node:crypto").createHash,
    supabaseAdmin:()=>db, getTradePack:()=>({}), getJobType:()=>({id:"tap",label:"Tap",duration_minutes:60}),
    getPlan:()=>({features:{booking:true}}), processNotificationOutbox:async(limit,cid,jid)=>{
      attempts.push([cid,jid]); throw Error("worker offline");
    },
    sendCustomerText:fail("customer"), console:{error(){}}, isSlotFree:async()=>true,
    formatLocal:s=>s, formatInTimeZone:(d,tz,fmt)=>fmt==="yyyy-MM-dd"?d.toISOString().slice(0,10):
      fmt==="HH:mm"?d.toISOString().slice(11,16):d.toISOString().slice(0,-1).replace("T"," ")
  };
  Object.assign(deps, overrides);
  const {createJobFromIntake}=load("lib/jobs",deps,"createJobFromIntake");
  const {runTool}=load("app/api/voice/vapi/route",{...deps,createJobFromIntake},"runTool");
  const hours=Object.fromEntries("sun mon tue wed thu fri sat".split(" ").map(d=>[d,["08:00","17:00"]]));
  const company={id:"a",timezone:"UTC",business_hours:hours};
  const date=deps.shopCalendar("UTC").days[2].key;
  const book=(args={},id="a",call="one")=>runTool({...company,id},"book_job",
    {customer_name:"Sam",callback_number:"+14165550123",urgency:"emergency",...args},{call:{id:call}});
  return {jobs,attempts,book,date,createJobFromIntake,company};
}
test("concurrent emergency retries persist once despite worker and customer SMS errors",async()=>{
  const {jobs,attempts,book}=fixture();
  const results=await Promise.all([book(),book(),book()]);
  for(const result of results) assert.match(result,/recorded your emergency/);
  assert.equal(jobs.size,1);
  const saved=[...jobs.values()][0];
  assert.equal(saved.queue_alerts,true);
  assert.deepEqual(attempts,[[saved.company_id,saved.id],"customer"]);
  await book({},"b");
  assert.equal(jobs.size,2);
});
test("scheduled replay, changed time, cancelled visit and closing boundary",async()=>{
  const {jobs,attempts,book,date}=fixture();
  const at=time=>book({urgency:"routine",slot_start:date+"T"+time+":00Z"});
  assert.match(await at("16:30"),/outside booking/);
  assert.equal(jobs.size,0);
  assert.match(await at("16:00"),/^Booked/);
  assert.match(await at("16:00"),/^Booked/);
  assert.match(await at("15:00"),/No change/);
  [...jobs.values()][0].status="cancelled";
  assert.match(await at("16:00"),/No change/);
  assert.equal(jobs.size,1);
  assert.equal(attempts.length,2);
});
test("no write without a call ID",async()=>{
  const {book,jobs}=fixture();
  assert.match(await book({},"a",""),/Unable to verify/);
  assert.equal(jobs.size,0);
});
test("manual demo intake never contacts notification providers",async()=>{
  const {createJobFromIntake,company,attempts}=fixture();
  await createJobFromIntake({...company,is_demo:true},{source:"manual",urgency:"emergency"});
  assert.deepEqual(attempts,[]);
});

test("daily reminders use shop dates over Toronto spring DST and exclude demos", async()=>{
  const sent=[];
  const jobs=["2027-03-14T04:59Z","2027-03-14T05:00Z","2027-03-15T03:59Z","2027-03-15T04:00Z"]
    .map((scheduled_start,id)=>({scheduled_start,id:String(id),company_id:"a",customer:{company_id:"a"}}));
  jobs.push({...jobs[1],id:"4",company_id:"demo"});
  const shops=["a","demo"].map(id=>({id,is_demo:id==="demo",timezone:"America/Toronto"}));
  const db={from(){return this},select(){return this},eq(){return this},gte(){return this},lt(){return this},
    limit:()=>({data:jobs,count:jobs.length}),in:()=>({data:shops})};
  const {GET}=load("app/api/cron/reminders/route",{
    ...load("lib/voice/calendar",{},"shopCalendar"),
    Date:class extends Date{constructor(...args){super(...(args.length?args:["2027-03-13T17:15Z"]))}},
    cronAuthorized:req=>req.allowed, supabaseAdmin:()=>db, isServiceActive:()=>true,
    sendCustomerText:async(c,k,j)=>sent.push(j.id), NextResponse:{json:(body,opts)=>({...body,...opts})}
  },"GET");
  assert.equal((await GET({})).status,401);
  assert.equal((await GET({allowed:true})).sent,2);
  assert.deepEqual(sent,["1","2"]);
});
test("manual appointments reject partial, past, invalid and skipped local times",()=>{
  const {localStart}=load("app/dashboard/actions",{
    redirect:url=>{throw Error(url)},fromZonedTime:s=>new Date(s+"Z"),
    formatInTimeZone:d=>d.toISOString().slice(0,16).replace("T"," ").replace("02:30","03:30")
  },"localStart");
  for(const [d,t] of [["2099-01-01",""],["2001-01-01","11:00"],["2099-02-31","09:00"],["2099-03-08","02:30"]]){
    assert.throws(()=>localStart(d,t,"UTC","/new"),/error=/);
  }
  assert.equal(localStart("2099-01-01","10:00","UTC","/new").getUTCHours(),10);
});

test("manual duplicate submission reopens the original job within one shop",async()=>{
  const saved=new Map();
  let company="a";
  const db={from(){return this},select(){return this},eq(key,value){this[key]=value;return this},
    maybeSingle(){assert.equal(this.company_id,company);assert.equal(this.source,"manual");return {data:saved.get(this.id)}}};
  const {createManualJob}=load("app/dashboard/actions",{
    createHash:require("node:crypto").createHash, getCtx:()=>({company:{id:company}}),
    blockInPreview(){},supabaseServer:()=>db,revalidatePath(){},redirect:url=>{throw Error(url)},
    createJobFromIntake:async(c,input)=>{
      assert.ok(input.manualJobId);
      assert.ok(!saved.has(input.manualJobId));
      saved.set(input.manualJobId,{id:input.manualJobId});
      return {jobId:input.manualJobId};
    }
  },"createManualJob");
  const fd=new Map(Object.entries({summary:"Tap",customer_phone:"4165550123",urgency:"routine"}));
  await assert.rejects(createManualJob(fd),/Refresh this form/);
  fd.set("request_id",require("node:crypto").randomUUID());
  await assert.rejects(createManualJob(fd),/saved=1/);
  await assert.rejects(createManualJob(fd),new RegExp([...saved.keys()][0]+"$"));
  assert.equal(saved.size,1);
  fd.set("date","2001-01-01");
  fd.set("time","09:00");
  await assert.rejects(createManualJob(fd),new RegExp([...saved.keys()][0]+"$"));
  fd.delete("date");
  fd.delete("time");
  company="b";
  await assert.rejects(createManualJob(fd),/saved=1/);
  assert.equal(saved.size,2);
});
test("voice rejects a calendar date that rolls over into March",async()=>{
  const {jobs,book}=fixture();
  assert.match(await book({urgency:"routine",slot_start:"2027-02-29T10:00:00Z"}),/Invalid date/);
  assert.equal(jobs.size,0);
});

test("reminders skip unrelated shops and continue after a provider exception",async()=>{
  const attempts=[];
  const jobs=["b","a","a"].map((company_id,id)=>({id:String(id),company_id:"a",customer:{company_id},scheduled_start:"2027-03-14T15:00Z"}));
  const db={from(){return this},select(){return this},eq(){return this},gte(){return this},lt(){return this},
    limit:()=>({data:jobs,count:jobs.length}),in:()=>({data:[{id:"a",is_demo:false,timezone:"America/Toronto"}]})};
  const {GET}=load("app/api/cron/reminders/route",{
    ...load("lib/voice/calendar",{},"shopCalendar"),
    Date:class extends Date{constructor(...args){super(...(args.length?args:["2027-03-13T17:15Z"]))}},
    cronAuthorized:()=>true, supabaseAdmin:()=>db, isServiceActive:()=>true,
    sendCustomerText:async(c,k,j)=>{attempts.push(j.id);if(j.id==="1")throw Error("offline");return true},
    NextResponse:{json:(body,opts)=>({...body,...opts})}
  },"GET");
  assert.deepEqual(await GET({}),{status:503,sent:1,failed:2});
  assert.deepEqual(attempts,["1","2"]);
});

test("active shop filters precede the inbox limit and errors surface",async()=>{
  const queries=[];
  const db={from(){return this},select(){return this},eq(k,v){queries.push([k,v]);return this},
    order(){return this},limit(){queries.push("limit");return this},throwOnError(){throw Error("unavailable")}};
  const {listThreads}=load("lib/dashboard/data",{supabaseServer:()=>db},"listThreads");
  await assert.rejects(listThreads({company:{id:"a"}},"attention"),/unavailable/);
  assert.deepEqual(queries,[["company_id","a"],["status","needs_human"],"limit"]);
});

test("simultaneous scheduled retries with equivalent offsets record one visit and one set of effects", async () => {
  const {book, jobs, attempts, date} = fixture();
  const submit = time => book({urgency:"routine", slot_start:date+"T"+time});
  const responses = await Promise.all([
    submit("15:00:00Z"), submit("10:00:00-05:00"), submit("15:00:00.000Z")
  ]);
  for (const result of responses) assert.match(result, /^Booked/);
  assert.match(await submit("10:00:00-04:00"), /No change/);
  assert.equal(jobs.size, 1);
  const visit = [...jobs.values()][0];
  assert.equal(visit.scheduled_start, date+"T15:00:00.000Z");
  assert.deepEqual(attempts, [[visit.company_id, visit.id], "customer"]);
});

test("Toronto manual bookings and moves refuse the repeated hour and accept its neighbours",()=>{
  const {fromZonedTime,formatInTimeZone}=require("date-fns-tz");
  const {localStart}=load("app/dashboard/actions",{
    redirect:url=>{throw Error(url)},fromZonedTime,formatInTimeZone
  },"localStart");
  const choose=time=>localStart("2099-11-01",time,"America/Toronto","/new");
  assert.throws(()=>choose("01:30"),/occurs twice/);
  assert.equal(choose("00:30").toISOString(),"2099-11-01T04:30:00.000Z");
  assert.equal(choose("02:30").toISOString(),"2099-11-01T07:30:00.000Z");
});

test("voice booking rejects both Toronto fall-back offsets before creating a visit",async()=>{
  const f=fixture({formatInTimeZone:require("date-fns-tz").formatInTimeZone,
    shopCalendar:()=>({days:Array(3).fill({key:"2099-11-01",index:0})})});
  f.company.timezone="America/Toronto";
  f.company.business_hours.sun=["00:00","12:00"];
  const submit=time=>f.book({urgency:"routine",slot_start:"2099-11-01T"+time});
  for(const offset of ["-04:00","-05:00"]) assert.match(await submit("01:30:00"+offset),/outside booking/);
  assert.equal(f.jobs.size,0);
  assert.deepEqual(f.attempts,[]);
  assert.match(await submit("02:30:00-05:00"),/^Booked/);
});

test("emergency tracking distinguishes outages from a confirmed empty dashboard",async()=>{
  for(const result of [new Error("offline"),{data:null},{data:[{}]},{error:true,data:[]},{data:[]},{data:[{job_id:"job",company_id:"shop",jobs:{id:"job",company_id:"shop",status:"new"}}]}]){
    const db={from(){return this},select(){return this},eq(){return this},in(){return this},order(){return this},
      async limit(){if(result instanceof Error) throw result;return result}};
    const {emergencyDeliveryChecks}=load("lib/dashboard/data",{supabaseServer:()=>db},"emergencyDeliveryChecks");
    const actual=await emergencyDeliveryChecks({company:{id:"shop"}});
    assert.deepEqual(actual,result.error||!result.data||result.data.some(r=>!r.job_id)?null:result.data.map(r=>r.job_id));
  }
});

test("review actions refresh only after confirmation for the selected shop and call",async()=>{
  for(const result of [new Error("offline"),{data:null},{data:{id:"other"}},{error:true},{data:{id:"call"}}]){
    const refreshed=[], filters=[];
    const db={from(){return this},update(){return this},eq(k,v){filters.push([k,v]);return this},select(){return this},
      async single(){if(result instanceof Error)throw result;return result}};
    const {reviewCall}=load("app/dashboard/actions",{supabaseServer:()=>db,getCtx:()=>({company:{id:"shop"}}),
      blockInPreview(){},redirect:url=>{throw Error(url)},revalidatePath:path=>refreshed.push(path)},"reviewCall");
    const request=reviewCall(new Map([["id","call"]]));
    if(result.data?.id==="call"){
      await request;
      assert.deepEqual(refreshed,["/dashboard/calls","/dashboard"]);
    }else{
      await assert.rejects(request,/review=failed/);
      assert.deepEqual(refreshed,[]);
    }
    assert.deepEqual(filters,[["company_id","shop"],["id","call"]]);
  }
});

function dashboardMove(options={}) {
  const job={status:"scheduled",job_type:"tap",scheduled_start:"2099-01-12T15:00:00Z",
    scheduled_end:"2099-01-12T16:30:00Z",...options.job};
  const writes=[], texts=[], bounds=[];
  const server={from(){
    let patch;
    const filters={};
    return {
      select(){return this}, eq(k,v){filters[k]=v;return this},is(k,v){filters[k]=v;return this},
      update(values){patch=values;return this},
      maybeSingle(){
        assert.equal(filters.company_id,"shop");
        assert.equal(filters.id,"job");
        if(!patch)return {data:{...job},error:options.readError};
        if(options.race)job.scheduled_end="2099-01-12T17:00:00Z";
        if(Object.entries(filters).some(([k,v])=>k in job && job[k]!==v))return {data:null};
        writes.push(patch);
        Object.assign(job,patch);
        return {data:{id:"job"}};
      }
    };
  }};
  const calendar={from(){return this},select(){return this},eq(){return this},neq(){return this},in(){return this},
    lt(k,end){bounds.push(end);return this},gt(){return "count" in options?{count:options.count}:{count:0}}};
  const {rescheduleJob}=load("app/dashboard/actions",{
    ...require("date-fns-tz"),getCtx:()=>({company:{id:"shop",timezone:"America/Toronto"}}),
    blockInPreview(){},supabaseServer:()=>server,supabaseAdmin:()=>calendar,
    getTradePack:()=>({}),getJobType:()=>({duration_minutes:60}),redirect:url=>{throw Error(url)},
    revalidatePath(){},sendCustomerText:async(_,kind)=>texts.push(kind)
  },"rescheduleJob");
  const form=new Map(Object.entries({id:"job",date:"2099-07-01",time:"10:00",
    original_start:job.scheduled_start??"",original_end:job.scheduled_end??"",
    original_zone:"America/Toronto",...options.original}));
  const submit=()=>rescheduleJob(form);
  return {submit,writes,texts,bounds};
}

test("moving a Toronto visit preserves 90 minutes across seasons and repeated saves notify once",async()=>{
  const f=dashboardMove();
  await assert.rejects(f.submit(),/saved=1/);
  await assert.rejects(f.submit(),/saved=1/);
  assert.deepEqual(f.writes,[{scheduled_start:"2099-07-01T14:00:00.000Z",scheduled_end:"2099-07-01T15:30:00.000Z",status:"scheduled"}]);
  assert.deepEqual(f.bounds,[f.writes[0].scheduled_end]);
  assert.deepEqual(f.texts,["confirmation"]);
});

test("rescheduling stops on concurrent duration edits, unavailable calendars or broken visit intervals",async()=>{
  for(const opts of [{race:true},{readError:true},{count:undefined},{count:NaN},{count:-1},{count:1},
      {job:{scheduled_end:null}},{job:{scheduled_end:"2099-01-12T14:00Z"}}]){
    const f=dashboardMove(opts);
    await assert.rejects(f.submit(),/error=/);
    assert.deepEqual([f.writes,f.texts],[[],[]]);
  }
});
test("first scheduling of an unbooked request still uses the trade default",async()=>{
  const f=dashboardMove({job:{status:"new",scheduled_start:null,scheduled_end:null}});
  await assert.rejects(f.submit(),/saved=1/);
  assert.equal(f.writes[0].scheduled_end,"2099-07-01T15:00:00.000Z");
  assert.equal(f.writes[0].status,"scheduled");
});

test("an old dashboard tab cannot replace a changed appointment or silently reinterpret its timezone",async()=>{
  for(const original of [{original_start:"2099-01-12T14:00:00Z"},{original_end:"2099-01-12T17:00:00Z"},
      {original_zone:"America/Vancouver"},{original_start:""}]){
    const f=dashboardMove({original});
    await assert.rejects(f.submit(),/Appointment changed/);
    assert.deepEqual([f.bounds,f.writes,f.texts],[[],[],[]]);
  }
});

function settingsFixture(saved={data:{id:"shop"}}){
  const writes=[],refreshes=[];
  const db={from(t){assert.equal(t,"companies");return this},update(payload){writes.push(payload);return this},
    eq(k,v){assert.deepEqual([k,v],["id","shop"]);return this},select(){return this},single(){return saved}};
  const {saveSettings}=load("app/dashboard/actions",{
    getCtx:()=>({company:{id:"shop",name:"Fixture"}}),blockInPreview(){},supabaseServer:()=>db,
    isSafeUrl:()=>false,getPlan:()=>({features:{customerTexts:false}}),
    redirect:url=>{throw Error(url)},revalidatePath:path=>refreshes.push(path)
  },"saveSettings");
  const submit=fields=>saveSettings(new Map(Object.entries(fields)));
  return {submit,writes,refreshes};
}
test("invalid checked hours reject the entire settings update without closing a workday",async()=>{
  const f=settingsFixture();
  for(const [open,close] of [["","17:00"],["08:00",""],["08:00","08:00"],["18:00","08:00"],["07:60","17:00"],["08:00","24:00"]]){
    await assert.rejects(f.submit({wed_on:"on",wed_open:open,wed_close:close}),/Check WED hours/);
  }
  assert.deepEqual([f.writes,f.refreshes],[[],[]]);
});
test("settings preserve valid hours, honour unchecked days and require shop confirmation",async()=>{
  const fields={mon_on:"on",mon_open:"08:15",mon_close:"17:30",tue_open:"08:00",tue_close:"17:00"};
  const f=settingsFixture();
  await assert.rejects(f.submit(fields),/saved=1/);
  assert.deepEqual(f.writes[0].business_hours.mon,["08:15","17:30"]);
  assert.equal(f.writes[0].business_hours.tue,null);
  for(const saved of [{data:null},{data:{id:"other"}},{error:true}]){
    const failed=settingsFixture(saved);
    await assert.rejects(failed.submit(fields),/could not be saved/);
    assert.deepEqual(failed.refreshes,[]);
  }
});

test("padded call identifiers cannot create a second scheduled appointment",async()=>{
  const {jobs,book,date,attempts}=fixture();
  const args={urgency:"routine",slot_start:date+"T12:00:00Z"};
  assert.match(await book(args),/^Booked/);
  assert.match(await book(args,"a"," one "),/Unable to verify/);
  assert.equal(jobs.size,1);
  assert.equal(attempts.length,2);
});

test("scheduled retries cannot confirm a broken interval or a stale status",async()=>{
  const {jobs,book,date,attempts}=fixture();
  const args={urgency:"routine",slot_start:date+"T12:00:00Z"};
  assert.match(await book(args),/^Booked/);
  const [job]=jobs.values(), end=job.scheduled_end;
  for(const value of [null,"invalid",job.scheduled_start,date+"T11:00:00Z"]){
    job.scheduled_end=value;
    assert.match(await book(args),/No change/);
  }
  job.scheduled_end=end;
  for(const status of ["new","dispatched","done","cancelled"]){
    job.status=status;
    assert.match(await book(args),/No change/);
  }
  assert.equal(jobs.size,1);
  assert.equal(attempts.length,2);
});

test("voice slots require whole minutes and a valid calendar date even during replay",async()=>{
  const {jobs,book,date}=fixture();
  const at=slot_start=>book({urgency:"routine",slot_start});
  for(const time of ["12:00:01Z","12:00:00.001Z"])assert.match(await at(date+"T"+time),/Invalid date/);
  assert.equal(jobs.size,0);
  assert.match(await at(date+"T12:00:00.000Z"),/^Booked/);
  assert.match(await at(date+" 12:00:00Z"),/Invalid date/);
  assert.match(await at(date+"T12:00Z"),/^Booked/);
  assert.equal(jobs.size,1);
});

test("emergency monitoring deduplicates job warnings and rejects mismatched joined rows",async()=>{
  const job={id:"job",company_id:"shop",status:"scheduled"};
  const row={company_id:"shop",job_id:"job",jobs:job};
  const read=async data=>{
    const db={from(){return this},select(){return this},eq(){return this},in(){return this},order(){return this},
      async limit(){return {data}}};
    const {emergencyDeliveryChecks}=load("lib/dashboard/data",{supabaseServer:()=>db},"emergencyDeliveryChecks");
    return emergencyDeliveryChecks({company:{id:"shop"}});
  };
  assert.deepEqual(await read([row,{...row,jobs:[job]}]),["job"]);
  for(const patch of [{company_id:"other"},{jobs:null},{jobs:[job,job]},{jobs:{...job,company_id:"other"}},
    {jobs:{...job,status:"cancelled"}},{jobs:{...job,id:"different"}}])
    assert.equal(await read([row,{...row,...patch}]),null);
});

test("conflicting caller IDs require an explicit callback before saving a routine request",async()=>{
  const {phoneKey}=load("lib/voice/identity",{},"phoneKey");
  const seen=[];
  const {runTool,voiceCaller}=load("app/api/voice/vapi/route",{
    phoneKey,getTradePack:()=>({}),validCallerId:n=>n,manageVisit:async(_,__,n)=>seen.push(n)
  },"runTool, voiceCaller");
  const message=number=>({call:{id:"fixture",customer:{number:"+14165550123"}},customer:{number}});
  assert.equal(voiceCaller(message("(416) 555-0123")),"+14165550123");
  for(const other of ["+14165550124","anonymous",42]){
    const msg=message(other);
    assert.equal(voiceCaller(msg),undefined);
    const response=await runTool({},"book_job",{callback_number:"caller_id",urgency:"routine"},msg);
    assert.match(response,/full callback number/);
    await runTool({},"manage_visit",{},msg);
  }
  assert.deepEqual(seen,[undefined,undefined,undefined]);
});

test("an interrupted call link keeps the emergency outcome and a replay repairs only the link",async()=>{
  const links=[];
  const {book,jobs}=fixture({linkWrite:v=>{links.push(v);if(links.length===1)throw Error("offline");return {}}});
  assert.match(await book(),/recorded your emergency request/i);
  assert.match(await book(),/recorded your emergency request/i);
  assert.equal(jobs.size,1);
  assert.equal(links.length,2);
  assert.equal(links[0].job_id,links[1].job_id);
  assert.equal(Object.hasOwn(links[1],"from_number"),false);
});

async function reminderRun(rows, options={}) {
  const attempts=[];
  const jobs=rows.map(([id,scheduled_start])=>({id,scheduled_start,company_id:"a",customer:{company_id:"a"}}));
  const shop={id:"a",timezone:"America/Toronto",is_demo:false};
  const db={from(){return this},select(){return this},eq(){return this},gte(){return this},lt(){return this},
    limit(){if(options.offline)throw Error("private");return {data:jobs,count:"count" in options?options.count:jobs.length}},
    in(){return {data:options.shops??[shop]}}};
  const {GET}=load("app/api/cron/reminders/route",{
    ...load("lib/voice/calendar",{},"shopCalendar"),
    Date:class extends Date{constructor(...args){super(...(args.length?args:["2027-11-06T17:05Z"]))}},
    cronAuthorized:()=>true,supabaseAdmin:()=>db,isServiceActive:()=>true,
    sendCustomerText:async(c,k,j)=>{attempts.push(j.id);return true},
    NextResponse:{json:(body,opts)=>({...body,...opts})}
  },"GET");
  return {response:await GET({}),attempts};
}

test("reminders cover both local midnights of Toronto's 25-hour Sunday",async()=>{
  const rows=[["before","2027-11-07T03:59Z"],["first","2027-11-07T04:00Z"],
    ["last","2027-11-07T23:59:00.000000-05:00"],["after","2027-11-08T05:00Z"]];
  assert.deepEqual(await reminderRun(rows),{response:{status:200,sent:2,failed:0},attempts:["first","last"]});
});

test("reminders skip conflicting visit copies and invalid timestamps while retaining an independent visit",async()=>{
  const rows=[["same","2027-11-07T15:00Z"],["safe","2027-11-07T16:00Z"],["same","2027-11-07T17:00Z"],
    ["local","2027-11-07T01:30:00"],["rollover","2027-11-06T24:00:00-04:00"]];
  assert.deepEqual(await reminderRun(rows),{response:{status:503,sent:1,failed:4},attempts:["safe"]});
});

test("reminders distinguish truncated, empty and unreadable schedules",async()=>{
  const rows=[["visit","2027-11-07T14:00Z"]];
  assert.deepEqual(await reminderRun(rows,{count:3}),{response:{status:503,sent:1,failed:2},attempts:["visit"]});
  assert.deepEqual(await reminderRun([]),{response:{sent:0},attempts:[]});
  for(const options of [{count:null},{count:0},{count:1.5},{offline:true}]){
    const {response,attempts}=await reminderRun(rows,options);
    assert.equal(response.status,503);
    assert.deepEqual(attempts,[]);
    assert.doesNotMatch(JSON.stringify(response),/private/);
  }
});

test("ambiguous shop identity never permits reminders",async()=>{
  const shop={id:"a",timezone:"America/Toronto",is_demo:false};
  for(const shops of [[],[shop,shop],[{...shop,is_demo:null}],[{...shop,id:"b"}]]){
    const {response,attempts}=await reminderRun([["visit","2027-11-07T14:00Z"]],{shops});
    assert.equal(response.status,503);
    assert.deepEqual(attempts,[]);
  }
});
