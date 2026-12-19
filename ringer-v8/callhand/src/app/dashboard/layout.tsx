export const dynamic = "force-dynamic";

import { headers } from "next/headers";
import { previewState } from "@/lib/preview-login";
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
  const isTest = previewState((await headers()).get("host")) === "test";
  const ctx = await getCtx();
  const { company } = ctx;
  const [open, attention] = await Promise.all([listJobs(ctx, "open"), listThreads(ctx, "attention")]);
  const callbacks = open.filter((j) => j.status === "new" && !j.scheduled_start).length;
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
          {ctx.multiple && <Link href="/choose-shop" style={{color:"inherit"}}>Switch shop</Link>}
          {getPlan(company.plan).name} plan
        </div>
        <Nav callbacks={callbacks} emails={attention.length} />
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
        {isTest && <div style={{padding:"8px 18px",background:"#fef3c7",color:"#713f12"}}><strong>Ringer-Test</strong> · Test database · Use sample customer details only</div>}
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
        <header className="topbar">
          <div className="topbar-title">
            {company.name}
            {ctx.multiple && <Link href="/choose-shop" className="mobile-shop-link">Switch shop</Link>}
          </div>
          <Link href="/dashboard/jobs/new" className="btn sm">
            <Icon name="plus" size={16} /> New job
          </Link>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
