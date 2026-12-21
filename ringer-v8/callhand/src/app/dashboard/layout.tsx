export const dynamic = "force-dynamic";

import Link from "next/link";
import { getCtx, listJobs, listThreads } from "@/lib/dashboard/data";
import { APP_NAME } from "@/lib/env";
import { isServiceActive, getPlan } from "@/lib/plans";
import Nav from "./Nav";
import { Logo } from "@/components/Logo";
import { TERMS_VERSION } from "@/lib/terms";
import { acceptTerms } from "./actions";
import { Icon, fmtPhone } from "./ui";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx();
  const { company } = ctx;
  // Badge failures must not make unrelated pages or navigation inaccessible.
  const [open, attention] = await Promise.allSettled([listJobs(ctx, "open"), listThreads(ctx, "attention")]);
  const callbacks = open.status === "fulfilled"
    ? open.value.filter((j) => j.status === "new" && !j.scheduled_start).length : null;
  const emails = attention.status === "fulfilled" ? attention.value.length : null;
  const active = isServiceActive(company.subscription_status);
  const theme = process.env.NEXT_PUBLIC_THEME === "green" ? "green" : "blue";

  return (
    <div className="app" data-app-theme={theme}>
      <aside className="side">
        <Link href="/dashboard" className="side-brand" aria-label={`${APP_NAME} dashboard`}>
          <Logo tone="light" size={30} name={APP_NAME} />
        </Link>
        <div className="side-shop">
          <strong>{company.name}</strong>
          {getPlan(company.plan).name} plan
        </div>
        <Nav callbacks={callbacks ?? 0} emails={emails ?? 0} />
        <div className="side-foot">
          {company.ai_phone_number && (
            <div className="side-number">
              Your {APP_NAME} number
              <strong>{fmtPhone(company.ai_phone_number)}</strong>
            </div>
          )}
        </div>
      </aside>

      <div className="main">
        {ctx.preview && process.env.PREVIEW_HIDE_BANNER !== "1" && (
          <div className="banner demo">Demo dashboard with sample data. Nothing you click here is saved.</div>
        )}
        {!ctx.preview && company.terms_version !== TERMS_VERSION && (
          <form action={acceptTerms} className="banner warn row" style={{ justifyContent: "space-between" }}>
            <span>
              Our <Link href="/terms" target="_blank">terms of service</Link> have been updated. Please review and accept them to keep using {APP_NAME}.
            </span>
            <button className="btn sm" type="submit">I accept</button>
          </form>
        )}
        {!active && !ctx.preview && (
          <div className="banner bad">
            Your line is paused, so calls aren&apos;t being answered. <Link href="/dashboard/billing">Choose a plan</Link> to turn it back on.
          </div>
        )}
        {company.subscription_status === "past_due" && (
          <div className="banner warn">
            Your last payment failed. <Link href="/dashboard/billing">Update your card</Link> to avoid a pause.
          </div>
        )}
        {(callbacks === null || emails === null) && (
          <div className="banner warn" role="alert">
            {callbacks === null && emails === null ? "Callback and inbox counts are unavailable."
              : callbacks === null ? "Callback count is unavailable." : "Inbox count is unavailable."}{" "}
            <a href="/dashboard">Reload overview</a>
          </div>
        )}
        <header className="topbar">
          <span className="topbar-title">{company.name}</span>
          <Link href="/dashboard/jobs/new" className="btn sm">
            <Icon name="plus" size={16} /> New job
          </Link>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
