// Offline design rehearsal only. No production tables, network or provider adapters.
// Two independent connections stand in for workers sharing a durable assignment log.
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { stripTypeScriptTypes } = require("node:module");
const source = stripTypeScriptTypes(fs.readFileSync("src/lib/phone-rehearsal.ts","utf8")).replace(/export /g,"");
const { advance, initial, demo } = Function(source+"\nreturn {advance,initial,demo}")();

function rehearsal(t) {
  const dir = fs.mkdtempSync(path.join(tmpdir(),"ringer-fake-lines-"));
  const connections = new Set();
  const effects = [];
  t.after(()=>{
    for(const db of connections)db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  function worker(){
    const db=new DatabaseSync(path.join(dir,"demo.sqlite"));
    connections.add(db);
    db.exec("CREATE TABLE IF NOT EXISTS requests(shop TEXT PRIMARY KEY, provider TEXT NOT NULL, requested TEXT NOT NULL UNIQUE, line TEXT UNIQUE)");
    const read=shop=>db.prepare("SELECT shop, provider, line FROM requests WHERE shop=?").get(shop);
    function reconcile(shop, receipt){
      if(!receipt || receipt.shop!==shop || !/^\+141655501\d{2}$/.test(receipt.line))return null;
      db.prepare("UPDATE OR IGNORE requests SET line=? WHERE shop=? AND provider=? AND requested=? AND line IS NULL").run(receipt.line,shop,receipt.provider??null,receipt.line);
      const saved=read(shop);
      return saved?.provider===receipt.provider && saved?.line===receipt.line ? {...saved} : null;
    }
    async function start(shop, line, response, provider="twilio"){
      const claim=db.prepare("INSERT INTO requests(shop,provider,requested) VALUES (?,?,?) ON CONFLICT DO NOTHING").run(shop,provider,line);
      if(!claim.changes){
        const existing=read(shop);
        return existing?.provider===provider && existing.line ? {...existing} : null;
      }
      // Commit the claim before the first asynchronous operation. An unknown
      // outcome stays pending for reconciliation, even after a restart.
      effects.push(shop);
      await response;
      return reconcile(shop,{provider,shop,line});
    }
    return {start,reconcile,close(){db.close();connections.delete(db)}};
  }
  return {worker,effects};
}

test("two setup workers share one simulated request and keep its original number",async t=>{
  const {worker,effects}=rehearsal(t);
  const a=worker(), b=worker();
  const pending=Promise.withResolvers();
  const first=a.start(demo.shop,demo.line,pending.promise);
  assert.equal(await b.start(demo.shop,"+14165550143"),null);
  pending.resolve();
  const receipt=await first;
  assert.deepEqual(await b.start(demo.shop,"+14165550143"),receipt);
  assert.deepEqual(effects,[demo.shop]);
  assert.equal(advance({...initial,receipt},{type:"start"}).phase,"guide");
});

test("lost number reply survives reopening and only the matching receipt can recover the demo",async t=>{
  const {worker,effects}=rehearsal(t);
  const a=worker();
  await assert.rejects(a.start(demo.shop,demo.line,Promise.reject(Error("reply lost"))),/reply lost/);
  a.close();
  const b=worker();
  assert.equal(await b.start(demo.shop,demo.line),null);
  assert.equal(b.reconcile(demo.shop,{provider:"twilio",shop:"Foreign fixture",line:demo.line}),null);
  assert.equal(b.reconcile(demo.shop,{provider:"twilio",shop:demo.shop,line:"invalid"}),null);
  const receipt=b.reconcile(demo.shop,demo);
  const recovered=advance({...initial,phase:"reconcile",receipt},{type:"recover"});
  assert.equal(recovered.phase,"guide");
  assert.equal(recovered.assistant.line,demo.line);
  assert.equal(b.reconcile(demo.shop,{provider:"twilio",shop:demo.shop,line:"+14165550143"}),null);
  assert.deepEqual(effects,[demo.shop]);
});

test("conflicting number remains unresolved without replacing the first shop",async t=>{
  const {worker,effects}=rehearsal(t);
  const a=worker(), b=worker();
  const first=await a.start(demo.shop,demo.line);
  assert.equal(await b.start("Second demo",demo.line),null);
  assert.equal(await b.start("Second demo",demo.line),null);
  assert.deepEqual(await a.start(demo.shop,demo.line),first);
  assert.deepEqual(effects,[demo.shop]);
});

test("a second provider cannot start or reconcile a pending order after a restart",async t=>{
  const {worker,effects}=rehearsal(t);
  const a=worker();
  await assert.rejects(a.start(demo.shop,"+14165550143",Promise.reject(Error("lost")),"telnyx"),/lost/);
  a.close();
  const b=worker();
  assert.equal(await b.start(demo.shop,demo.line),null);
  assert.equal(b.reconcile(demo.shop,demo),null);
  const receipt=b.reconcile(demo.shop,{shop:demo.shop,provider:"telnyx",line:"+14165550143"});
  assert.equal(receipt.provider,"telnyx");
  assert.equal(advance({...initial,provider:"telnyx",phase:"reconcile",receipt},{type:"recover"}).phase,"guide");
  assert.equal(await b.start(demo.shop,demo.line),null);
  assert.deepEqual(effects,[demo.shop]);
});

test("a pending reservation excludes another shop before submission and survives restart",async t=>{
  const {worker,effects}=rehearsal(t);
  const a=worker(), b=worker();
  const response=Promise.withResolvers();
  const pending=a.start(demo.shop,demo.line,response.promise);
  assert.equal(await b.start("Second demo",demo.line,undefined,"telnyx"),null);
  response.reject(Error("lost"));
  await assert.rejects(pending,/lost/);
  a.close();
  b.close();
  const c=worker();
  assert.equal(await c.start("Second demo",demo.line),null);
  assert.equal(c.reconcile(demo.shop,{...demo,line:"+14165550143"}),null);
  assert.equal(c.reconcile(demo.shop,demo).line,demo.line);
  assert.deepEqual(effects,[demo.shop]);
  assert.equal((await c.start("Second demo","+14165550143")).line,"+14165550143");
  assert.deepEqual(effects,[demo.shop,"Second demo"]);
});
