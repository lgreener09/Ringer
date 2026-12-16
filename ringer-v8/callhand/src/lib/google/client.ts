import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const scope = "https://www.googleapis.com/auth/calendar.events.owned";
export const enabled = () => process.env.RINGER_GOOGLE_CALENDAR === "1";
export const endpoint = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
export function config() {
  const { GOOGLE_CLIENT_ID: client_id, GOOGLE_CLIENT_SECRET: client_secret,
    GOOGLE_REDIRECT_URI: redirect_uri, GOOGLE_CALENDAR_KEY } = process.env;
  const key = Buffer.from(GOOGLE_CALENDAR_KEY ?? "", "base64");
  if (!enabled() || !client_id || !client_secret || !redirect_uri || key.length !== 32 ||
      !redirect_uri.startsWith("https://") || !redirect_uri.endsWith("/api/google/calendar"))
    throw new Error("Calendar setup incomplete");
  return { client_id, client_secret, redirect_uri, key };
}

export function seal(text: string, purpose: string) {
  const iv = randomBytes(12);
  const enc = createCipheriv("aes-256-gcm", config().key, iv);
  enc.setAAD(Buffer.from(purpose));
  const data = Buffer.concat([enc.update(text,"utf8"),enc.final()]);
  return Buffer.concat([iv,enc.getAuthTag(),data]).toString("base64url");
}
export function open(value: string, purpose: string) {
  const data = Buffer.from(value,"base64url");
  const dec = createDecipheriv("aes-256-gcm", config().key, data.subarray(0,12));
  dec.setAAD(Buffer.from(purpose));
  dec.setAuthTag(data.subarray(12,28));
  return Buffer.concat([dec.update(data.subarray(28)),dec.final()]).toString("utf8");
}
export async function exchange(fields: Record<string,string>) {
  const {client_id,client_secret} = config();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method:"POST", body:new URLSearchParams({client_id,client_secret,...fields}),
    cache:"no-store", signal:AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error("Calendar authentication failed");
  const token = await res.json();
  if (!token.access_token) throw new Error("Calendar token missing");
  return token as {access_token:string; refresh_token?:string; scope?:string};
}
export async function access(companyId: string) {
  if (!enabled()) return null;
  const {data,error} = await supabaseAdmin().from("google_connections").select("credential")
    .eq("company_id",companyId).maybeSingle();
  if (error) throw new Error("Cannot check calendar connection");
  if (!data) return null;
  return (await exchange({grant_type:"refresh_token",refresh_token:open(data.credential,companyId)})).access_token;
}
export async function google(token:string, path:string, method="GET", body?:unknown) {
  return fetch(endpoint+path, {method, cache:"no-store", signal:AbortSignal.timeout(6000),
    headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:body ? JSON.stringify(body) : undefined});
}
