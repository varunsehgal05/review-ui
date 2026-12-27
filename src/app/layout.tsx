import type { Metadata, Viewport } from "next";
import { FeedbackWidget } from "@/components/FeedbackWidget";
import { SiteGlobalToolbar } from "@/components/SiteGlobalToolbar";
import { SitePreferencesProvider } from "@/components/SitePreferencesProvider";
import "./globals.css";

const APP_URL =
  process.env.AUTH_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "https://review-ui-tau.vercel.app");

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#141b33",
};

export const metadata: Metadata = {
  title: "SiteScope — Your site, through two lenses.",
  description:
    "Review how people navigate your product or portfolio and what AI readers extract from the page.",
  metadataBase: new URL(APP_URL),
  openGraph: {
    title: "SiteScope — Your site, through two lenses.",
    description:
      "Dual-lens human UX, Core Web Vitals, accessibility, and Web AI readiness auditor.",
    url: APP_URL,
    siteName: "SiteScope",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "SiteScope — Your site, through two lenses.",
    description:
      "Open any live URL in headless Chromium for human UX & Web AI readiness audits.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "SiteScope",
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Web",
    url: APP_URL,
    description:
      "Dual-lens website audit platform combining Playwright browser UX checks, axe-core accessibility, Web Vitals, and 4-depth AI readability analysis.",
  };

  return (
    <html lang="en" className="h-full">
      <body className="min-h-full flex flex-col bg-[#faf9f4] text-[#141b33]">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <SitePreferencesProvider>
          <SiteGlobalToolbar />
          {children}
          <FeedbackWidget />
        </SitePreferencesProvider>
      </body>
    </html>
  );
}
