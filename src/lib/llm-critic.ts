import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { AuditArtifacts } from "@/lib/auditor";
import type {
  DesignNote,
  GradeLevel,
  OverallScores,
  PinPoint,
  ReportData,
  RubricTaskRow,
  SiteCategory,
} from "@/types/review";

interface LlmCritiqueShape {
  lead: string;
  intro: string;
  glance: Array<{ focus: string; human: string; ai: string }>;
  heroPins: Array<{ number: number; x: number; y: number; label: string; noteIndex: number }>;
  arrivalHeading: string;
  arrivalSummary: string;
  tasks: Array<{
    task: string;
    desktopGrade: GradeLevel;
    desktopNote: string;
    mobileGrade: GradeLevel;
    mobileNote: string;
  }>;
  notes: Array<{
    title: string;
    body: string;
    recommendation: string;
    pinX: number;
    pinY: number;
    pinLabel: string;
  }>;
  promptText: string;
  planTasks: Array<{ label: string; tag: string }>;
}

const RUBRIC_BY_CATEGORY: Record<SiteCategory, string[]> = {
  portfolio: ["First look", "Focus", "Find work", "Evidence", "Follow-up"],
  saas: ["Value proposition", "Product clarity", "Pricing & plan", "Trust & proof", "Conversion CTA"],
  landing: ["Hero hook", "Scannability", "Social proof", "Offer clarity", "Next step CTA"],
  webapp: ["Entry & onboarding", "Navigation", "Task focus", "Feedback & states", "Accessibility"],
  other: ["First look", "Clarity & hierarchy", "Navigation", "Evidence & proof", "Follow-up"],
};

export function computeOverallScores(
  tasks: RubricTaskRow[],
  aiLoadedScore: number
): OverallScores {
  const desktopScore = tasks.reduce((sum, t) => sum + (t.desktopGrade ?? 0), 0);
  const mobileScore = tasks.reduce((sum, t) => sum + (t.mobileGrade ?? 0), 0);
  const combinedPct =
    ((desktopScore / 10) * 0.45 +
      (mobileScore / 10) * 0.35 +
      (aiLoadedScore / 9) * 0.2) *
    100;

  let grade: "A" | "B" | "C" | "D" = "C";
  if (combinedPct >= 82) grade = "A";
  else if (combinedPct >= 65) grade = "B";
  else if (combinedPct >= 45) grade = "C";
  else grade = "D";

  return {
    desktopScore,
    mobileScore,
    aiScore: aiLoadedScore,
    grade,
  };
}

function splitSiteName(siteTitle: string): { first: string; last: string } {
  const words = siteTitle.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    return { first: words[0] || "Site", last: "Review" };
  }
  const last = words[words.length - 1];
  const first = words.slice(0, -1).join(" ");
  return { first, last };
}

function clampPct(n: unknown, fallback: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(8, Math.min(92, Math.round(num)));
}

