import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SiteScope — Your site, through two lenses.",
  description:
    "Review how people navigate your product or portfolio and what AI readers extract from the page.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full flex flex-col bg-[#faf9f4] text-[#141b33]">
        {children}
      </body>
    </html>
  );
}
