import Link from "next/link";
import { Logo } from "./Logo";
import { APP_NAME } from "@/lib/env";

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "liam@getringer.ca";

export function SiteHeader({ current }: { current?: "features" | "pricing" }) {
  return (
    <header className="mk-nav">
      <div className="mk-container mk-nav-inner">
        <Link href="/" className="mk-logo" aria-label={`${APP_NAME} home`}>
          <Logo size={32} name={APP_NAME} />
        </Link>
        <nav className="mk-nav-links" aria-label="Main">
          <Link href="/#how">How it works</Link>
          <Link href="/features" aria-current={current === "features" ? "page" : undefined}>Features</Link>
          <Link href="/#pricing">Pricing</Link>
          <Link href="/#faq">FAQ</Link>
        </nav>
        <div className="mk-nav-actions">
          <Link href="/login" className="mk-nav-signin">Sign in</Link>
          <Link href="/#pilot" className="mk-btn mk-btn-primary">Get a free pilot</Link>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mk-footer">
      <div className="mk-container">
        <div className="mk-footer-grid">
          <div className="mk-footer-brand">
            <Logo size={28} tone="light" name={APP_NAME} />
            <p>The AI receptionist for plumbing shops. Built in Ontario.</p>
          </div>
          <nav aria-label="Product">
            <h3>Product</h3>
            <Link href="/features">Features</Link>
            <Link href="/#how">How it works</Link>
            <Link href="/#pricing">Pricing</Link>
            <Link href="/features#compare">Compare plans</Link>
          </nav>
          <nav aria-label="Get started">
            <h3>Get started</h3>
            <Link href="/#pilot">Free 30-day pilot</Link>
            <Link href="/login">Sign in</Link>
            {CONTACT_EMAIL && <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>}
          </nav>
          <nav aria-label="Legal">
            <h3>Legal</h3>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
          </nav>
        </div>
        <div className="mk-footer-base">
          <span>© {new Date().getFullYear()} RINGER. Ontario-registered business · BIN 1001845591 · Canada.</span>
          <span>Prices in Canadian dollars.</span>
        </div>
      </div>
    </footer>
  );
}
