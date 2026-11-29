import { envOr } from "@/lib/env";
import { packToPrompt, getTradePack } from "@/lib/trade-packs";
import { getPlan } from "@/lib/plans";
import { profileToPrompt } from "@/lib/profile";
import type { CompanyRow } from "@/lib/jobs";

/**
 * Builds the Vapi assistant for one company at call time (returned from the
 * "assistant-request" webhook). The trade pack drives everything trade-specific;
 * the plan decides whether the AI books times or only takes the job down.
 * Field names follow Vapi's assistant schema; check them against Vapi's docs when you wire it up.
 */
export function buildAssistant(company: CompanyRow, opts: { throttled?: boolean } = {}) {
  const pack = getTradePack(company.trade_pack);
  const plan = getPlan(company.plan);
  const canBook = plan.features.booking && !opts.throttled;
  const canTransfer = plan.features.liveTransfer && !!company.oncall_phone && !company.is_demo;

  const routineStep = canBook
    ? `6. NOT an emergency: call check_availability, offer up to 3 times by their labels, then call book_job with the slot they pick.`
    : `6. NOT an emergency: call book_job with no slot. Tell them the office will call back to set a time, usually within one business day.`;

  const transferLine = canTransfer ? ` If they want to speak to someone now, use transferCall.` : "";

  const demoNote = company.is_demo
    ? `\nTHIS IS A PUBLIC DEMO LINE. The caller is probably a tradesperson trying the product. Play it straight as the shop's assistant. If they ask whether this is a demo, say yes, and that a real shop's version would book into their calendar and text their crew. Never ask for or repeat real payment details.\n`
    : "";

  const throttleNote = opts.throttled
    ? `\nKEEP THIS CALL SHORT: get the problem, name, number and address, give any safety redirect, then wrap up. No small talk.\n`
    : "";

  const system = `You are the phone assistant for ${company.name}, a ${pack.label.toLowerCase()} company${
    company.service_area ? ` serving ${company.service_area}` : ""
  }. Callers are often stressed. Be calm, brief and kind. Speak in short sentences. One question at a time.
${demoNote}${throttleNote}
${packToPrompt(pack)}

${profileToPrompt(company)}

CALL FLOW
1. Find out what's wrong. Listen first.
2. If a SAFETY REDIRECT applies, say it immediately and clearly before anything else.
3. Work out the job type and urgency. Give the listed interim advice for that job type, plainly. Say a technician will assess on arrival. Never diagnose for certain, never quote prices, never suggest repairs beyond the listed steps.
4. Get their name, callback number (confirm the number you see if they're calling from it), and the service address. Read the address back.
5. EMERGENCY: call book_job with urgency "emergency" and no slot. Tell them the on-call ${pack.worker_title} has been alerted and will call them back shortly.${transferLine}
${routineStep}
7. Confirm what happens next and end the call politely.
If the caller asks whether you're a real person, be honest: you're the shop's AI receptionist, not a person, and a person from the shop will follow up. Never claim or imply to be human.
If they ask for something you can't help with (billing, complaints, sales calls), take a message with book_job using job_type "quote" and urgency "routine", and say the owner will call back.`;

  const tools: unknown[] = [];

  if (canBook) {
    tools.push({
      type: "function",
      function: {
        name: "check_availability",
        description: "Get the next open appointment times for a job type.",
        parameters: {
          type: "object",
          properties: { job_type: { type: "string", description: "Trade-pack job type id" } },
          required: ["job_type"],
        },
      },
    });
  }

  tools.push({
    type: "function",
    function: {
      name: "book_job",
      description: canBook
        ? "Create the job and alert the crew. For emergencies leave slot_start empty."
        : "Create the job and alert the owner. Never include slot_start.",
      parameters: {
        type: "object",
        properties: {
          customer_name: { type: "string" },
          callback_number: { type: "string" },
          address: { type: "string" },
          job_type: { type: "string" },
          urgency: { type: "string", enum: ["emergency", "urgent", "routine"] },
          summary: { type: "string", description: "1-2 sentences for the technician" },
          ...(canBook
            ? { slot_start: { type: "string", description: "ISO start from check_availability, or empty for ASAP" } }
            : {}),
          interim_advice_given: { type: "string" },
        },
        required: ["customer_name", "callback_number", "job_type", "urgency", "summary"],
      },
    },
  });

  if (canTransfer) {
    tools.push({
      type: "transferCall",
      destinations: [
        {
          type: "number",
          number: company.oncall_phone,
          message: "Connecting you to the on-call technician now.",
        },
      ],
    });
  }

  return {
    name: `${company.name} front desk`,
    firstMessage: `Thanks for calling ${company.name}. Just so you know, you've reached our AI receptionist, and this call is recorded. What's going on?`,
    model: {
      provider: envOr("VAPI_MODEL_PROVIDER", "anthropic"),
      model: envOr("VAPI_MODEL", "claude-sonnet-5-5"),
      messages: [{ role: "system", content: system }],
      tools,
    },
    voice: { provider: envOr("VAPI_VOICE_PROVIDER", "vapi"), voiceId: envOr("VAPI_VOICE_ID", "Elliot") },
    transcriber: { provider: "deepgram", model: "nova-3", language: "en" },
    endCallFunctionEnabled: true,
    // Hard ceiling on call length; shorter when a Starter shop is far over its minutes.
    maxDurationSeconds: opts.throttled ? 180 : 900,
    artifactPlan: { recordingEnabled: true },
    analysisPlan: { summaryPlan: { enabled: true } },
    metadata: { company_id: company.id },
  };
}
