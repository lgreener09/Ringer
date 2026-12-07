"use server";

import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendSms } from "@/lib/notify";
import { sendFounderEmail } from "@/lib/founder-email";

const PilotRequest = z.object({
  name: z.string().trim().min(2, "Please enter your name").max(100),
  shop_name: z.string().trim().min(2, "Please enter your business name").max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[+()\d\s.-]{10,20}$/, "Please enter a valid phone number"),
  email: z.string().trim().email("Please enter a valid email").max(200),
  city: z.string().trim().max(80).optional().default(""),
  trucks: z.string().trim().max(20).optional().default(""),
  missed_calls_now: z.string().trim().max(80).optional().default(""),
  consent: z.literal("on", { message: "Please tick the box so we can contact you" }),
});

export interface PilotState {
  ok: boolean;
  error?: string;
}

/**
 * Website pilot form. Stores the lead, emails you (FOUNDER_EMAIL) and,
 * once Twilio is set up, texts you (FOUNDER_PHONE).
 */
export async function requestPilot(_prev: PilotState, formData: FormData): Promise<PilotState> {
  // Honeypot: real people never see or fill this field; bots usually do.
  if (String(formData.get("company_website") ?? "")) return { ok: true };

  const parsed = PilotRequest.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form" };
  const d = parsed.data;

  const { error } = await supabaseAdmin().from("pilot_requests").insert({
    name: d.name,
    shop_name: d.shop_name,
    phone: d.phone,
    email: d.email.toLowerCase(),
    city: d.city || null,
    trucks: d.trucks || null,
    missed_calls_now: d.missed_calls_now || null,
    consent_to_contact: true,
  });
  if (error) {
    console.error("pilot insert failed", error);
    return { ok: false, error: "Something went wrong. Please call or email us instead." };
  }

  const summary = `New pilot request: ${d.shop_name} (${d.city || "city n/a"}, ${d.trucks || "?"} trucks). ${d.name} ${d.phone}. Missed calls now: ${d.missed_calls_now || "n/a"}`;

  const founderEmail = process.env.FOUNDER_EMAIL;
  if (founderEmail) {
    await sendFounderEmail(
      founderEmail,
      `New pilot request: ${d.shop_name}`,
      [
        `Name: ${d.name}`,
        `Business: ${d.shop_name}`,
        `Phone: ${d.phone}`,
        `Email: ${d.email}`,
        `City: ${d.city || "n/a"}`,
        `Trucks: ${d.trucks || "n/a"}`,
        `Missed calls now: ${d.missed_calls_now || "n/a"}`,
        "",
        "Reply to this email to write back to them directly.",
      ].join("\n"),
      d.email,
    );
  }

  const founderPhone = process.env.FOUNDER_PHONE;
  if (founderPhone) await sendSms(founderPhone, summary);

  return { ok: true };
}
