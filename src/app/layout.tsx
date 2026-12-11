import type { Metadata } from "next";
import "./globals.css";
import { Tracker } from "@/components/Tracker";

export const metadata: Metadata = {
  title: "Signal — AI news without the noise",
  description: "Real-time AI news from X, AI labs, journalists and the developer community: deduplicated into one story per event, summarized, and linked to every original source.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Tracker />
        {children}
      </body>
    </html>
  );
}
