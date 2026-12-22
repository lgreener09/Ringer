const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");
const { addDays, addMinutes } = require("date-fns");
const { fromZonedTime, formatInTimeZone } = require("date-fns-tz");

function source(file) {
  return stripTypeScriptTypes(fs.readFileSync("src/lib/" + file + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
}
const shopCalendar = Function(source("voice/calendar") + "\nreturn shopCalendar")();
const schedule = source("scheduling");
function search(date, hours, data = [], options = {}) {
  const query = {
    from(table) { assert.equal(table, "jobs"); return this; },
    select(fields, opts) { assert.equal(opts.count, "exact"); return this; },
    eq(key, value) { assert.equal(key, "company_id"); assert.equal(value, "shop"); return this; },
    in() { return this; }, gte() { return this; }, lte(key, until) {
      assert.equal(key, "scheduled_start");
      const rows = data?.filter(row => Date.parse(row.scheduled_start) <= Date.parse(until)) ?? null;
      return { data: rows, count: rows?.length ?? null, error: null };
    }
  };
  const scope = { shopCalendar, addDays, addMinutes, fromZonedTime, formatInTimeZone, supabaseAdmin: () => query };
  const find = Function(...Object.keys(scope), schedule + "\nreturn findOpenSlots")(...Object.values(scope));
  const timezone = "America/Toronto";
  return find({ id: "shop", timezone, business_hours: { sun: hours } }, 30, {
    now: fromZonedTime(date + "T00:00:00", timezone), days: 0, max: 20,
    stepMinutes: 30, onePerDay: false, ...options
  });
}
const times = slots => slots.map(s => formatInTimeZone(new Date(s.start), "America/Toronto", "HH:mm"));

test("Toronto fall change skips both occurrences of ambiguous spoken times", async () => {
  const slots = await search("2026-11-01", ["01:00", "03:00"]);
  assert.deepEqual(times(slots), ["02:00", "02:30"]);
  assert.equal(slots[0].start, "2026-11-01T07:00:00.000Z");
  assert.deepEqual(times(await search("2026-11-08", ["01:00", "03:00"])), ["01:00","01:30","02:00","02:30"]);
});

test("Toronto spring gap cannot move a 02:30 opening before business hours", async () => {
  const slots = await search("2026-03-08", ["02:30", "04:00"]);
  assert.deepEqual(times(slots), ["03:00", "03:30"]);
  assert.equal(slots[0].start, "2026-03-08T07:00:00.000Z");
});

test("an occupied slot stays blocked across offset formats while adjacent visits fit", async () => {
  const busy = [{ id: "one", scheduled_start: "2026-11-01T02:30:00-05:00", scheduled_end: "2026-11-01T08:00:00Z" }];
  assert.deepEqual(times(await search("2026-11-01", ["01:00","03:30"], busy)), ["02:00","03:00"]);
  assert.deepEqual(times(await search("2026-11-01", ["01:00","03:30"], busy, {excludeJobId:"one"})), ["02:00","03:00"]);
});

test("missing and invalid booking calendars cannot advertise a free slot", async () => {
  const run = rows => search("2026-11-08", ["09:00","12:00"], rows);
  await assert.rejects(run(null), /Missing booking calendar/);
  for (const end of [null, "bad", "2026-11-08T14:00:00Z", "2026-11-08T13:00:00Z"]) {
    await assert.rejects(run([{ id:"one", scheduled_start:"2026-11-08T14:00:00Z", scheduled_end:end }]), /Invalid busy interval/);
  }
});

test("a midnight search covers late bookings on Toronto's 25-hour Sunday", async () => {
  const busy = [{id:"late",scheduled_start:"2026-11-02T04:15:00Z",scheduled_end:"2026-11-02T04:45:00Z"}];
  const hours=["22:30","23:59"];
  assert.deepEqual(times(await search("2026-11-01",hours)),["22:30","23:00"]);
  assert.deepEqual(times(await search("2026-11-01",hours,busy)),["22:30"]);
});
