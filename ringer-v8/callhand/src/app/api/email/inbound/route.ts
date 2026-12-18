import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { slugFromRecipient, sendEmail, inboundAddress } from "@/lib/email";
import { triageEmail } from "@/lib/ai/triage";
import { findOpenSlots, formatLocal, voiceSlotAvailable, type Slot } from "@/lib/scheduling";
import { createJobFromIntake, upsertCustomer, type CompanyRow } from "@/lib/jobs";
import { getTradePack, getJobType } from "@/lib/trade-packs";
import { sendOwnerSummary } from "@/lib/notify";
import { getPlan, isServiceActive } from "@/lib/plans";
import { profileToPrompt } from "@/lib/profile";

/**
 * Postmark inbound webhook. Each shop forwards its business email to
 * jobs+<slug>@INBOUND_EMAIL_DOMAIN (or sets that address as the contact email on its website).
 * Configure the webhook URL in Postmark with basic auth: https://USER:PASS@yourapp/api/email/inbound
 */

type PostmarkInbound = {
  FromFull?: { Email: string; Name?: string };
  ToFull?: { Email: string }[];
  OriginalRecipient?: string;
  Subject?: string;
  TextBody?: string;
  StrippedTextReply?: string;
  MessageID?: string;
  Headers?: { Name: string; Value: string }[];
};

function authorized(req: Request): boolean {
  const user = process.env.POSTMARK_INBOUND_USER;
  const pass = process.env.POSTMARK_INBOUND_PASS;
  if (!user || !pass) return false;
  const header = req.headers.get("authorization") ?? "";
  const expected = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
  return header === expected;
}