function buildHeuristicCritique(
  artifacts: AuditArtifacts,
  category: SiteCategory,
  targetRole: string,
  focusQuestion: string
): LlmCritiqueShape {
  const {
    renderedSignals,
    rawSignals,
    modes,
    axeDesktopViolations,
    axeMobileViolations,
    horizontalOverflowMobile,
    webVitals,
    seoOg,
    linkHealth,
    uxSignals,
    navLabels,
  } = artifacts;

  const rawScore = modes.raw.score;
  const renderedScore = modes.rendered.score;
  const interactiveScore = modes.interactive.score;
  const isSpaHeavy = rawScore + 2 <= renderedScore;
  const topViolation = artifacts.axeSummary[0];
  const rubricTasks = RUBRIC_BY_CATEGORY[category] ?? RUBRIC_BY_CATEGORY.other;
  const ctaPreview = uxSignals.aboveFoldCtaLabels.slice(0, 2).join('", "');

  const lead = isSpaHeavy
    ? `What if ${artifacts.siteTitle} answered visitors before scripts finished?`
    : uxSignals.aboveFoldCtaCount === 0
      ? `Clear intent, yet the first screen needs a clear primary action.`
      : renderedSignals.hasMetricsOrNumbers
        ? `Strong proof signals — sharper visual hierarchy will lift first-visit speed.`
        : `What if measurable proof and next steps led the first screen?`;

  const intro = focusQuestion
    ? `Reviewed for "${focusQuestion}". ${artifacts.siteTitle} reached LCP in ${webVitals.lcpMs}ms, surfaced ${uxSignals.aboveFoldCtaCount} above-the-fold actions${ctaPreview ? ` ("${ctaPreview}")` : ""}, and exposed ${renderedScore}/9 core signals (${rawScore}/9 in raw HTML).`
    : `${artifacts.siteTitle} (${targetRole || category}) reached LCP in ${webVitals.lcpMs}ms (CLS ${webVitals.cls}), scored ${renderedScore}/9 for AI readability, and logged ${axeDesktopViolations} desktop / ${axeMobileViolations} mobile axe-core findings.`;

  const glance = [
    {
      focus: "First visit",
      human:
        uxSignals.h1BodyRatio >= 1.6 && renderedSignals.h1
          ? `H1 ("${renderedSignals.h1.slice(0, 42)}") leads at ${uxSignals.h1FontSizePx}px (${uxSignals.h1BodyRatio}× body) with ${webVitals.lcpMs}ms LCP.`
          : `Weak heading scale (${uxSignals.h1BodyRatio || 1}× body) slows immediate visual orientation on arrival.`,
      ai:
        rawScore <= 3
          ? `Initial HTML exposes only ${rawScore}/9 signals; most content depends on client JavaScript.`
          : `Initial HTML exposes ${rawScore}/9 key signals${seoOg.ogImage ? " plus OpenGraph card metadata." : ", though og:image is missing."}`,
    },
    {
      focus: "Navigation & links",
      human:
        navLabels.length >= 2
          ? `Top navigation exposes ${navLabels.slice(0, 4).join(", ")}; ${uxSignals.aboveFoldCtaCount} actions visible above the fold.`
          : "Minimal top navigation — visitors rely on scrolling or secondary interactions to explore.",
      ai:
        linkHealth.brokenLinks.length > 0
          ? `Detected ${linkHealth.brokenLinks.length} broken link(s) out of ${linkHealth.totalChecked} sampled URLs.`
          : `${renderedSignals.directProjectLinks} direct links discovered (${linkHealth.totalChecked} sampled, 0 broken).`,
    },
    {
      focus: "Action & proof",
      human: renderedSignals.hasMetricsOrNumbers
        ? "Concrete outcomes or metrics appear in the copy to support claims."
        : "Visitors must infer impact because measurable proof or numbers are absent above the fold.",
      ai: renderedSignals.hasContact
        ? `Contact/action path is discoverable; ${linkHealth.missingAltImages} of ${linkHealth.totalImages} images miss alt text.`
        : "No direct mailto or contact route detected in rendered markup.",
    },
  ];

  const tasks: LlmCritiqueShape["tasks"] = [
    {
      task: rubricTasks[0],
      desktopGrade: renderedSignals.h1 && uxSignals.h1BodyRatio >= 1.5 ? 2 : 1,
      desktopNote: renderedSignals.h1
        ? `H1 "${renderedSignals.h1.slice(0, 44)}" renders at ${uxSignals.h1FontSizePx}px with ${webVitals.lcpMs}ms LCP.`
        : "Missing clear <h1> headline in the opening desktop viewport.",
      mobileGrade: horizontalOverflowMobile ? 1 : 2,
      mobileNote: horizontalOverflowMobile
        ? "Horizontal overflow detected at 390px width; constrain wide containers."
        : "Stacks cleanly inside 390px mobile viewport without horizontal overflow.",
    },
    {
      task: rubricTasks[1],
      desktopGrade: artifacts.prefersReducedMotionSafe && webVitals.cls <= 0.1 ? 2 : 1,
      desktopNote: !artifacts.prefersReducedMotionSafe
        ? "Continuous animations continue running even under prefers-reduced-motion: reduce."
        : webVitals.cls > 0.1
          ? `Layout shift (CLS ${webVitals.cls}) disrupts reading stability.`
          : `Calm motion and low layout shift (CLS ${webVitals.cls}) keep attention steady.`,
      mobileGrade: uxSignals.hasViewportMeta ? 2 : 0,
      mobileNote: uxSignals.hasViewportMeta
        ? "Responsive viewport meta is configured cleanly for touch screens."
        : "Missing <meta name='viewport'> tag on mobile.",
    },
    {
      task: rubricTasks[2],
      desktopGrade:
        renderedSignals.directProjectLinks >= 3 && linkHealth.brokenLinks.length === 0
          ? 2
          : 1,
      desktopNote:
        linkHealth.brokenLinks.length > 0
          ? `Broken link detected (${linkHealth.brokenLinks[0].url} → HTTP ${linkHealth.brokenLinks[0].status}).`
          : `${renderedSignals.directProjectLinks} direct <a href> routes guide visitors deeper.`,
      mobileGrade: renderedSignals.directProjectLinks >= 3 ? 2 : 1,
      mobileNote: "Primary navigation remains reachable across scrolled mobile sections.",
    },
    {
      task: rubricTasks[3],
      desktopGrade: renderedSignals.hasMetricsOrNumbers ? 2 : 1,
      desktopNote: renderedSignals.hasMetricsOrNumbers
        ? "Quantified proof or metric language supports credibility."
        : "Add 1–2 measurable outcomes or before/after proof points near your headline.",
      mobileGrade: renderedSignals.hasMetricsOrNumbers ? 2 : 1,
      mobileNote: "Concise proof cards remain readable on narrow screens.",
    },
    {
      task: rubricTasks[4],
      desktopGrade:
        uxSignals.aboveFoldCtaCount >= 1 && axeDesktopViolations <= 2 ? 2 : 1,
      desktopNote:
        uxSignals.aboveFoldCtaCount >= 1
          ? `Above-fold CTA${ctaPreview ? ` ("${ctaPreview}")` : ""} is present (${axeDesktopViolations} desktop axe findings).`
          : "No clear primary action button/link detected in the top 850px.",
      mobileGrade: axeMobileViolations <= 2 ? 2 : 1,
      mobileNote: `${axeMobileViolations} mobile accessibility findings detected via axe-core.`,
    },
  ];

  const notes: LlmCritiqueShape["notes"] = [
    {
      title: `${rubricTasks[0]} & typographic scale`,
      body: renderedSignals.h1
        ? `Your H1 ("${renderedSignals.h1.slice(0, 56)}") renders at ${uxSignals.h1FontSizePx}px vs ${uxSignals.bodyFontSizePx}px body (${uxSignals.h1BodyRatio}× scale), reaching LCP in ${webVitals.lcpMs}ms.`
        : "No top-level <h1> anchors the opening viewport, forcing visitors to scan body copy to understand what this site offers.",
      recommendation:
        uxSignals.h1BodyRatio < 1.8
          ? "Increase H1 contrast/scale to at least 2× body text and pair it with a 1-line subtitle above the fold."
          : "Keep the strong heading scale and ensure raw HTML ships the same headline before hydration.",
      pinX: 28,
      pinY: 32,
      pinLabel: "H1 scale & opening clarity",
    },
    {
      title: "Above-the-fold CTA & navigation",
      body:
        uxSignals.aboveFoldCtaCount > 0
          ? `Found ${uxSignals.aboveFoldCtaCount} interactive controls above 850px${ctaPreview ? ` (e.g. "${ctaPreview}")` : ""}. Making one primary action unmistakably dominant prevents choice paralysis.`
          : "No primary CTA button or link appeared in the opening 850px viewport.",
      recommendation:
        "Highlight a single high-contrast primary action button above the fold and keep top nav concise.",
      pinX: 70,
      pinY: 22,
      pinLabel: "Primary CTA & header hierarchy",
    },
    {
      title: "Keyboard & WCAG accessibility",
      body: `Tabbing reached ${artifacts.keyboardSummary.tabStops} controls (${artifacts.keyboardSummary.focusVisibleCount} with visible focus styles). Axe-core reported ${axeDesktopViolations} desktop and ${axeMobileViolations} mobile violations${topViolation ? `, led by "${topViolation.id}"` : ""}.`,
      recommendation: topViolation
        ? `Fix "${topViolation.id}" (${topViolation.description}) and audit all ${linkHealth.missingAltImages} images missing alt attributes.`
        : "Ensure every button/link displays a clear :focus-visible outline and Escape closes open overlays.",
      pinX: 22,
      pinY: 54,
      pinLabel: "Keyboard focus & axe-core fixes",
    },
    {
      title: "AI readability & OpenGraph metadata",
      body: `Initial HTML scored ${rawScore}/9 vs ${interactiveScore}/9 interactive. ${!seoOg.ogImage || !seoOg.ogDescription ? "OpenGraph tags (og:image / og:description) are incomplete for social/AI previews." : "OpenGraph title, description, and image are present."}`,
      recommendation:
        "Server-render key summary copy and <a href> links in raw HTML, and include complete og:title, og:description, and og:image tags.",
      pinX: 50,
      pinY: 66,
      pinLabel: "Raw HTML & OG preview completeness",
    },
    {
      title: "Performance, stability & link health",
      body: `Measured TTFB ${webVitals.ttfbMs}ms, FCP ${webVitals.fcpMs}ms, LCP ${webVitals.lcpMs}ms, and CLS ${webVitals.cls}. Sampled ${linkHealth.totalChecked} links (${linkHealth.brokenLinks.length} broken).`,
      recommendation:
        linkHealth.brokenLinks.length > 0
          ? `Repair broken URL ${linkHealth.brokenLinks[0].url} (HTTP ${linkHealth.brokenLinks[0].status}) and preload the hero LCP element.`
          : webVitals.lcpMs > 2500
            ? "Optimize hero assets and fonts to bring LCP under 2,500ms."
            : "Maintain sub-2.5s LCP and add automated weekly checks to prevent regressions.",
      pinX: 64,
      pinY: 44,
      pinLabel: "Web Vitals & link health",
    },
  ];

  const promptText = `Before editing
- Inspect ${artifacts.normalizedUrl} (${category}, audience: ${targetRole || "general visitor"}).
- Observed telemetry: LCP ${webVitals.lcpMs}ms, CLS ${webVitals.cls}, AI readability ${rawScore}/9 raw HTML -> ${interactiveScore}/9 interactive, ${axeDesktopViolations} desktop / ${axeMobileViolations} mobile axe-core issues.

1. Sharpen opening hierarchy & CTA
- Ensure a clear <h1> (currently: "${renderedSignals.h1 || "missing"}") at >=2× body size and a high-contrast primary CTA above 850px.
- Respect prefers-reduced-motion: reduce and allow instant dismissal of any entry overlay.

2. Fix accessibility & semantic HTML (${axeDesktopViolations} desktop / ${axeMobileViolations} mobile axe findings)
${
  artifacts.axeSummary.length > 0
    ? artifacts.axeSummary
        .map((v) => `- Fix "${v.id}" (${v.impact}, ${v.nodes} node(s)): ${v.description}`)
        .join("\n")
    : "- Verify accessible button/link labels and visible :focus-visible outlines."
}
${linkHealth.missingAltImages > 0 ? `- Add descriptive alt attributes to ${linkHealth.missingAltImages} image(s) missing alt.` : ""}
${!uxSignals.hasLangAttr ? `- Add lang="en" (or appropriate language) on <html>.` : ""}

3. Improve AI & social share readability
- Server-render featured items, outcomes, and direct <a href> links in initial HTML.
${!seoOg.ogImage || !seoOg.ogDescription ? "- Add complete <meta property=\"og:title\">, <meta property=\"og:description\">, and <meta property=\"og:image\"> tags." : ""}
${linkHealth.brokenLinks.length > 0 ? `- Fix broken links: ${linkHealth.brokenLinks.map((b) => `${b.url} (${b.status})`).join(", ")}` : ""}

Acceptance
- Re-verify at 1440×900 and 390×844 with zero horizontal overflow, LCP < 2500ms, and zero critical axe-core violations.`;

  return {
    lead,
    intro,
    glance,
    heroPins: [
      { number: 1, x: notes[0].pinX, y: notes[0].pinY, label: `Note 1 — ${notes[0].title}`, noteIndex: 0 },
      { number: 2, x: notes[1].pinX, y: notes[1].pinY, label: `Note 2 — ${notes[1].title}`, noteIndex: 1 },
      { number: 3, x: notes[2].pinX, y: notes[2].pinY, label: `Note 3 — ${notes[2].title}`, noteIndex: 2 },
    ],
    arrivalHeading: "The first 30 seconds",
    arrivalSummary: artifacts.hasSkipOrOverlay
      ? `Entry overlay ("${artifacts.skipButtonText}") detected; Desktop LCP reached ${webVitals.lcpMs}ms (${(artifacts.loadTimeMs / 1000).toFixed(1)}s full load).`
      : `Desktop (1440×900) reached LCP in ${webVitals.lcpMs}ms with CLS ${webVitals.cls}${artifacts.prefersReducedMotionSafe ? " and calm motion." : " while continuous animations kept running."}`,
    tasks,
    notes,
    promptText,
    planTasks: [
      { label: notes[0].recommendation.slice(0, 68), tag: "HUMAN · CLARITY" },
      {
        label:
          !seoOg.ogImage || rawScore < renderedScore
            ? "Expose summary links in HTML & add OG image"
            : "Verify structured headings & direct URLs",
        tag: "HUMAN + AI · DISCOVERY",
      },
      {
        label: topViolation
          ? `Fix ${topViolation.id} & keyboard focus`
          : "Verify keyboard focus & Escape handling",
        tag: "HUMAN · ACCESSIBILITY",
      },
    ],
  };
}

