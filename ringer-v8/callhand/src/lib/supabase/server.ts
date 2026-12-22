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

/** Signed-in user's company, or redirect to login/onboarding. V1: one company per user. */
export async function requireCompany(): Promise<{ company: CurrentCompany; userId: string; role: string }> {
  const unavailable = "/onboarding?error=shop-unavailable";
  const supabase = await supabaseServer().catch(() => null);
  if (!supabase) redirect(unavailable);
  const session = await supabase.auth.getUser().catch(() => null);
  if (session?.error?.name === "AuthSessionMissingError" || session?.error?.status === 401 || session?.error?.status === 403) redirect("/login");
  if (!session?.data || session.error) redirect(unavailable);
  const auth = session.data;
  if (auth.user === null) redirect("/login");
  if (typeof auth.user?.id !== "string" || !auth.user.id.trim() || auth.user.id.trim() !== auth.user.id)
    redirect(unavailable);

  // Only a successful empty membership lookup should start onboarding.
  const membershipResult = await Promise.resolve(supabase
    .from("company_members")
    .select("company_id,role")
    .eq("user_id", auth.user.id)
    .order("created_at").order("company_id").limit(1)
    .maybeSingle()).catch(() => null);
  if (!membershipResult || membershipResult.error) redirect(unavailable);
  const membership = membershipResult.data;
  if (membership === null) redirect("/onboarding");
  if (typeof membership?.company_id !== "string" || !membership.company_id.trim() ||
      membership.company_id.trim() !== membership.company_id) redirect(unavailable);

  const shopResult = await Promise.resolve(supabase
    .from("companies")
    .select("*")
    .eq("id", membership.company_id)
    .single()).catch(() => null);
  if (!shopResult || shopResult.error || shopResult.data?.id !== membership.company_id) redirect(unavailable);
  const company = shopResult.data;

  return { company: company as CurrentCompany, userId: auth.user.id, role: membership.role };
}