export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const mail = (await req.json()) as PostmarkInbound;
  const db = supabaseAdmin();

  const recipients = [mail.OriginalRecipient, ...(mail.ToFull ?? []).map((t) => t.Email)].filter(Boolean) as string[];
  const slug = recipients.map(slugFromRecipient).find(Boolean);
  if (!slug) return NextResponse.json({ ok: true, skipped: "no company address" });

  const { data: companyData } = await db.from("companies").select("*").eq("slug", slug).maybeSingle();
  if (!companyData) return NextResponse.json({ ok: true, skipped: "unknown company" });
  const company = companyData as CompanyRow;

  const fromEmail = mail.FromFull?.Email?.toLowerCase();
  if (!fromEmail) return NextResponse.json({ ok: true, skipped: "no sender" });

  // Email answering is a Pro/Crew feature; other shops just get a heads-up text.
  if (!getPlan(company.plan).features.email || !isServiceActive(company.subscription_status)) {
    await sendOwnerSummary(company.owner_phone, `New email from ${fromEmail}: "${(mail.Subject ?? "").slice(0, 80)}". Email answering is on the Pro plan.`);
    return NextResponse.json({ ok: true, skipped: "plan" });
  }

  // Never auto-reply to automated mail (prevents reply loops with other robots).
  const auto = (mail.Headers ?? []).some(
    (h) =>
      (h.Name.toLowerCase() === "auto-submitted" && h.Value.toLowerCase() !== "no") ||
      h.Name.toLowerCase() === "list-unsubscribe" ||
      (h.Name.toLowerCase() === "precedence" && /bulk|junk|list/i.test(h.Value)),
  );
  if (auto || /no-?reply|mailer-daemon/i.test(fromEmail)) {
    return NextResponse.json({ ok: true, skipped: "automated sender" });
  }

  const body = (mail.StrippedTextReply || mail.TextBody || "").trim();
  if (!body) return NextResponse.json({ ok: true, skipped: "empty" });

  const customerId = await upsertCustomer(company.id, { name: mail.FromFull?.Name ?? null, email: fromEmail });

  // Continue the customer's open thread if there is one, otherwise start a new one.
  let { data: thread } = await db
    .from("email_threads")
    .select("*")
    .eq("company_id", company.id)
    .eq("customer_id", customerId)
    .eq("status", "open")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!thread) {
    const created = await db
      .from("email_threads")
      .insert({ company_id: company.id, customer_id: customerId, subject: mail.Subject ?? "Service request" })
      .select("*")
      .single();
    thread = created.data;
  }
  if (!thread) return NextResponse.json({ error: "thread" }, { status: 500 });

  await db.from("email_messages").insert({
    thread_id: thread.id,
    company_id: company.id,
    direction: "inbound",
    from_email: fromEmail,
    to_email: inboundAddress(company.slug),
    subject: mail.Subject ?? null,
    body,
    provider_message_id: mail.MessageID ?? null,
  });

  const { data: history } = await db
    .from("email_messages")
    .select("direction, body")
    .eq("thread_id", thread.id)
    .order("created_at");

  const pack = getTradePack(company.trade_pack);
  async function review() {
    await db.from("email_threads").update({status:"needs_human"}).eq("company_id",company.id).eq("id",thread!.id);
    return NextResponse.json({ok:true,escalated:true});
  }
  let proposed: Slot[] = [];

  const offeredSlots = (thread.offered_slots ?? []) as Slot[];

  let decision;
  try {
    decision = await triageEmail({
      pack,
      companyName: company.name,
      serviceArea: company.service_area,
      signOffName: company.reply_from_name ?? company.name,
      thread: (history ?? []) as { direction: "inbound" | "outbound"; body: string }[],
      offeredSlots,
      profile: profileToPrompt(company),
    });
  } catch (err) {
    console.error("triage failed", err);
    await db.from("email_threads").update({ status: "needs_human" }).eq("id", thread.id);
    await sendOwnerSummary(company.owner_phone, `Email from ${fromEmail} needs a human reply (AI couldn't process it).`);
    return NextResponse.json({ ok: true, escalated: true });
  }

  if (decision.action === "escalate") {
    await db.from("email_threads").update({ status: "needs_human", updated_at: new Date().toISOString() }).eq("id", thread.id);
    await sendOwnerSummary(company.owner_phone, `Email from ${fromEmail} needs you: ${decision.summary}`);
    return NextResponse.json({ ok: true, escalated: true });
  }

  let jobId: string | null = null;
  const emergency = decision.urgency === "emergency";
  let reply = emergency
    ? "We received your email. No visit or callback is confirmed. If you need immediate help, contact a service provider directly. Please include your phone number and service address."
    : "";
  // Only server-generated text may make scheduling claims. Never forward model prose.
  if (decision.action === "reply" && !emergency && !decision.chosen_slot_start) {
    const missing = [];
    if (!decision.customer_phone?.trim()) missing.push("phone number");
    if (!decision.address?.trim()) missing.push("service address");
    if (missing.length) {
      reply = `Please reply with your ${missing.join(" and ")} so we can check availability. No visit has been booked.`;
    } else {
      const duration = getJobType(pack, decision.job_type).duration_minutes;
      const openings = await findOpenSlots(company, duration).catch(() => null);
      if (!openings?.length) return review();
      proposed = openings;
      reply = `We have these openings (${company.timezone}):\n${proposed.map(s => "- " + s.label).join("\n")}\n\nWhich works for you? No appointment has been booked yet.`;
    }
  }
  if (decision.action !== "book" && decision.chosen_slot_start) return review();
  if (decision.action === "book") {
    const jobType = getJobType(pack, decision.job_type);
    // Re-check the chosen slot is still free before booking (someone may have called in meanwhile).
    const slotStart = decision.urgency === "emergency" ? null : decision.chosen_slot_start;
    if (!emergency && (!slotStart || !decision.address?.trim() || !decision.customer_phone?.trim()
        || !offeredSlots.some(slot => slot.start === slotStart)
        || !(await voiceSlotAvailable(company, slotStart, jobType.duration_minutes).catch(() => false)))) {
      return review();
    }
    if (slotStart || decision.urgency === "emergency") {
      const created = await createJobFromIntake(company, {
        source: "email",
        customerName: decision.customer_name ?? mail.FromFull?.Name ?? null,
        customerPhone: decision.customer_phone,
        customerEmail: fromEmail,
        address: decision.address,
        jobTypeId: decision.job_type,
        urgency: decision.urgency,
        summary: decision.summary,
        slotStart,
        interimAdvice: decision.interim_advice,
      }).catch(() => null);
      if (!created?.jobId || created.start !== slotStart) return review();
      reply = created.start
        ? `Your service appointment is booked for ${formatLocal(created.start, company.timezone)} (${company.timezone}).`
        : "We recorded your emergency request. Dispatch, arrival and a callback are unconfirmed. If you need immediate help, contact a service provider directly.";
      jobId = created.jobId;
    }
  }

  if (!reply) return review();
  // Automatic replies say plainly that they came from the AI receptionist.
  const replyBody = `${reply}\n\n--\nSent by ${company.name}'s AI receptionist. Reply to this email and our team will see it.`;

  const messageId = await sendEmail({
    fromName: company.reply_from_name ?? company.name,
    fromLocal: company.slug,
    to: fromEmail,
    replyTo: inboundAddress(company.slug),
    subject: mail.Subject?.toLowerCase().startsWith("re:") ? mail.Subject : `Re: ${mail.Subject ?? "Your service request"}`,
    body: replyBody,
    inReplyTo: mail.MessageID ?? null,
  }).catch(() => null);
  if (!messageId) {
    await db.from("email_threads").update({status:"needs_human", job_id:jobId})
      .eq("company_id",company.id).eq("id",thread.id);
    return NextResponse.json({ok:true, escalated:true, jobId});
  }

  await db.from("email_messages").insert({
    thread_id: thread.id,
    company_id: company.id,
    direction: "outbound",
    from_email: `${company.slug}@${process.env.EMAIL_FROM_DOMAIN}`,
    to_email: fromEmail,
    subject: mail.Subject ?? null,
    body: replyBody,
    provider_message_id: messageId,
  });

  await db
    .from("email_threads")
    .update({
      status: emergency ? "needs_human" : jobId ? "booked" : "open",
      job_id: jobId,
      offered_slots: proposed,
      updated_at: new Date().toISOString(),
    })
    .eq("id", thread.id);

  return NextResponse.json({ ok: true, action: decision.action, jobId });
}
