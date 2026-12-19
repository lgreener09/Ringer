import { manageVisit, type Speech } from "@/lib/voice/returning";
import { bookingCode, phoneKey } from "@/lib/voice/identity";
import { formatInTimeZone } from "date-fns-tz";
import { shopCalendar } from "@/lib/voice/calendar";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { buildAssistant, validCallerId } from "@/lib/voice/assistant";
import { createJobFromIntake, type CompanyRow } from "@/lib/jobs";
import { findOpenSlots, formatLocal, voiceSlotAvailable } from "@/lib/scheduling";
import { getTradePack, getJobType, type Urgency } from "@/lib/trade-packs";
import { sendOwnerSummary } from "@/lib/notify";
import { getPlan, isServiceActive } from "@/lib/plans";
import { shouldThrottle, afterCallUsage } from "@/lib/usage";
import { sendCustomerText } from "@/lib/customer-texts";

/**
 * Vapi server webhook. Set this as the Server URL on each Vapi phone number,
 * with the same secret as VAPI_SERVER_SECRET.
 *
 * Handles:
 *  - assistant-request  → returns the assistant for whichever company owns the called number
 *  - tool-calls         → check_availability / book_job
 *  - end-of-call-report → stores transcript, summary, recording
 */

type VapiMessage = {
  type: string;
  call?: { id?: string; customer?: { number?: string }; phoneNumber?: { number?: string } };
  phoneNumber?: { number?: string };
  customer?: { number?: string };
  toolCallList?: { id: string; function: { name: string; arguments: unknown } }[];
  analysis?: { summary?: string };
  artifact?: { messages?: Speech[]; messagesOpenAIFormatted?: Speech[]; transcript?: string; recordingUrl?: string };
  transcript?: string;
  recordingUrl?: string;
  summary?: string;
  endedReason?: string;
  durationSeconds?: number;
};

async function companyForCall(msg: VapiMessage): Promise<CompanyRow | null> {
  const number = msg.phoneNumber?.number ?? msg.call?.phoneNumber?.number;
  if (!number) return null;
  const { data } = await supabaseAdmin().from("companies").select("*").eq("ai_phone_number", number).maybeSingle();
  return (data as CompanyRow) ?? null;
}

function parseArgs(a: unknown): Record<string, string> {
  if (typeof a === "string") {
    try {
      return JSON.parse(a);
    } catch {
      return {};
    }
  }
  return (a ?? {}) as Record<string, string>;
}

