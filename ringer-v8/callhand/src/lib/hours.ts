import { formatInTimeZone } from "date-fns-tz";

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** True if the moment falls outside the shop's business hours, in the shop's timezone. */
export function isAfterHours(iso: string, tz: string, hours: Record<string, [string, string] | null>): boolean {
  const d = new Date(iso);
  const dow = Number(formatInTimeZone(d, tz, "i")) % 7; // ISO day 1=Mon..7=Sun -> 0=Sun
  const today = hours?.[DAY_KEYS[dow]];
  if (!today) return true;
  const hm = formatInTimeZone(d, tz, "HH:mm");
  return hm < today[0] || hm >= today[1];
}