function buildSystemPrompt(
  artifacts: AuditArtifacts,
  category: SiteCategory,
  targetRole: string,
  focusQuestion: string
): string {
  const rubricTasks = RUBRIC_BY_CATEGORY[category] ?? RUBRIC_BY_CATEGORY.other;
  return `You are an expert UX researcher, accessibility engineer, and AI-readability critic writing a sharp, evidence-backed review for SiteScope.

Target URL: ${artifacts.normalizedUrl}
Category: ${category}
Target audience / role: ${targetRole || "General visitors"}
Focus question from requester: ${focusQuestion || "General UX, performance, and AI readability audit"}

Measured telemetry (CITE REAL NUMBERS & TEXT FROM THIS TELEMETRY):
- Web Vitals: TTFB=${artifacts.webVitals.ttfbMs}ms, FCP=${artifacts.webVitals.fcpMs}ms, LCP=${artifacts.webVitals.lcpMs}ms, CLS=${artifacts.webVitals.cls}
- Typography & Layout: H1=${artifacts.uxSignals.h1FontSizePx}px, Body=${artifacts.uxSignals.bodyFontSizePx}px (Ratio ${artifacts.uxSignals.h1BodyRatio}x), Mobile overflow=${artifacts.horizontalOverflowMobile}
- Above-the-fold CTAs (<850px): ${artifacts.uxSignals.aboveFoldCtaCount} (${JSON.stringify(artifacts.uxSignals.aboveFoldCtaLabels)})
- Navigation links: ${JSON.stringify(artifacts.navLabels)}
- Skip/overlay detected: ${artifacts.hasSkipOrOverlay ? artifacts.skipButtonText : "No"} | Reduced-motion safe: ${artifacts.prefersReducedMotionSafe}
- Keyboard Tab stops: ${artifacts.keyboardSummary.tabStops} (visible focus: ${artifacts.keyboardSummary.focusVisibleCount})
- Axe-core violations: Desktop=${artifacts.axeDesktopViolations}, Mobile=${artifacts.axeMobileViolations}
- Desktop axe findings: ${JSON.stringify(artifacts.axeSummary)}
- Mobile axe findings: ${JSON.stringify(artifacts.mobileAxeSummary)}
- SEO / OG tags: title="${artifacts.seoOg.title}", ogTitle="${artifacts.seoOg.ogTitle}", hasOgImage=${Boolean(artifacts.seoOg.ogImage)}, twitterCard="${artifacts.seoOg.twitterCard}"
- Link health: checked=${artifacts.linkHealth.totalChecked}, broken=${JSON.stringify(artifacts.linkHealth.brokenLinks)}, missingAlt=${artifacts.linkHealth.missingAltImages}/${artifacts.linkHealth.totalImages}
- 4-mode AI readability: raw=${artifacts.modes.raw.score}/9, nojs=${artifacts.modes.nojs.score}/9, rendered=${artifacts.modes.rendered.score}/9, interactive=${artifacts.modes.interactive.score}/9
- Rendered H1: ${artifacts.renderedSignals.h1}
- Rendered headings: ${JSON.stringify(artifacts.renderedSignals.headings.slice(0, 8))}
- Rendered text excerpt: ${artifacts.renderedSignals.textSample.slice(0, 1200)}

Inspect the attached screenshots (Desktop home, Desktop interactive/scrolled view, Mobile view) and return ONLY valid JSON matching this schema:
{
  "lead": "Short punchy editorial thesis question or statement (<14 words)",
  "intro": "2 concise sentences referencing specific observed elements, LCP/metrics, or copy from this site.",
  "glance": [
    { "focus": "First visit", "human": "...", "ai": "..." },
    { "focus": "Navigation & links", "human": "...", "ai": "..." },
    { "focus": "Action & proof", "human": "...", "ai": "..." }
  ],
  "heroPins": [
    { "number": 1, "x": 42, "y": 55, "label": "Note 1 — ...", "noteIndex": 0 },
    { "number": 2, "x": 78, "y": 22, "label": "Note 2 — ...", "noteIndex": 1 },
    { "number": 3, "x": 24, "y": 48, "label": "Note 3 — ...", "noteIndex": 2 }
  ],
  "arrivalHeading": "The first 30 seconds",
  "arrivalSummary": "1-2 sentences describing arrival speed (LCP), motion control, and mobile transition.",
  "tasks": [
    { "task": "${rubricTasks[0]}", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "${rubricTasks[1]}", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "${rubricTasks[2]}", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "${rubricTasks[3]}", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "${rubricTasks[4]}", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." }
  ],
  "notes": [
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 42, "pinY": 55, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 78, "pinY": 22, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 24, "pinY": 48, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 52, "pinY": 40, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 35, "pinY": 30, "pinLabel": "..." }
  ],
  "promptText": "Actionable coding-agent implementation brief referencing real selectors, axe-core rules, OG tags, and Web Vitals.",
  "planTasks": [
    { "label": "Short action 1", "tag": "HUMAN · ..." },
    { "label": "Short action 2", "tag": "HUMAN + AI · ..." },
    { "label": "Short action 3", "tag": "HUMAN · ..." }
  ]
}
Pin x/y coordinates must be percentages (10..90) pointing to real regions on the attached screenshots. Keep heroPins[i] aligned 1:1 with notes[i].`;
}

