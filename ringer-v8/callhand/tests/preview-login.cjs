const {test}=require("node:test");
const assert=require("node:assert/strict");
const {stripTypeScriptTypes}=require("node:module");
const {readFileSync}=require("node:fs");
function read(file,names,bindings) {
  const source=stripTypeScriptTypes(readFileSync(file,"utf8")).replace(/^import .*$/gm,"").replace(/export /g,"");
  return Function(...Object.keys(bindings),source+"\nreturn {"+names+"}")(...Object.values(bindings));
}
const origin="https://ringer-git-test-receptionist-turn-taking-ringer-7b65b322.vercel.app";
const host=new URL(origin).host;
const env={NEXT_PUBLIC_APP_URL:origin,NEXT_PUBLIC_SUPABASE_URL:"https://hciqazmsvjjtupcshmvf.supabase.co/"};
const config=(e)=>read("src/lib/preview-login.ts","previewState,linkMessage,testLogin",{process:{env:e}});
const lib=config(env);
test("only the designated database and stable preview host get a test label",()=>{
  assert.equal(lib.previewState(host),"test");
  assert.equal(lib.previewState("www.getringer.ca"),"normal");
  assert.equal(config({...env,NEXT_PUBLIC_SUPABASE_URL:"https://other.supabase.co"}).previewState(host),"database");
  assert.equal(config({...env,NEXT_PUBLIC_APP_URL:"https://www.getringer.ca"}).previewState(host),"site");
  assert.equal(config({...env,DASHBOARD_PREVIEW:"1"}).previewState(host),"samples");
  assert.equal(config({...env,VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"test/receptionist-turn-taking"}).previewState("other.vercel.app"),"alias");
});
test("rate limits, invalid links and browser mismatches get distinct, safe messages",()=>{
  assert.match(lib.linkMessage("over_email_send_rate_limit"),/No new email/);
  assert.match(lib.linkMessage("otp_expired"),/expired/);
  assert.match(lib.linkMessage("bad_code_verifier"),/same browser/);
  assert.ok(!lib.linkMessage("untrusted").includes("untrusted"));
});
const NextResponse={redirect:(url)=>({url:new URL(url),headers:new Headers()}),next:()=>({next:true})};
test("failed exchanges cannot silently land on dashboard or reflect codes",async()=>{
  for(const result of ["success","bad_code_verifier","flow_state_expired","exception","missing"]) {
    const supabaseServer=async()=>({auth:{
      exchangeCodeForSession:async()=>{if(result==="exception")throw Error("invalid");return result==="success"?{data:{session:{}}}:{data:{session:null},error:{code:result}}},
      getUser:async()=>({data:{user:null}})
    }});
    const {GET}=read("src/app/auth/callback/route.ts","GET",{...lib,NextResponse,supabaseServer});
    const res=await GET(new Request(origin+"/auth/callback"+(result==="missing"?"":"?code=example_value")));
    assert.equal(res.url.pathname,result==="success"?"/dashboard":"/login");
    assert.equal(res.url.searchParams.has("error"),result!=="success");
    assert.ok(!res.url.href.includes("example_value"));
    assert.match(res.headers.get("Cache-Control"),/no-store/);
  }
});
test("preview handles Site URL fallback, wrong DB, signed-in and unauthenticated requests",async()=>{
  async function run(path,user,e=env){
    const auth={getUser:async()=>({data:{user}})};
    const {middleware}=read("src/middleware.ts","middleware",{...config(e),NextResponse,process:{env:e},createServerClient:()=>({auth})});
    const url=origin+path;
    return middleware({url,headers:new Headers({host}),nextUrl:new URL(url),method:"GET"});
  }
  assert.equal((await run("/?code=example&next=bad")).url.href,origin+"/auth/callback?code=example");
  assert.equal((await run("/dashboard",null)).url.pathname,"/login");
  assert.equal((await run("/login?sent=1",{})).url.pathname,"/dashboard");
  assert.equal((await run("/dashboard",{},{})).url.pathname,"/login");
  assert.equal((await run("/auth/callback?code=example",null)).next,true);
});
