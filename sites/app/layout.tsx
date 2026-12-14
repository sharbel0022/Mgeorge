import type { Metadata } from "next";
import "./globals.css";
import "@/styles/bank-connection.css";
import "@/styles/bankgiro-source.css";
import "@/styles/saas-onboarding.css";

import "@/styles/company-workspace.css";
import "@/styles/workspace-design.css";
import "@/styles/premium.css";
import CompanyWorkspace from '@/components/company-workspace';

export const metadata: Metadata = {
  title: "MG Fakturakoll – betalningar & fakturor",
  description: "Privat fakturaöversikt för M.George Vitvaror AB. Följ kundbetalningar, fakturor att betala och bankavstämning.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="sv" suppressHydrationWarning>
      <head><script src="/mg-ui.js"></script></head>
      <body className="antialiased">
        <button type="button" className="mg-fallback mg-appearance" aria-haspopup="dialog" aria-label="Utseende" title="Tema och rörelse" />
        <CompanyWorkspace>{children}</CompanyWorkspace>
      </body>
    </html>
  );
}
