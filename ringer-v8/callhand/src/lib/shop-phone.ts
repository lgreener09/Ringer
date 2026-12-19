// Crew, owner and on-call numbers share one North American format.
export function shopPhone(input: string): string {
  const raw = input.trim();
  if (!/^\+?[0-9 ().-]+$/.test(raw)) return "";
  const digits = raw.replace(/[ ().-]/g, "").replace(/^\+?1(?=\d{10}$)/, "");
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? "+1" + digits : "";
}
