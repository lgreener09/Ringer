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
