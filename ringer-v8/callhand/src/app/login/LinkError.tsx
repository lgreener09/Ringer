"use client";
import { useEffect, useState } from "react";
import { linkMessage } from "@/lib/preview-login";

export default function LinkError() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (!fragment.has("error") && !fragment.has("error_code")) return;
    setMessage(linkMessage(fragment.get("error_code") || undefined));
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);
  return message ? <p role="alert" style={{color:"var(--emergency)"}}>{message}</p> : null;
}
