// Calendar arithmetic on local date keys avoids skipping or repeating a day at DST.
export function shopCalendar(timeZone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find(p => p.type === type)?.value);
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
  const days = Array.from({ length: 15 }, (_, i) => {
    const date = new Date(Date.UTC(part("year"), part("month") - 1, part("day") + i));
    return { key: date.toISOString().slice(0, 10), weekday: weekday.format(date), index: date.getUTCDay() };
  });
  const monday = 7 - ((days[0].index + 6) % 7);
  const clock = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(now);
  return {
    days, monday,
    context: `Shop time (${timeZone}): ${clock}. Today is ${days[0].weekday} ${days[0].key}. Tomorrow is ${days[1].weekday} ${days[1].key}. Next week starts ${days[monday].key}. Calendar: ${days.slice(2).map(d => d.weekday + " " + d.key).join(", ")}.`,
  };
}