function parseJsonResponse(raw: string): LlmCritiqueShape | null {
  try {
    let cleaned = raw
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1);
    }
    const parsed = JSON.parse(cleaned) as Partial<LlmCritiqueShape>;
    if (!parsed.lead || !Array.isArray(parsed.notes) || parsed.notes.length < 5) {
      return null;
    }
    return parsed as LlmCritiqueShape;
  } catch {
    return null;
  }
}

export async function generateReportFromAudit(params: {
  id: string;
  slug: string;
  ownerEmail: string;
  category: SiteCategory;
  targetRole: string;
  focusQuestion: string;
  version: number;
  previousReportSlug?: string;
  artifacts: AuditArtifacts;
  imageUrls: Record<string, string>;
}): Promise<ReportData> {
  const {
    id,
    slug,
    ownerEmail,
    category,
    targetRole,
    focusQuestion,
    version,
    previousReportSlug,
    artifacts,
    imageUrls,
  } = params;

  let critique: LlmCritiqueShape | null = null;
  let analysisEngine: "gemini" | "openai" | "heuristic" = "heuristic";
  let llmNote: string | undefined;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const prompt = buildSystemPrompt(artifacts, category, targetRole, focusQuestion);
  const heroB64 = artifacts.images.desktop10?.toString("base64");
  const projB64 = artifacts.images.desktopproject?.toString("base64");
  const mobB64 = artifacts.images.mobile3?.toString("base64");

  if (geminiKey && heroB64) {
    try {
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const parts: Array<{
        text?: string;
        inlineData?: { mimeType: string; data: string };
      }> = [
        { text: prompt },
        { inlineData: { mimeType: "image/jpeg", data: heroB64 } },
      ];
      if (projB64) parts.push({ inlineData: { mimeType: "image/jpeg", data: projB64 } });
      if (mobB64) parts.push({ inlineData: { mimeType: "image/jpeg", data: mobB64 } });

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{ role: "user", parts }],
        config: { responseMimeType: "application/json" },
      });
      const text = response.text || "";
      const parsed = parseJsonResponse(text);
      if (parsed) {
        critique = parsed;
        analysisEngine = "gemini";
      } else {
        llmNote = "Gemini returned invalid JSON; used fallback.";
      }
    } catch (err) {
      llmNote = `Gemini error: ${err instanceof Error ? err.message.slice(0, 120) : "unknown"}`;
    }
  }

  if (!critique && openaiKey && heroB64) {
    try {
      const openai = new OpenAI({ apiKey: openaiKey });
      const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [
        { type: "text", text: prompt },
        {
          type: "image_url",
          image_url: { url: `data:image/jpeg;base64,${heroB64}`, detail: "low" },
        },
      ];
      if (projB64) {
        content.push({
          type: "image_url",
          image_url: { url: `data:image/jpeg;base64,${projB64}`, detail: "low" },
        });
      }
      if (mobB64) {
        content.push({
          type: "image_url",
          image_url: { url: `data:image/jpeg;base64,${mobB64}`, detail: "low" },
        });
      }
      const res = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content }],
        response_format: { type: "json_object" },
      });
      const text = res.choices[0]?.message?.content || "";
      const parsed = parseJsonResponse(text);
      if (parsed) {
        critique = parsed;
        analysisEngine = "openai";
      } else {
        llmNote = `${llmNote ? llmNote + " | " : ""}OpenAI returned invalid JSON`;
      }
    } catch (err) {
      llmNote = `${llmNote ? llmNote + " | " : ""}OpenAI error: ${err instanceof Error ? err.message.slice(0, 120) : "unknown"}`;
    }
  }

  if (!critique) {
    critique = buildHeuristicCritique(artifacts, category, targetRole, focusQuestion);
    analysisEngine = "heuristic";
  }

  const { first, last } = splitSiteName(artifacts.siteTitle);

  const notes: DesignNote[] = critique.notes.slice(0, 5).map((n, idx) => {
    const useHero = idx < 2;
    const useProj = idx === 2;
    const imgKey = useHero ? "desktop10" : useProj ? "desktopproject" : "desktopcase";
    const figLabel = useHero
      ? "FIG. 01 / Home viewport"
      : useProj
        ? "FIG. 02 / Interactive view"
        : "FIG. 03 / Deeper section";

    return {
      index: String(idx + 1).padStart(2, "0"),
      title: n.title,
      body: n.body,
      recommendation: n.recommendation,
      figureLabel: figLabel,
      image: imageUrls[imgKey] || imageUrls.desktop10,
      pins: [
        {
          number: idx + 1,
          x: clampPct(n.pinX, 35 + idx * 10),
          y: clampPct(n.pinY, 30 + idx * 8),
          label: n.pinLabel || n.title,
        },
      ],
    };
  });

  const heroPins: PinPoint[] = [0, 1, 2].map((idx) => {
    const rawPin = critique.heroPins?.[idx];
    const targetIdx =
      typeof rawPin?.noteIndex === "number"
        ? Math.min(notes.length - 1, Math.max(0, rawPin.noteIndex))
        : idx;
    const targetNote = notes[targetIdx];
    return {
      number: idx + 1,
      x: clampPct(rawPin?.x, targetNote?.pins[0]?.x ?? 35 + idx * 15),
      y: clampPct(rawPin?.y, targetNote?.pins[0]?.y ?? 35 + idx * 10),
      label: `Note ${targetIdx + 1} — ${targetNote?.title || "Finding"}`,
      noteIndex: targetIdx,
    };
  });

  const expectedTasks = RUBRIC_BY_CATEGORY[category] ?? RUBRIC_BY_CATEGORY.other;
  const normalizedTasks: RubricTaskRow[] = critique.tasks.slice(0, 5).map((t, idx) => ({
    task: t.task || expectedTasks[idx] || `Check ${idx + 1}`,
    desktopGrade: [0, 1, 2].includes(Number(t.desktopGrade))
      ? (Number(t.desktopGrade) as GradeLevel)
      : 1,
    desktopNote: t.desktopNote,
    mobileGrade: [0, 1, 2].includes(Number(t.mobileGrade))
      ? (Number(t.mobileGrade) as GradeLevel)
      : 1,
    mobileNote: t.mobileNote,
  }));

  const scores = computeOverallScores(normalizedTasks, artifacts.modes.rendered.score);

  return {
    id,
    slug,
    ownerEmail,
    targetUrl: artifacts.normalizedUrl,
    siteTitle: artifacts.siteTitle,
    siteNameFirst: first,
    siteNameLast: last,
    siteHost: artifacts.host,
    siteCategory: category,
    targetRole: targetRole || "General visitor",
    focusQuestion,
    version,
    previousReportSlug,
    createdAt: new Date().toISOString(),
    hero: {
      eyebrow: `${category.toUpperCase()} REVIEW / ${id.slice(0, 6).toUpperCase()}${version > 1 ? ` · V${version}` : ""}`,
      lead: critique.lead,
      intro: critique.intro,
      glance: critique.glance.slice(0, 3),
      heroImage: imageUrls.desktop10,
      pins: heroPins,
    },
    arrival: {
      eyebrow: "01 / HUMAN REVIEW · MOTION & CONTROL",
      heading: critique.arrivalHeading || "The first 30 seconds",
      summary: critique.arrivalSummary,
      devices: {
        desktop: {
          meta: "1440 × 900 / Sampled frames, live visit",
          defaultIndex: 2,
          steps: [
            {
              label: "1s",
              time: "00:01",
              title: "Initial document paint",
              caption: "First frame captured shortly after DOM content loaded.",
              image: imageUrls.desktop1 || imageUrls.desktop10,
            },
            {
              label: "3s",
              time: "00:03",
              title: "Styles & above-the-fold layout",
              caption: "Fonts and primary sections settle into place.",
              image: imageUrls.desktop3 || imageUrls.desktop10,
            },
            {
              label: "10s",
              time: "00:10",
              title: "Settled hero viewport",
              caption: `Hero state (${(artifacts.loadTimeMs / 1000).toFixed(1)}s load, LCP ${artifacts.webVitals.lcpMs}ms) under prefers-reduced-motion: reduce.`,
              image: imageUrls.desktop10,
            },
            {
              label: "20s",
              time: "00:20",
              title: "Mid-page scan",
              caption: "Scrolling reveals secondary content, features, or project cards.",
              image: imageUrls.desktop20 || imageUrls.desktop10,
            },
            {
              label: "30s",
              time: "00:30",
              title: "Interactive follow-through",
              caption: "Clicking the first prominent interactive element and scrolling into details.",
              image: imageUrls.desktop30 || imageUrls.desktop10,
            },
          ],
        },
        skip: {
          meta: artifacts.hasSkipOrOverlay
            ? `1440 × 900 / "${artifacts.skipButtonText}" selected`
            : "1440 × 900 / No blocking intro overlay detected",
          defaultIndex: 0,
          steps: [
            {
              label: "Skip",
              time: artifacts.hasSkipOrOverlay ? "SKIPPED" : "DIRECT",
              title: artifacts.hasSkipOrOverlay
                ? "Overlay bypassed immediately"
                : "Direct entry without intro gate",
              caption: artifacts.hasSkipOrOverlay
                ? `Clicked "${artifacts.skipButtonText}" to reveal the main page.`
                : "No intro gate or splash blocker prevented immediate reading.",
              image: imageUrls.desktopskip || imageUrls.desktop10,
            },
          ],
        },
        mobile: {
          meta: "390 × 844 / Emulated touch viewport",
          defaultIndex: 0,
          steps: [
            {
              label: "3s",
              time: "00:03",
              title: "Mobile first arrival",
              caption: artifacts.horizontalOverflowMobile
                ? "Captured at 390px; horizontal scroll overflow detected."
                : "Captured at 390×844 with clean horizontal fit.",
              image: imageUrls.mobile3 || imageUrls.desktop10,
            },
            {
              label: "Scroll 1",
              time: "MID",
              title: "Mid-page mobile flow",
              caption: "Inspecting card stacking, spacing, and readable line lengths on touchscreens.",
              image: imageUrls.mobilefolders || imageUrls.mobile3 || imageUrls.desktop10,
            },
            {
              label: "Detail",
              time: "DEEP",
              title: "Lower sections & CTA",
              caption: "Checking footer links, contact path, and deep content readability on mobile.",
              image: imageUrls.mobilecase || imageUrls.mobile3 || imageUrls.desktop10,
            },
          ],
        },
      },
    },
    review: {
      eyebrow: "02 / HUMAN REVIEW",
      heading: "How the visit went",
      rubricSubtitle: `${category.toUpperCase()} rubric · SiteScope 0.3`,
      tasks: normalizedTasks,
      keyboardNote:
        artifacts.keyboardSummary.workedLabels.length > 0
          ? `Keyboard · Tabbed through ${artifacts.keyboardSummary.workedLabels.join(", ")}${artifacts.keyboardSummary.escapeClosedModal === false ? ". Escape left dialog open." : artifacts.keyboardSummary.escapeClosedModal === true ? ". Escape closed dialog cleanly." : "."}`
          : "Keyboard · Limited focusable elements detected on initial Tab sweep.",
      notesHeading: "Five design notes",
      notes,
    },
    agents: {
      eyebrow: "03 / AI READABILITY",
      heading: "What’s visible without clicks?",
      summary:
        "Compare what an automated reader extracts from Initial HTML, Scripts disabled, the Loaded page, and an Interactive browser.",
      defaultMode: "rendered",
      modes: artifacts.modes,
      coverageNote: `Automated extraction across 4 retrieval depths · ${artifacts.modes.raw.score}/9 in initial HTML vs ${artifacts.modes.interactive.score}/9 after interactive crawl · ${artifacts.axeDesktopViolations} desktop / ${artifacts.axeMobileViolations} mobile axe-core issues.`,
    },
    prompt: {
      eyebrow: "04 / OPTIONAL",
      summary: "Copy the implementation brief for your developer or AI agent",
      promptText: critique.promptText,
    },
    plan: {
      eyebrow: "05 / NEXT STEPS",
      heading: "Three changes to try",
      subtitle: "Optional checks, saved in this browser.",
      tasks: critique.planTasks.slice(0, 3).map((t, idx) => ({
        id: `task-${idx + 1}`,
        label: t.label,
        tag: t.tag,
      })),
    },
    diagnostics: {
      axeDesktopViolations: artifacts.axeDesktopViolations,
      axeMobileViolations: artifacts.axeMobileViolations,
      axeSummary: artifacts.axeSummary,
      mobileAxeSummary: artifacts.mobileAxeSummary,
      analysisEngine,
      llmNote,
      loadTimeMs: artifacts.loadTimeMs,
      webVitals: artifacts.webVitals,
      seoOg: artifacts.seoOg,
      linkHealth: artifacts.linkHealth,
      uxSignals: artifacts.uxSignals,
      scores,
    },
  };
}
