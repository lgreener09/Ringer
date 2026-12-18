import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/** RLS-scoped client for server components, server actions and route handlers. */
export async function supabaseServer() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (toSet) => {
          try {
            toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a server component: cookies are read-only there; middleware refreshes them.
          }
        },
      },
    },
  );
}

export interface CurrentCompany {
  id: string;
  name: string;
  slug: string;
  trade_pack: string;
  timezone: string;
  service_area: string | null;
  business_hours: Record<string, [string, string] | null>;
  ai_phone_number: string | null;
  owner_phone: string | null;
  oncall_phone: string | null;
  reply_from_name: string | null;
  subscription_status: string | null;
  plan: string;
  current_period_start: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  is_demo: boolean;
  services_offered?: string | null;
  services_not_offered?: string | null;
  pricing_policy?: string | null;
  payment_methods?: string | null;
  warranty?: string | null;
  emergency_notes?: string | null;
  faq?: { q: string; a: string }[] | null;
  terms_version?: string | null;
  terms_accepted_at?: string | null;
  text_confirmations?: boolean | null;
  text_reminders?: boolean | null;
  text_on_the_way?: boolean | null;
  text_review_requests?: boolean | null;
  google_review_url?: string | null;
  missed_call_textback?: boolean | null;
  weekly_report?: boolean | null;
}

/** Resolve the selection against current memberships on every request. */
export async function requireCompany(): Promise<{ company: CurrentCompany; userId: string; role: string; multiple: boolean }> {
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");

  const { data: choices, error: membershipError } = await supabase
    .from("company_members")
    .select("company_id,role")
    .eq("user_id", auth.user.id);
  if (membershipError) throw new Error("Cannot check shop access");
  if (!choices?.length) redirect("/onboarding");
  const selected = (await cookies()).get("ringer-shop")?.value;
  const membership = choices.length === 1 ? choices[0] : choices.find(m => m.company_id === selected);
  if (!membership) redirect("/choose-shop");

  const { data: company, error } = await supabase
    .from("companies")
    .select("*")
    .eq("id", membership.company_id)
    .single();
  if (error || !company) throw new Error("Cannot load shop");

  return { company: company as CurrentCompany, userId: auth.user.id, role: membership.role, multiple: choices.length > 1 };
}
