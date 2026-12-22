import { createHash } from "node:crypto";
import { manageVisit, type Speech } from "@/lib/voice/returning";
import { bookingCode, normalizedName, phoneKey } from "@/lib/voice/identity";
import { formatInTimeZone } from "date-fns-tz";
import { shopCalendar } from "@/lib/voice/calendar";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { buildAssistant, validCallerId } from "@/lib/voice/assistant";
import { createJobFromIntake, type CompanyRow } from "@/lib/jobs";
import { findOpenSlots, formatLocal, isSlotFree } from "@/lib/scheduling";
import { getTradePack, getJobType, type Urgency } from "@/lib/trade-packs";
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
  const outer = msg.phoneNumber?.number;
  const inner = msg.call?.phoneNumber?.number;
  // Never choose between different shop lines in one event.
  if (outer != null && inner != null && outer !== inner) return null;
  const number = outer ?? inner;
  if (typeof number !== "string" || !number || number.trim() !== number) return null;
  const { data, error } = await supabaseAdmin().from("companies").select("*").eq("ai_phone_number", number).maybeSingle();
  if (error || data === undefined || (data !== null && !data.id)) throw Error("Shop lookup unavailable");
  if (data && (typeof data.id !== "string" || !data.id.trim() ||
      (data.ai_phone_number !== undefined && data.ai_phone_number !== number))) {
    throw Error("Shop routing mismatch");
  }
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

// Sparse reports can omit the caller. A withheld or conflicting identity must
// never replace a known number or authorize an automatic follow-up.
function reportCaller(msg: VapiMessage) {
  const values = [msg.call?.customer?.number, msg.customer?.number]
    .filter(value => value != null && value !== "");
  const numbers = values.map(value => phoneKey(value));
  return numbers[0] && numbers.every(number => number === numbers[0]) ? numbers[0] : "";
}

// A second, conflicting caller field must not authorize a callback or
// supply an identity for appointment management. Preserve strict caller ID format.
function voiceCaller(msg: VapiMessage): string | undefined {
  const raw = msg.call?.customer?.number ?? msg.customer?.number;
  if (typeof raw !== "string" || !/^\+[1-9]\d{7,14}$/.test(raw)) return undefined;
  return reportCaller(msg) === raw ? raw : undefined;
}

