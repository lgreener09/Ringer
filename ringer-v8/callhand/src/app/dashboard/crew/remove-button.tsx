"use client";

import { useFormStatus } from "react-dom";

export function RemoveButton({ name, phone }: { name: string; phone: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className="btn danger sm"
      disabled={pending}
      aria-label={`Remove ${name} (${phone}) from crew`}
      onClick={(e) => {
        if (!window.confirm(`Remove ${name} (${phone}) from the crew? This permanently deletes this entry. Past jobs stay on file but lose this assignment. To keep the assignment, pause texts instead.`)) e.preventDefault();
      }}
    >
      {pending ? "Removing…" : "Remove"}
    </button>
  );
}
