const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");

const appointment={start:"2027-01-05T15:00:00Z",end:"2027-01-05T16:00:00Z"};
function fixture(current=appointment) {
  const source = stripTypeScriptTypes(fs.readFileSync("src/app/dashboard/actions.ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  const sent = [], writes = [];
  let status = "scheduled";
  const db = { from(table) {
    assert.equal(table,"jobs");
    const filters = {};
    let patch;
    return {
      eq(k,v){filters[k]=v;return this}, is(k,v){filters[k]=v;return this}, select(){return this},
      update(v){patch=v;return this},
      async maybeSingle(){
        assert.equal(filters.company_id,"shop");
        assert.equal(filters.id,"visit");
        if (!patch) return {data:{id:"visit"}};
        if (filters.status !== status || filters.scheduled_start!==current.start || filters.scheduled_end!==current.end) return {data:null};
        status=patch.status;
        writes.push(status);
        return {data:{id:"visit",status}};
      }
    };
  }};
  const scope = {
    getCtx:async()=>({company:{id:"shop",is_demo:false}}),
    blockInPreview(){}, supabaseServer:async()=>db,
    sendCustomerText:async (_,kind)=>{sent.push(kind);return true},
    redirect:url=>{throw Error(url)},revalidatePath(){}
  };
  const setStatus=Function(...Object.keys(scope),source+"\nreturn setJobStatus")(...Object.values(scope));
  function submit(previous,next,shown=appointment){
    const form=new FormData();
    form.set("id","visit");form.set("previous",previous);form.set("status",next);
    if(shown){
      form.set("original_start",shown.start??"");
      form.set("original_end",shown.end??"");
    }
    return setStatus(form);
  }
  return {submit,sent,writes};
}

test("resubmitting the same status never writes or starts another notification", async()=>{
  const f=fixture();
  for(const status of ["dispatched","done","scheduled","cancelled","new"])
    await assert.rejects(f.submit(status,status),/Status unchanged/);
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.sent,[]);
});

test("concurrent dispatch and stale completion requests only notify once per transition", async()=>{
  const f=fixture();
  const responses=await Promise.allSettled([f.submit("scheduled","dispatched"),f.submit("scheduled","dispatched")]);
  const messages=responses.map(r=>r.reason.message);
  assert.equal(messages.filter(m=>m.includes("dispatch=accepted")).length,1);
  assert.equal(messages.filter(m=>m.includes("Job changed")).length,1);
  await assert.rejects(f.submit("dispatched","done"),/saved=1/);
  await assert.rejects(f.submit("dispatched","done"),/Job changed/);
  assert.deepEqual(f.writes,["dispatched","done"]);
  assert.deepEqual(f.sent,["on_the_way","review_request"]);
});

test("stale dispatch, completion and cancellation cannot change a moved or extended visit",async()=>{
  for(const shown of [{...appointment,start:"2027-01-05T14:00:00Z"},{...appointment,end:"2027-01-05T17:00:00Z"},null]){
    const f=fixture();
    for(const next of ["dispatched","done","cancelled"])
      await assert.rejects(f.submit("scheduled",next,shown),/Job changed|Refresh the job/);
    assert.deepEqual([f.sent,f.writes],[[],[]]);
  }
});
test("a matching status form still cancels the displayed visit without notifications",async()=>{
  const f=fixture();
  await assert.rejects(f.submit("scheduled","cancelled"),/saved=1/);
  assert.deepEqual(f.writes,["cancelled"]);
  assert.deepEqual(f.sent,[]);
});
