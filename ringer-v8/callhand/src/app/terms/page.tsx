import Link from "next/link";
import "../marketing.css";
import { SiteHeader, SiteFooter } from "@/components/SiteChrome";
import { CONTACT_EMAIL } from "@/lib/public-contact";
import { APP_NAME } from "@/lib/env";
import { TERMS_VERSION } from "@/lib/terms";

export const metadata = { title: `Terms of service · ${APP_NAME}` };

const ENTITY = "[LEGAL ENTITY NAME, e.g. Ringer Inc.]";

// DRAFT for lawyer review. Bracketed items must be filled in before launch.
export default function Terms() {
  return (
    <div className="mk">
      <SiteHeader />
      <main className="mk-container mk-legal">
        <h1>Terms of service</h1>
        <p>Version {TERMS_VERSION}. These terms are an agreement between {ENTITY} (&ldquo;{APP_NAME}&rdquo;, &ldquo;we&rdquo;) and the business that signs up (&ldquo;you&rdquo;, the &ldquo;Shop&rdquo;).</p>

        <h2>1. What {APP_NAME} does</h2>
        <p>{APP_NAME} provides an AI receptionist that answers calls and emails for your business, gives callers general first steps from your trade&apos;s playbook, collects job details, books appointments in the hours you set, and sends job details to you and your crew by text.</p>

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
          <li>You follow our Acceptable Use rules and those of our providers, including Anthropic&apos;s Usage Policy for the AI models we use. We may suspend service for serious or repeated misuse.</li>
        </ul>

        <h2>4. Customer information</h2>
        <p>Information about your customers (names, numbers, addresses, recordings, messages) belongs to you. We process it on your behalf to provide the service, as described in our <Link href="/privacy">privacy policy</Link>. We use service providers for phone, text, email, AI, hosting and payments, listed at [SUBPROCESSOR LIST URL]. We don&apos;t sell it or use it to train AI models. [CONFIRM each provider&apos;s data-use setting before launch: see the compliance checklist.]</p>

        <h2>5. Plans, payment and cancellation</h2>
        <ul>
          <li>Plans are billed monthly in Canadian dollars, plus tax, through our payment processor. Extra minutes are billed at the rate shown for your plan.</li>
          <li>Free pilots and trials end on the date we agree with you. We&apos;ll tell you before any paid plan starts.</li>
          <li>You can cancel anytime. Service continues to the end of the paid month. We don&apos;t refund partial months [CONFIRM].</li>
          <li>We&apos;ll give at least 30 days&apos; notice of price changes.</li>
        </ul>

        <h2>6. Service and changes</h2>
        <p>We aim to keep {APP_NAME} available at all times but don&apos;t guarantee uninterrupted service. We may improve or change features. We&apos;ll give notice of changes that materially reduce what your plan includes.</p>

        <h2>7. Liability</h2>
        <p>[LAWYER TO DRAFT: limitation of liability, for example capped at the fees you paid in the 3 months before the claim; exclusion of indirect and lost-profit damages; indemnity from the Shop for its own work, profile information and misuse; and an indemnity from {APP_NAME} where appropriate.]</p>

        <h2>8. Ending the agreement</h2>
        <p>Either side can end this agreement by cancelling. We can suspend or end service for non-payment or serious misuse. After cancellation you can export your data for [30] days, then we delete it, except where the law requires us to keep it.</p>

        <h2>9. General</h2>
        <p>These terms are governed by the laws of Ontario and the federal laws of Canada that apply there. If we change these terms, we&apos;ll ask you to accept the new version in your dashboard. Questions: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      </main>
      <SiteFooter />
    </div>
  );
}
