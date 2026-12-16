import { NextRequest, NextResponse } from "next/server";
import { randomBytes, createHash } from "node:crypto";
import { requireCompany, supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { config, enabled, exchange, open, scope, seal } from "@/lib/google/client";
import { syncAfter } from "@/lib/google/sync";

const cookie="__Host-ringer-google";
async function owner(req:NextRequest) {
  if (!enabled() || process.env.DASHBOARD_PREVIEW==="1" || req.nextUrl.origin!==new URL(config().redirect_uri).origin) return null;
  const {company,userId}=await requireCompany();
  const {data}=await (await supabaseServer()).from("company_members").select("role")
    .eq("company_id",company.id).eq("user_id",userId).maybeSingle();
  return data?.role==="owner" ? {company:company.id,userId} : null;
}
function finish(result:string) {
  const response=NextResponse.redirect(new URL("/dashboard/settings?calendar="+result+"#calendar",config().redirect_uri),303);
  response.cookies.set(cookie,"",{httpOnly:true,secure:true,path:"/",maxAge:0,sameSite:"lax"});
  response.headers.set("Referrer-Policy","no-referrer");
  return response;
}
export async function POST(req:NextRequest) {
  if (req.headers.get("origin")!==req.nextUrl.origin) return new Response(null,{status:403});
  const ctx=await owner(req);
  if (!ctx) return new Response(null,{status:403});
  const action=(await req.formData()).get("action");
  if (action==="retry") {
    syncAfter(ctx.company);
    return finish("retry");
  }
  if (action==="disconnect") {
    const {error}=await supabaseAdmin().from("google_connections").delete().eq("company_id",ctx.company);
    return finish(error?"error":"disconnected");
  }
  if (action!=="connect") return new Response(null,{status:400});
  const {client_id,redirect_uri}=config();
  const state=randomBytes(32).toString("base64url"), verifier=randomBytes(48).toString("base64url");
  const params=new URLSearchParams({client_id,redirect_uri,state,scope,access_type:"offline",prompt:"consent select_account",
    response_type:"code",code_challenge_method:"S256",code_challenge:createHash("sha256").update(verifier).digest("base64url")});
  const response=NextResponse.redirect("https://accounts.google.com/o/oauth2/v2/auth?"+params,303);
  response.cookies.set(cookie,seal(JSON.stringify({state,verifier,expires:Date.now()+600000}),ctx.company+":"+ctx.userId),
    {secure:true,httpOnly:true,sameSite:"lax",path:"/",maxAge:600});
  return response;
}
export async function GET(req:NextRequest) {
  const ctx=await owner(req);
  if (!ctx) return new Response(null,{status:403});
  try {
    const data=JSON.parse(open(req.cookies.get(cookie)?.value ?? "",ctx.company+":"+ctx.userId));
    const query=req.nextUrl.searchParams, code=query.get("code");
    if (data.expires<Date.now() || data.state!==query.get("state") || !code) return finish("error");
    const token=await exchange({code,redirect_uri:config().redirect_uri,grant_type:"authorization_code",code_verifier:data.verifier});
    if (!token.refresh_token || !token.scope?.split(" ").includes(scope)) return finish("error");
    const {error}=await supabaseAdmin().from("google_connections").insert({
      company_id:ctx.company,credential:seal(token.refresh_token,ctx.company),
    });
    if (error) return finish("error");
    syncAfter(ctx.company);
    return finish("connected");
  } catch { return finish("error"); }
}