// Only set positive flags so delayed webhooks cannot undo an earlier observation.
async function observe(company: CompanyRow, msg: VapiMessage, phase: "start" | "attempt" | "finish") {
  const ref = msg.call?.id;
  if (typeof ref !== "string" || !ref.trim() || ref !== ref.trim()) return false;
  const caller = reportCaller(msg);
  try {
    const { error } = await supabaseAdmin().from("call_watch").upsert({
      company_id: company.id, call_ref: ref, ...(caller ? {caller} : {}),
      ...(phase === "attempt" ? {attempted:true} : {}),
      ...(phase === "finish" ? {finished:true} : {}),
    }, { onConflict: "company_id,call_ref" });
    if (!error) return true;
  } catch { /* Keep voice intake available if monitoring fails. */ }
  console.error("Call monitoring write failed", phase, company.id);
  return false;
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
  let company: CompanyRow | null;
  try {
    company = await companyForCall(msg);
  } catch {
    return NextResponse.json({ error: "routing unavailable" }, { status: 503 });
  }
  if (!company) {
    console.error("No company for called number");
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
      const [throttled] = await Promise.all([shouldThrottle(company), observe(company,msg,"start")]);
      return NextResponse.json({ assistant: buildAssistant(company, { throttled, callerNumber: voiceCaller(msg) }) });
    }

    case "tool-calls": {
      if (!Array.isArray(msg.toolCallList) || msg.toolCallList.some(tc =>
        !tc || typeof tc.id !== "string" || typeof tc.function?.name !== "string")) {
        return NextResponse.json({ error: "invalid tools" }, { status: 400 });
      }
      if (!company.is_demo && !isServiceActive(company.subscription_status)) {
        return NextResponse.json({ error: "line inactive" }, { status: 403 });
      }
      if (msg.toolCallList.some(tc => tc.function.name === "book_job")) await observe(company,msg,"attempt");
      const results = [];
      for (const tc of msg.toolCallList ?? []) {
        const args = parseArgs(tc.function.arguments);
        try {
          results.push({ toolCallId: tc.id, result: await runTool(company, tc.function.name, args, msg) });
        } catch (error) {
          const code = error && typeof error === "object" && "code" in error ? error.code : null;
          if (tc.function.name === "book_job" && code === "23P01") {
            results.push({ toolCallId: tc.id, result: "That time was just taken. Call check_availability again and offer the new times." });
            continue;
          }
          console.error("Vapi tool failed", { tool: tc.function.name, code });
          results.push({ toolCallId: tc.id, result: "Unable to confirm that request right now. No booking or change is confirmed. Please contact the shop for assistance." });
        }
      }
      return NextResponse.json({ results });
    }

    case "end-of-call-report": {
      if (typeof msg.call?.id !== "string" || !msg.call.id.trim() || msg.call.id !== msg.call.id.trim()) return NextResponse.json({error:"missing call id"},{status:400});
      const firstText = (...values: unknown[]) => values.find(
        (v): v is string => typeof v === "string" && v.trim().length > 0);
      const transcript = firstText(msg.artifact?.transcript, msg.transcript);
      const summary = firstText(msg.analysis?.summary, msg.summary);
      const recording = firstText(msg.artifact?.recordingUrl, msg.recordingUrl);
      const duration = typeof msg.durationSeconds === "number" &&
        Number.isFinite(msg.durationSeconds) && msg.durationSeconds >= 0
        ? msg.durationSeconds : null;
      const reason = typeof msg.endedReason === "string" ? msg.endedReason.trim() : "";
      const caller = reportCaller(msg);
      let persisted = false;
      try {
        const saved = await supabaseAdmin()
          .from("calls")
          .upsert(
            {
              company_id: company.id,
              vapi_call_id: msg.call?.id ?? null,
              // Sparse retries must not clear the fields used by call_review.
              ...(caller ? { from_number: caller } : {}),
              ...(summary ? { summary } : {}),
              ...(transcript ? { transcript } : {}),
              ...(recording ? { recording_url: recording } : {}),
              ...(reason ? { ended_reason: reason } : {}),
              ...(duration !== null ? { duration_seconds: Math.round(duration) } : {}),
            },
            { onConflict: "vapi_call_id" },
          );
        persisted = !!saved && !saved.error;
      } catch {
        // Retry the report without marking the watch finished or contacting the caller.
      }
      if (!persisted || !(await observe(company,msg,"finish"))) {
        console.error("Call report persistence incomplete", company.id);
        return NextResponse.json({error:"report unavailable"},{status:503});
      }
      // Missed-call text-back: the caller hung up before we got their details.
      const ownPhones = [company.owner_phone, company.oncall_phone].map(phoneKey);
      if (!company.is_demo && caller && !ownPhones.includes(caller) &&
          reason === "customer-ended-call" && duration !== null && Math.round(duration) < 90) {
        try {
          const { data: row, error: lookupError } = await supabaseAdmin()
            .from("calls")
            .select("company_id,vapi_call_id,from_number,job_id,duration_seconds,ended_reason")
            .eq("company_id", company.id)
            .eq("vapi_call_id", msg.call.id)
            .maybeSingle();
          if (!lookupError && row?.job_id === null && row.company_id === company.id &&
              row.vapi_call_id === msg.call.id && phoneKey(row.from_number) === caller &&
              row.ended_reason === reason && row.duration_seconds === Math.round(duration)) {
            await sendCustomerText(company, "missed_call", null, caller);
          } else if (lookupError || !row?.job_id) {
            console.error("Missed-call link unavailable", company.id);
          }
        } catch {
          // An optional follow-up must not trigger replay of an already saved report.
          console.error("Missed-call follow-up unavailable", company.id);
        }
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
      return await manageVisit(company, args, voiceCaller(msg),
        msg.call?.id, msg.artifact?.messages ?? msg.artifact?.messagesOpenAIFormatted);
    } catch {
      return "Unable to verify the result. Do not claim success. Ask the shop for assistance.";
    }
  }

  if (name === "check_availability") {
    const jobType = getJobType(pack, args.job_type);
    const now = new Date();
    const { days, monday, context } = shopCalendar(company.timezone, now);
    if ((args.day != null && (typeof args.day !== "string" || !args.day.trim())) ||
        (args.period != null && args.period !== "morning" && args.period !== "afternoon")) {
      return "Clarify the requested day or time period. No availability checked.";
    }
    const day = typeof args.day === "string" ? args.day.trim().toLowerCase() : "";
    const firstDay = !day || day === "today" ? 0 : day === "tomorrow" ? 1
      : day === "next_week" ? monday : days.findIndex(d => d.key === day);
    if (firstDay < 0) return `${context} Ask for a date within this calendar. No availability checked.`;
    const lastDay = day === "next_week" ? monday + 6 : day ? firstDay : 5;
    const requested = args.local_time;
    if (requested != null && (typeof requested !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(requested) ||
        !day || day === "next_week")) {
      return "Clarify the specific day and local time with the caller. No availability checked.";
    }
    if (requested && args.period && args.period !== (requested < "12:00" ? "morning" : "afternoon")) {
      return "Clarify AM or PM before checking availability. No time is booked.";
    }
    const slots = await findOpenSlots(company, jobType.duration_minutes, {
      now, firstDay, days: lastDay, period: args.period,
      ...(requested ? { onePerDay: false, max: 26 } : {}),
    });
    if (!slots.length) return "No openings in the requested window. Ask if another time would work. Do not promise a callback.";
    let prefix = "";
    let selected = slots;
    if (requested) {
      const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
      const target = minutes(requested);
      const ranked = slots.map(slot => ({
        slot, distance: Math.abs(minutes(formatInTimeZone(new Date(slot.start), company.timezone, "HH:mm")) - target),
      })).sort((a, b) => a.distance - b.distance);
      const exact = ranked[0].distance === 0;
      selected = ranked.slice(0, exact ? 1 : 2).map(r => r.slot);
      prefix = exact ? "Requested opening found. Ask for confirmation. "
        : "Requested time unavailable. Offer the nearest alternative first and wait for acceptance. ";
    }
    const offers = selected.map(s => {
      const date = formatInTimeZone(new Date(s.start), company.timezone, "yyyy-MM-dd");
      const relative = date === days[0].key ? "today, " : date === days[1].key ? "tomorrow, " : "";
      return `${relative}${s.label} = ${s.start}`;
    });
    return `${prefix}Open times (say the local label, keep the ISO for booking): ${offers.join("; ")}`;
  }

  if (name === "book_job") {
    const callback = typeof args.callback_number === "string" ? args.callback_number.trim() : "";
    const provided = callback === "caller_id"
      ? validCallerId(voiceCaller(msg))
      : callback;
    const digits = provided?.replace(/\D/g, "") ?? "";
    const customerPhone = provided && /^\+?[\d ().-]+$/.test(provided)
      && (provided.startsWith("+") ? validCallerId("+" + digits) : /^1?\d{10}$/.test(digits))
      ? provided : null;
    if (!customerPhone && args.urgency !== "emergency") {
      return "No job saved. Ask for the full callback number, confirm it and try again.";
    }
    const callerNumber = voiceCaller(msg) ?? null;
    const jobType = getJobType(pack, args.job_type);
    // Never turn an emergency intake into a scheduled visit, even with a model-supplied slot.
    if (args.urgency === "emergency" || !getPlan(company.plan).features.booking) args.slot_start = "";
    const callId = msg.call?.id;
    if (typeof callId !== "string" || !callId.trim() || callId !== callId.trim()) {
      return "Unable to verify the call. Do not confirm a booking. Contact the shop.";
    }
    // One intake per call, even if the model retries with a different tool ID.
    // The jobs primary key arbitrates concurrent inserts before notifications.
    const hash = createHash("sha256").update(JSON.stringify(["ringer.call", company.id, callId])).digest("hex");
    const id = [hash.slice(0, 8), hash.slice(8, 12), "8" + hash.slice(13, 16),
      "a" + hash.slice(17, 20), hash.slice(20, 32)].join("-");
    const replay = async () => {
      const { data, error } = await supabaseAdmin().from("jobs")
        .select("status, scheduled_start, scheduled_end, urgency, job_type, address, customer:customers(name, phone)")
        .eq("company_id", company.id).eq("source", "call").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const customer = data.customer as unknown as { name?: string; phone?: string } | null;
      const sameTime = data.scheduled_start
        ? Date.parse(data.scheduled_start) === Date.parse(args.slot_start)
        : !args.slot_start;
      // Only confirm a future, intact appointment. A stale replay must not
      // turn a completed interval or a partially cleared job into a booking.
      const intact = data.scheduled_start
        ? data.status === "scheduled" && Date.parse(data.scheduled_start) > Date.now() &&
          Date.parse(data.scheduled_end) > Date.parse(data.scheduled_start)
        : data.scheduled_end == null && ["new", "dispatched"].includes(data.status);
      if (!sameTime || !intact
          || data.urgency !== (args.urgency || "routine") || data.job_type !== jobType.id
          || (data.address ?? "") !== (args.address || "")
          || phoneKey(customer?.phone) !== phoneKey(customerPhone)
          || normalizedName(customer?.name) !== normalizedName(args.customer_name)) {
        return "A request already exists for this call. No change made. Do not confirm a new visit or dispatch. Contact the shop for changes.";
      }
      return { jobId: id, jobTypeLabel: jobType.label, start: data.scheduled_start as string | null };
    };
    if (args.slot_start) {
      const iso = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::00(?:\.0{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.exec(args.slot_start);
      const date = iso && new Date(iso[1] + "T00:00:00Z");
      if (!iso || !date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso[1]) {
        return "Invalid date or time. Use an exact time returned by check_availability.";
      }
    }
    let resultJob = await replay();
    if (!resultJob && args.slot_start) {
      const when = new Date(args.slot_start);
      const tz = company.timezone;
      const day = Number.isFinite(when.getTime()) && shopCalendar(tz).days.find(
        d => d.key === formatInTimeZone(when, tz, "yyyy-MM-dd"));
      const hours = day && company.business_hours[["sun","mon","tue","wed","thu","fri","sat"][day.index]];
      const finish = new Date(when.getTime() + jobType.duration_minutes * 60000);
      if (!day || !hours
          || when.getTime() < Date.now() + 3600000
          // Match the spoken slot search even if the assistant supplies an explicit offset.
          || [-1, 1].some(h => formatInTimeZone(new Date(+when + h * 3600000), tz, "yyyy-MM-dd HH:mm")
            === formatInTimeZone(when, tz, "yyyy-MM-dd HH:mm"))
          || formatInTimeZone(when, tz, "HH:mm") < hours[0]
          || formatInTimeZone(finish, tz, "yyyy-MM-dd HH:mm:ss.SSS") > day.key + " " + hours[1] + ":00.000") {
        return "Time outside booking hours or notice window. Call check_availability and offer an available time.";
      }
      if (!(await isSlotFree(company.id, args.slot_start, jobType.duration_minutes))) {
        resultJob = await replay();
        if (!resultJob) return "Time unavailable. Call check_availability again and offer the new times.";
      }
    }
    if (!resultJob) {
      try {
        resultJob = await createJobFromIntake(company, {
          source: "call",
          voiceJobId: id,
          customerName: args.customer_name || null,
          customerPhone,
          address: args.address || null,
          jobTypeId: args.job_type,
          urgency: (["emergency", "urgent", "routine"].includes(args.urgency) ? args.urgency : "routine") as Urgency,
          summary: args.summary || "Phone request",
          slotStart: args.slot_start || null,
          interimAdvice: args.interim_advice_given || null,
        });
      } catch (error) {
        if (!error || typeof error !== "object" || !("code" in error)
            || (error.code !== "23505" && error.code !== "23P01")) throw error;
        resultJob = await replay();
        if (!resultJob && error.code === "23P01")
          return "That time was just taken. Call check_availability again and offer the new times.";
        if (!resultJob) throw error;
      }
    }
    if (typeof resultJob === "string") return resultJob;
    const { jobId, jobTypeLabel, start } = resultJob;

    if (msg.call?.id) {
      // The job is already durable. A dropped link response must not undo
      // its spoken outcome or clear the caller on an identity-free replay.
      try {
        const linked = await supabaseAdmin().from("calls").upsert(
          { company_id: company.id, vapi_call_id: msg.call.id, job_id: jobId,
            ...(callerNumber ? { from_number: callerNumber } : {}) },
          { onConflict: "vapi_call_id" },
        );
        if (!linked || linked.error) throw Error("Call link unavailable");
      } catch {
        console.error("Saved job needs call reconciliation",company.id,jobId);
      }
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
      return `Booked. If the same day and date were already spoken and accepted, confirm just the local time and appointment type. Otherwise say: "Your ${appointment} is booked for ${label}."${reference}`;
    }
    const result = company.is_demo
      ? "Demo request recorded. No appointment or real dispatch. Do not promise a callback."
      : "Request recorded without an appointment. Do not claim anyone received a notification.";
    return `Tell the caller the outcome: ${result}`;
  }

  console.error("Unknown voice tool requested");
  return "Sorry, I couldn't do that. Take a message instead.";
}
