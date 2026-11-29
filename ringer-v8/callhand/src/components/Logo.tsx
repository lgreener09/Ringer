/**
 * Ringer logo: a solid dot (the caller) inside an open ring (the call, answered on the
 * first ring), with a small spark where the ring starts.
 * `tone` sets colours for light backgrounds ("dark" mark) or dark ones ("light").
 */
export function LogoMark({ size = 32, tone = "dark" }: { size?: number; tone?: "dark" | "light" }) {
  const bg = tone === "dark" ? "#0f2550" : "#ffffff";
  const fg = tone === "dark" ? "#ffffff" : "#0f2550";
  const spark = "#5b8def";
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill={bg} />
      <circle cx="16" cy="16" r="4.2" fill={fg} />
      <path d="M22.4 9.6 A9 9 0 1 0 25 16" fill="none" stroke={fg} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="24.6" cy="11.6" r="2" fill={spark} />
    </svg>
  );
}

export function Logo({ tone = "dark", size = 32, name = "Ringer" }: { tone?: "dark" | "light"; size?: number; name?: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: Math.round(size * 0.32) }}>
      <LogoMark size={size} tone={tone} />
      <span
        style={{
          fontFamily: '"Inter Tight", Inter, system-ui, sans-serif',
          fontWeight: 700,
          fontSize: size * 0.72,
          letterSpacing: "-0.03em",
          lineHeight: 1,
          color: tone === "dark" ? "#0e1a2e" : "#ffffff",
        }}
      >
        {name}
      </span>
    </span>
  );
}
