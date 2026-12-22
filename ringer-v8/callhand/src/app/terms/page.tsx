import { OPERATOR, CONTACT_EMAIL, RETENTION, REVIEW_DATE } from "@/lib/legal";
import Link from "next/link";
import "../marketing.css";
import { SiteHeader, SiteFooter } from "@/components/SiteChrome";
import { APP_NAME } from "@/lib/env";
import { TERMS_VERSION } from "@/lib/terms";

export const metadata = { title: `Terms of service · ${APP_NAME}` };

export default function Terms() {
  return (
    <div className="mk">
      <SiteHeader />
      <main className="mk-container mk-legal">
        <h1>Terms of service</h1>
        <p><strong>Draft for review</strong> · {REVIEW_DATE} · {TERMS_VERSION}</p>
        <p> These terms are an agreement between {OPERATOR} (&ldquo;{APP_NAME}&rdquo;, &ldquo;we&rdquo;) and the business that signs up (&ldquo;you&rdquo;, the &ldquo;Shop&rdquo;).</p>

        <h2>1. What {APP_NAME} does</h2>
        <p>{APP_NAME} answers incoming calls and collects service requests. Depending on the plan and setup, it can also handle email, book open appointments and send job details when messaging is enabled. A booking does not confirm crew dispatch.</p>

        <h2>2. AI limitations</h2>
        <ul>
          <li>The receptionist uses artificial intelligence. Its summaries, transcripts, classifications and replies can be wrong or incomplete. Check important details (addresses, phone numbers, the nature of the problem) before relying on them.</li>
          <li>It gives only general first steps, never diagnoses, repair instructions or prices other than the pricing policy you enter. You are responsible for reviewing the safety steps and profile information it uses for your business.</li>
          <li><strong>{APP_NAME} is not an emergency service</strong> and does not replace 911, gas utilities or electrical utilities. It tells callers to contact them in situations listed in its safety rules, but we cannot guarantee every emergency is recognised or reaches you.</li>
          <li>Phone, text and email delivery depend on carriers and third-party providers and can be delayed or fail.</li>
        </ul>

        <h2>3. Your responsibilities</h2>
        <ul>
          <li>You hold the licences, permits and insurance your trade requires, and you are responsible for the work you do and the commitments you make to your customers.</li>
          <li>The information in your shop profile and settings is accurate and kept up to date.</li>
          <li>You keep the call disclosure turned on. Callers are told they&apos;ve reached an AI receptionist and that the call is recorded.</li>
          <li>You use {APP_NAME} only for answering calls and emails from people who contact your business. You won&apos;t use it for marketing calls, cold texts or bulk email, and you comply with Canada&apos;s Anti-Spam Legislation and telemarketing rules.</li>
          <li>You have consent from each crew member you add to receive job texts.</li>
          <li>Use the service only for authorized shop work. Do not impersonate another business, access another shop’s data or bypass security controls. We may suspend service for serious or repeated misuse.</li>
        </ul>

        <h2>4. Customer information</h2>
        <p>You are responsible for having permission to share customer and staff information. We process it to operate the service on your behalf. Our <Link href="/privacy#providers">privacy policy</Link> describes who receives it and where it may be processed. We do not sell customer information.</p>

        <h2>5. Plans, payment and cancellation</h2>
        <ul>
          <li>Plans are billed monthly in Canadian dollars, plus tax, through our payment processor. Usage charges apply only where your plan specifies an overage rate.</li>
          <li>Free pilots and trials end on the date we agree with you. We&apos;ll tell you before any paid plan starts.</li>
          <li>You can cancel anytime. Service continues to the end of the paid month. Contact us about refunds. Any mandatory refund rights still apply.</li>
          <li>We&apos;ll give at least 30 days&apos; notice of price changes.</li>
        </ul>

        <h2>6. Service and changes</h2>
        <p>We aim to keep {APP_NAME} available at all times but don&apos;t guarantee uninterrupted service. We may improve or change features. We&apos;ll give notice of changes that materially reduce what your plan includes.</p>

        <h2>7. Liability</h2>
        <p>You are responsible for the work your shop performs and for confirming appointments and dispatch. We are responsible for operating the service as described in these terms. Nothing here limits rights or remedies that cannot be excluded under applicable law.</p>

        <h2>8. Ending the agreement</h2>
        <p>Either side can end this agreement by cancelling. We can suspend or end service for non-payment or serious misuse. </p>
        <p>{RETENTION}</p>

        <h2>9. General</h2>
        <p>These terms are governed by the laws of Ontario and the federal laws of Canada that apply there. If we change these terms, we&apos;ll ask you to accept the new version in your dashboard. Contact <a href={"mailto:" + CONTACT_EMAIL}>{CONTACT_EMAIL}</a> with questions.</p>
      </main>
      <SiteFooter />
    </div>
  );
}
