// Manual, offline check of repository files. Never reads secrets or contacts providers.
const fs = require("node:fs");
const path = require("node:path");
function inspect(read) {
  const holds = [];
  function file(name) {
    try {
      const value = read(name);
      if (typeof value === "string" && value.trim()) return value;
    } catch {}
    holds.push("Missing or unreadable " + name);
    return "";
  }
  for (const page of ["terms", "privacy"]) {
    const source = file("src/app/" + page + "/page.tsx");
    if (/\bdraft\b/i.test(source)) holds.push(page + " page carries a draft marker");
  }
  const version = file("src/lib/terms.ts").match(/export\s+const\s+TERMS_VERSION\s*=\s*["']([^"']+)["']/)?.[1];
  if (!version?.trim() || /draft/i.test(version)) holds.push("Terms version missing or draft");
  try {
    const { crons } = JSON.parse(file("vercel.json"));
    const entries = crons.filter(c => c.path === "/api/cron/notification-retries");
    if (entries.length !== 1 || entries[0].schedule !== "* * * * *")
      holds.push("Expected exactly one notification retry schedule every minute");
  } catch {
    holds.push("Invalid cron configuration");
  }
  return holds;
}
module.exports = { inspect };
if (require.main === module) {
  const holds = inspect(name => fs.readFileSync(path.join(__dirname, "..", name), "utf8"));
  for (const message of holds) console.log("HOLD", message);
  console.log("Offline checks only. Manual release review required. See ops/release-readiness.md");
  process.exitCode = holds.length ? 1 : 0;
}
