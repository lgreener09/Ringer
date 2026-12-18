import { previewState, testLogin } from "@/lib/preview-login";
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

/** Refreshes the Supabase session cookie and guards app pages. Webhooks are excluded via the matcher. */
export async function middleware(req: NextRequest) {
  const state = previewState(req.headers.get("host"));
  const path = req.nextUrl.pathname;
  if (path === "/") {
    // Supabase can return to Site URL if the callback wasn't allowlisted.
    const code = req.nextUrl.searchParams.get("code");
    if (state !== "test") return NextResponse.next();
    const target = new URL(code ? "/auth/callback" : "/login", req.url);
    if (code) target.searchParams.set("code", code);
    if (!code && !req.nextUrl.searchParams.has("error")) return NextResponse.next();
    return NextResponse.redirect(target);
  }
  if (state === "alias" && req.method === "GET") return NextResponse.redirect(testLogin);
  if (state !== "normal" && state !== "test") {
    if (path === "/login") return NextResponse.next();
    if (req.method !== "GET") return new NextResponse("Preview setup required", { status: 503 });
    return NextResponse.redirect(new URL("/login", req.url));
  }
  if (path.startsWith("/auth/")) return NextResponse.next();
  // Demo deployments (DASHBOARD_PREVIEW=1) show sample data with no login.
  if (process.env.DASHBOARD_PREVIEW === "1") return NextResponse.next();
  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (toSet) => {
          toSet.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          toSet.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    },
  );
  const { data } = await supabase.auth.getUser();
  const protectedPath = req.nextUrl.pathname.startsWith("/dashboard") || req.nextUrl.pathname.startsWith("/onboarding");
  if (path === "/login" && req.method === "GET" && data.user && state === "test") {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }
  if (protectedPath && !data.user) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return res;
}

export const config = {
  matcher: ["/", "/auth/callback", "/auth/confirm", "/dashboard/:path*", "/onboarding/:path*", "/choose-shop", "/login"],
};
