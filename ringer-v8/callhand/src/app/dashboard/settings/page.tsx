import { smsConfigured } from "@/lib/notify";
import { getCtx } from "@/lib/dashboard/data";
import { inboundAddress } from "@/lib/email";
import { getTradePack } from "@/lib/trade-packs";
import { saveSettings } from "../actions";
import { getPlan } from "@/lib/plans";
import Link from "next/link";
import { Notice, PageHead, fmtPhone } from "../ui";

const DAYS = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
] as const;

export default async function Settings({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string; demo?: string; welcome?: string }> }) {
  const sp = await searchParams;
  const { company: c, preview } = await getCtx();
  let address = "";
  try {
    address = inboundAddress(c.slug);
  } catch {
    address = `jobs+${c.slug}@in.getringer.ca`;
  }

  return (
    <div className="stack-lg" style={{ maxWidth: 860 }}>
      <PageHead title="Settings" sub="How your line answers, when it books, and where texts go." />
      {!preview && !c.is_demo && !smsConfigured() && (
        <div className="alert-box err" role="status">
          Texting is off. Check open jobs here and call the crew directly for urgent work.
        </div>
      )}
      {sp.welcome && <div className="alert-box info">Shop profile saved. Add your hours and crew, then check your phone and email setup below.</div>}
      <Notice sp={sp} />

      <section id="phone" className="card stack">
        <h2>Your phone line</h2>
        <p className="muted">Try a sample number and call flow without changing your service.</p>
        <Link href="/dashboard/settings/phone-preview" className="btn secondary" style={{ minHeight: 44, whiteSpace: "normal" }}>Preview phone setup</Link>
        {c.ai_phone_number ? (
          <>
            <p style={{ margin: 0 }}>
              Your Ringer number: <strong>{fmtPhone(c.ai_phone_number)}</strong>
            </p>
            <ol className="small" style={{ margin: 0, paddingLeft: 20, color: "var(--ink-2)" }}>
              <li>Confirm that your Ringer line answers with your shop name before changing your forwarding. Check voicemail settings and fees with your carrier.</li>
              <li>Ask for <strong>&ldquo;call forwarding when busy or unanswered&rdquo;</strong> to {fmtPhone(c.ai_phone_number)}.</li>
              <li>Call your business number from another phone and let it ring. Ringer should pick up.</li>
            </ol>
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>No number assigned yet. Keep your current routing until your line is ready. The preview uses a sample number.</p>
        )}
      </section>

      <section id="email" className="card stack">
        <h2>Your email</h2>
        <p style={{ margin: 0 }}>
          Forward your business email to <strong>{address}</strong>, or use it as the contact address on your website.
        </p>
        <p className="muted" style={{ margin: 0 }}>Service requests get answered automatically. Anything else lands in your Inbox.</p>
      </section>

      <form action={saveSettings} className="card stack-lg">
        <section className="stack">
          <h2>Business details</h2>
          <div className="field-grid">
            <div>
              <label htmlFor="name">Business name</label>
              <input id="name" name="name" defaultValue={c.name} />
              <p className="hint">This is how the phone line greets callers.</p>
            </div>
            <div>
              <label htmlFor="trade">Trade</label>
              <input id="trade" value={getTradePack(c.trade_pack).label} disabled />
            </div>
            <div className="full">
              <label htmlFor="area">Service area</label>
              <input id="area" name="service_area" defaultValue={c.service_area ?? ""} placeholder="Brampton, Mississauga, Etobicoke" />
            </div>
            <div className="full">
              <label htmlFor="sign">Email replies signed as</label>
              <input id="sign" name="reply_from_name" defaultValue={c.reply_from_name ?? ""} placeholder="Sam at Maple Leaf Plumbing" />
            </div>
          </div>
        </section>

        <section className="stack">
          <h2>Where texts go</h2>
          <div className="field-grid">
            <div>
              <label htmlFor="owner">Owner mobile</label>
              <input id="owner" name="owner_phone" type="tel" defaultValue={c.owner_phone ?? ""} />
              <p className="hint">Gets a one-line summary of every job and usage alerts.</p>
            </div>
            <div>
              <label htmlFor="oncall">On-call mobile</label>
              <input id="oncall" name="oncall_phone" type="tel" defaultValue={c.oncall_phone ?? ""} />
              <p className="hint">Gets emergencies right away, and live transfers.</p>
            </div>
          </div>
        </section>

        <section id="texts" className="stack">
          <div>
            <h2>Texts to customers</h2>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              Short service texts about the job. The first text to each customer says how to opt out.
            </p>
          </div>
          {!getPlan(c.plan).features.customerTexts && (
            <div className="alert-box info small">
              Confirmations, reminders, on-the-way and review texts are on the Pro plan. <Link href="/dashboard/billing">Upgrade</Link>
            </div>
          )}
          {[
            ["missed_call_textback", "Missed-call text-back", "If a caller hangs up before giving details, text them to call back.", c.missed_call_textback !== false, false],
            ["text_confirmations", "Booking confirmations", "When a job is booked or rescheduled, and for emergencies.", c.text_confirmations !== false, true],
            ["text_reminders", "Day-before reminders", "About 24 hours before the appointment.", c.text_reminders !== false, true],
            ["text_on_the_way", "On-the-way texts", "When you tap \u201cMark on the way\u201d on a job.", c.text_on_the_way !== false, true],
            ["text_review_requests", "Google review requests", "When you mark a job done. Needs your review link below.", !!c.text_review_requests, true],
            ["weekly_report", "Weekly results text to you", "Monday mornings: calls answered, after-hours calls caught, jobs booked.", c.weekly_report !== false, false],
          ].map(([name, label, hint, on, pro]) => (
            <label key={name as string} className="row" style={{ alignItems: "flex-start", fontWeight: 500, gap: 10 }}>
              <input
                type="checkbox"
                name={name as string}
                defaultChecked={on as boolean}
                disabled={(pro as boolean) && !getPlan(c.plan).features.customerTexts}
                style={{ marginTop: 3 }}
              />
              <span>
                {label as string}
                <span className="hint" style={{ display: "block", margin: 0 }}>{hint as string}</span>
              </span>
            </label>
          ))}
          <div>
            <label htmlFor="review">Google review link</label>
            <input id="review" name="google_review_url" type="url" defaultValue={c.google_review_url ?? ""} placeholder="https://g.page/r/your-business/review" />
            <p className="hint">In Google Business Profile, choose &ldquo;Ask for reviews&rdquo; and copy the link. Must start with https://.</p>
          </div>
        </section>

        <section id="hours" className="stack">
          <div>
            <h2>Booking hours</h2>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              Use your shop time zone ({c.timezone}). For each checked day, choose an opening and a later closing time on the same day. Uncheck days when you’re closed.
            </p>
          </div>
          {DAYS.map(([key, label]) => {
            const h = c.business_hours?.[key];
            return (
              <div key={key} className="hours-row">
                <label>
                  <input type="checkbox" name={`${key}_on`} defaultChecked={!!h} /> {label}
                </label>
                <input type="time" name={`${key}_open`} defaultValue={h?.[0] ?? "08:00"} aria-label={`${label} opens`} />
                <span className="muted">to</span>
                <input type="time" name={`${key}_close`} defaultValue={h?.[1] ?? "17:00"} aria-label={`${label} closes`} />
              </div>
            );
          })}
        </section>

        <div>
          <button className="btn" type="submit" style={{ minHeight: 44 }}>{preview ? "Save (demo)" : "Save settings"}</button>
        </div>
      </form>
    </div>
  );
}
