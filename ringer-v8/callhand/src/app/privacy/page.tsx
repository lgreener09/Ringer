import Link from "next/link";
import "../marketing.css";
import { SiteHeader, SiteFooter } from "@/components/SiteChrome";
import { CONTACT_EMAIL } from "@/lib/public-contact";
import { APP_NAME } from "@/lib/env";

export const metadata = { title: `Privacy · ${APP_NAME}` };

const UPDATED = "December 16, 2026";

// Starting point written for PIPEDA. Have a lawyer review it before launch.
export default function Privacy() {
  return (
    <div className="mk">
      <SiteHeader />
      <main className="mk-container mk-legal">
        <h1>Privacy policy</h1>
        <p>Last updated: {UPDATED}</p>

        <h2>Who we are</h2>
        <p>{APP_NAME} answers phone calls and emails for trade businesses (&ldquo;shops&rdquo;) and passes job details to them. We are based in Ontario, Canada, and handle personal information under Canada&apos;s Personal Information Protection and Electronic Documents Act (PIPEDA).</p>

        <h2>What we collect</h2>
        <ul>
          <li><strong>From people who call or email a shop:</strong> name, phone number, email, service address, a description of the problem, call recordings and transcripts, and email messages.</li>
          <li><strong>From shops:</strong> business name and contact details, staff names and phone numbers, business hours, and billing details (handled by our payment processor; we never see full card numbers).</li>
          <li><strong>From our website:</strong> what you enter in the pilot form.</li>
        </ul>

        <h2>Why we collect it</h2>
        <p>To answer the call or email, book the job, send the details to the shop and its crew, and keep a record the shop can review. We do not sell personal information or use callers&apos; details for our own marketing.</p>

        <h2>Recording and automated answering</h2>
        <p>Every call begins with a notice that it is recorded and answered by an AI receptionist: automated software that uses artificial intelligence, not a person. Callers who don&apos;t want that can hang up and contact the shop another way.</p>

        <h2>Who we share it with</h2>
        <p>The shop you contacted, and service providers that help us run the service (phone, email, speech and language software, hosting and payments). They may only use it to provide services to us. Some of these providers may store or process data outside Canada, where it may be subject to local law.</p>

        <h2>How long we keep it</h2>
        <p>Recordings and transcripts are kept for [12 months] unless the shop deletes them sooner. Job records are kept while the shop is a customer and for [24 months] after.</p>

        <h2>Your choices</h2>
        <p>You can ask for access to, correction of, or deletion of your personal information by emailing <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. We will reply within 30 days.</p>

        <h2>Contact</h2>
        <p>Email our privacy officer at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      </main>
      <SiteFooter />
    </div>
  );
}
