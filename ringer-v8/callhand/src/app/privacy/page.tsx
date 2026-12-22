import { OPERATOR, CONTACT_EMAIL, RETENTION, REVIEW_DATE } from "@/lib/legal";
import Link from "next/link";
import "../marketing.css";
import { SiteHeader, SiteFooter } from "@/components/SiteChrome";
import { APP_NAME } from "@/lib/env";

export const metadata = { title: `Privacy · ${APP_NAME}` };

export default function Privacy() {
  return (
    <div className="mk">
      <SiteHeader />
      <main className="mk-container mk-legal">
        <h1>Privacy policy</h1>
        <p><strong>Draft for review</strong> · {REVIEW_DATE}</p>

        <h2>Who we are</h2>
        <p>{APP_NAME} answers phone calls and emails for trade businesses (&ldquo;shops&rdquo;) and passes job details to them. The operator is {OPERATOR}.</p>

        <h2>What we collect</h2>
        <ul>
          <li><strong>From people who call or email a shop:</strong> name, phone number, email, service address, a description of the problem, call recordings and transcripts, and email messages.</li>
          <li><strong>From shops:</strong> business name and contact details, staff names and phone numbers, business hours, and billing contact and subscription details. Payment card details go to the payment processor.</li>
          <li><strong>From our website:</strong> your business and contact details when you request a pilot. We use them to respond and arrange setup.</li>
        </ul>

        <h2>Why we collect it</h2>
        <p>To answer the call or email, book the job, send the details to the shop and its crew, and keep a record the shop can review. We do not sell personal information or use callers&apos; details for our own marketing.</p>

        <h2>Recording and automated answering</h2>
        <p>Our AI receptionist processes speech and records calls so the shop can review service requests and check booking details. If you object to recording, please end the call and use another contact method offered by the shop. Avoid sharing payment details, passwords or other sensitive information during a service call.</p>

        <h2 id="providers">Who receives information and where</h2>
        <p>We share job details with the shop you contact and its assigned staff. Depending on the features in use, providers help us route calls, process speech, generate replies, deliver messages, host records and process payments. Contact us for the providers involved in your request.</p>
        <p>Providers may process or store information outside Canada, including in the United States. If we use our planned backup storage in Ohio, encrypted copies will also be stored there. Foreign authorities may have lawful access under local laws.</p>

        <h2>How long we keep it</h2>
        <p>{RETENTION}</p>

        <h2>Your choices</h2>
        <p>You can ask for access to, correction of, or deletion of your personal information by emailing {CONTACT_EMAIL}. Please identify the shop and approximate date of contact. We may need to confirm your identity and coordinate with the shop. You can also raise a concern or ask how to withdraw consent.</p>

        <h2>Contact</h2>
        <p>For privacy questions, contact Liam Greenhill at <a href={"mailto:" + CONTACT_EMAIL}>{CONTACT_EMAIL}</a>. See our <Link href="/terms">shop terms</Link>.</p>
      </main>
      <SiteFooter />
    </div>
  );
}
