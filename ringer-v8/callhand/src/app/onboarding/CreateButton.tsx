"use client";

import { useFormStatus } from "react-dom";

export default function CreateButton() {
  const { pending } = useFormStatus();
  return <button className="btn" type="submit" disabled={pending} aria-busy={pending}>
    {pending ? "Creating your shop…" : "Create my shop"}
  </button>;
}
