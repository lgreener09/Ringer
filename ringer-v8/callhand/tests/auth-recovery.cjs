const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const ts=require("typescript");
const {stripTypeScriptTypes}=require("node:module");
const source=p=>fs.readFileSync("src/app/"+p,"utf8");
function load(src,scope,names){
  const body=stripTypeScriptTypes(src).replace(/^import .*$/gm,"").replace(/export /g,"");
  return Function(...Object.keys(scope),body+"\nreturn {"+names+"}")(...Object.values(scope));
}
function fixture(response){
  const events=[];
  async function request(){
    events.push("request");
    if(response instanceof Error) throw response;
    return response;
  }
  const scope={
    supabaseServer:async()=>({auth:{signInWithOtp:request,verifyOtp:request,exchangeCodeForSession:request}}),
    NextResponse:{redirect:url=>url.pathname+url.search},
    redirect:url=>{throw Error(url)},
    cookies:async()=>({get:()=>({value:"test@example.invalid"}),set:()=>events.push("set"),delete:()=>events.push("delete")})
  };
  const {GET}=load(source("auth/callback/route.ts"),scope,"GET");
  const actions=load(source("login/page.tsx").split("export default async function")[0],scope,"sendLink,verifyCode");
  const fd=new FormData();
  fd.set("email","test@example.invalid");fd.set("code","123456");
  return {events,callback:q=>GET({url:"https://example.invalid/auth/callback"+q}),
    send:()=>actions.sendLink(fd),verify:()=>actions.verifyCode(fd)};
}
test("missing and rejected links never start an exchange",async()=>{
  const f=fixture({});
  for(const q of ["","?error=expired&code=fixture"])assert.equal(await f.callback(q),"/login?error=link");
  assert.deepEqual(f.events,[]);
});
test("a rejected or interrupted sign-in keeps the pending email and omits provider details",async()=>{
  for(const response of [new Error("private"),{error:{message:"private"}},{data:{session:null}}]){
    const f=fixture(response);
    assert.equal(await f.callback("?code=fixture"),"/login?error=link");
    await assert.rejects(f.verify(),e=>e.message==="/login?sent=1&error=verify");
    assert.deepEqual(f.events,["request","request"]);
  }
});
test("only a confirmed session advances and clears the code flow",async()=>{
  const f=fixture({data:{session:{}}});
  assert.equal(await f.callback("?code=fixture"),"/dashboard");
  await assert.rejects(f.verify(),/dashboard/);
  assert.deepEqual(f.events,["request","request","delete"]);
});
test("send failures use a fixed error and a double tap keeps the code screen",async()=>{
  for(const response of [new Error("offline"),{error:{message:"private"}}]){
    const f=fixture(response);
    await assert.rejects(f.send(),e=>e.message==="/login?error=send");
    assert.deepEqual(f.events,["request"]);
  }
  const f=fixture({error:{code:"over_email_send_rate_limit"}});
  await assert.rejects(f.send(),/sent=1/);
  assert.deepEqual(f.events,["request","set"]);
});
test("a failed or incomplete monitoring query is distinct from an empty review queue",async()=>{
  const js=ts.transpileModule(source("dashboard/call-review.tsx"),{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  for(const result of [new Error("offline"),{error:true},{data:null,count:0},{data:[],count:1},{data:[],count:0}]){
    const query={from(){return this},select(){return this},eq(){return this},order(){return this},
      async limit(){if(result instanceof Error)throw result;return result}};
    const out={};
    Function("require","exports",js)(key=>key==="react/jsx-runtime"?require(key):{supabaseServer:async()=>query},out);
    const view=await out.CallReview({company:"fixture",timezone:"America/Toronto",compact:true});
    if(result.count===0 && Array.isArray(result.data))assert.equal(view,null);
    else assert.equal(view.props.role,"alert");
  }
});

test("call review survives unavailable clients, incomplete rows and invalid shop times",async()=>{
  const js=ts.transpileModule(source("dashboard/call-review.tsx"),{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const render=require("react-dom/server").renderToStaticMarkup;
  const out={};
  let rows;
  const query={from(){return this},select(){return this},eq(){return this},order(){return this},
    limit(){return {data:rows,count:rows.length}}};
  const deps={supabaseServer:async()=>{if(!rows)throw Error("private");return query},fmtPhone:p=>p};
  Function("require","exports",js)(key=>key==="react/jsx-runtime"?require(key):deps,out);
  const view=async timezone=>render(await out.CallReview({company:"fixture",timezone}));
  assert.match(await view("UTC"),/monitoring unavailable/);
  rows=[{id:" "}];
  assert.match(await view("UTC"),/monitoring unavailable/);
  for(const bad of [
    [{id:"other",company_id:"foreign",caller:"private"}],
    [{id:"one",company_id:"fixture"},{id:"one",company_id:"fixture"}]
  ]){
    rows=bad;
    const warning=await view("UTC");
    assert.match(warning,/monitoring unavailable/);
    assert.doesNotMatch(warning,/private|Mark reviewed/);
  }
  rows=[{id:"one",company_id:"fixture",reason:"possible_missed",first_seen:"bad"},
    {id:"two",company_id:"fixture",reason:"unknown",first_seen:"2027-01-01T16:00:00Z"}];
  const html=await view("invalid/zone");
  assert.match(html,/Time unavailable/);
  assert.match(html,/2027-01-01 16:00 UTC/);
  assert.match(html,/Call needs review/);
  assert.equal(html.match(/Mark reviewed/g).length,2);
  assert.match(await view("America/Toronto"),/11:00/);
});
