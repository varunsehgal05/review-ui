export function GET() {
  const baseUrl =
    process.env.AUTH_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "https://review-ui-tau.vercel.app");

  const body = `# SiteScope

> Dual-lens UX & AI readability website auditor. Opens live sites in headless Chromium across Desktop (1440×900) and Mobile (390×844), runs axe-core accessibility & Core Web Vitals checks, compares 4 AI crawl depths, and generates actionable fix briefs.

- Canonical URL: ${baseUrl}
- Public Showcase Gallery: ${baseUrl}/explore
- Side-by-Side Comparison: ${baseUrl}/compare
- Request & Manage Audits: ${baseUrl}/submit
- Sample Portfolio Report: ${baseUrl}/r/portfolio-review-varun-sehgal

## Core Capabilities
- 4-Depth AI Readability Check (Initial HTML, Scripts Disabled, Loaded DOM, Interactive Crawl)
- Web AI Readiness Score (/llms.txt, robots.txt AI-bot policies, sitemap.xml, Schema.org JSON-LD)
- Desktop & Mobile 4x-CPU-throttled Web Vitals + axe-core WCAG Diagnostics
- Versioned Re-Reviews (v1 -> v2 delta comparisons) & CI Audit API (/api/v1/audit)
`;

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
