import type { Metadata } from "next";
import "./globals.css";

const APP = process.env.NEXT_PUBLIC_APP_NAME || "Ringer";

export const metadata: Metadata = {
  title: `${APP}: calls and emails answered for plumbers`,
  description:
    "Answer missed calls, review urgent requests and book open appointments on eligible plans. Built in Ontario for GTA trades.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@600;700&family=Inter:wght@400;500;600;700&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