export async function POST(req: Request) {
  const secret = process.env.VAPI_SERVER_SECRET;
  if (!secret || req.headers.get("x-vapi-secret") !== secret) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let msg: VapiMessage;
  try {
    const payload: unknown = await req.json();
    if (!payload || typeof payload !== "object" || !("message" in payload)) {
      return NextResponse.json({ error: "invalid webhook payload" }, { status: 400 });
    }
    const candidate = payload.message;
    if (!candidate || typeof candidate !== "object" || !("type" in candidate) || typeof candidate.type !== "string") {
      return NextResponse.json({ error: "invalid webhook message" }, { status: 400 });
    }
    msg = candidate as VapiMessage;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  // Reject the entire batch before running a partial booking or change.
  if (msg.type === "tool-calls" && (!Array.isArray(msg.toolCallList) ||
      msg.toolCallList.some(tc => !tc || typeof tc.id !== "string" || !tc.id.trim() ||
        typeof tc.function?.name !== "string" || !tc.function.name.trim()))) {
    return NextResponse.json({ error: "invalid tool calls" }, { status: 400 });
  }
  const company = await companyForCall(msg);
  if (!company) {
    console.error("No company for called number", msg.phoneNumber?.number ?? msg.call?.phoneNumber?.number);
    return NextResponse.json({ error: "unknown number" }, { status: 404 });
  }

  switch (msg.type) {
    case "assistant-request": {
      if (!isServiceActive(company.subscription_status) && !company.is_demo) {
        // Subscription lapsed: answer politely instead of dropping the caller.
        return NextResponse.json({
          assistant: {
            name: "Line inactive",
            firstMessage: `Sorry, ${company.name} isn't taking calls on this line right now. Please try their main number again later. Goodbye.`,
            endCallAfterSpoken: true,
            model: { provider: "openai", model: "gpt-4o-mini", messages: [{ role: "system", content: "Say goodbye and end the call." }] },
          },
        });
      }
      const throttled = await shouldThrottle(company);
      return NextResponse.json({ assistant: buildAssistant(company, { throttled, callerNumber: msg.call?.customer?.number ?? msg.customer?.number }) });
    }

    case "tool-calls": {
      const results = [];
      for (const tc of msg.toolCallList ?? []) {
        const args = parseArgs(tc.function.arguments);
        try {
          results.push({ toolCallId: tc.id, result: await runTool(company, tc.function.name, args, msg) });
        } catch {
          results.push({toolCallId:tc.id,result:"Could not confirm the result. Do not claim a booking or retry blindly. Ask the caller to contact the shop."});
        }
      }
      return NextResponse.json({ results });
    }

    case "end-of-call-report": {
      const transcript = msg.artifact?.transcript ?? msg.transcript ?? null;
      const summary = msg.analysis?.summary ?? msg.summary ?? null;
      await supabaseAdmin()
        .from("calls")
        .upsert(
          {
            company_id: company.id,
            vapi_call_id: msg.call?.id ?? null,
            from_number: msg.call?.customer?.number ?? msg.customer?.number ?? null,
            summary,
            transcript,
            recording_url: msg.artifact?.recordingUrl ?? msg.recordingUrl ?? null,
            ended_reason: msg.endedReason ?? null,
            duration_seconds: msg.durationSeconds ? Math.round(msg.durationSeconds) : null,
          },
          { onConflict: "vapi_call_id" },
        );
      // Missed-call text-back: the caller hung up before we got their details.
      const caller = msg.call?.customer?.number ?? msg.customer?.number ?? null;
      const ownPhones = [company.owner_phone, company.oncall_phone].filter(Boolean);
      if (caller && !ownPhones.includes(caller) && msg.endedReason === "customer-ended-call" && (msg.durationSeconds ?? 0) < 90) {
        const { data: row } = await supabaseAdmin()
          .from("calls")
          .select("job_id")
          .eq("vapi_call_id", msg.call?.id ?? "")
          .maybeSingle();
        if (!row?.job_id) await sendCustomerText(company, "missed_call", null, caller);
      }
      // Usage alerts (80/100/150%) and Stripe overage reporting.
      await afterCallUsage(company);
      return NextResponse.json({ ok: true });
    }

    default:
      return NextResponse.json({ ok: true });
  }
}

async function runTool(company: CompanyRow, name: string, args: Record<string, string>, msg: VapiMessage) {
  const pack = getTradePack(company.trade_pack);

  if (name === "manage_visit") {
    try {
      return await manageVisit(company, args, msg.call?.customer?.number ?? msg.customer?.number,
        msg.call?.id, msg.artifact?.messages ?? msg.artifact?.messagesOpenAIFormatted);
    } catch {
      return "Unable to verify the result. Do not claim success. Ask the shop for assistance.";
    }
  }

  if (name === "check_availability") {
    const jobType = getJobType(pack, args.job_type);
    const now = new Date();
    const { days, monday, context } = shopCalendar(company.timezone, now);
    const day = typeof args.day === "string" ? args.day.trim().toLowerCase() : "";
    const firstDay = !day || day === "today" ? 0 : day === "tomorrow" ? 1
      : day === "next_week" ? monday : days.findIndex(d => d.key === day);
    if (firstDay < 0) return `${context} Ask for a date within this calendar. No availability checked.`;
    const lastDay = day === "next_week" ? monday + 6 : day ? firstDay : 5;
    const slots = await findOpenSlots(company, jobType.duration_minutes, {
      now, firstDay, days: lastDay, period: args.period, fromTime: args.from_time,
    });
    if (!slots.length) return "No openings in the requested window. Ask if another time would work. Do not promise a callback.";
    const offers = slots.map(s => {
      const date = formatInTimeZone(new Date(s.start), company.timezone, "yyyy-MM-dd");
      const relative = date === days[0].key ? "today, " : date === days[1].key ? "tomorrow, " : "";
      return `${relative}${s.label} = ${s.start}`;
    });
    return `Open times (say the local label, keep the ISO for booking): ${offers.join("; ")}`;
  }

  if (name === "book_job") {
    const callback = typeof args.callback_number === "string" ? args.callback_number.trim() : "";
    const provided = callback === "caller_id"
      ? validCallerId(msg.call?.customer?.number ?? msg.customer?.number)
      : callback;
    const digits = provided?.replace(/\D/g, "") ?? "";
    const customerPhone = provided && /^\+?[\d ().-]+$/.test(provided)
      && (provided.startsWith("+") ? validCallerId("+" + digits) : /^1?\d{10}$/.test(digits))
      ? provided : null;
    if (!customerPhone && args.urgency !== "emergency") {
      return "No job saved. Ask for the full callback number, confirm it and try again.";
    }
    const callerNumber = msg.call?.customer?.number ?? msg.customer?.number ?? null;
    if (!["routine", "urgent", "emergency"].includes(args.urgency))
      return "No job saved. Confirm the urgency before recording the request.";
    const jobType = getJobType(pack, args.job_type);
    // Never turn an emergency intake into a scheduled visit, even with a model-supplied slot.
    if (args.urgency === "emergency" || !getPlan(company.plan).features.booking) args.slot_start = "";
    if (args.slot_start && (typeof args.customer_name !== "string" || !args.customer_name.trim()))
      return "No job saved. Ask for the booking name and wait for the answer.";
    if (args.slot_start && (typeof args.address !== "string" || !args.address.trim()))
      return "No job saved. Collect and confirm the service address before booking.";
    if (args.slot_start && !(await voiceSlotAvailable(company, args.slot_start, jobType.duration_minutes))) {
      return "That time is unavailable. No job saved. Call check_availability again and offer the new times.";
    }
    const { jobId, jobTypeLabel, start } = await createJobFromIntake(company, {
      source: "call",
      customerName: args.customer_name || null,
      customerPhone,
      address: args.address || null,
      jobTypeId: args.job_type,
      urgency: args.urgency as Urgency,
      summary: args.summary || "Phone request",
      slotStart: args.slot_start || null,
      interimAdvice: args.interim_advice_given || null,
    });

    if (msg.call?.id) {
      await supabaseAdmin()
        .from("calls")
        .upsert(
          { company_id: company.id, vapi_call_id: msg.call.id, from_number: callerNumber, job_id: jobId },
          { onConflict: "vapi_call_id" },
        );
    }
    if (args.urgency === "emergency") {
      const outcome = company.is_demo
        ? "I've saved your demo emergency request. No crew is being sent and no time is booked."
        : "I've recorded your emergency request. Dispatch and arrival time are unconfirmed.";
      return `Say aloud: "${outcome}" Do not promise a callback, offer slots or repeat intake.`;
    }
    if (start) {
      const label = formatLocal(start, company.timezone);
      const appointment = company.is_demo ? "demo appointment" : jobTypeLabel;
      const reference = company.is_demo && customerPhone && phoneKey(customerPhone) === phoneKey(callerNumber)
        ? ` Give the caller this private booking code once, digit by digit, to keep for return calls: ${bookingCode(company.id, jobId, customerPhone).split("").join(" ")}.`
        : "";
      return `Booked. Say aloud: "Your ${appointment} is booked for ${label}."${reference}`;
    }
    const result = company.is_demo
      ? "Demo request recorded. No appointment or real dispatch. Do not promise a callback."
      : "Request recorded without an appointment. Do not claim anyone received a notification.";
    return `Tell the caller the outcome: ${result}`;
  }

  if (!company.is_demo) await sendOwnerSummary(company.owner_phone, `Unknown tool requested on a call: ${name}`);
  return "Sorry, I couldn't do that. Take a message instead.";
}
