import { createHmac } from "node:crypto";

export function normalizedName(value: unknown): string {
  return typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ") : "";
}

export function phoneKey(value: unknown): string {
  if (typeof value !== "string" || !/^\+?[\d ().-]+$/.test(value)) return "";
  const digits = value.replace(/\D/g, "");
  if (!value.startsWith("+") && /^1?\d{10}$/.test(digits)) return "+1" + digits.slice(-10);
  return /^\+[1-9]\d{7,14}$/.test(value.replace(/[ ().-]/g, "")) ? "+" + digits : "";
}

// Include legacy North American formats without using an unscoped customer search.
export function phoneVariants(phone: string): string[] {
  const key = phoneKey(phone);
  if (!/^\+1\d{10}$/.test(key)) return key ? [key] : [];
  const d = key.slice(2), a = d.slice(0,3), b = d.slice(3,6), c = d.slice(6);
  return [key, "1"+d, d, `(${a}) ${b}-${c}`, `${a}-${b}-${c}`, `${a} ${b} ${c}`, `${a}.${b}.${c}`];
}

// Server only. No database IDs or signing keys are sent to the model.
export function digitsFor(scope: string, fields: string[], length: number) {
  const secret = process.env.VAPI_SERVER_SECRET;
  if (!secret) throw new Error("Voice authentication unavailable");
  const hash = createHmac("sha256", secret).update(JSON.stringify(["ringer.voice.v1", scope, ...fields])).digest();
  return String(hash.readUIntBE(0, 6) % 10 ** length).padStart(length, "0");
}

export function bookingCode(companyId: string, jobId: string, phone: string) {
  return digitsFor("booking", [companyId, jobId, phoneKey(phone)], 8);
}
