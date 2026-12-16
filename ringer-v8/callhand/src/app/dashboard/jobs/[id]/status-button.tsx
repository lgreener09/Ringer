"use client";

import { useFormStatus } from "react-dom";

export function StatusButton({ label, tone }: { label: string; tone: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className={`btn ${tone}`} disabled={pending}>{pending ? "Saving…" : label}</button>;
}
