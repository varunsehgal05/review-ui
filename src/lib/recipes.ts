import type { AuditRecipeRecord } from "@/types/review";

export const BUILTIN_AUDIT_RECIPES: AuditRecipeRecord[] = [
  {
    id: "recipe-portfolio-launch",
    ownerEmail: "system",
    name: "Portfolio Launch Check",
    description:
      "Inspects interactive projects, downloadable résumé PDF cross-check, A–Z buttons, and mobile touch targets.",
    siteCategory: "portfolio",
    reviewLevel: "intermediate",
    auditDepth: "full",
    auditMode: "interactive",
    focusQuestion:
      "Check whether featured projects open smoothly, mobile tap targets exceed 44px, and my résumé skills align with portfolio evidence.",
    targetRole: "Hiring Manager & Product Design / Engineering Lead",
    customScenarios: [
      {
        name: "Portfolio Case Study & Contact Flow",
        steps: [
          { action: "click", target: "Projects" },
          { action: "verify_text", target: "Case" },
        ],
      },
    ],
    tags: ["portfolio", "resume", "mobile", "a-to-z"],
    isPublic: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "recipe-ecommerce-checkout",
    ownerEmail: "system",
    name: "Ecommerce Checkout Check",
    description:
      "Tests product discovery, cart interaction, checkout readiness, image stability (CLS), and primary CTA contrast.",
    siteCategory: "webapp",
    reviewLevel: "flagship",
    auditDepth: "full",
    auditMode: "interactive",
    focusQuestion:
      "Verify product browsing, Add-to-Cart feedback, checkout navigation, layout shifts, and mobile thumb-reach buttons.",
    targetRole: "Online Shopper",
    customScenarios: [
      {
        name: "Shop -> Cart Smoke Journey",
        steps: [
          { action: "click", target: "Shop" },
          { action: "verify_text", target: "Cart" },
        ],
      },
    ],
    tags: ["ecommerce", "checkout", "conversion", "cls"],
    isPublic: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "recipe-saas-launch",
    ownerEmail: "system",
    name: "SaaS Launch Check",
    description:
      "Audits signup flow, pricing clarity, AI agent readiness (/llms.txt + JSON-LD), and security response headers.",
    siteCategory: "saas",
    reviewLevel: "senior",
    auditDepth: "full",
    auditMode: "interactive",
    focusQuestion:
      "Verify pricing tier scannability, primary Start Free CTA, CSP/HSTS headers, and AI crawler discoverability.",
    targetRole: "B2B SaaS Evaluator / CTO",
    customScenarios: [
      {
        name: "Pricing & Signup Navigation",
        steps: [
          { action: "click", target: "Pricing" },
          { action: "verify_text", target: "Free" },
        ],
      },
    ],
    tags: ["saas", "pricing", "security", "ai-access"],
    isPublic: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "recipe-website-redesign",
    ownerEmail: "system",
    name: "Website Redesign Check",
    description:
      "Runs under throttled Slow 4G conditions to catch visual regressions, heavy hero images, DOM shifts, and broken links.",
    siteCategory: "landing",
    reviewLevel: "senior",
    auditDepth: "full",
    auditMode: "interactive",
    simulationOptions: { slow4g: true },
    focusQuestion:
      "Compare redesigned sections, hero LCP loading on Slow 4G, broken outbound anchors, and keyboard focus outlines.",
    targetRole: "Design Systems & Frontend Release Team",
    tags: ["redesign", "slow-4g", "lcp", "regression"],
    isPublic: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "recipe-seo-health",
    ownerEmail: "system",
    name: "SEO Health Check",
    description:
      "Focused read-only crawl of title length, meta descriptions, canonicals, robots.txt, sitemap, JSON-LD, and internal links.",
    siteCategory: "landing",
    reviewLevel: "intermediate",
    auditDepth: "standard",
    auditMode: "readonly",
    focusQuestion:
      "Check raw HTML search discoverability, canonical tags, OpenGraph metadata, and broken internal or external links.",
    targetRole: "Technical SEO & Search Crawlers",
    tags: ["seo", "metadata", "links", "readonly"],
    isPublic: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "recipe-landing-review",
    ownerEmail: "system",
    name: "Landing Page Review",
    description:
      "Fast check for above-the-fold headline clarity, primary CTA visibility, dark/responsive layout, and contrast.",
    siteCategory: "landing",
    reviewLevel: "intermediate",
    auditDepth: "standard",
    auditMode: "interactive",
    focusQuestion:
      "Can a first-time visitor understand our value proposition and primary CTA within 5 seconds on both desktop and mobile?",
    targetRole: "First-Time Visitor",
    tags: ["landing", "hero", "cta", "quick"],
    isPublic: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];
