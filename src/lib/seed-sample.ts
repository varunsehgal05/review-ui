import type { ReportData } from "@/types/review";

export const SAMPLE_REPORT_SLUG = "portfolio-review-varun-sehgal";

export const SAMPLE_REPORT: ReportData = {
  id: "001",
  slug: SAMPLE_REPORT_SLUG,
  isPublicSample: true,
  ownerEmail: "sample@sitescope.local",
  targetUrl: "https://varunsehgal.runs-on.dev/",
  siteTitle: "Varun Sehgal",
  siteNameFirst: "Varun",
  siteNameLast: "Sehgal",
  siteHost: "varunsehgal.runs-on.dev",
  siteCategory: "portfolio",
  targetRole: "Product Designer",
  focusQuestion: "Is my contribution clear in the first case study?",
  version: 1,
  createdAt: "2026-12-20T12:00:00.000Z",
  hero: {
    eyebrow: "PORTFOLIO REVIEW / 001",
    lead: "What if the dashboard came first?",
    intro:
      "The drawer that preserves filters stood out to me. I’d give that choice a place on your desktop.",
    reviewerNote:
      "Strong product craft once inside the case study; the primary opportunity is surfacing your flagship work earlier on first arrival.",
    glance: [
      {
        focus: "First visit",
        human: "Animated intro runs past 10s before revealing work.",
        ai: "Initial HTML exposes title only; project cards require JS.",
      },
      {
        focus: "Finding work",
        human: "Desktop folder icons hide titles until hovered or clicked.",
        ai: "Folder links rely on script handlers rather than <a href> URLs.",
      },
      {
        focus: "Case study",
        human: "Filter-preserving drawer decision shows real depth.",
        ai: "Full metrics & problem statement appear after interactive clicks.",
      },
    ],
    heroImage: "/api/images/sample/desktop10",
    fullPageImage: "/api/images/sample/desktopproject",
    pins: [
      { number: 1, x: 43, y: 65, label: "Note 1 — Project discovery", noteIndex: 0 },
      { number: 2, x: 88, y: 20, label: "Note 2 — Visual hierarchy", noteIndex: 1 },
      { number: 3, x: 23, y: 47, label: "Note 3 — Keyboard access", noteIndex: 2 },
    ],
  },
  arrival: {
    eyebrow: "01 / HUMAN REVIEW · MOTION & CONTROL",
    heading: "The first 30 seconds",
    summary:
      "The desktop build was still running at 10 seconds, even with reduced motion enabled. Consider making it optional so visitors can choose when to watch.",
    devices: {
      desktop: {
        meta: "1440 × 900 / Sampled frames, one visit",
        defaultIndex: 2,
        steps: [
          {
            label: "1s",
            time: "00:01",
            title: "Boot screen initializes",
            caption:
              "First paint shows the OS-inspired dark loader without visible portfolio context or role summary.",
            image: "/api/images/sample/desktop1",
          },
          {
            label: "3s",
            time: "00:03",
            title: "Intro sequence continues",
            caption:
              "Visitors looking for work at 3 seconds still see ambient intro progress instead of a project preview.",
            image: "/api/images/sample/desktop3",
          },
          {
            label: "10s",
            time: "00:10",
            title: "Still animating at 10 seconds",
            caption:
              "The desktop sequence continues even with prefers-reduced-motion enabled. A prominent Skip or static default lets hiring managers enter immediately.",
            image: "/api/images/sample/desktop10",
          },
          {
            label: "20s",
            time: "00:20",
            title: "Desktop workspace settles",
            caption:
              "Project folders become interactive on the canvas; labels stay compact beneath folder icons.",
            image: "/api/images/sample/desktop20",
          },
          {
            label: "30s",
            time: "00:30",
            title: "Opening a project folder",
            caption:
              "Clicking a folder opens the work drawer. Once open, the typography and project framing are clean.",
            image: "/api/images/sample/desktop30",
          },
        ],
      },
      skip: {
        meta: "1440 × 900 / Skip selected manually",
        defaultIndex: 0,
        steps: [
          {
            label: "Skip",
            time: "SKIP",
            title: "Immediate entry to workspace",
            caption:
              "Selecting Skip bypasses the intro timer and lands directly on the interactive desktop with folders and bio visible.",
            image: "/api/images/sample/desktopskip",
          },
        ],
      },
      mobile: {
        meta: "390 × 844 / Emulated touch, later steps untimed",
        defaultIndex: 0,
        steps: [
          {
            label: "3s",
            time: "00:03",
            title: "Mobile lands faster",
            caption:
              "On 390×844 touch viewports, the intro clears sooner and stacks the navigation cleanly.",
            image: "/api/images/sample/mobile3",
          },
          {
            label: "Folders",
            time: "TAP 1",
            title: "Folder list view",
            caption:
              "Projects appear in a single-column grid with clear tap targets, though outcomes aren’t summarized yet.",
            image: "/api/images/sample/mobilefolders",
          },
          {
            label: "Case",
            time: "TAP 2",
            title: "Enterprise SaaS Dashboard",
            caption:
              "Case study renders cleanly on mobile; scrolling reveals the filter-preserving drawer interaction.",
            image: "/api/images/sample/mobilecase",
          },
        ],
      },
    },
  },
  review: {
    eyebrow: "02 / HUMAN REVIEW",
    heading: "How the visit went",
    rubricSubtitle: "Start with the work · Pilot 0.2",
    tasks: [
      {
        task: "First look",
        desktopGrade: 1,
        desktopNote: "Intro animation delays immediate clarity on role and featured work.",
        mobileGrade: 2,
        mobileNote: "Cleaner initial layout exposes navigation earlier on touchscreens.",
      },
      {
        task: "Focus",
        desktopGrade: 1,
        desktopNote: "OS metaphor is memorable, but competes with scanning your primary role.",
        mobileGrade: 2,
        mobileNote: "Focused vertical flow keeps attention on the selected folders.",
      },
      {
        task: "Find work",
        desktopGrade: 1,
        desktopNote: "Folder triggers work, yet project outcomes are hidden until opened.",
        mobileGrade: 1,
        mobileNote: "Requires multiple taps before seeing a problem statement or metric.",
      },
      {
        task: "Evidence",
        desktopGrade: 2,
        desktopNote: "Inside Enterprise SaaS Dashboard, the drawer decision is crisp and specific.",
        mobileGrade: 2,
        mobileNote: "Case study body remains legible and well-paced on 390px.",
      },
      {
        task: "Follow-up",
        desktopGrade: 2,
        desktopNote: "Contact and résumé links are reachable once the desktop settles.",
        mobileGrade: 1,
        mobileNote: "Closing a deep modal required tapping the corner button rather than swipe/back.",
      },
    ],
    keyboardNote:
      "Keyboard · Skip, SaaS & Web, Read Full Case Study and Close worked. Escape left the case open.",
    notesHeading: "Five design notes",
    notes: [
      {
        index: "01",
        title: "Project discovery",
        body: "Desktop folders look playful and distinct, but a first-time recruiter cannot tell which folder holds your strongest Enterprise SaaS work without clicking through.",
        recommendation:
          "Pin your flagship Enterprise SaaS Dashboard card right on the initial surface with a 1-line outcome summary.",
        rewriteBefore: "Selected Work (Folder icon)",
        rewriteAfter: "Enterprise SaaS Dashboard — Cut filter workflow steps by 40% →",
        figureLabel: "FIG. 01 / Portfolio home",
        image: "/api/images/sample/desktop10",
        pins: [{ number: 1, x: 43, y: 65, label: "Folder row needs outcome previews" }],
      },
      {
        index: "02",
        title: "Visual hierarchy",
        body: "The top-right utility chrome carries similar visual weight to your main identity block, splitting attention during the first 5 seconds.",
        recommendation:
          "Give your name, target role, and flagship CTA the highest contrast while quieting secondary OS chrome.",
        figureLabel: "FIG. 01 / Portfolio home",
        image: "/api/images/sample/desktop10",
        pins: [{ number: 2, x: 88, y: 20, label: "Quiet secondary window chrome" }],
      },
      {
        index: "03",
        title: "Keyboard access",
        body: "Tabbing reaches Skip, folder buttons, and Read Full Case Study reliably, but pressing Escape inside an open case study modal leaves it open.",
        recommendation:
          "Bind Escape to close the active case study drawer and return focus to the triggering folder.",
        codeFix: `useEffect(() => {\n  const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && closeCase();\n  window.addEventListener("keydown", onKeyDown);\n  return () => window.removeEventListener("keydown", onKeyDown);\n}, []);`,
        figureLabel: "FIG. 02 / Project folder",
        image: "/api/images/sample/desktopproject",
        pins: [{ number: 3, x: 23, y: 47, label: "Return focus on Escape" }],
      },
      {
        index: "04",
        title: "Scannability",
        body: "Inside the Enterprise SaaS Dashboard case study, the section on preserving filters inside the slide-over drawer is the strongest craft signal.",
        recommendation:
          "Lift that decision into a callout card near the top of the case study so scanners see your UX judgment immediately.",
        figureLabel: "FIG. 03 / Dashboard",
        image: "/api/images/sample/desktopcase",
        pins: [{ number: 4, x: 56, y: 42, label: "Lead with the filter-drawer decision" }],
      },
      {
        index: "05",
        title: "Personal contribution",
        body: "Team scope is clear, yet your exact ownership across research, design system tokens, and engineering handoff sits below the fold.",
        recommendation:
          "Add a concise 'What I owned' strip (Role, Scope, Key Decision) right beneath the project title.",
        figureLabel: "FIG. 03 / Dashboard",
        image: "/api/images/sample/desktopcase",
        pins: [{ number: 5, x: 32, y: 28, label: "Add explicit ownership line" }],
      },
    ],
  },
  agents: {
    eyebrow: "03 / AI READABILITY",
    heading: "What’s visible without clicks?",
    summary:
      "The loaded page exposed folder names. Opening the folders revealed the dashboard. Try each method to compare the evidence.",
    defaultMode: "rendered",
    modes: {
      raw: {
        key: "raw",
        name: "Initial HTML",
        score: 2,
        total: 9,
        reasonTitle: "Content availability",
        reasonBody:
          "Only the document <title> and root mount container appear in the raw HTTP response. Search crawlers and link previews miss your role, projects, and outcomes.",
        facts: [
          { label: "Name", found: true },
          { label: "Role", found: false },
          { label: "Experience", found: false },
          { label: "Project", found: false },
          { label: "Problem", found: false },
          { label: "Result", found: false },
          { label: "Applied tools", found: false },
          { label: "Contact", found: true },
          { label: "Résumé", found: false },
        ],
      },
      nojs: {
        key: "nojs",
        name: "Scripts disabled",
        score: 0,
        total: 9,
        reasonTitle: "Fallback access",
        reasonBody:
          "With JavaScript disabled, the root container stays empty with no <noscript> summary or server-rendered project list.",
        facts: [
          { label: "Name", found: false },
          { label: "Role", found: false },
          { label: "Experience", found: false },
          { label: "Project", found: false },
          { label: "Problem", found: false },
          { label: "Result", found: false },
          { label: "Applied tools", found: false },
          { label: "Contact", found: false },
          { label: "Résumé", found: false },
        ],
      },
      rendered: {
        key: "rendered",
        name: "Loaded page",
        score: 3,
        total: 9,
        reasonTitle: "Link discovery",
        reasonBody:
          "Once hydrated, the page exposes your name, folder titles, and contact entry point. Case study details remain hidden behind script-driven click handlers rather than direct <a href> URLs.",
        facts: [
          { label: "Name", found: true },
          { label: "Role", found: true },
          { label: "Experience", found: false },
          { label: "Project", found: true },
          { label: "Problem", found: false },
          { label: "Result", found: false },
          { label: "Applied tools", found: false },
          { label: "Contact", found: false },
          { label: "Résumé", found: false },
        ],
      },
      interactive: {
        key: "interactive",
        name: "Interactive browser",
        score: 9,
        total: 9,
        reasonTitle: "Shareability",
        reasonBody:
          "Clicking through folders and opening the case study drawer surfaces all 9 signals. Giving each case study its own shareable route lets both humans and AI readers reach it directly.",
        facts: [
          { label: "Name", found: true },
          { label: "Role", found: true },
          { label: "Experience", found: true },
          { label: "Project", found: true },
          { label: "Problem", found: true },
          { label: "Result", found: true },
          { label: "Applied tools", found: true },
          { label: "Contact", found: true },
          { label: "Résumé", found: true },
        ],
      },
    },
    coverageNote:
      "Automated extraction across 4 retrieval depths · 2/9 in raw HTML vs 9/9 after interactive clicks.",
  },
  prompt: {
    eyebrow: "04 / OPTIONAL",
    summary: "Copy the implementation brief for your developer or AI agent",
    promptText: `Before editing
- Inspect the entry route, intro animation controller, and desktop folder/modal state management.
- Preserve the OS-inspired aesthetic while prioritizing first-visit clarity and direct URLs.

1. Give visitors control of the opening
- Respect prefers-reduced-motion: reduce by skipping the 10s boot sequence automatically.
- Make the Skip button visible from frame 1 and bind Escape to close any open case-study modal and restore focus to the triggering element.

2. Lead with Enterprise SaaS Dashboard
- Surface a pinned preview card for your flagship project directly on the home desktop with a 1-sentence outcome and a real <a href="/work/enterprise-saas-dashboard"> link.
- Render a concise HTML summary inside the initial server response so crawlers and link previews see your name, role, flagship project, and contact link without requiring JS clicks.

3. Clarify the decision
- At the top of the case study, add a short "What I owned" strip (Role, Scope, Key UX decision: filter-preserving drawer).

Acceptance and delivery
- Verify keyboard Tab + Escape navigation across Desktop (1440×900) and Mobile (390×844).
- Confirm Initial HTML includes project titles and direct links.`,
  },
  plan: {
    eyebrow: "05 / NEXT STEPS",
    heading: "Three changes to try",
    subtitle: "Optional checks, saved in this browser.",
    tasks: [
      { id: "intro", label: "An optional intro", tag: "HUMAN · CONTROL" },
      { id: "preview-html", label: "A linked preview in HTML", tag: "HUMAN + AI · DISCOVERY" },
      { id: "ownership", label: "A short ownership note", tag: "HUMAN + AI · ATTRIBUTION" },
    ],
  },
  diagnostics: {
    axeDesktopViolations: 3,
    axeMobileViolations: 2,
    axeSummary: [
      {
        id: "button-name",
        impact: "serious",
        description: "Ensure interactive window controls have discernible accessible names",
        nodes: 2,
      },
      {
        id: "region",
        impact: "moderate",
        description: "All page content should be contained by landmarks",
        nodes: 1,
      },
    ],
    analysisEngine: "sample",
    loadTimeMs: 2450,
    webVitals: {
      ttfbMs: 185,
      fcpMs: 640,
      lcpMs: 1890,
      cls: 0.02,
    },
    seoOg: {
      title: "Varun Sehgal — Product Designer",
      description: "Designing intuitive web apps & modern interfaces.",
      ogTitle: "Varun Sehgal — Product Designer",
      ogDescription: "Selected product design work, design systems, and shipped web apps.",
      ogImage: "/api/images/sample/desktop10",
      twitterCard: "summary_large_image",
      canonicalUrl: "https://varunsehgal.runs-on.dev/",
    },
    linkHealth: {
      totalChecked: 6,
      brokenLinks: [],
      missingAltImages: 1,
      totalImages: 8,
    },
    mobileMetrics: {
      smallTapTargetCount: 1,
      totalTapTargets: 9,
      smallTextNodes: 2,
      horizontalOverflow: false,
    },
    journeyPages: ["https://varunsehgal.runs-on.dev/"],
    scores: {
      desktopScore: 7,
      mobileScore: 8,
      aiScore: 3,
      grade: "B",
    },
    aiDiscovery: {
      hasLlmsTxt: false,
      hasRobotsTxt: true,
      blockedAiBots: [],
      hasSitemapXml: false,
      jsonLdTypes: [],
      landmarkCount: 2,
      headingHierarchyValid: true,
      semanticTextRatioPct: 58,
      clickableDivCount: 3,
      webAiScore: 34,
    },
    recommendedLlmsTxt: `# Varun Sehgal\n\n> Product Designer & Frontend Engineer building Enterprise SaaS & AI workflows.\n\n- Canonical URL: https://varunsehgal.runs-on.dev/\n- Category: portfolio\n\n## Key Sections\n- Enterprise SaaS Dashboard\n- Design System Tokens`,
    recommendedJsonLd: `<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "Person",\n  "name": "Varun Sehgal",\n  "url": "https://varunsehgal.runs-on.dev/",\n  "jobTitle": "Product Designer & Frontend Engineer"\n}\n</script>`,
    resumeReview: {
      found: true,
      source: "site_pdf",
      resumeUrl: "https://varunsehgal.runs-on.dev/resume.pdf",
      inSiteResumeNote: "PDF résumé parsed directly from downloadable link alongside site projects.",
      candidateRole: "UI/UX & Product Designer + Frontend Engineer",
      experienceLevelLabel: "2026 Mid-Level market benchmark",
      resumeScore: 78,
      aiSkillsScore: 72,
      summary: "Strong product design systems, React/Next.js implementation, and SaaS AI workflow case studies; add automated eval metrics and explicit accessibility WCAG outcomes to clear 90+.",
      detectedSkills: ["Figma", "Design Systems", "React", "Next.js", "TypeScript", "Tailwind CSS", "AI UX"],
      detectedAiTools: ["ChatGPT", "Cursor", "Gemini API"],
      skillComparison: [
        {
          skill: "Design Systems & Tokens",
          status: "matched",
          category: "core",
          note: "Re-usable component library and engineering handoff speed clearly documented.",
        },
        {
          skill: "React / Next.js / TypeScript",
          status: "matched",
          category: "core",
          note: "Interactive OS workspace built directly in production frontend stack.",
        },
        {
          skill: "Agent Orchestration & Tool Calling (MCP)",
          status: "emerging",
          category: "ai",
          note: "Show 1 AI UX flow where an assistant triggers real UI tools safely.",
        },
        {
          skill: "Accessibility (WCAG 2.2) & Keyboard UX",
          status: "missing",
          category: "core",
          note: "Document Escape-key focus return and 44px touch target fixes as measurable impact.",
        },
      ],
      aiUsageInsights: {
        verdict: "Practical builder experience with AI coding workflows and AI SaaS interfaces.",
        adoptedPractices: [
          "Uses AI rubric grading & clean low-glare SaaS patterns in flagship projects.",
          "Combines Figma design tokens directly with React/Tailwind handoff.",
        ],
        recommendedAiUpgrades: [
          "Add an interactive AI UX prototype showing streaming status & user override controls.",
          "Measure and showcase time-saved / accuracy % on your AI features.",
        ],
      },
      strengths: [
        "Clear engineering-fluent Product Designer positioning across 3+ years of shipped SaaS & AI work.",
        "Includes concrete outcome numbers (e.g., 25% faster evaluator task efficiency).",
      ],
      improvements: [
        "Lift your flagship Enterprise SaaS case study headline and metrics higher on the downloadable PDF.",
        "Document Accessibility WCAG & Escape-key interaction audit wins explicitly.",
      ],
      extractedCharCount: 3200,
    },
  },
};

