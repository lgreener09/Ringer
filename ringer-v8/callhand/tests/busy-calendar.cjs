const test = require("node:test");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const fs = require("node:fs");

function source(path) {
  return stripTypeScriptTypes(fs.readFileSync("src/lib/" + path + ".ts", "utf8"))
    .replace(/^import .*$/gm, "").replace(/export /g, "");
}

function search(rows, options = {}) {
  const query = {
    from(){return this}, select(){return this}, eq(){return this}, in(){return this},
    gte(){return this}, lte(){return { data: rows, count: rows.length, error: null }},
  };
  const find = Function("supabaseAdmin", "addMinutes", "fromZonedTime", "formatInTimeZone",
    source("voice/calendar") + "\n" + source("scheduling") + "\nreturn findOpenSlots")(
      () => query, require("date-fns").addMinutes, require("date-fns-tz").fromZonedTime,
      require("date-fns-tz").formatInTimeZone);
  return find({ id:"fixture", timezone:"America/Toronto", business_hours:{sun:["01:00","04:00"]} },
    60, { now:new Date("2028-11-05T04:00:00Z"), days:0, onePerDay:false, ...options });
}

const busy = { id:"visit", scheduled_start:"2028-11-05T02:00:00.000000-05:00", scheduled_end:"2028-11-05T08:00:00Z" };

test("Toronto fall-back search preserves an occupied EST slot and permits the adjacent one", async () => {
  assert.deepEqual((await search([busy])).map(s=>s.start), ["2028-11-05T08:00:00.000Z"]);
});

test("ambiguous or normalized database timestamps cannot silently expose busy slots", async () => {
  for (const scheduled_start of ["2028-11-05T01:30:00", "2028-02-30T10:00:00Z",
    "2028-11-04T24:00:00Z", "2028-11-05", 1]) {
    await assert.rejects(search([{...busy, scheduled_start}]), /Invalid busy interval/);
  }
  await assert.rejects(search([{...busy, scheduled_end:"2028-11-05T08:00:00"}]), /Invalid busy interval/);
});

test("a repeated job ID cannot hide another interval during a move", async () => {
  const second = {...busy, scheduled_start:busy.scheduled_end, scheduled_end:"2028-11-05T09:00:00Z"};
  await assert.rejects(search([busy,second], {excludeJobId:busy.id}), /Duplicate booking calendar row/);
});
