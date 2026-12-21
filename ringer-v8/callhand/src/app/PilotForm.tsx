"use client";

import { useActionState } from "react";
import { requestPilot, type PilotState } from "./pilot-actions";

const initial: PilotState = { ok: false };

export default function PilotForm() {
  const [state, action, pending] = useActionState(requestPilot, initial);

  if (state.ok) {
    return (
      <div className="mk-form-done" role="status">
        <h3>Thanks! Your pilot request is in.</h3>
        <p>Liam will call you within one business day to discuss your free pilot. Activation depends on number availability and carrier setup.</p>
      </div>
    );
  }

  return (
    <form action={action} className="mk-form" noValidate>
      <div className="mk-form-grid">
        <div>
          <label htmlFor="pf-name">Your name</label>
          <input id="pf-name" name="name" autoComplete="name" required />
        </div>
        <div>
          <label htmlFor="pf-shop">Business name</label>
          <input id="pf-shop" name="shop_name" autoComplete="organization" required />
        </div>
        <div>
          <label htmlFor="pf-phone">Mobile</label>
          <input id="pf-phone" name="phone" type="tel" autoComplete="tel" required placeholder="416 555 1234" />
        </div>
        <div>
          <label htmlFor="pf-email">Email</label>
          <input id="pf-email" name="email" type="email" autoComplete="email" required />
        </div>
        <div>
          <label htmlFor="pf-city">City</label>
          <input id="pf-city" name="city" autoComplete="address-level2" placeholder="Brampton" />
        </div>
        <div>
          <label htmlFor="pf-trucks">Trucks on the road</label>
          <select id="pf-trucks" name="trucks" defaultValue="">
            <option value="" disabled>Choose one</option>
            <option>Just me</option>
            <option>2–3</option>
            <option>4–10</option>
            <option>10+</option>
          </select>
        </div>
        <div className="mk-span-2">
          <label htmlFor="pf-missed">What happens to calls you miss today?</label>
          <select id="pf-missed" name="missed_calls_now" defaultValue="">
            <option value="" disabled>Choose one</option>
            <option>Voicemail</option>
            <option>Someone at home or the office answers</option>
            <option>Answering service</option>
            <option>Jobber or Joist receptionist</option>
            <option>Not sure / they call the next guy</option>
          </select>
        </div>
      </div>
      {/* Honeypot, hidden from people and screen readers */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}>
        <label htmlFor="pf-website">Website</label>
        <input id="pf-website" name="company_website" tabIndex={-1} autoComplete="off" />
      </div>
      <label className="mk-check">
        <input type="checkbox" name="consent" required />
        <span>You can call, text and email me about the pilot. I can opt out anytime.</span>
      </label>
      {state.error && (
        <p className="mk-form-error" role="alert">
          {state.error}
        </p>
      )}
      <button className="mk-btn mk-btn-primary mk-btn-lg" type="submit" disabled={pending}>
        {pending ? "Sending…" : "Request my free 30-day pilot"}
      </button>
    </form>
  );
}
