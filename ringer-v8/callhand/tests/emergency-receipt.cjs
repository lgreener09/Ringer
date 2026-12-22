const test=require("node:test");
const assert=require("node:assert/strict");
const src=require("node:module").stripTypeScriptTypes(require("node:fs").readFileSync("src/lib/founder-email.ts","utf8"))
  .replace(/^import .*$/gm,"").replace(/export /g,"");
const to="alerts@example.invalid";
function fixture(reply,destination=to){
  const sent=[], logs=[];
  const mail={createTransport:()=>({sendMail:async args=>{
    sent.push(args);
    if(reply instanceof Error)throw reply;
    return reply;
  }})};
  const api=Function("nodemailer","env","process","console",src+"\nreturn {sendFounderEmail,escalateEmergency,sendAlertCheck}")(
    mail,key=>key==="EMERGENCY_ALERT_EMAIL"?destination:"sender@example.invalid",{env:{}},{error:(...args)=>logs.push(args)});
  return {...api,sent,logs};
}
test("only a single matching SMTP acceptance confirms the alert",async()=>{
  const f=fixture({accepted:[to.toUpperCase()],rejected:[]});
  await f.escalateEmergency("synthetic");
  assert.equal(f.sent[0].to,to);
  for(const reply of [null,{}, {accepted:[],rejected:[]},{accepted:["other@example.invalid"],rejected:[]},
    {accepted:[to,to],rejected:[]},{accepted:[to],rejected:[to]}]){
    await assert.rejects(fixture(reply).sendAlertCheck(),{name:"UnconfirmedAlertReceipt"});
  }
  await assert.rejects(fixture({accepted:[],rejected:[to]}).escalateEmergency("synthetic"),/Escalation rejected/);
});
test("multi-address and malformed emergency destinations stop before SMTP",async()=>{
  for(const address of ["",to+","+to,to+"\r\nBcc: "+to,"missing-domain"]){
    const f=fixture({},address);
    await assert.rejects(f.sendAlertCheck(),/Invalid alert destination/);
    assert.equal(f.sent.length,0);
  }
});
test("founder form failures keep recipient and SMTP diagnostics out of logs",async()=>{
  const f=fixture(Error("private diagnostic"));
  await f.sendFounderEmail(to,"fixture","fixture");
  assert.deepEqual(f.logs,[["Founder email failed"]]);
});
