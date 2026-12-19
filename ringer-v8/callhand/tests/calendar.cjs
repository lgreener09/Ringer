// Node 24, no credentials or network. Exercise production functions with fake HTTP and database boundaries.
const test=require("node:test");
const assert=require("node:assert/strict");
const {stripTypeScriptTypes}=require("node:module");
const {readFileSync}=require("node:fs");
const crypto=require("node:crypto");
function load(file,deps,names) {
  const js=stripTypeScriptTypes(readFileSync("src/lib/"+file+".ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  return Function(...Object.keys(deps),js+"\nreturn {"+names+"}")(...Object.values(deps));
}
const env={RINGER_GOOGLE_CALENDAR:"1",GOOGLE_CLIENT_ID:"test",GOOGLE_CLIENT_SECRET:"test",
  GOOGLE_REDIRECT_URI:"https://ringer.example/api/google/calendar",GOOGLE_CALENDAR_KEY:crypto.randomBytes(32).toString("base64")};
const job={scheduled_start:"2026-12-17T15:00:00Z",scheduled_end:"2026-12-17T16:30:00Z",status:"scheduled",
  summary:"Sink <test>",address:"1 Example St"};
const person={name:"Test Person",email:"test@example.com",phone:"555"};
test("credentials are encrypted for one shop, with tampering rejected",()=>{
  const {seal,open}=load("google/client",{...crypto,process:{env}},"seal,open");
  const data=seal("secret","shop1");
  assert.equal(open(data,"shop1"),"secret");
  assert.throws(()=>open(data,"shop2"));
  assert.throws(()=>open((data[0]==="X"?"Y":"X")+data.slice(1),"shop1"));
});
test("same private event for inserts, retries and moves, then delete",async()=>{
  const requests=[],existing=new Map();
  const google=async (token,path,method,body)=>{
    requests.push(method);
    const id=path.split("?")[0].slice(1);
    if(method==="POST") existing.set(body.id,body);
    else if(!existing.has(id)) return {ok:false,status:404};
    else if(method==="DELETE") existing.delete(id);
    else existing.set(id,body);
    return {ok:true};
  };
  const {eventFor,publish}=load("google/sync",{google},"eventFor,publish");
  const send=j=>publish("test","abc123",eventFor(j,person));
  await send(job);await send(job);
  const event=existing.get("abc123");
  assert.equal(existing.size,1); assert.equal(event.visibility,"private");assert.equal(event.location,job.address);
  assert.match(event.description,/Test Person\n555\ntest@example.com\nSink &lt;test&gt;/);
  await send({...job,scheduled_start:"2026-12-18T15:00:00Z",scheduled_end:"2026-12-18T16:30:00Z"});
  assert.equal(existing.get("abc123").start.dateTime,"2026-12-18T15:00:00Z");
  await send({...job,status:"cancelled"});await send(null);
  assert.equal(existing.size,0);
  assert.deepEqual(requests,["PATCH","POST","PATCH","PATCH","DELETE","DELETE"]);
});
test("recurrences expanded, all pages read, free and cancelled events skipped",async()=>{
  const entry={id:"external",start:{dateTime:job.scheduled_start},end:{dateTime:job.scheduled_end}};
  const google=async(_,q)=>{
    const p=new URLSearchParams(q);assert.equal(p.get("singleEvents"),"true");
    return {ok:true,json:async()=>({timeZone:"UTC",...(!p.has("pageToken")
      ? {items:[{...entry,transparency:"transparent"},{...entry,status:"cancelled"}],nextPageToken:"2"}
      : {items:[entry,{id:"day",start:{date:"2026-12-19"},end:{date:"2026-12-20"}}]})})};
  };
  const {calendarBusy,intervals}=load("google/busy",{access:async()=>"token",google,fromZonedTime:s=>new Date(s+"Z")},"calendarBusy,intervals");
  const result=await calendarBusy("a",new Date("2026-12-16T00:00:00Z"),new Date("2026-12-21T00:00:00Z"));
  assert.equal(result.length,2);
  assert.equal(result[1][1]-result[1][0],86400000);
  assert.deepEqual(intervals([entry],"UTC","external"),[]);
});
test("provider failures do not become available slots or successful writes",async()=>{
  const deps={access:async()=>"token",google:async()=>({ok:false,status:503})};
  const {calendarBusy}=load("google/busy",deps,"calendarBusy");
  await assert.rejects(calendarBusy("a",new Date("2026-12-16T00:00:00Z"),new Date("2026-12-21T00:00:00Z")));
  const {publish}=load("google/sync",deps,"publish");
  await assert.rejects(publish("test","event",job));
  await assert.rejects(publish("test","event",null));
});
test("unconnected shops skip Google, connected busy interval blocks a booking",async()=>{
  const {calendarBusy}=load("google/busy",{access:async()=>null},"calendarBusy");
  assert.deepEqual(await calendarBusy("shop",new Date("2026-12-16T00:00:00Z"),new Date("2026-12-21T00:00:00Z")),[]);
  const start=Date.now()+86400000;
  const query={select(){return this},eq(){return this},in(){return this},lt(){return this},gt(){return {count:0}}};
  const {isSlotFree}=load("scheduling",{supabaseAdmin:()=>({from:()=>query}),addMinutes:(d,n)=>new Date(+d+n*60000),
    calendarBusy:async()=>[[start,start+3600000]]},"isSlotFree");
  assert.equal(await isSlotFree("a",new Date(start).toISOString(),90),false);
  assert.equal(await isSlotFree("a",new Date(start+3600000).toISOString(),90),true);
});
test("Google busy time removes the first offer from the local shop schedule",async()=>{
  const {shopCalendar}=load("voice/calendar",{},"shopCalendar");
  const now=new Date("2026-12-17T06:00:00Z");
  const query={select(){return this},eq(){return this},in(){return this},gte(){return this},lte(){return {data:[]}}};
  const {findOpenSlots}=load("scheduling",{
    shopCalendar,supabaseAdmin:()=>({from:()=>query}),fromZonedTime:s=>new Date(s+"Z"),
    addDays:(d,n)=>new Date(+d+n*86400000),addMinutes:(d,n)=>new Date(+d+n*60000),
    formatInTimeZone:d=>d.toISOString(),
    calendarBusy:async()=>[[Date.parse("2026-12-17T08:00Z"),Date.parse("2026-12-17T09:30Z")]]
  },"findOpenSlots");
  const offers=await findOpenSlots({id:"a",timezone:"UTC",business_hours:{thu:["08:00","18:00"]}},90,{days:0,now});
  assert.equal(offers[0].start,"2026-12-17T10:00:00.000Z");
});

test("Monday faucet visit skips Google busy time and checks it again before saving",async()=>{
  const {shopCalendar}=load("voice/calendar",{},"shopCalendar");
  const now=new Date("2026-12-21T06:00Z");
  let until="11:00",error=null;
  const query={select(){return this},eq(){return this},in(){return this},gte(){return this},lte(){return {data:[],error}}};
  const {findOpenSlots,voiceSlotAvailable}=load("scheduling",{
    shopCalendar,supabaseAdmin:()=>({from:()=>query}),fromZonedTime:s=>new Date(s+"Z"),
    addDays:(d,n)=>new Date(+d+n*86400000),addMinutes:(d,n)=>new Date(+d+n*60000),
    formatInTimeZone:(d,tz,fmt)=>fmt==="HH:mm"?d.toISOString().slice(11,16):d.toISOString().slice(0,10),
    calendarBusy:async()=>[[Date.parse("2026-12-21T10:00Z"),Date.parse("2026-12-21T"+until+"Z")]]
  },"findOpenSlots,voiceSlotAvailable");
  const shop={id:"test",timezone:"UTC",business_hours:{mon:["08:00","17:00"]}};
  const opts={now,days:0,fromTime:"10:00",onePerDay:false,before:"2026-12-21T13:00Z"};
  const times=await findOpenSlots(shop,90,opts);
  assert.deepEqual(times.map(t=>t.start.slice(11,16)),["11:00","12:00"]);
  assert.equal(await voiceSlotAvailable(shop,times[0].start,90,undefined,now),true);
  until="11:01";
  assert.equal(await voiceSlotAvailable(shop,times[0].start,90,undefined,now),false);
  assert.deepEqual(await findOpenSlots(shop,90,{...opts,stepMinutes:0}),[]);
  error=new Error("unavailable");
  await assert.rejects(findOpenSlots(shop,90,opts),/unavailable/);
});

test("Toronto overview uses consecutive local midnights even on 23 and 25 hour days",()=>{
  const {shopCalendar}=load("voice/calendar",{},"shopCalendar");
  const {todayRange}=load("dashboard/data",{shopCalendar,fromZonedTime:s=>s},"todayRange");
  for(const [now,day,next] of [
    ["2026-03-09T03:30Z","2026-03-08","2026-03-09"],
    ["2026-11-02T04:30Z","2026-11-01","2026-11-02"],
    ["2027-01-01T04:00Z","2026-12-31","2027-01-01"]
  ]) assert.deepEqual(todayRange("America/Toronto",new Date(now)),[day+"T00:00:00",next+"T00:00:00"]);
});

test("today and upcoming lists exclude completed and cancelled visits",async()=>{
  const {shopCalendar}=load("voice/calendar",{},"shopCalendar");
  const {days}=shopCalendar("UTC");
  const jobs=days.slice(0,2).flatMap(day=>["cancelled","done","scheduled","dispatched"].map(status=>({
    status,scheduled_start:day.key+"T12:00:00Z"
  })));
  const {listJobs}=load("dashboard/data",{shopCalendar,fromZonedTime:s=>new Date(s+"Z"),previewData:()=>({jobs})},"listJobs");
  for(const [i,tab] of ["today","upcoming"].entries()){
    const rows=await listJobs({preview:true,company:{timezone:"UTC"}},tab);
    assert.deepEqual(rows.map(j=>j.status).sort(),["dispatched","scheduled"]);
    assert.ok(rows.every(j=>j.scheduled_start.startsWith(days[i].key)));
  }
});