export function renderSampleSvgImage(key: string): string {
  const configs: Record<
    string,
    { w: number; h: number; bg: string; title: string; subtitle: string; badge: string; accent: string; mode: string }
  > = {
    desktop1: {
      w: 1440,
      h: 900,
      bg: "#0e1326",
      title: "BOOTING PORTFOLIO OS...",
      subtitle: "00:01 · Initializing desktop workspace",
      badge: "1440 × 900 · 1s",
      accent: "#f5d565",
      mode: "boot",
    },
    desktop3: {
      w: 1440,
      h: 900,
      bg: "#141b33",
      title: "LOADING SYSTEM MODULES",
      subtitle: "00:03 · Intro animation in progress",
      badge: "1440 × 900 · 3s",
      accent: "#f5d565",
      mode: "boot",
    },
    desktop10: {
      w: 1440,
      h: 900,
      bg: "#f4f3ee",
      title: "Varun Sehgal — Product Designer",
      subtitle: "Interactive OS workspace · Folders: SaaS & Web, Design Systems, Experiments",
      badge: "FIG. 01 · HOME",
      accent: "#e36d43",
      mode: "desktop",
    },
    desktop20: {
      w: 1440,
      h: 900,
      bg: "#f4f3ee",
      title: "Desktop Workspace Settled",
      subtitle: "Hovering SaaS & Web folder reveals project drawer trigger",
      badge: "1440 × 900 · 20s",
      accent: "#394982",
      mode: "desktop",
    },
    desktop30: {
      w: 1440,
      h: 900,
      bg: "#f4f3ee",
      title: "Folder Open · Selected Work",
      subtitle: "Enterprise SaaS Dashboard — Filter-preserving slide-over workflow",
      badge: "1440 × 900 · 30s",
      accent: "#394982",
      mode: "folder",
    },
    desktopskip: {
      w: 1440,
      h: 900,
      bg: "#f4f3ee",
      title: "Skipped Intro → Instant Workspace",
      subtitle: "Immediate access to folders, bio card, and contact bar",
      badge: "SKIP SELECTED",
      accent: "#f5d565",
      mode: "desktop",
    },
    desktopproject: {
      w: 1440,
      h: 900,
      bg: "#eef1f8",
      title: "SaaS & Web Folder Drawer",
      subtitle: "Keyboard Tab reaches Read Full Case Study; Escape leaves modal open",
      badge: "FIG. 02 · PROJECT FOLDER",
      accent: "#e36d43",
      mode: "folder",
    },
    desktopcase: {
      w: 1440,
      h: 900,
      bg: "#faf9f4",
      title: "Case Study: Enterprise SaaS Dashboard",
      subtitle: "Key Decision: Slide-over drawer preserves table filters across edits",
      badge: "FIG. 03 · DASHBOARD",
      accent: "#394982",
      mode: "case",
    },
    mobile3: {
      w: 390,
      h: 844,
      bg: "#141b33",
      title: "Varun Sehgal",
      subtitle: "Product Designer · Mobile view settles at 3s",
      badge: "390 × 844 · 3s",
      accent: "#f5d565",
      mode: "mobile",
    },
    mobilefolders: {
      w: 390,
      h: 844,
      bg: "#faf9f4",
      title: "Selected Folders",
      subtitle: "SaaS & Web · Design Systems · About & Résumé",
      badge: "MOBILE · FOLDERS",
      accent: "#394982",
      mode: "mobile-light",
    },
    mobilecase: {
      w: 390,
      h: 844,
      bg: "#faf9f4",
      title: "Enterprise SaaS Dashboard",
      subtitle: "Preserving table filters inside a responsive drawer",
      badge: "MOBILE · CASE",
      accent: "#394982",
      mode: "mobile-light",
    },
  };

  const c = configs[key] ?? configs.desktop10;
  const isLight =
    c.bg.startsWith("#f") || c.bg.startsWith("#e");
  const fg = isLight ? "#141b33" : "#faf9f4";
  const muted = isLight ? "#4a5572" : "#c2cbe0";
  const cardBg = isLight ? "#ffffff" : "#1e2645";
  const border = isLight ? "#d4d8e4" : "#333f69";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${c.w}" height="${c.h}" viewBox="0 0 ${c.w} ${c.h}">
  <rect width="${c.w}" height="${c.h}" fill="${c.bg}"/>
  <rect x="0" y="0" width="${c.w}" height="48" fill="${cardBg}" stroke="${border}" stroke-width="1"/>
  <circle cx="26" cy="24" r="6" fill="#e36d43"/>
  <circle cx="46" cy="24" r="6" fill="#f5d565"/>
  <circle cx="66" cy="24" r="6" fill="#394982"/>
  <text x="${c.w - 28}" y="29" text-anchor="end" font-family="Menlo, monospace" font-size="12" fill="${muted}">${c.badge}</text>
  <rect x="${Math.round(c.w * 0.08)}" y="${Math.round(c.h * 0.14)}" width="${Math.round(c.w * 0.84)}" height="${Math.round(c.h * 0.72)}" rx="16" fill="${cardBg}" stroke="${border}" stroke-width="1.5"/>
  <rect x="${Math.round(c.w * 0.12)}" y="${Math.round(c.h * 0.2)}" width="140" height="28" rx="14" fill="${c.accent}"/>
  <text x="${Math.round(c.w * 0.12)}" y="${Math.round(c.h * 0.31)}" font-family="Georgia, serif" font-size="${c.w < 500 ? 24 : 40}" fill="${fg}">${escapeXml(c.title)}</text>
  <text x="${Math.round(c.w * 0.12)}" y="${Math.round(c.h * 0.37)}" font-family="Helvetica, Arial, sans-serif" font-size="${c.w < 500 ? 14 : 20}" fill="${muted}">${escapeXml(c.subtitle)}</text>
  ${
    c.mode === "desktop" || c.mode === "folder" || c.mode === "case"
      ? `<rect x="${Math.round(c.w * 0.12)}" y="${Math.round(c.h * 0.46)}" width="${Math.round(c.w * 0.22)}" height="${Math.round(c.h * 0.26)}" rx="12" fill="#e8ecf5" stroke="${border}"/>
         <rect x="${Math.round(c.w * 0.37)}" y="${Math.round(c.h * 0.46)}" width="${Math.round(c.w * 0.22)}" height="${Math.round(c.h * 0.26)}" rx="12" fill="#eef1f8" stroke="${border}"/>
         <rect x="${Math.round(c.w * 0.62)}" y="${Math.round(c.h * 0.46)}" width="${Math.round(c.w * 0.26)}" height="${Math.round(c.h * 0.26)}" rx="12" fill="#141b33"/>
         <text x="${Math.round(c.w * 0.14)}" y="${Math.round(c.h * 0.54)}" font-family="Menlo, monospace" font-size="14" fill="#141b33">01 / SAAS &amp; WEB</text>
         <text x="${Math.round(c.w * 0.39)}" y="${Math.round(c.h * 0.54)}" font-family="Menlo, monospace" font-size="14" fill="#141b33">02 / DESIGN SYSTEM</text>
         <text x="${Math.round(c.w * 0.64)}" y="${Math.round(c.h * 0.54)}" font-family="Menlo, monospace" font-size="14" fill="#f5d565">FLAGSHIP CASE STUDY</text>`
      : `<rect x="${Math.round(c.w * 0.12)}" y="${Math.round(c.h * 0.46)}" width="${Math.round(c.w * 0.76)}" height="${Math.round(c.h * 0.28)}" rx="12" fill="${isLight ? "#e8ecf5" : "#222c4f"}" stroke="${border}"/>`
  }
</svg>`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
