/** Read a required env var, failing loudly at call time (not import time) so builds still work. */
export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable: ${name}`);
  return v;
}

export function envOr(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "Ringer";
