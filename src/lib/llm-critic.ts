import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { AuditArtifacts } from "@/lib/auditor";
import type {
  DesignNote,
  GradeLevel,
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
  const { renderedSignals, rawSignals, modes, axeDesktopViolations, horizontalOverflowMobile } =
    artifacts;
  const rawScore = modes.raw.score;
  const renderedScore = modes.rendered.score;
  const interactiveScore = modes.interactive.score;
  const isSpaHeavy = rawScore + 2 <= renderedScore;
  const topViolation = artifacts.axeSummary[0];

  const lead = isSpaHeavy
    ? `What if ${artifacts.siteTitle} answered visitors before scripts finished?`
    : renderedSignals.hasMetricsOrNumbers
      ? `Clear story, sharper hierarchy could elevate the first 10 seconds.`
      : `What if the proof and next step led the first screen?`;

  const intro = focusQuestion
    ? `Reviewed for "${focusQuestion}". ${artifacts.siteTitle} loaded in ${(artifacts.loadTimeMs / 1000).toFixed(1)}s and exposed ${renderedScore}/9 core signals once hydrated${rawScore < renderedScore ? `, compared to ${rawScore}/9 in initial HTML` : ""}.`
    : `${artifacts.siteTitle} (${targetRole || category}) reached interactive state in ${(artifacts.loadTimeMs / 1000).toFixed(1)}s with ${axeDesktopViolations} automated desktop accessibility findings.`;

  const glance = [
    {
      focus: "First visit",
      human: artifacts.prefersReducedMotionSafe
        ? `Hero settles in ${(artifacts.loadTimeMs / 1000).toFixed(1)}s with "${renderedSignals.h1 || renderedSignals.title || "page heading"}" visible.`
        : "Continuous motion keeps running above the fold even with reduced-motion preference active.",
      ai:
        rawScore <= 3
          ? `Initial HTML exposes only ${rawScore}/9 signals; most content depends on client JavaScript.`
          : `Initial HTML already exposes ${rawScore}/9 key signals for crawlers and previews.`,
    },
    {
      focus: "Finding work",
      human:
        renderedSignals.directProjectLinks >= 3
          ? `${renderedSignals.directProjectLinks} navigable links appear on the surface.`
          : "Primary links are sparse or tucked inside interactive drawers rather than clear cards.",
      ai:
        renderedScore < interactiveScore
          ? `Interactive clicks unlocked ${interactiveScore - renderedScore} extra facts missing on initial load.`
          : "Key headings and links are reachable without extra scripted clicks.",
    },
    {
      focus: "Action & proof",
      human: renderedSignals.hasMetricsOrNumbers
        ? "Concrete outcomes or metrics appear in the copy."
        : "Visitors have to infer impact because measurable outcomes are missing above the fold.",
      ai: renderedSignals.hasContact
        ? "Contact/action entry points are discoverable in rendered markup."
        : "No clear mailto or direct contact route was detected in the rendered HTML.",
    },
  ];

  const tasks: LlmCritiqueShape["tasks"] = [
    {
      task: "First look",
      desktopGrade: renderedSignals.h1 ? 2 : 1,
      desktopNote: renderedSignals.h1
        ? `Primary heading "${renderedSignals.h1.slice(0, 48)}" establishes intent quickly.`
        : "No clear <h1> headline anchors the top viewport on initial arrival.",
      mobileGrade: horizontalOverflowMobile ? 1 : 2,
      mobileNote: horizontalOverflowMobile
        ? "Horizontal overflow detected at 390px width; trim wide fixed elements."
        : "Content stacks cleanly within the 390px mobile viewport without overflow.",
    },
    {
      task: "Focus",
      desktopGrade: artifacts.prefersReducedMotionSafe ? 2 : 1,
      desktopNote: artifacts.prefersReducedMotionSafe
        ? "Motion remains calm under prefers-reduced-motion."
        : "Active infinite animations continue running even when reduced motion is requested.",
      mobileGrade: 2,
      mobileNote: "Vertical mobile pacing keeps primary messaging grouped near the top.",
    },
    {
      task: "Find work",
      desktopGrade: renderedSignals.directProjectLinks >= 4 ? 2 : 1,
      desktopNote:
        renderedSignals.directProjectLinks >= 4
          ? `${renderedSignals.directProjectLinks} direct links guide visitors to deeper pages.`
          : "Few direct <a href> routes exist on the landing surface; surface key destinations directly.",
      mobileGrade: renderedSignals.directProjectLinks >= 3 ? 2 : 1,
      mobileNote: "Mobile navigation exposes main sections after scrolling down the page.",
    },
    {
      task: "Evidence",
      desktopGrade: renderedSignals.hasMetricsOrNumbers ? 2 : 1,
      desktopNote: renderedSignals.hasMetricsOrNumbers
        ? "Quantified proof or outcome language reinforces credibility."
        : "Add 1–2 measurable results or before/after proof points near your headline.",
      mobileGrade: renderedSignals.hasMetricsOrNumbers ? 2 : 1,
      mobileNote: "Scannable proof blocks hold up well on narrower screens when kept concise.",
    },
    {
      task: "Follow-up",
      desktopGrade: renderedSignals.hasContact && axeDesktopViolations <= 2 ? 2 : 1,
      desktopNote: renderedSignals.hasContact
        ? `Contact path is present (${axeDesktopViolations} axe-core findings to clean up).`
        : "Expose a direct contact or primary CTA link in both header and footer.",
      mobileGrade: artifacts.axeMobileViolations <= 2 ? 2 : 1,
      mobileNote: `${artifacts.axeMobileViolations} mobile accessibility findings detected via axe-core.`,
    },
  ];

  const notes: LlmCritiqueShape["notes"] = [
    {
      title: "First-impression clarity",
      body: renderedSignals.h1
        ? `The H1 ("${renderedSignals.h1.slice(0, 60)}") frames the page, while ${rawSignals.textLength < 200 ? "initial HTML sends very little text before hydration." : "key supporting context sits below the fold."}`
        : "The landing viewport lacks a single unmistakable <h1> statement telling visitors what this site is and who it serves.",
      recommendation:
        "Pair a crisp 1-line value proposition with a direct primary CTA and one concrete proof point inside the top 720px.",
      pinX: 28,
      pinY: 34,
      pinLabel: "Lead with clear <h1> value proposition",
    },
    {
      title: "Visual hierarchy & CTA focus",
      body: `Found ${renderedSignals.headings.length} headings and ${renderedSignals.linkCount} total links on the rendered page. Keeping the primary call-to-action visually dominant helps scanners act within 5 seconds.`,
      recommendation:
        "Give your primary CTA button highest contrast and trim competing secondary links in the top header.",
      pinX: 72,
      pinY: 20,
      pinLabel: "Tighten top-bar & CTA contrast",
    },
    {
      title: "Keyboard & accessibility",
      body: `Tabbing reached ${artifacts.keyboardSummary.tabStops} interactive controls (${artifacts.keyboardSummary.focusVisibleCount} with visible focus rings). Automated axe-core detected ${axeDesktopViolations} desktop issues${topViolation ? ` led by "${topViolation.id}"` : ""}.`,
      recommendation: topViolation
        ? `Resolve "${topViolation.id}" (${topViolation.description}) and ensure every interactive element shows a clear :focus-visible outline.`
        : "Add explicit :focus-visible styles and verify Escape closes any open modal or drawer.",
      pinX: 22,
      pinY: 54,
      pinLabel: "Ensure visible keyboard focus & WCAG fixes",
    },
    {
      title: "AI readability & HTML links",
      body: `Initial HTML scored ${rawScore}/9 vs ${interactiveScore}/9 in an interactive browser. ${rawScore < renderedScore ? "Crawlers and link-preview bots without JS miss key sections." : "Server-rendered content is already well structured."}`,
      recommendation:
        "Server-render key titles, descriptions, and real <a href> URLs for every featured section or case study.",
      pinX: 50,
      pinY: 66,
      pinLabel: "Expose key links & summaries in raw HTML",
    },
    {
      title: "Evidence & next step",
      body: renderedSignals.hasMetricsOrNumbers
        ? "Metrics appear in the copy, though surfacing the single strongest outcome earlier will raise conversion for time-pressed visitors."
        : "Visitors looking for proof have to dig for numbers, outcomes, or concrete examples before deciding to reach out.",
      recommendation:
        "Add a concise outcome/metric strip and a direct contact or try-it action right below your featured work.",
      pinX: 64,
      pinY: 44,
      pinLabel: "Highlight measurable proof & primary action",
    },
  ];

  const promptText = `Before editing
- Inspect the entry route for ${artifacts.normalizedUrl} (${category}, target: ${targetRole || "general visitor"}).
- Keep the current visual brand while sharpening first-visit clarity, accessibility, and HTML discoverability.

1. Strengthen the opening viewport
- Ensure one clear <h1> summarizes what you offer and why it matters above the fold.
- Respect prefers-reduced-motion: reduce and ensure any intro/loader can be skipped immediately.

2. Fix accessibility & keyboard findings (${axeDesktopViolations} desktop axe-core issues)
${
  artifacts.axeSummary.length > 0
    ? artifacts.axeSummary
        .map((v) => `- Fix "${v.id}" (${v.impact}, ${v.nodes} node(s)): ${v.description}`)
        .join("\n")
    : "- Ensure all interactive buttons/links have accessible names and visible :focus-visible outlines."
}
- Verify Escape closes open drawers/modals and restores focus.

3. Improve AI & crawler readability (${rawScore}/9 raw HTML -> ${interactiveScore}/9 interactive)
- Server-render the primary heading, summary, featured items, and direct <a href> links in the initial HTML response.
- Include concrete metrics/outcomes and a clear contact/CTA link in the initial markup.

Acceptance
- Re-test at 1440×900 and 390×844 with zero horizontal overflow and zero critical axe-core violations.`;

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
      ? `Detected an entry overlay ("${artifacts.skipButtonText}") at arrival; settled desktop view loaded in ${(artifacts.loadTimeMs / 1000).toFixed(1)}s.`
      : `Page settled on Desktop (1440×900) in ${(artifacts.loadTimeMs / 1000).toFixed(1)}s${artifacts.prefersReducedMotionSafe ? " with calm motion." : " with active continuous animations."}`,
    tasks,
    notes,
    promptText,
    planTasks: [
      { label: "Sharpen the above-the-fold headline & proof", tag: "HUMAN · CLARITY" },
      { label: "Server-render featured links in initial HTML", tag: "HUMAN + AI · DISCOVERY" },
      {
        label: topViolation ? `Fix ${topViolation.id} & keyboard focus` : "Verify keyboard focus & Escape handling",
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
  return `You are an expert UX researcher and web accessibility/AI-readability critic writing a crisp editorial review in the exact tone of SiteScope (direct, observant, constructive, concise).

Target URL: ${artifacts.normalizedUrl}
Category: ${category}
Target audience / role: ${targetRole || "General visitors"}
Focus question from requester: ${focusQuestion || "General UX and AI readability audit"}

Measured telemetry:
- Load time: ${artifacts.loadTimeMs}ms
- Skip/overlay button detected: ${artifacts.hasSkipOrOverlay ? artifacts.skipButtonText : "No"}
- Reduced-motion safe: ${artifacts.prefersReducedMotionSafe}
- Mobile 390px horizontal overflow: ${artifacts.horizontalOverflowMobile}
- Keyboard Tab stops reached: ${artifacts.keyboardSummary.tabStops} (visible focus: ${artifacts.keyboardSummary.focusVisibleCount})
- Axe-core violations: Desktop=${artifacts.axeDesktopViolations}, Mobile=${artifacts.axeMobileViolations}
- Top axe findings: ${JSON.stringify(artifacts.axeSummary)}
- 4-mode AI readability scores: raw=${artifacts.modes.raw.score}/9, nojs=${artifacts.modes.nojs.score}/9, rendered=${artifacts.modes.rendered.score}/9, interactive=${artifacts.modes.interactive.score}/9
- Rendered H1: ${artifacts.renderedSignals.h1}
- Rendered headings: ${JSON.stringify(artifacts.renderedSignals.headings.slice(0, 8))}
- Rendered text excerpt: ${artifacts.renderedSignals.textSample.slice(0, 1200)}

Inspect the attached screenshots (Desktop home, Desktop interactive/scrolled view, Mobile view) and return ONLY valid JSON matching this schema:
{
  "lead": "Short punchy editorial thesis question or statement (<14 words)",
  "intro": "2 concise sentences referencing something specific seen on this site.",
  "glance": [
    { "focus": "First visit", "human": "...", "ai": "..." },
    { "focus": "Finding work", "human": "...", "ai": "..." },
    { "focus": "Action & proof", "human": "...", "ai": "..." }
  ],
  "heroPins": [
    { "number": 1, "x": 42, "y": 55, "label": "Note 1 — ...", "noteIndex": 0 },
    { "number": 2, "x": 78, "y": 22, "label": "Note 2 — ...", "noteIndex": 1 },
    { "number": 3, "x": 24, "y": 48, "label": "Note 3 — ...", "noteIndex": 2 }
  ],
  "arrivalHeading": "The first 30 seconds",
  "arrivalSummary": "1-2 sentences describing how the desktop and mobile arrival behaved.",
  "tasks": [
    { "task": "First look", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "Focus", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "Find work", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "Evidence", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." },
    { "task": "Follow-up", "desktopGrade": 0|1|2, "desktopNote": "...", "mobileGrade": 0|1|2, "mobileNote": "..." }
  ],
  "notes": [
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 42, "pinY": 55, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 78, "pinY": 22, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 24, "pinY": 48, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 52, "pinY": 40, "pinLabel": "..." },
    { "title": "...", "body": "...", "recommendation": "...", "pinX": 35, "pinY": 30, "pinLabel": "..." }
  ],
  "promptText": "Actionable coding-agent implementation brief with sections: Before editing, 1..., 2..., 3..., Acceptance and delivery",
  "planTasks": [
    { "label": "Short action 1", "tag": "HUMAN · ..." },
    { "label": "Short action 2", "tag": "HUMAN + AI · ..." },
    { "label": "Short action 3", "tag": "HUMAN · ..." }
  ]
}
Pin x/y coordinates must be percentages (10..90) pointing to real regions on the attached screenshots.`;
}

function parseJsonResponse(raw: string): LlmCritiqueShape | null {
  try {
    const cleaned = raw
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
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
  const { id, slug, ownerEmail, category, targetRole, focusQuestion, version, previousReportSlug, artifacts, imageUrls } = params;

  let critique: LlmCritiqueShape | null = null;
  let analysisEngine: "gemini" | "openai" | "heuristic" = "heuristic";

  const prompt = buildSystemPrompt(artifacts, category, targetRole, focusQuestion);
  const heroB64 = artifacts.images.desktop10?.toString("base64");
  const projB64 = artifacts.images.desktopproject?.toString("base64");
  const mobB64 = artifacts.images.mobile3?.toString("base64");

  if (process.env.GEMINI_API_KEY && heroB64) {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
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
      }
    } catch {
      // fall through to OpenAI or heuristic
    }
  }

  if (!critique && process.env.OPENAI_API_KEY && heroB64) {
    try {
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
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
      }
    } catch {
      // fall back to heuristic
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

  const normalizedTasks: RubricTaskRow[] = critique.tasks.slice(0, 5).map((t) => ({
    task: t.task,
    desktopGrade: [0, 1, 2].includes(Number(t.desktopGrade)) ? (Number(t.desktopGrade) as GradeLevel) : 1,
    desktopNote: t.desktopNote,
    mobileGrade: [0, 1, 2].includes(Number(t.mobileGrade)) ? (Number(t.mobileGrade) as GradeLevel) : 1,
    mobileNote: t.mobileNote,
  }));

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
              caption: `Hero state (${(artifacts.loadTimeMs / 1000).toFixed(1)}s load) under prefers-reduced-motion: reduce.`,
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
      rubricSubtitle: "Automated + UX heuristic · Pilot 0.2",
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
      coverageNote: `Automated extraction across 4 retrieval depths · ${artifacts.modes.raw.score}/9 in initial HTML vs ${artifacts.modes.interactive.score}/9 after interactive crawl · ${artifacts.axeDesktopViolations} desktop axe-core issues.`,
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
      analysisEngine,
      loadTimeMs: artifacts.loadTimeMs,
      webVitals: artifacts.webVitals,
      seoOg: artifacts.seoOg,
      linkHealth: artifacts.linkHealth,
    },
  };
}
