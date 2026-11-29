import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

let admin: SupabaseClient | null = null;

/**
 * Service-role client for webhooks (Vapi, Postmark). Bypasses RLS, so every
 * query made with it must filter by company_id explicitly. Never import this in client code.
 */
export function supabaseAdmin(): SupabaseClient {
  if (!admin) {
    admin = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false },
    });
  }
  return admin;
}
