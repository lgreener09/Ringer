// Public project reference and branch alias. Never put API keys in this file.
const testOrigin = "https://ringer-git-test-receptionist-turn-taking-ringer-7b65b322.vercel.app";
const testDatabase = "https://hciqazmsvjjtupcshmvf.supabase.co";

export function previewState(host: string | null) {
  const preview = host === new URL(testOrigin).host ||
    (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "test/receptionist-turn-taking");
  if (!preview) return "normal";
  if ((process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/+$/, "") !== testDatabase)
    return "database";
  if (process.env.DASHBOARD_PREVIEW === "1") return "samples";
  if ((process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "") !== testOrigin)
    return "site";
  if (host !== new URL(testOrigin).host) return "alias";
  return "test";
}

export const testLogin = testOrigin + "/login";

export function linkMessage(code?: string) {
  switch (code) {
    case "otp_expired":
    case "flow_state_expired":
    case "flow_state_not_found":
      return "This link expired or was already used. Open the newest unused email or request a fresh link.";
    case "bad_code_verifier":
    case "pkce_code_verifier_not_found":
    case "missing_verifier":
      return "Open the latest link in the same browser and profile where you requested it. If needed, request a new link here.";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "The email limit was reached. No new email was sent. Wait before requesting another link.";
    default:
      return "Sign-in did not finish. Open the newest unused email in this browser or request a new link.";
  }
}
