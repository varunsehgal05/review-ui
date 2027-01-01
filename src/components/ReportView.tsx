"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import type {
  AgentModeKey,
  AtoZElementCheck,
  AtsMatchResult,
  DesignNote,
  GradeLevel,
  IssueManagementMeta,
  LeaderboardEntry,
  NoteComment,
  PinPoint,
  ReportData,
  ReportViewMode,
  ReportVisibility,
  RumSummary,
} from "@/types/review";
import { evaluateAtsAgainstJobDescription } from "@/lib/ats-scoring";
import { checkSafeText } from "@/lib/moderation";
import {
  classifyPinCategory,
  extractFixChecklistItems,
  extractNormalizedIssues,
  verifyIssuesAcrossVersions,
  type PinCategory,
} from "@/lib/point-to-point";
import { BrandMark } from "@/components/BrandMark";
import { AnimationSuggestionsSection } from "@/components/AnimationSuggestionsSection";
import { InfoHintButton } from "@/components/InfoHintButton";
import { LeaderboardPublishCard } from "@/components/LeaderboardPublishCard";
import { useSitePreferences } from "@/components/SitePreferencesProvider";
import { ButtonSpinner } from "@/components/Spinner";
import { TopographicWaves } from "@/components/TopographicWaves";
import { ArrowUp, MoreHorizontal, RotateCw } from "lucide-react";

interface ReportViewProps {
  report: ReportData;
  userEmail: string | null;
  userName?: string | null;
  isOwner: boolean;
  isAdmin?: boolean;
  initialComments?: NoteComment[];
  previousReport?: ReportData | null;
  ownerHandle?: string;
  ownerLinkedinUrl?: string;
  ownerGithubUrl?: string;
  initialLeaderboardEntry?: LeaderboardEntry | null;
  initialWeeklyEligibility?: {
    canPost: boolean;
    nextEligibleAt?: string;
    remainingHuman?: string;
  };
}

const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "loading-screen", label: "Loading" },
  { id: "arrival", label: "First visit" },
  { id: "review", label: "Human UX" },
  { id: "projects", label: "Projects" },
  { id: "animations", label: "Motion" },
  { id: "agents", label: "AI access" },
  { id: "atoz", label: "A–Z" },
  { id: "resume", label: "Résumé" },
  { id: "plan", label: "Next" },
] as const;

function SafeAuditImage({
  candidates,
  alt,
  className,
  fallbackText = "Visual capture unavailable for this interactive view",
}: {
  candidates: Array<string | undefined>;
  alt: string;
  className?: string;
  fallbackText?: string;
}) {
  const validUrls = candidates.filter((u): u is string => Boolean(u && u.trim()));
  const [idx, setIdx] = useState(0);
  const activeSrc = validUrls[idx];

  if (!activeSrc) {
    return (
      <div className="w-full h-44 rounded-[10px] border border-dashed border-[#cbd0de] bg-[#eef1f8] flex flex-col items-center justify-center px-4 text-center gap-1.5">
        <span className="font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
          Capture fallback
        </span>
        <span className="text-[12px] text-[#4a5572]">{fallbackText}</span>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={activeSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setIdx((prev) => prev + 1)}
      className={className}
    />
  );
}

function GradeBadge({ grade }: { grade: GradeLevel | null }) {
  if (grade === 0) {
    return <span className="font-semibold text-[#963c29]">Missing</span>;
  }
  if (grade === 1) {
    return <span className="font-semibold text-[#8a5612]">Friction</span>;
  }
  if (grade === 2) {
    return <span className="font-semibold text-[#245c4b]">Clear</span>;
  }
  return <span className="font-semibold text-[#4a5572]">Unverified</span>;
}

function classifyUxVsUi(note: DesignNote): {
  uxImpact: string;
  uiPolish: string;
  inEasyWords: string;
  hasIssue: boolean;
} {
  const hay = `${note.title} ${note.body} ${note.recommendation}`.toLowerCase();
  const touchesNav = /\b(nav|click|flow|button|link|discover|find|project|tab|scroll|menu|focus|keyboard|loading|skip|speed|lcp|mobile)\b/.test(
    hay
  );
  const touchesVisual = /\b(contrast|font|color|space|spacing|align|layout|cls|card|typography|padding|truncate|visual|hero)\b/.test(
    hay
  );
  const looksHealthy = /\b(scored 9\/9|pass|0 desktop|clean|strong|verified|healthy|accessible)\b/i.test(
    `${note.body}`
  ) && !/\b(missing|broken|slow|unlabeled|failed|fix|add|improve)\b/i.test(note.body);

  const easyExplanation = looksHealthy
    ? `This area already performs well for most visitors — keep the structure intact as you ship updates while applying the optional polish tip below.`
    : touchesNav
      ? `Right now visitors or keyboard users can lose momentum here because controls, routes, or proof take extra effort to reach. Streamlining this shortens time-to-value.`
      : `First-time visitors scan quickly for clarity, trust, and contrast. Tightening this makes the value and primary next step obvious in under 3 seconds.`;

  return {
    hasIssue: !looksHealthy,
    inEasyWords: easyExplanation,
    uxImpact: touchesNav
      ? "Faster task completion, clearer navigation flow, and fewer dead-end clicks across desktop & keyboard."
      : "Visitors grasp what you offer and where to click within the first few seconds.",
    uiPolish: touchesVisual
      ? "Stronger typography hierarchy, cleaner card spacing, and higher contrast across screen sizes."
      : "Labels, active states, and call-to-action affordances stand out unambiguously at a glance.",
  };
}

function AnnotatedPinMarker({
  pin,
  variant = "hero",
  relatedNote,
  onSelect,
}: {
  pin: PinPoint;
  variant?: "hero" | "note" | "lightbox";
  relatedNote?: DesignNote;
  onSelect?: () => void;
}) {
  const verticalClass = pin.y < 34 ? "top-full mt-2.5" : "bottom-full mb-2.5";
  const horizontalClass =
    pin.x < 25
      ? "left-0"
      : pin.x > 75
        ? "right-0"
        : "left-1/2 -translate-x-1/2";
  const detailText =
    relatedNote?.recommendation ||
    relatedNote?.title ||
    "Annotated UI area from automated inspection";

  const buttonClass =
    variant === "hero"
      ? "animate-pin-pulse w-7 h-7 bg-[#f5d565]/95 text-[#141b33] text-[12px] hover:bg-white hover:ring-3 hover:ring-[#ea734b]"
      : variant === "lightbox"
        ? "w-8 h-8 bg-white text-[#141b33] ring-3 ring-[#ea734b] text-[13px] shadow-md hover:scale-110"
        : "w-7 h-7 bg-white/95 text-[#141b33] ring-3 ring-[#ea734b] text-[12px] shadow-md hover:scale-110";

  return (
    <div
      style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
      className="no-print group/pin absolute -translate-x-1/2 -translate-y-1/2 z-20 hover:z-40 focus-within:z-40"
    >
      <button
        type="button"
        aria-label={`Pin ${pin.number}: ${pin.label}`}
        onClick={onSelect}
        className={`font-mono-meta font-bold rounded-full transition-all cursor-pointer flex items-center justify-center ${buttonClass}`}
      >
        {pin.number}
      </button>
      <div
        role="tooltip"
        className={`pointer-events-none opacity-0 translate-y-1 group-hover/pin:opacity-100 group-hover/pin:translate-y-0 group-focus-within/pin:opacity-100 group-focus-within/pin:translate-y-0 transition-all duration-150 absolute ${verticalClass} ${horizontalClass} w-56 sm:w-64 rounded-[12px] border border-[#3a4773] bg-[#141b33]/98 text-[#faf9f4] p-3 shadow-2xl text-left z-50`}
      >
        <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#2c3861]">
          <span className="font-mono-meta text-[10px] uppercase tracking-wider text-[#f5d565] font-semibold">
            Pin #{pin.number} · {pin.label}
          </span>
        </div>
        <p className="mt-1.5 text-[11px] leading-[1.45] text-[#dce3f5] line-clamp-3">
          {detailText}
        </p>
        {onSelect && variant === "hero" && (
          <div className="mt-1.5 font-mono-meta text-[10px] text-[#f5d565]">
            Click pin to inspect note →
          </div>
        )}
      </div>
    </div>
  );
}

function sumRubric(report: ReportData, platform: "desktop" | "mobile"): number {
  return report.review.tasks.reduce((sum, row) => {
    const val = platform === "desktop" ? row.desktopGrade : row.mobileGrade;
    return sum + (val ?? 0);
  }, 0);
}

function buildMarkdownReport(report: ReportData): string {
  const lines: string[] = [
    `# SiteScope Review — ${report.siteTitle}`,
    `- **URL:** ${report.targetUrl}`,
    `- **Category:** ${report.siteCategory} | **Target Role:** ${report.targetRole}`,
    `- **Version:** v${report.version}`,
    "",
    `## Executive Thesis`,
    `> ${report.hero.lead}`,
    "",
    report.hero.intro,
    "",
    `## Human UX Rubric (Desktop ${sumRubric(report, "desktop")}/10 · Mobile ${sumRubric(report, "mobile")}/10)`,
    ...report.review.tasks.map(
      (t) =>
        `- **${t.task}**: Desktop=${t.desktopGrade ?? "?"}/2 (${t.desktopNote}) | Mobile=${t.mobileGrade ?? "?"}/2 (${t.mobileNote})`
    ),
    "",
    `## Five Design Notes`,
    ...report.review.notes.map(
      (n) =>
        `### ${n.index}. ${n.title}${n.resolved ? " (Resolved)" : ""}\n${n.body}\n- **Recommendation:** ${n.recommendation}`
    ),
    "",
    `## AI Readability`,
    `- Initial HTML: ${report.agents.modes.raw.score}/9`,
    `- Scripts disabled: ${report.agents.modes.nojs.score}/9`,
    `- Loaded page: ${report.agents.modes.rendered.score}/9`,
    `- Interactive browser: ${report.agents.modes.interactive.score}/9`,
    "",
    `## Next Steps`,
    ...report.plan.tasks.map((t) => `- [ ] ${t.label} (${t.tag})`),
  ];

  if (report.diagnostics.axeSummary.length > 0) {
    lines.push("", `## Axe-Core Accessibility Findings`);
    for (const v of report.diagnostics.axeSummary) {
      lines.push(`- **${v.id}** (${v.impact}, ${v.nodes} nodes): ${v.description}`);
    }
  }

  return lines.join("\n");
}

function buildClientBriefMarkdown(report: ReportData): string {
  const scores = report.diagnostics.scores;
  const sec = report.diagnostics.securityAudit;
  const a11y = report.diagnostics.a11yScorecard;
  return [
    `# Client Executive Audit Brief — ${report.siteTitle}`,
    ``,
    `- **Audited URL:** ${report.targetUrl}`,
    `- **Overall Grade:** ${scores?.grade ?? "B"}`,
    `- **Desktop UX:** ${scores?.desktopScore ?? "—"}/10 · **Mobile UX:** ${scores?.mobileScore ?? "—"}/10 · **AI Readiness:** ${scores?.aiScore ?? report.agents.modes.rendered.score}/9`,
    ...(a11y ? [`- **Accessibility Scorecard:** ${a11y.score}/100 (Grade ${a11y.grade})`] : []),
    ...(sec ? [`- **Security Hygiene:** ${sec.score}/100 (Grade ${sec.grade})`] : []),
    ``,
    `## Executive Summary`,
    report.hero.lead,
    ``,
    report.hero.intro,
    ``,
    `## Priority Action Plan`,
    ...report.plan.tasks.map((t, i) => `${i + 1}. **${t.label}** — ${t.tag}`),
    ``,
    `## Key UX & Conversion Findings`,
    ...report.review.notes
      .slice(0, 5)
      .map((n) => `- **${n.title}:** ${n.recommendation}`),
  ].join("\n");
}

interface ArrivalAssessment {
  status: "good" | "needs_work" | "bad";
  badge: string;
  why: string;
  whatToImprove: string[];
  howToFix: string[];
}

function evaluateArrivalStepAssessment(params: {
  deviceKey: "desktop" | "skip" | "mobile";
  step: { label: string; time: string; title: string; caption: string };
  report: ReportData;
}): ArrivalAssessment {
  const { deviceKey, step, report } = params;
  const vitals = report.diagnostics.webVitals;
  const rawLcpMs = vitals?.lcpMs ?? report.diagnostics.loadTimeMs ?? 0;
  const loader = report.diagnostics.loadingScreenReview;
  const hasSeparateLoader = Boolean(loader?.detected && (loader?.durationMs ?? 0) > 0);
  // When a site has a dedicated loading/boot screen, measure the MAIN site settle time AFTER the loading screen closes
  const postLoaderMs =
    loader?.postLoaderSettleMs ??
    (hasSeparateLoader
      ? Math.max(400, rawLcpMs - Math.round((loader?.durationMs ?? 0) * 0.85))
      : rawLcpMs);
  const lcpMs = hasSeparateLoader ? postLoaderMs : rawLcpMs;
  const cls = vitals?.cls ?? 0;
  const mobile = report.diagnostics.mobileMetrics;
  const rawScore = report.agents.modes.raw.score;
  const hasIntroGate =
    /intro|splash|overlay|skip/i.test(`${step.title} ${step.caption}`) &&
    !/without intro|no intro|no blocking/i.test(`${step.title} ${step.caption}`);

  if (deviceKey === "mobile") {
    const mobLcp =
      report.diagnostics.runtimeHealth?.throttledMobileLcpMs ?? lcpMs;
    const overflow = Boolean(mobile?.horizontalOverflow);
    const smallTaps = mobile?.smallTapTargetCount ?? 0;

    if (overflow || mobLcp > 4200 || smallTaps > 6) {
      return {
        status: mobLcp > 4500 || overflow ? "bad" : "needs_work",
        badge: mobLcp > 4500 || overflow ? "BAD · FIX NEEDED ✕" : "NEEDS WORK ⚠",
        why: overflow
          ? `Content overflows horizontally on a 390px mobile screen and took ${mobLcp}ms to reach main paint, causing awkward side-scrolling or slow arrival.`
          : `Mobile first-paint took ${mobLcp}ms with ${smallTaps} small touch target(s) (<44px), which slows thumb navigation on phones.`,
        whatToImprove: [
          ...(mobLcp > 2500 ? [`Cut mobile LCP from ${mobLcp}ms down below 2,500ms.`] : []),
          ...(smallTaps > 3 ? [`Enlarge ${smallTaps} mobile buttons/links to at least 44×44px.`] : []),
          ...(overflow ? ["Eliminate horizontal overflow at 390px viewport width."] : []),
        ],
        howToFix: [
          "Server-render the primary headline and summary before client hydration and defer non-critical scripts/iframes.",
          "Add `min-h-[44px] px-4` to dock/toolbar buttons and constrain wide wrappers with `max-w-full overflow-x-clip`.",
        ],
      };
    }

    return {
      status: "good",
      badge: "GOOD · MOBILE READY ✓",
      why: `Mobile viewport stacks without horizontal overflow and keeps touch friction low (${smallTaps} small tap targets, ${mobLcp}ms paint).`,
      whatToImprove:
        mobLcp > 2200
          ? [`Optional: Trim mobile LCP (${mobLcp}ms) closer to 1,800ms on 4G connections.`]
          : ["Maintain responsive layout and 44×44px touch targets across new features."],
      howToFix: [
        "Lazy-load below-the-fold screenshots (`loading=\"lazy\"`) and compress hero images as WebP/AVIF.",
      ],
    };
  }

  if (deviceKey === "skip") {
    if (hasIntroGate) {
      return {
        status: "needs_work",
        badge: "NEEDS WORK · INTRO GATE ⚠",
        why: "Visitors hit a splash/intro overlay before reading your actual work, adding friction and extra clicks on first arrival.",
        whatToImprove: [
          "Show core headline, role summary, and primary CTA immediately without requiring a Skip click.",
        ],
        howToFix: [
          "Replace blocking boot/splash modals with an immediate hero view or an optional non-blocking entrance animation (<400ms).",
        ],
      };
    }

    if (lcpMs > 3000) {
      return {
        status: "needs_work",
        badge: `GOOD ENTRY · SLOW LOAD (${lcpMs}ms) ⚠`,
        why: `No intro modal blocks visitors (good!), but initial main content still took ${lcpMs}ms to paint — recruiters often drop off if a page feels slow past 3 seconds.`,
        whatToImprove: [
          `Reduce desktop LCP from ${lcpMs}ms to under 2,500ms while preserving direct entry.`,
          ...(rawScore <= 3 ? [`Expose hero copy in initial HTML (currently ${rawScore}/9 raw signals).`] : []),
        ],
        howToFix: [
          "Preload critical fonts/background art (`<link rel=\"preload\">`), inline initial hero copy via SSR/SSG, and defer heavy app modals/iframes until clicked.",
        ],
      };
    }

    return {
      status: "good",
      badge: "GOOD · DIRECT ENTRY ✓",
      why: `Visitors enter straight into readable content in ${lcpMs}ms without any blocking splash overlay.`,
      whatToImprove: [
        "Keep above-the-fold headline, CTA, and navigation immediately interactive on arrival.",
      ],
      howToFix: [
        "Continue avoiding mandatory intro gates or heavy full-screen preloaders.",
      ],
    };
  }

  // Desktop arrival frames (1s / 3s / 10s)
  const isEarlyFrame = /1\s*s|3\s*s/i.test(step.time);
  const stillBlankEarly =
    isEarlyFrame &&
    (/blank|loading|empty|waiting|settling|hydrat/i.test(`${step.title} ${step.caption}`) ||
      lcpMs > 3500);

  if (stillBlankEarly || lcpMs > 4000) {
    const timingLabel = hasSeparateLoader
      ? `${lcpMs}ms after loader cleared`
      : `${lcpMs}ms LCP`;
    return {
      status: lcpMs > 5000 ? "bad" : "needs_work",
      badge: lcpMs > 5000 ? `BAD · VERY SLOW (${timingLabel}) ✕` : `NEEDS WORK · SLOW (${timingLabel}) ⚠`,
      why: hasSeparateLoader
        ? `Even after the initial loading screen (${((loader?.durationMs ?? 0) / 1000).toFixed(1)}s, rated separately above) finished, the main page still needed ${lcpMs}ms to settle.`
        : `At ${step.time}, visitors are still waiting on heavy scripts/assets (measured LCP ${lcpMs}ms, CLS ${cls}). Over ~3s wait causes noticeable first-visit bounce.`,
      whatToImprove: [
        `Speed up main content paint from ${lcpMs}ms to <= 2,500ms${hasSeparateLoader ? " once loading ends" : ""}.`,
        ...(rawScore <= 4 ? ["Ensure hero text renders before JS executes so early frames aren't empty."] : []),
      ],
      howToFix: [
        "Render the hero headline and summary directly in initial server HTML (SSR/SSG) with `font-display: swap`.",
        "Lazy-load secondary windows/embeds (`Figma`, third-party widgets) and pre-hydrate hero data behind the loader instead of fetching after it fades out.",
      ],
    };
  }

  if (cls > 0.1 || lcpMs > 2500) {
    return {
      status: "needs_work",
      badge: `NEEDS WORK · ${cls > 0.1 ? `CLS ${cls}` : hasSeparateLoader ? `${lcpMs}ms POST-LOADER` : `${lcpMs}ms LCP`} ⚠`,
      why:
        cls > 0.1
          ? `Visible elements shifted during load (CLS ${cls} > 0.10), making buttons jump under the cursor.`
          : `Page became usable cleanly, though LCP (${lcpMs}ms) sits slightly above the 2,500ms fast threshold.`,
      whatToImprove: [
        ...(cls > 0.1 ? ["Reserve explicit width/height/aspect-ratio on banners, avatars, and cards."] : []),
        ...(lcpMs > 2500 ? ["Trim initial JS/image payload to hit sub-2,500ms LCP."] : []),
      ],
      howToFix: [
        "Add explicit dimensions to images/cards and avoid late-injecting banners above existing content.",
      ],
    };
  }

  return {
    status: "good",
    badge: `GOOD · FAST & STABLE (${lcpMs}ms) ✓`,
    why: `Desktop paints cleanly by ${step.time} with ${lcpMs}ms LCP and calm motion (CLS ${cls}). Visitors immediately understand what the site offers.`,
    whatToImprove: [
      "Keep initial bundle lightweight as you add new portfolio projects or features.",
    ],
    howToFix: [
      "Preserve SSR/static hero rendering and automated regression monitoring.",
    ],
  };
}

export function ReportView({
  report: initialReport,
  userEmail,
  isOwner,
  isAdmin = false,
  initialComments = [],
  previousReport = null,
  ownerHandle,
  ownerLinkedinUrl,
  ownerGithubUrl,
  initialLeaderboardEntry = null,
  initialWeeklyEligibility,
}: ReportViewProps) {
  const router = useRouter();
  const [report, setReport] = useState<ReportData>(initialReport);
  const { settings, updateLocalSettings } = useSitePreferences();
  const [viewMode, setViewMode] = useState<ReportViewMode>(
    settings.reportViewMode ?? "expert"
  );
  const [activeSection, setActiveSection] = useState<string>("overview");
  const [deletingReport, setDeletingReport] = useState(false);
  const [confirmDeleteReport, setConfirmDeleteReport] = useState(false);

  useEffect(() => {
    setReport(initialReport);
  }, [initialReport]);

  // Progressive Stage 2 AI Enrichment listener when browser audit completes before LLM finishes
  useEffect(() => {
    if (report.isPublicSample || report.diagnostics.enrichmentStatus !== "enriching") return;
    let cancelled = false;
    let attempts = 0;
    const pollTimer = setInterval(async () => {
      attempts += 1;
      if (cancelled || attempts > 8) {
        clearInterval(pollTimer);
        return;
      }
      try {
        const res = await fetch(`/api/reports/${encodeURIComponent(report.slug)}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          enrichmentStatus?: string;
          report?: ReportData;
        };
        if (!cancelled && data.report && data.enrichmentStatus === "complete") {
          setReport(data.report);
          setNotesState(data.report.review.notes);
          clearInterval(pollTimer);
        }
      } catch {}
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(pollTimer);
    };
  }, [report.slug, report.isPublicSample, report.diagnostics.enrichmentStatus]);

  useEffect(() => {
    if (settings.reportViewMode) {
      setViewMode(settings.reportViewMode);
    }
  }, [settings.reportViewMode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const param = new URLSearchParams(window.location.search).get("mode");
    if (param === "simple" || param === "developer" || param === "expert") {
      setViewMode(param);
    }
  }, []);

  function handleChangeViewMode(nextMode: ReportViewMode) {
    setViewMode(nextMode);
    if (nextMode === "simple" && noteDetailTab === "code") {
      setNoteDetailTab("easy");
    }
    updateLocalSettings({ reportViewMode: nextMode });
    fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportViewMode: nextMode }),
    }).catch(() => {});
  }

  const [deviceKey, setDeviceKey] = useState<"desktop" | "skip" | "mobile">("desktop");
  const currentDevice = report.arrival.devices[deviceKey];
  const [stepIndex, setStepIndex] = useState<number>(
    report.arrival.devices.desktop.defaultIndex ?? 0
  );

  const [notesState, setNotesState] = useState<DesignNote[]>(report.review.notes);
  const [aToZFilter, setAToZFilter] = useState<
    "all" | "with_shots" | "nested" | "app" | "tab" | "button" | "route" | "issues"
  >("all");
  const [aToZQuery, setAToZQuery] = useState("");
  const [lightboxItem, setLightboxItem] = useState<AtoZElementCheck | null>(null);
  const [copiedLightboxFix, setCopiedLightboxFix] = useState(false);
  const [replayOpen, setReplayOpen] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const aToZItemsCount = report.diagnostics.aToZAudit?.items?.length ?? 0;

  useEffect(() => {
    if (!replayOpen || !replayPlaying || aToZItemsCount <= 1) return;
    const timer = window.setInterval(() => {
      setReplayIndex((prev) => (prev + 1) % aToZItemsCount);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [replayOpen, replayPlaying, aToZItemsCount]);

  useEffect(() => {
    if (!lightboxItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxItem(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxItem]);
  const [activeNoteIndex, setActiveNoteIndex] = useState<number>(0);
  const [noteDetailTab, setNoteDetailTab] = useState<"summary" | "easy" | "code" | "discuss">("summary");
  const [stageMode, setStageMode] = useState<"screenshot" | "mobile" | "full" | "live">(
    "screenshot"
  );
  const [pinCategory, setPinCategory] = useState<PinCategory>("all");
  const [expandedFixIdx, setExpandedFixIdx] = useState<number | null>(null);
  const [fixSimulatorChecked, setFixSimulatorChecked] = useState<Record<string, boolean>>({});
  const [simExpandedIds, setSimExpandedIds] = useState<Record<string, boolean>>({});
  const [showPins, setShowPins] = useState<boolean>(true);
  const [embedStatus, setEmbedStatus] = useState<{
    checked: boolean;
    blocked: boolean;
    reason?: string;
  }>(() => ({
    checked: typeof report.diagnostics.iframeBlocked === "boolean",
    blocked: Boolean(report.diagnostics.iframeBlocked),
    reason: report.diagnostics.iframeBlockReason,
  }));
  const [forceEmbed, setForceEmbed] = useState(false);
  const [iframeFailedHint, setIframeFailedHint] = useState(false);

  useEffect(() => {
    if (stageMode !== "live" || embedStatus.checked) return;
    let cancelled = false;
    fetch(`/api/embed-check?url=${encodeURIComponent(report.targetUrl)}`)
      .then((res) => (res.ok ? res.json() : { blocked: false }))
      .then((data: { blocked?: boolean; reason?: string }) => {
        if (!cancelled) {
          setEmbedStatus({
            checked: true,
            blocked: Boolean(data.blocked),
            reason: data.reason,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setEmbedStatus({ checked: true, blocked: false });
      });
    return () => {
      cancelled = true;
    };
  }, [stageMode, embedStatus.checked, report.targetUrl]);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const shareDialogRef = useRef<HTMLDialogElement | null>(null);
  const noteButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Version Diff toggle
  const [showCompare, setShowCompare] = useState(Boolean(previousReport));

  // Comments state
  const [comments, setComments] = useState<NoteComment[]>(initialComments);
  const [commentInput, setCommentInput] = useState<Record<string, string>>({});
  const [commentBusy, setCommentBusy] = useState(false);
  const [copiedFixIdx, setCopiedFixIdx] = useState<string | null>(null);

  // Share state
  const [visibility, setVisibility] = useState<ReportVisibility>(
    report.visibility ?? (report.isPublicSample ? "public" : "private")
  );
  const [sharedWith, setSharedWith] = useState<string[]>(report.sharedWith ?? []);
  const [inviteEmail, setInviteEmail] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  // Export & More menus
  const [exportOpen, setExportOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportOpen && !moreOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setExportOpen(false);
      }
      if (
        moreMenuRef.current &&
        !moreMenuRef.current.contains(e.target as Node)
      ) {
        setMoreOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExportOpen(false);
        setMoreOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [exportOpen, moreOpen]);

  const [agentMode, setAgentMode] = useState<AgentModeKey>(report.agents.defaultMode);
  const [promptOpen, setPromptOpen] = useState<boolean>(false);
  const [promptTab, setPromptTab] = useState<"brief" | "llms" | "jsonld">("brief");
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);

  // Ask SiteScope Web AI state
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiAnswer, setAiAnswer] = useState<{
    question: string;
    answer: string;
    engine: string;
  } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiAskError, setAiAskError] = useState<string | null>(null);

  // Interactive ATS Score state (auto-computes 2026 Role Standard Benchmark if no custom JD saved yet)
  const [jdText, setJdText] = useState("");
  const [atsBusy, setAtsBusy] = useState(false);
  const [atsError, setAtsError] = useState<string | null>(null);
  const [atsResult, setAtsResult] = useState<AtsMatchResult | undefined>(() => {
    const rev = report.diagnostics.resumeReview;
    if (!rev) return undefined;
    if (rev.atsReview) return rev.atsReview;
    const seedText =
      rev.extractedResumeText?.trim() ||
      [rev.candidateRole, rev.summary, rev.detectedSkills.join(", "), ...rev.strengths].join("\n");
    return evaluateAtsAgainstJobDescription({
      resumeText: seedText,
      resumeSource: rev.source,
      resumeUrl: rev.resumeUrl,
      targetRole: report.targetRole,
      category: report.siteCategory,
      reviewLevel: report.reviewLevel,
      allowBenchmarkFallback: true,
    });
  });
  const [showAtsRecheckForm, setShowAtsRecheckForm] = useState(false);
  const [rumSummary, setRumSummary] = useState<RumSummary | null>(null);
  const [findingFeedbackSent, setFindingFeedbackSent] = useState<Record<string, string>>({});
  const [issueSaveBusyIdx, setIssueSaveBusyIdx] = useState<string | null>(null);
  const [bulletDraft, setBulletDraft] = useState<string>(
    () => report.diagnostics.resumeReview?.candidateBullets?.[0] || ""
  );
  const [bulletBusy, setBulletBusy] = useState(false);
  const [bulletErr, setBulletErr] = useState<string | null>(null);
  const [bulletImproved, setBulletImproved] = useState<{
    original: string;
    identifiedProblem: string;
    improvedVersion: string;
    explanation: string;
    questionToConfirm: string;
    engine?: string;
  } | null>(null);
  const [trialClaimId, setTrialClaimId] = useState<string | null>(null);
  const [claimStatusMsg, setClaimStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const tc = sp.get("trialClaim");
      if (tc) setTrialClaimId(tc);
    } catch {}
  }, []);

  useEffect(() => {
    fetch(`/api/rum?host=${encodeURIComponent(report.siteHost)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: RumSummary | null) => {
        if (d && d.sampleCount > 0) setRumSummary(d);
      })
      .catch(() => {});
  }, [report.siteHost]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === "INPUT" || targetTag === "TEXTAREA" || targetTag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "j") {
        setActiveNoteIndex((i) => Math.min(notesState.length - 1, i + 1));
      } else if (e.key === "k") {
        setActiveNoteIndex((i) => Math.max(0, i - 1));
      } else if (e.key === "1") {
        setViewMode("simple");
      } else if (e.key === "2") {
        setViewMode("developer");
      } else if (e.key === "3") {
        setViewMode("expert");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [notesState.length]);

  async function handleUpdateIssueMeta(noteIndex: string, meta: IssueManagementMeta) {
    if (!userEmail || report.isPublicSample) return;
    setIssueSaveBusyIdx(noteIndex);
    setNotesState((prev) =>
      prev.map((n) =>
        n.index === noteIndex
          ? { ...n, resolved: meta.status === "resolved", issueMeta: meta }
          : n
      )
    );
    try {
      await fetch(`/api/reports/${encodeURIComponent(report.slug)}/issues`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteIndex, ...meta }),
      });
    } finally {
      setIssueSaveBusyIdx(null);
    }
  }

  async function handleSubmitFindingFeedback(
    ruleId: string,
    findingTitle: string,
    accurate: boolean,
    reason?: string
  ) {
    if (!userEmail) {
      setFindingFeedbackSent((p) => ({ ...p, [ruleId]: "Sign in to submit feedback" }));
      return;
    }
    setFindingFeedbackSent((p) => ({
      ...p,
      [ruleId]: accurate ? "Marked accurate ✓" : "Reported false positive ✓",
    }));
    await fetch("/api/findings-feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reportSlug: report.slug,
        ruleId,
        findingTitle,
        accurate,
        reason,
        engineVersion: report.diagnostics.environmentManifest?.engineVersion || "sitescope-2.4",
      }),
    }).catch(() => {});
  }

  async function handleImproveBullet(mode: "wording" | "technical" | "impact") {
    const clean = bulletDraft.trim();
    if (clean.length < 10) {
      setBulletErr("Enter at least 10 characters of a résumé bullet to improve.");
      return;
    }
    setBulletBusy(true);
    setBulletErr(null);
    try {
      const res = await fetch(
        `/api/reports/${encodeURIComponent(report.slug)}/resume-improve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bullet: clean,
            mode,
            jobDescription: jdText.trim() || undefined,
          }),
        }
      );
      const data = (await res.json()) as {
        error?: string;
        original?: string;
        identifiedProblem?: string;
        improvedVersion?: string;
        explanation?: string;
        questionToConfirm?: string;
        engine?: string;
      };
      if (!res.ok || !data.improvedVersion) {
        setBulletErr(data.error || "Could not rewrite bullet.");
        return;
      }
      setBulletImproved({
        original: data.original || clean,
        identifiedProblem: data.identifiedProblem || "",
        improvedVersion: data.improvedVersion,
        explanation: data.explanation || "",
        questionToConfirm: data.questionToConfirm || "",
        engine: data.engine,
      });
    } catch {
      setBulletErr("Network error improving résumé bullet.");
    } finally {
      setBulletBusy(false);
    }
  }
  const [projectLightbox, setProjectLightbox] = useState<{
    title: string;
    image: string;
    detail: string;
  } | null>(null);

  async function handleRunAtsMatch(e: React.FormEvent) {
    e.preventDefault();
    setAtsError(null);
    const cleaned = jdText.trim();
    if (cleaned.length < 25) {
      setAtsError(
        "Paste a real Job Description (at least 25 characters) to compute an ATS match score."
      );
      return;
    }
    setAtsBusy(true);
    try {
      const res = await fetch(
        `/api/reports/${encodeURIComponent(report.slug)}/ats`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobDescription: cleaned }),
        }
      );
      const data = (await res.json()) as {
        error?: string;
        atsReview?: AtsMatchResult;
      };
      if (!res.ok || !data.atsReview) {
        setAtsError(data.error || "Could not compute ATS match.");
        return;
      }
      setAtsResult(data.atsReview);
      setShowAtsRecheckForm(false);
    } catch {
      setAtsError("Network error while checking ATS score against Job Description.");
    } finally {
      setAtsBusy(false);
    }
  }

  const storageKey = `sitescope:${report.id}:v2`;
  const [checkedTasks, setCheckedTasks] = useState<boolean[]>(() =>
    report.plan.tasks.map(() => false)
  );

  useEffect(() => {
    try {
      const saved =
        window.localStorage.getItem(storageKey) ??
        window.localStorage.getItem(`folio-lens:${report.id}:v2`);
      if (saved) {
        const parsed = JSON.parse(saved) as unknown;
        if (Array.isArray(parsed)) {
          setCheckedTasks(report.plan.tasks.map((_, i) => Boolean(parsed[i])));
        }
      }
    } catch {
      // ignore
    }
  }, [storageKey, report.id, report.plan.tasks]);

  function togglePlanTask(idx: number) {
    setCheckedTasks((prev) => {
      const next = prev.map((v, i) => (i === idx ? !v : v));
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function resetPlanTasks() {
    const empty = report.plan.tasks.map(() => false);
    setCheckedTasks(empty);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(empty));
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    const elements = SECTIONS.map((s) => document.getElementById(s.id)).filter(
      Boolean
    ) as HTMLElement[];

    if (elements.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target?.id) {
          setActiveSection(visible[0].target.id);
        }
      },
      { rootMargin: "-20% 0px -55% 0px", threshold: [0.1, 0.35, 0.6] }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [viewMode]);

  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > 520);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  function switchDevice(next: "desktop" | "skip" | "mobile") {
    setDeviceKey(next);
    const defIdx = report.arrival.devices[next].defaultIndex ?? 0;
    setStepIndex(
      Math.min(defIdx, Math.max(0, report.arrival.devices[next].steps.length - 1))
    );
  }

  function jumpToNote(noteIdx: number) {
    const clamped = Math.max(0, Math.min(notesState.length - 1, noteIdx));
    setActiveNoteIndex(clamped);
    setNoteDetailTab(viewMode === "simple" ? "easy" : "summary");
    setStageMode("screenshot");
    window.history.replaceState(null, "", "#review");
    const reviewEl = document.getElementById("review");
    reviewEl?.scrollIntoView({ behavior: "smooth" });
    setTimeout(() => {
      noteButtonRefs.current[clamped]?.focus();
    }, 350);
  }

  async function handleCopyPrompt() {
    const content =
      promptTab === "llms" && recommendedLlmsTxt
        ? recommendedLlmsTxt
        : promptTab === "jsonld" && recommendedJsonLd
          ? recommendedJsonLd
          : report.prompt.promptText;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2400);
    } catch {
      setCopiedPrompt(false);
    }
  }

  async function handleAskWebAi(overrideQuestion?: string) {
    const q = (overrideQuestion ?? aiQuestion).trim();
    if (!q || aiBusy) return;
    const modCheck = checkSafeText(q, "your question");
    if (!modCheck.safe) {
      setAiAskError(
        modCheck.reason ||
          "Please keep questions professional — 18+ or profane words are not allowed."
      );
      return;
    }
    setAiBusy(true);
    setAiAskError(null);
    if (overrideQuestion) setAiQuestion(overrideQuestion);
    try {
      const res = await fetch(`/api/reports/${report.slug}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data = (await res.json()) as {
        answer?: string;
        engine?: string;
        error?: string;
      };
      if (!res.ok || !data.answer) {
        setAiAskError(data.error || "Could not get an answer right now.");
        return;
      }
      setAiAnswer({
        question: q,
        answer: data.answer,
        engine: data.engine || "sitescope-ai",
      });
    } catch {
      setAiAskError("Network error contacting SiteScope Web AI.");
    } finally {
      setAiBusy(false);
    }
  }

  async function handleCopyShareUrl() {
    try {
      const shareUrl = `${window.location.origin}/r/${report.slug}`;
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShareLink(true);
      setTimeout(() => setCopiedShareLink(false), 2400);
    } catch {
      setCopiedShareLink(false);
    }
  }

  async function updateSharing(payload: {
    visibility?: ReportVisibility;
    addEmail?: string;
    removeEmail?: string;
  }) {
    setShareError(null);
    setShareFeedback(null);
    setShareBusy(true);
    try {
      const res = await fetch(`/api/reports/${report.slug}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        visibility?: ReportVisibility;
        sharedWith?: string[];
        emailSent?: boolean;
      };
      if (!res.ok) {
        setShareError(data.error || "Could not update sharing settings.");
        return;
      }
      if (data.visibility) setVisibility(data.visibility);
      if (data.sharedWith) setSharedWith(data.sharedWith);
      if (payload.addEmail) {
        setInviteEmail("");
        setShareFeedback(
          data.emailSent
            ? `Invited ${payload.addEmail} and sent email notification.`
            : `Invited ${payload.addEmail}. They can see it after signing in.`
        );
      }
    } catch {
      setShareError("Network error updating sharing settings.");
    } finally {
      setShareBusy(false);
    }
  }

  async function handleAddComment(noteIndex: string) {
    const body = (commentInput[noteIndex] || "").trim();
    if (!body || !userEmail) return;
    setCommentBusy(true);
    try {
      const res = await fetch(`/api/reports/${report.slug}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteIndex, body }),
      });
      if (res.ok) {
        const data = (await res.json()) as { comment: NoteComment };
        setComments((prev) => [...prev, data.comment]);
        setCommentInput((prev) => ({ ...prev, [noteIndex]: "" }));
      }
    } finally {
      setCommentBusy(false);
    }
  }

  async function handleToggleResolve(noteIndex: string, current: boolean) {
    if (!userEmail || report.isPublicSample) return;
    const nextResolved = !current;
    setNotesState((prev) =>
      prev.map((n) =>
        n.index === noteIndex ? { ...n, resolved: nextResolved } : n
      )
    );
    await fetch(`/api/reports/${report.slug}/comments`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ noteIndex, resolved: nextResolved }),
    }).catch(() => {});
  }

  function downloadFile(filename: string, content: string, type: string) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setExportOpen(false);
  }

  async function copyGitHubIssue() {
    const md = buildMarkdownReport(report);
    await navigator.clipboard.writeText(md).catch(() => {});
    setExportStatus("Copied Markdown issue");
    setExportOpen(false);
    setTimeout(() => setExportStatus(null), 2400);
  }

  async function handleDeleteCurrentReport() {
    if (report.isPublicSample || (!isOwner && !isAdmin)) return;
    setDeletingReport(true);
    try {
      const res = await fetch(`/api/reviews/${encodeURIComponent(report.id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        router.push("/submit");
        router.refresh();
      }
    } finally {
      setDeletingReport(false);
    }
  }

  const activeStep = currentDevice.steps[stepIndex] ?? currentDevice.steps[0];
  const activeNote = notesState[activeNoteIndex] ?? notesState[0];
  const activeAgentMode = report.agents.modes[agentMode];
  const completedCount = checkedTasks.filter(Boolean).length;

  const vitals = report.diagnostics.webVitals;
  const seoOg = report.diagnostics.seoOg;
  const linkHealth = report.diagnostics.linkHealth;
  const runtimeHealth = report.diagnostics.runtimeHealth;
  const aiDiscovery = report.diagnostics.aiDiscovery;
  const recommendedLlmsTxt = report.diagnostics.recommendedLlmsTxt;
  const recommendedJsonLd = report.diagnostics.recommendedJsonLd;
  const aToZAudit = report.diagnostics.aToZAudit;
  const loadingScreenReview = report.diagnostics.loadingScreenReview;
  const projectReview = report.diagnostics.projectReview;
  const resumeReview = report.diagnostics.resumeReview;
  const securityAudit = report.diagnostics.securityAudit;
  const lcpAnalysis = report.diagnostics.lcpAnalysis;
  const a11yScorecard = report.diagnostics.a11yScorecard;
  const benchmarking = report.diagnostics.benchmarking;
  const auditCoverage = report.diagnostics.auditCoverage;
  const envManifest = report.diagnostics.environmentManifest;
  const groupedRootCauses = report.diagnostics.groupedRootCauses;
  const changeDelta = report.diagnostics.changeDelta;
  const localizationAudit = report.diagnostics.localizationAudit;
  const technicalSeoAudit = report.diagnostics.technicalSeoAudit;
  const cookiePrivacyAudit = report.diagnostics.cookiePrivacyAudit;
  const showResumeSection =
    Boolean(resumeReview) &&
    (report.siteCategory === "portfolio" || Boolean(resumeReview?.found));
  const showDevSections = viewMode === "developer" || viewMode === "expert";
  const showExpertSections = viewMode === "expert";
  const navSections = SECTIONS.filter((s) => {
    if (s.id === "resume" && !showResumeSection) return false;
    if (
      (s.id === "arrival" ||
        s.id === "projects" ||
        s.id === "animations" ||
        s.id === "atoz") &&
      !showDevSections
    ) {
      return false;
    }
    if (s.id === "agents" && !showExpertSections) return false;
    return true;
  });

  const normalizedIssues = useMemo(() => extractNormalizedIssues(report), [report]);
  const issueVerification = useMemo(
    () => (previousReport ? verifyIssuesAcrossVersions(previousReport, report) : null),
    [previousReport, report]
  );
  const simplePriorityFixes = useMemo(
    () => extractFixChecklistItems(report).slice(0, 5),
    [report]
  );

  return (
    <div className="min-h-screen bg-[#faf9f4] text-[#141b33]">
      {/* Sticky Top Navigation */}
      <header className="no-print sticky top-0 z-40 bg-[#faf9f4]/95 backdrop-blur-md border-b border-[#d4d8e4]">
        <div className="wrap-editorial h-[70px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-4 xl:gap-6 min-w-0">
            <Link href="/" className="no-underline shrink-0">
              <BrandMark compact />
            </Link>

            <nav
              aria-label="Report sections"
              className="hidden lg:flex items-center gap-0.5 rounded-full border border-[#dce1ee] bg-[#eef1f8]/80 p-1 whitespace-nowrap"
            >
              {navSections.map((sec) => {
                const isActive = activeSection === sec.id;
                return (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    className={`rounded-full px-3 py-1.5 text-[13px] whitespace-nowrap transition-all ${
                      isActive
                        ? "bg-[#141b33] text-[#f5d565] font-medium shadow-xs"
                        : "text-[#4a5572] hover:text-[#141b33] hover:bg-[#fffefa]/80"
                    }`}
                  >
                    {sec.label}
                  </a>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[13px] relative">
            <Link
              href={`/card/${report.slug}`}
              className="hidden sm:inline-flex items-center gap-1 rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1.5 text-[12px] font-medium text-[#394982] hover:bg-[#eef1f8] transition-colors whitespace-nowrap"
              title="Open public Shareable Quality Card & embed badge"
            >
              Quality Card ↗
            </Link>

            <Link
              href={`/submit?rereviewUrl=${encodeURIComponent(report.targetUrl)}&previousSlug=${encodeURIComponent(report.slug)}&auditDepth=full`}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#fffefa] px-3.5 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#eef1f8] transition-colors whitespace-nowrap"
              title="Run a fresh Full A–Z interactive re-audit across all apps, tabs & buttons"
            >
              <RotateCw className="w-3.5 h-3.5 text-[#394982]" aria-hidden="true" />
              <span>A–Z Re-audit</span>
            </Link>

            {isOwner && !report.isPublicSample ? (
              <button
                type="button"
                onClick={() => shareDialogRef.current?.showModal()}
                className="btn-interactive rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer whitespace-nowrap"
              >
                Share ↗
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCopyShareUrl}
                className="btn-interactive rounded-full border border-[#cbd0de] bg-[#fffefa] px-3.5 py-1.5 text-[13px] font-medium text-[#141b33] hover:bg-[#eef1f8] cursor-pointer whitespace-nowrap"
              >
                {copiedShareLink ? "Copied ✓" : "Copy link"}
              </button>
            )}

            {/* Export Dropdown */}
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setExportOpen((v) => !v);
                }}
                className="btn-interactive rounded-full border border-[#141b33] bg-[#fffefa] px-3.5 py-1.5 text-[13px] font-medium text-[#141b33] hover:bg-[#eef1f8] cursor-pointer whitespace-nowrap"
              >
                {exportStatus || "Export ▾"}
              </button>
              {exportOpen && (
                <div className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-2rem)] flex flex-col rounded-[12px] border border-[#cbd0de] bg-[#fffefa] shadow-xl py-1.5 z-50 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      window.print();
                    }}
                    className="block w-full text-left px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] cursor-pointer whitespace-nowrap"
                  >
                    Save PDF (Print)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `${report.slug}.md`,
                        buildMarkdownReport(report),
                        "text/markdown"
                      )
                    }
                    className="block w-full text-left px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] cursor-pointer whitespace-nowrap"
                  >
                    Download Markdown (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `${report.slug}-executive-brief.md`,
                        buildClientBriefMarkdown(report),
                        "text/markdown"
                      )
                    }
                    className="block w-full text-left px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] cursor-pointer whitespace-nowrap"
                  >
                    Client Executive Brief (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `${report.slug}.json`,
                        JSON.stringify(report, null, 2),
                        "application/json"
                      )
                    }
                    className="block w-full text-left px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] cursor-pointer whitespace-nowrap"
                  >
                    Download JSON (.json)
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyGitHubIssue()}
                    className="block w-full text-left px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] cursor-pointer whitespace-nowrap"
                  >
                    Copy as GitHub Issue
                  </button>
                  {(isOwner || isAdmin) && !report.isPublicSample && (
                    <div className="border-t border-[#e5e8f1] mt-1 pt-1">
                      {confirmDeleteReport ? (
                        <div className="px-4 py-2 space-y-2">
                          <div className="font-mono-meta text-[11px] text-[#963c29]">
                            Delete this report permanently?
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={deletingReport}
                              onClick={() => void handleDeleteCurrentReport()}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#963c29] text-[#faf9f4] px-3 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-60"
                            >
                              {deletingReport && <ButtonSpinner className="w-3 h-3" />}
                              <span>{deletingReport ? "Deleting…" : "Confirm"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteReport(false)}
                              className="rounded-full border border-[#cbd0de] px-2.5 py-1 text-[11px] text-[#4a5572] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteReport(true)}
                          className="w-full text-left px-4 py-2 text-[#963c29] hover:bg-[#fce8e6] cursor-pointer"
                        >
                          Delete report…
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Secondary navigation / account menu */}
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                aria-label="Account and navigation menu"
                aria-expanded={moreOpen}
                onClick={() => {
                  setExportOpen(false);
                  setMoreOpen((v) => !v);
                }}
                className="inline-flex items-center justify-center w-8 h-8 rounded-full border border-[#cbd0de] bg-[#fffefa] text-[#4a5572] hover:text-[#141b33] hover:bg-[#eef1f8] transition-colors cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
              </button>
              {moreOpen && (
                <div className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-2rem)] flex flex-col rounded-[12px] border border-[#cbd0de] bg-[#fffefa] shadow-xl py-1.5 z-50 text-[13px]">
                  <Link
                    href="/submit"
                    onClick={() => setMoreOpen(false)}
                    className="block px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] no-underline"
                  >
                    Review another site ↗
                  </Link>
                  <Link
                    href="/explore"
                    onClick={() => setMoreOpen(false)}
                    className="block px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] no-underline"
                  >
                    Explore gallery
                  </Link>
                  <Link
                    href="/leaderboard"
                    onClick={() => setMoreOpen(false)}
                    className="block px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] no-underline"
                  >
                    Domain Leaderboard 🏆
                  </Link>
                  {userEmail && (
                    <Link
                      href="/profile"
                      onClick={() => setMoreOpen(false)}
                      className="block px-4 py-2 text-[#141b33] hover:bg-[#eef1f8] no-underline"
                    >
                      My profile
                    </Link>
                  )}
                  <Link
                    href={`/card/${report.slug}`}
                    onClick={() => setMoreOpen(false)}
                    className="sm:hidden block px-4 py-2 text-[#394982] hover:bg-[#eef1f8] no-underline"
                  >
                    Quality Card ↗
                  </Link>
                  <Link
                    href={`/submit?rereviewUrl=${encodeURIComponent(report.targetUrl)}&previousSlug=${encodeURIComponent(report.slug)}&auditDepth=full`}
                    onClick={() => setMoreOpen(false)}
                    className="sm:hidden block px-4 py-2 text-[#394982] hover:bg-[#eef1f8] no-underline"
                  >
                    A–Z Re-audit ↻
                  </Link>
                  {isAdmin && (
                    <Link
                      href="/admin"
                      onClick={() => setMoreOpen(false)}
                      className="block px-4 py-2 text-[#394982] font-medium hover:bg-[#eef1f8] no-underline"
                    >
                      Admin desk
                    </Link>
                  )}
                  <div className="border-t border-[#e5e8f1] mt-1 pt-1">
                    {userEmail ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          void signOut({ callbackUrl: "/submit" });
                        }}
                        className="w-full text-left px-4 py-2 text-[#4a5572] hover:text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                      >
                        Sign out ({userEmail.split("@")[0]})
                      </button>
                    ) : (
                      <Link
                        href={`/submit?callbackUrl=${encodeURIComponent(`/r/${report.slug}`)}`}
                        onClick={() => setMoreOpen(false)}
                        className="block px-4 py-2 text-[#394982] font-medium hover:bg-[#eef1f8] no-underline"
                      >
                        Sign in ↗
                      </Link>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile & Tablet single-line scrollable section pills */}
        <nav
          aria-label="Report sections mobile"
          className="lg:hidden border-t border-[#e5e8f1] bg-[#faf9f4] px-4 py-2 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap scrollbar-none"
        >
          {navSections.map((sec) => {
            const isActive = activeSection === sec.id;
            return (
              <a
                key={sec.id}
                href={`#${sec.id}`}
                className={`rounded-full px-3 py-1 text-[12px] whitespace-nowrap transition-colors ${
                  isActive
                    ? "bg-[#141b33] text-[#f5d565] font-medium"
                    : "bg-[#eef1f8] text-[#4a5572] hover:text-[#141b33]"
                }`}
              >
                {sec.label}
              </a>
            );
          })}
        </nav>
      </header>

      <main>
        {/* 0. HERO / OVERVIEW */}
        <section id="overview" className="wrap-editorial py-10 sm:py-12 lg:py-14 space-y-10">
          {(trialClaimId || report.ownerEmail === "guest@sitescope.local") && (
            <div className="no-print rounded-[12px] border border-[#394982] bg-[#eef1f8] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px]">
              <div>
                <strong>Guest Quick Preview:</strong> Create a free account or sign in to save this report, enable continuous monitoring, and unlock A–Z deep audits.
                {claimStatusMsg && (
                  <span className="ml-2 font-mono-meta text-[12px] text-[#245c4b]">
                    {claimStatusMsg}
                  </span>
                )}
              </div>
              {userEmail && trialClaimId ? (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch("/api/trial/claim", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ requestId: trialClaimId }),
                    });
                    const d = (await res.json().catch(() => ({}))) as { claimed?: boolean };
                    setClaimStatusMsg(
                      d.claimed ? "Saved to your account ✓" : "Already saved or unavailable."
                    );
                  }}
                  className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[12px] font-medium cursor-pointer"
                >
                  Save to My Account ✓
                </button>
              ) : (
                <Link
                  href={`/submit?callbackUrl=${encodeURIComponent(`/r/${report.slug}${trialClaimId ? `?trialClaim=${trialClaimId}` : ""}`)}`}
                  className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[12px] font-medium"
                >
                  Sign in to Save ↗
                </Link>
              )}
            </div>
          )}

          {report.diagnostics.enrichmentStatus === "enriching" && (
            <div
              role="status"
              className="no-print rounded-[12px] border border-[#394982] bg-[#e8ecf5] px-4 py-2.5 flex items-center gap-2.5 text-[13px] text-[#141b33]"
            >
              <ButtonSpinner className="w-3.5 h-3.5 text-[#394982] shrink-0" />
              <span>
                <strong>Stage 2 AI Enrichment running in background:</strong> All screenshots, metrics, and A–Z results are ready — SiteScope is polishing custom copy rewrites and code fixes now.
              </span>
            </div>
          )}

          {/* REPORT AUDIENCE MODE SWITCHER (Simple / Developer / Expert) */}
          <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#cbd0de] bg-[#fffefa] px-4 py-3 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-meta text-[11px] uppercase tracking-wider text-[#394982] font-semibold">
                Report view
              </span>
              <span className="text-[12.5px] text-[#4a5572]">
                {viewMode === "simple"
                  ? "Beginner-friendly summary, plain-English explanations & top 5 fixes."
                  : viewMode === "developer"
                    ? "Code fixes, interactive A–Z controls, project depth & Core Web Vitals."
                    : "Complete diagnostic evidence, AI crawler modes, llms.txt & JSON-LD."}
              </span>
            </div>
            <div
              role="group"
              aria-label="Report detail view mode"
              className="inline-flex items-center rounded-full border border-[#cbd0de] bg-[#eef1f8] p-1 gap-1"
            >
              {(
                [
                  { id: "simple", label: "Simple" },
                  { id: "developer", label: "Developer" },
                  { id: "expert", label: "Expert" },
                ] as const
              ).map((m) => {
                const active = viewMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleChangeViewMode(m.id)}
                    className={`rounded-full px-3.5 py-1 text-[12px] font-medium transition-all cursor-pointer ${
                      active
                        ? "bg-[#141b33] text-[#f5d565] shadow-xs"
                        : "text-[#4a5572] hover:text-[#141b33]"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-5 space-y-5">
            <div className="inline-flex items-center gap-2.5 font-eyebrow text-[#394982]">
              <span
                className="inline-block w-[8px] h-[8px] rounded-full bg-[#e36d43]"
                aria-hidden="true"
              />
              <span>{report.hero.eyebrow}</span>
            </div>

            <div className="space-y-2">
              <h1
                className="editorial-h1 text-[#141b33]"
                style={{ fontSize: "clamp(46px, 5vw, 72px)" }}
              >
                {report.siteNameFirst}{" "}
                <em className="italic text-[#394982]">{report.siteNameLast}</em>
              </h1>

              {/* 4-Tile Core Scorecard Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
                <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2.5">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    Desktop UX
                  </div>
                  <div className="font-editorial text-[22px] leading-tight text-[#141b33]">
                    {report.diagnostics.scores?.desktopScore ?? sumRubric(report, "desktop")}
                    <span className="font-mono-meta text-[12px] text-[#4a5572]">/10</span>
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2.5">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    Mobile UX
                  </div>
                  <div className="font-editorial text-[22px] leading-tight text-[#141b33]">
                    {report.diagnostics.scores?.mobileScore ?? sumRubric(report, "mobile")}
                    <span className="font-mono-meta text-[12px] text-[#4a5572]">/10</span>
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2.5">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    AI Access
                  </div>
                  <div className="font-editorial text-[22px] leading-tight text-[#141b33]">
                    {report.diagnostics.scores?.aiScore ?? report.agents.modes.rendered.score}
                    <span className="font-mono-meta text-[12px] text-[#4a5572]">/9</span>
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2.5">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    LCP Speed
                  </div>
                  <div className="font-editorial text-[22px] leading-tight text-[#141b33]">
                    {vitals
                      ? vitals.lcpMs >= 1000
                        ? `${(vitals.lcpMs / 1000).toFixed(1)}s`
                        : `${vitals.lcpMs}ms`
                      : `${(report.diagnostics.loadTimeMs / 1000).toFixed(1)}s`}
                  </div>
                </div>
              </div>

              {/* Overall Scorecard Badges */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-0.5 font-mono-meta text-[11px] font-semibold">
                  GRADE {report.diagnostics.scores?.grade ?? "B"}
                </span>
                {report.reviewLevel && (
                  <span className="rounded-full bg-[#394982] text-[#faf9f4] px-2.5 py-0.5 font-mono-meta text-[11px] uppercase">
                    {report.reviewLevel} level
                  </span>
                )}
                {(report.diagnostics.authVerification || report.diagnostics.authenticatedVisit) && (() => {
                  const av = report.diagnostics.authVerification;
                  const status = av?.status ?? "verified";
                  const styleClass =
                    status === "failed"
                      ? "bg-[#fef2ee] border-[#efb8a6] text-[#9e3f20]"
                      : status === "uncertain"
                        ? "bg-[#fdf9ea] border-[#e7cd78] text-[#7a5b11]"
                        : "bg-[#eef7f3] border-[#b9decb] text-[#245c4b]";
                  const label =
                    status === "failed"
                      ? "Post-login failed"
                      : status === "uncertain"
                        ? "Post-login unconfirmed"
                        : "Post-login verified ✓";
                  return (
                    <span
                      title={av?.message || "Authenticated session active during audit."}
                      className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[11px] uppercase ${styleClass}`}
                    >
                      {label}
                    </span>
                  );
                })()}
                {typeof aiDiscovery?.webAiScore === "number" && (
                  <span className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#394982]">
                    Web AI {aiDiscovery.webAiScore}%
                  </span>
                )}
                {aToZAudit && (
                  <a
                    href="#atoz"
                    className="rounded-full bg-[#eef7f3] border border-[#b9decb] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#245c4b] hover:bg-[#dff1e8] no-underline"
                  >
                    A–Z {aToZAudit.workingCount}/{aToZAudit.testedCount} active
                  </a>
                )}
                {showResumeSection && resumeReview && (
                  <a
                    href="#resume"
                    className="rounded-full bg-[#fef7e2] border border-[#e7cf85] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#78530b] hover:bg-[#faefc9] no-underline"
                  >
                    {atsResult
                      ? `ATS ${atsResult.atsScore}/100 · Résumé ${resumeReview.resumeScore}/100`
                      : `Résumé ${resumeReview.resumeScore}/100 · AI Skills ${resumeReview.aiSkillsScore}/100`}
                  </a>
                )}
                {projectReview && (
                  <a
                    href="#projects"
                    className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#394982] hover:bg-[#dfe6f5] no-underline"
                  >
                    Projects {projectReview.avgProjectScore}/10 ({projectReview.projectsAuditedCount})
                  </a>
                )}
                {a11yScorecard && (
                  <a
                    href="#security"
                    className="rounded-full bg-[#eef7f3] border border-[#b9decb] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#245c4b] hover:bg-[#dff1e8] no-underline"
                  >
                    A11y {a11yScorecard.score}/100 ({a11yScorecard.grade})
                  </a>
                )}
                {securityAudit && (
                  <a
                    href="#security"
                    className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#394982] hover:bg-[#dfe6f5] no-underline"
                  >
                    Security {securityAudit.grade} ({securityAudit.score}/100)
                  </a>
                )}
                {benchmarking && (
                  <span className="rounded-full bg-[#fef7e2] border border-[#e7cf85] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#78530b]">
                    Top {Math.max(1, 100 - benchmarking.desktopPercentile)}% in {benchmarking.category}
                  </span>
                )}
                {auditCoverage && (
                  <a
                    href="#security"
                    className="rounded-full bg-[#eef7f3] border border-[#b9decb] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#245c4b] no-underline"
                  >
                    Coverage {auditCoverage.coveragePct}%
                  </a>
                )}
                {technicalSeoAudit && (
                  <a
                    href="#security"
                    className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#394982] no-underline"
                  >
                    SEO {technicalSeoAudit.grade} ({technicalSeoAudit.score}/100)
                  </a>
                )}
                {envManifest && envManifest.simulatedConditions.length > 0 && (
                  <span className="rounded-full bg-[#fce8e6] border border-[#e6beb7] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#963c29]">
                    Sim: {envManifest.simulatedConditions.join(", ")}
                  </span>
                )}
                {typeof report.diagnostics.auditDurationMs === "number" && report.diagnostics.auditDurationMs > 0 && (
                  <span className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#4a5572]">
                    Audited in {Math.round(report.diagnostics.auditDurationMs / 1000)}s
                  </span>
                )}
                {issueVerification && (
                  <button
                    type="button"
                    onClick={() => setShowCompare(true)}
                    className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[11px] cursor-pointer ${
                      issueVerification.regressionCount > 0
                        ? "bg-[#fce8e6] border-[#e6beb7] text-[#963c29]"
                        : "bg-[#eef7f3] border-[#b9decb] text-[#245c4b]"
                    }`}
                  >
                    AI Doctor v{issueVerification.previousVersion}→v{issueVerification.currentVersion}:{" "}
                    {issueVerification.fixedCount} fixed · {issueVerification.unresolvedCount} open
                    {issueVerification.regressionCount > 0
                      ? ` · ${issueVerification.regressionCount} regression`
                      : ""}
                  </button>
                )}
                {previousReport && (() => {
                  const desktopDelta =
                    sumRubric(report, "desktop") - sumRubric(previousReport, "desktop");
                  const mobileDelta =
                    sumRubric(report, "mobile") - sumRubric(previousReport, "mobile");
                  const axeDelta =
                    report.diagnostics.axeDesktopViolations -
                    previousReport.diagnostics.axeDesktopViolations;
                  return (
                    <span className="rounded-full bg-[#eef7f3] border border-[#b9decb] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#245c4b]">
                      vs v{previousReport.version}: Desktop {desktopDelta >= 0 ? `+${desktopDelta}` : desktopDelta} · Mobile {mobileDelta >= 0 ? `+${mobileDelta}` : mobileDelta} · Axe {axeDelta <= 0 ? axeDelta : `+${axeDelta}`}
                    </span>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={report.targetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono-meta text-[13px] text-[#394982] underline underline-offset-4 hover:text-[#141b33]"
                >
                  {report.siteHost} ↗
                </a>
                {!isOwner && !report.isPublicSample && (
                  <span className="font-mono-meta text-[12px] rounded-full bg-[#e8ecf5] px-2.5 py-0.5 text-[#394982]">
                    {ownerHandle ? (
                      <Link
                        href={`/u/${ownerHandle}`}
                        className="hover:underline text-[#394982] no-underline"
                      >
                        By @{ownerHandle} ↗
                      </Link>
                    ) : (
                      `Shared by ${report.ownerEmail}`
                    )}
                  </span>
                )}
                {previousReport && (
                  <button
                    type="button"
                    onClick={() => setShowCompare((v) => !v)}
                    className="font-mono-meta text-[12px] rounded-full bg-[#141b33] text-[#f5d565] px-3 py-0.5 cursor-pointer"
                  >
                    {showCompare
                      ? `Hide v${previousReport.version} vs v${report.version}`
                      : `Compare v${previousReport.version} vs v${report.version}`}
                  </button>
                )}
              </div>
            </div>

            <h2 className="editorial-h2 text-[28px] sm:text-[32px] text-[#141b33] pt-1">
              {report.hero.lead}
            </h2>

            <p className="text-[16px] leading-[1.6] text-[#4a5572]">
              {report.hero.intro}
            </p>

            {report.diagnostics.authVerification && (
              <div
                className={`rounded-[12px] border px-4 py-2.5 text-[13px] leading-[1.45] ${
                  report.diagnostics.authVerification.status === "failed"
                    ? "border-[#efb8a6] bg-[#fef2ee] text-[#8f381b]"
                    : report.diagnostics.authVerification.status === "uncertain"
                      ? "border-[#e7cd78] bg-[#fdf9ea] text-[#7a5b11]"
                      : "border-[#b9decb] bg-[#eef7f3] text-[#245c4b]"
                }`}
              >
                <span className="font-mono-meta text-[11px] uppercase mr-2 font-semibold">
                  {report.diagnostics.authVerification.mode} auth ·{" "}
                  {report.diagnostics.authVerification.status}
                </span>
                {report.diagnostics.authVerification.message}
              </div>
            )}

            {report.hero.reviewerNote && (
              <blockquote className="border-l-2 border-[#394982] pl-4 text-[14px] text-[#4a5572] italic">
                {report.hero.reviewerNote}
              </blockquote>
            )}

            <div className="no-print flex flex-wrap items-center gap-3 pt-1">
              <a
                href="#arrival"
                className="inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#faf9f4] px-6 py-3 text-[14px] font-medium hover:bg-[#1f2a4d] transition-colors"
              >
                <span>Explore your review</span>
                <span className="text-[#f5d565]" aria-hidden="true">
                  ↓
                </span>
              </a>
              <button
                type="button"
                onClick={() => {
                  setStageMode("live");
                  document
                    .getElementById("review")
                    ?.scrollIntoView({ behavior: "smooth" });
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#9aa4bf] px-5 py-3 text-[14px] font-medium text-[#141b33] hover:bg-[#eef1f8] transition-colors cursor-pointer"
              >
                <span>Open interactive site preview</span>
                <span aria-hidden="true">↗</span>
              </button>
              <Link
                href={`/compare?left=${encodeURIComponent(report.slug)}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] px-4 py-3 text-[14px] font-medium text-[#4a5572] hover:text-[#141b33] hover:bg-[#eef1f8] transition-colors"
              >
                <span>Compare ⇄</span>
              </Link>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-3">
            <div
              className="relative rounded-[16px] p-5 sm:p-8 overflow-hidden border border-[#cbd0de]"
              style={{
                background:
                  "linear-gradient(145deg, #eef1f8, #d8e0f0 65%, #b8c4e0)",
              }}
            >
              <TopographicWaves />

              <div className="relative rounded-[10px] overflow-hidden shadow-2xl border border-[#141b33]/15 bg-[#fffefa]">
                <img
                  src={report.hero.heroImage}
                  alt={`Homepage screenshot of ${report.siteTitle}`}
                  className="w-full h-auto block object-cover"
                />

                {showPins && report.hero.pins.map((pin) => (
                  <AnnotatedPinMarker
                    key={pin.number}
                    pin={pin}
                    variant="hero"
                    relatedNote={report.review.notes[pin.noteIndex ?? pin.number - 1]}
                    onSelect={() => jumpToNote(pin.noteIndex ?? pin.number - 1)}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 font-mono-meta text-[12px] text-[#4a5572] px-1">
              <span>FIG. 01 / {report.siteTitle} home</span>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setShowPins((v) => !v)}
                  className="no-print text-[#4a5572] hover:text-[#141b33] underline underline-offset-4 cursor-pointer"
                >
                  {showPins ? "Hide pins" : "Show pins"}
                </button>
                <a
                  href="#review"
                  className="text-[#141b33] underline underline-offset-4"
                >
                  Explore annotations ↗
                </a>
              </div>
            </div>
          </div>
        </div>

          {/* Beginner-friendly Executive Summary Card when Simple mode is active */}
          {viewMode === "simple" && (
            <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e8f1] pb-4">
                <div>
                  <div className="font-eyebrow text-[#394982]">
                    SIMPLE VIEW · BEGINNER-FRIENDLY SUMMARY
                  </div>
                  <h2 className="editorial-h2 text-[26px] text-[#141b33] mt-1">
                    {normalizedIssues.filter((i) => i.severity === "high").length === 0
                      ? "Your website looks solid — here are a few easy polish wins."
                      : `Your website works well overall, with ${normalizedIssues.filter((i) => i.severity === "high").length} priority fix${normalizedIssues.filter((i) => i.severity === "high").length === 1 ? "" : "es"} to tackle first.`}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleChangeViewMode("developer")}
                  className="no-print rounded-full border border-[#141b33] bg-[#eef1f8] px-4 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#dfe6f5] cursor-pointer"
                >
                  Need code &amp; A–Z buttons? Switch to Developer ↗
                </button>
              </div>

              <div className="space-y-2.5">
                <div className="font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
                  What to fix first (Top {simplePriorityFixes.length})
                </div>
                {simplePriorityFixes.length > 0 ? (
                  <ol className="space-y-2">
                    {simplePriorityFixes.map((fix, i) => (
                      <li
                        key={fix.id}
                        className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-[14px] font-medium text-[#141b33]">
                            {i + 1}. {fix.label}
                          </div>
                          <div className="text-[12.5px] text-[#4a5572]">
                            {fix.whatToDo || fix.whereLabel}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof fix.jumpNoteIndex === "number") {
                              jumpToNote(fix.jumpNoteIndex);
                              setNoteDetailTab("easy");
                            } else {
                              if (viewMode === "simple" && fix.jumpSection && !["overview", "loading-screen", "review", "resume", "plan"].includes(fix.jumpSection)) {
                                handleChangeViewMode("developer");
                              }
                              setTimeout(() => {
                                document
                                  .getElementById(fix.jumpSection || "plan")
                                  ?.scrollIntoView({ behavior: "smooth" });
                              }, 60);
                            }
                          }}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 text-[11.5px] font-medium cursor-pointer shrink-0"
                        >
                          See easy explanation →
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-[14px] text-[#245c4b]">
                    No major problems detected across desktop or mobile checks.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Full-width balanced summary table — eliminates blank column whitespace */}
          <div className="space-y-2.5 pt-2 border-t border-[#e5e8f1]">
            <div className="font-eyebrow text-[#394982]">
              Human vs AI at a glance
            </div>
            <div className="border border-[#d4d8e4] rounded-[12px] overflow-x-auto bg-[#fffefa] text-[13px] sm:text-[14px]">
              <table className="w-full min-w-[540px] border-collapse">
                <thead>
                  <tr className="border-b border-[#d4d8e4] text-left font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
                    <th className="py-3 px-4 font-medium w-[190px]">Focus</th>
                    <th className="py-3 px-4 font-medium">
                      <a href="#review" className="hover:underline">
                        Human lens ↗
                      </a>
                    </th>
                    <th className="py-3 px-4 font-medium bg-[#eef1f8]">
                      <a href="#agents" className="hover:underline">
                        AI reader lens ↗
                      </a>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d4d8e4]">
                  {report.hero.glance.map((row, rowIdx) => {
                    const showBrokenDetails =
                      rowIdx === 1 && linkHealth && linkHealth.brokenLinks.length > 0;
                    return (
                      <tr key={row.focus} className="align-top">
                        <td className="py-3 px-4 font-medium text-[#141b33] sm:whitespace-nowrap">
                          {row.focus}
                        </td>
                        <td className="py-3 px-4 text-[#4a5572]">{row.human}</td>
                        <td className="py-3 px-4 text-[#141b33] bg-[#eef1f8] space-y-2">
                          <div>{row.ai}</div>
                          {showBrokenDetails && (
                            <div className="rounded-[8px] border border-[#e6beb7] bg-[#fffefa] p-2.5 space-y-1.5 text-[12px]">
                              <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#963c29] font-semibold">
                                Broken links found &amp; exact location on site
                              </div>
                              <ul className="space-y-1.5">
                                {linkHealth.brokenLinks.map((b) => (
                                  <li key={`${b.url}-${b.status}`} className="border-t border-[#f3deda] first:border-t-0 pt-1 first:pt-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="rounded bg-[#fce8e6] text-[#963c29] px-1.5 py-0.5 font-mono-meta text-[10px] font-semibold">
                                        HTTP {b.status}
                                      </span>
                                      {b.anchorText && (
                                        <span className="font-medium text-[#141b33]">
                                          “{b.anchorText}”
                                        </span>
                                      )}
                                      {b.sourcePath && (
                                        <span className="rounded bg-[#eef1f8] text-[#394982] px-1.5 py-0.5 font-mono-meta text-[10px]">
                                          Site path: {b.sourcePath}
                                        </span>
                                      )}
                                    </div>
                                    <a
                                      href={b.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="block mt-0.5 font-mono-meta text-[11px] text-[#963c29] underline break-all"
                                    >
                                      {b.url}
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <LeaderboardPublishCard
            report={report}
            isOwner={isOwner}
            isAdmin={isAdmin}
            ownerHandle={ownerHandle}
            ownerLinkedinUrl={ownerLinkedinUrl}
            ownerGithubUrl={ownerGithubUrl}
            initialEntry={initialLeaderboardEntry}
            initialWeeklyEligibility={initialWeeklyEligibility}
          />
        </section>

        {/* VERSION COMPARISON DIFF PANEL (when re-review exists) */}
        {previousReport && showCompare && (
          <section className="wrap-editorial pb-12">
            <div className="rounded-[16px] border border-[#394982] bg-[#eef1f8] p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#cbd0de] pb-4">
                <div>
                  <p className="font-eyebrow text-[#394982]">
                    SIDE-BY-SIDE VERSION COMPARISON
                  </p>
                  <h2 className="editorial-h2 text-[28px] text-[#141b33]">
                    v{previousReport.version} → v{report.version} changes
                  </h2>
                </div>
                <Link
                  href={`/r/${previousReport.slug}`}
                  className="rounded-full border border-[#141b33] px-4 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#fffefa]"
                >
                  Open v{previousReport.version} report ↗
                </Link>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    label: "Desktop UX",
                    before: `${sumRubric(previousReport, "desktop")}/10`,
                    after: `${sumRubric(report, "desktop")}/10`,
                  },
                  {
                    label: "Mobile UX",
                    before: `${sumRubric(previousReport, "mobile")}/10`,
                    after: `${sumRubric(report, "mobile")}/10`,
                  },
                  {
                    label: "Initial HTML AI",
                    before: `${previousReport.agents.modes.raw.score}/9`,
                    after: `${report.agents.modes.raw.score}/9`,
                  },
                  {
                    label: "Desktop Axe issues",
                    before: String(previousReport.diagnostics.axeDesktopViolations),
                    after: String(report.diagnostics.axeDesktopViolations),
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-4"
                  >
                    <div className="font-eyebrow text-[#394982]">{stat.label}</div>
                    <div className="font-editorial text-[24px] text-[#141b33] mt-1">
                      <span className="text-[#4a5572]">{stat.before}</span> →{" "}
                      <span>{stat.after}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <div className="font-mono-meta text-[12px] text-[#4a5572]">
                    BEFORE · v{previousReport.version}
                  </div>
                  <img
                    src={previousReport.hero.heroImage}
                    alt={`v${previousReport.version} screenshot`}
                    className="w-full rounded-[10px] border border-[#cbd0de] shadow-xs"
                  />
                </div>
                <div className="space-y-2">
                  <div className="font-mono-meta text-[12px] text-[#394982] font-semibold">
                    AFTER · v{report.version}
                  </div>
                  <img
                    src={report.hero.heroImage}
                    alt={`v${report.version} screenshot`}
                    className="w-full rounded-[10px] border border-[#394982] shadow-sm"
                  />
                </div>
              </div>

              {/* CLOSED-LOOP AI WEBSITE DOCTOR · V1 -> V2 ISSUE VERIFICATION */}
              {issueVerification && (
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e8f1] pb-4">
                    <div>
                      <div className="font-eyebrow text-[#394982]">
                        CLOSED-LOOP AI WEBSITE DOCTOR · FIX VERIFICATION
                      </div>
                      <h3 className="font-editorial text-[24px] text-[#141b33]">
                        v{issueVerification.previousVersion} → v{issueVerification.currentVersion} issue-by-issue verification
                      </h3>
                      <p className="text-[12.5px] text-[#4a5572] mt-1">
                        {issueVerification.conditionNote}
                      </p>
                    </div>
                    <Link
                      href={`/submit?rereviewUrl=${encodeURIComponent(report.targetUrl)}&previousSlug=${encodeURIComponent(report.slug)}&auditDepth=full`}
                      className="no-print rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[12px] font-medium hover:bg-[#1f2a4d] no-underline shrink-0"
                    >
                      Verify after new fixes ↻
                    </Link>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="rounded-[10px] border border-[#b9decb] bg-[#eef7f3] px-3.5 py-2.5">
                      <div className="font-mono-meta text-[10px] uppercase text-[#245c4b]">Fixed</div>
                      <div className="font-editorial text-[24px] text-[#245c4b]">
                        {issueVerification.fixedCount}
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-[#ebd28a] bg-[#fdf6e2] px-3.5 py-2.5">
                      <div className="font-mono-meta text-[10px] uppercase text-[#78530b]">Unresolved</div>
                      <div className="font-editorial text-[24px] text-[#78530b]">
                        {issueVerification.unresolvedCount}
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-[#e6beb7] bg-[#fce8e6] px-3.5 py-2.5">
                      <div className="font-mono-meta text-[10px] uppercase text-[#963c29]">Regressions</div>
                      <div className="font-editorial text-[24px] text-[#963c29]">
                        {issueVerification.regressionCount}
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-[#cbd0de] bg-[#eef1f8] px-3.5 py-2.5">
                      <div className="font-mono-meta text-[10px] uppercase text-[#394982]">Inconclusive</div>
                      <div className="font-editorial text-[24px] text-[#394982]">
                        {issueVerification.inconclusiveCount}
                      </div>
                    </div>
                  </div>

                  {issueVerification.items.length > 0 ? (
                    <div className="divide-y divide-[#e5e8f1] border border-[#dce1ee] rounded-[12px] overflow-hidden">
                      {issueVerification.items.map((delta) => {
                        const pillStyle =
                          delta.status === "fixed"
                            ? "bg-[#eef7f3] text-[#245c4b] border-[#b9decb]"
                            : delta.status === "regression"
                              ? "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]"
                              : delta.status === "unresolved"
                                ? "bg-[#fdf6e2] text-[#78530b] border-[#ebd28a]"
                                : "bg-[#eef1f8] text-[#394982] border-[#cbd0de]";
                        const pillLabel =
                          delta.status === "fixed"
                            ? "Fixed ✓"
                            : delta.status === "regression"
                              ? "Regression !"
                              : delta.status === "unresolved"
                                ? "Unresolved"
                                : "Inconclusive";
                        return (
                          <div
                            key={delta.issueKey}
                            className="bg-[#fffefa] px-4 py-3 flex flex-wrap items-start justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[10px] uppercase font-semibold ${pillStyle}`}
                                >
                                  {pillLabel}
                                </span>
                                <span className="rounded bg-[#eef1f8] px-1.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                                  {delta.category}
                                </span>
                                <span className="text-[13.5px] font-medium text-[#141b33]">
                                  {delta.title}
                                </span>
                              </div>
                              <p className="text-[12.5px] text-[#4a5572]">
                                {delta.explanation}
                              </p>
                            </div>
                            {(delta.previousDetail || delta.currentDetail) && (
                              <div className="font-mono-meta text-[11px] text-[#4a5572] shrink-0">
                                {delta.previousDetail || "—"} → {delta.currentDetail || "—"}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-[10px] border border-[#b9decb] bg-[#eef7f3] px-4 py-3 text-[13.5px] text-[#245c4b]">
                      Both v{issueVerification.previousVersion} and v{issueVerification.currentVersion} are free of tracked critical issues.
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* DEDICATED LOADING SCREEN RATING SECTION */}
        <section
          id="loading-screen"
          className="print-break border-t border-[#d4d8e4] bg-[#f4f6fb]"
        >
          <div className="wrap-editorial py-14 sm:py-16 space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2">
                <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
                  <span>SEPARATE GATE · LOADING SCREEN RATING</span>
                  <InfoHintButton
                    term="Separate Loading Screen Rating"
                    fallbackNote="We grade your loading/boot splash separately from your actual portfolio or site content. That way, an intentional boot animation is rated fairly on speed, Skip control, and visual handoff while the main site is reviewed right after loading finishes."
                    align="left"
                  />
                </div>
                <h2 className="editorial-h2 text-[30px] sm:text-[38px] text-[#141b33]">
                  {loadingScreenReview?.detected
                    ? "Loading screen rated separately from your main site"
                    : "Direct load (no blocking loading screen)"}
                </h2>
                <p className="text-[15px] leading-[1.6] text-[#4a5572]">
                  {loadingScreenReview?.summary ||
                    "Visitors entered directly without hitting an intro preloader. Below shows initial boot handoff metrics vs settled main content."}
                </p>
              </div>

              {loadingScreenReview && (
                <div className="flex items-center gap-3 rounded-[14px] border border-[#cbd0de] bg-[#fffefa] px-5 py-3 shadow-xs">
                  <div className="text-right">
                    <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                      Loader Rating
                    </div>
                    <div className="font-editorial text-[26px] leading-none text-[#141b33]">
                      {loadingScreenReview.score ??
                        (loadingScreenReview.verdict === "good"
                          ? 9
                          : loadingScreenReview.verdict === "needs_work"
                            ? 6
                            : 3)}
                      <span className="text-[14px] text-[#6d7894]">/10</span>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center justify-center w-10 h-10 rounded-full font-editorial text-[20px] font-semibold border ${
                      (loadingScreenReview.grade ||
                        (loadingScreenReview.verdict === "good" ? "A" : "C")) === "A"
                        ? "bg-[#e3f2ec] border-[#b9decb] text-[#245c4b]"
                        : (loadingScreenReview.grade || "C") === "B"
                          ? "bg-[#eef1f8] border-[#c4cde3] text-[#141b33]"
                          : "bg-[#fce8e6] border-[#e6beb7] text-[#963c29]"
                    }`}
                  >
                    {loadingScreenReview.grade ||
                      (loadingScreenReview.verdict === "good"
                        ? "A"
                        : loadingScreenReview.verdict === "needs_work"
                          ? "C"
                          : "D")}
                  </span>
                </div>
              )}
            </div>

            {loadingScreenReview ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-3.5 space-y-2">
                    <div className="flex items-center justify-between font-mono-meta text-[10px] uppercase text-[#394982]">
                      <span>1. Loading / Boot State</span>
                      <span>{(loadingScreenReview.durationMs / 1000).toFixed(1)}s</span>
                    </div>
                    <div className="rounded-[10px] overflow-hidden border border-[#d4d8e4] bg-[#0f1428] aspect-[16/10] flex items-center justify-center">
                      <SafeAuditImage
                        candidates={[loadingScreenReview.screenshot]}
                        alt="Captured initial loading screen state"
                        className="w-full h-full object-contain"
                        fallbackText={`Instant paint · ${(loadingScreenReview.durationMs / 1000).toFixed(1)}s (no separate splash)`}
                      />
                    </div>
                    <div className="font-mono-meta text-[11px] text-[#4a5572]">
                      Skip button:{" "}
                      {loadingScreenReview.hasSkipOption
                        ? `"${loadingScreenReview.skipButtonText || "Available"}" ✓`
                        : loadingScreenReview.detected
                          ? "None detected"
                          : "Not needed"}
                    </div>
                  </div>

                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-3.5 space-y-2">
                    <div className="flex items-center justify-between font-mono-meta text-[10px] uppercase text-[#245c4b]">
                      <span>2. Main Site After Loader</span>
                      <span>
                        {loadingScreenReview.postLoaderSettleMs
                          ? `${(loadingScreenReview.postLoaderSettleMs / 1000).toFixed(1)}s`
                          : "Settled ✓"}
                      </span>
                    </div>
                    <div className="rounded-[10px] overflow-hidden border border-[#d4d8e4] bg-[#141b33] aspect-[16/10] flex items-center justify-center">
                      <SafeAuditImage
                        candidates={[report.hero.heroImage]}
                        alt="Main site immediately after loading screen completes"
                        className="w-full h-full object-contain"
                        fallbackText="Main hero settled view"
                      />
                    </div>
                    <div className="font-mono-meta text-[11px] text-[#245c4b]">
                      Reviewed in 01–06 below after splash ends
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-6 rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[10px] font-semibold uppercase ${
                        loadingScreenReview.verdict === "good"
                          ? "bg-[#e3f2ec] text-[#245c4b] border-[#b9decb]"
                          : loadingScreenReview.verdict === "needs_work"
                            ? "bg-[#fdf6e2] text-[#78530b] border-[#e7cf85]"
                            : "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]"
                      }`}
                    >
                      {loadingScreenReview.badge}
                    </span>
                    <span className="font-mono-meta text-[11px] text-[#4a5572]">
                      Wait: {(loadingScreenReview.durationMs / 1000).toFixed(1)}s
                      {loadingScreenReview.postLoaderSettleMs
                        ? ` · Post-loader paint: ${(loadingScreenReview.postLoaderSettleMs / 1000).toFixed(1)}s`
                        : ""}
                    </span>
                  </div>

                  <p className="text-[13.5px] leading-[1.6] text-[#141b33]">
                    <strong className="text-[#394982]">In easy words:</strong>{" "}
                    {loadingScreenReview.why}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px] pt-1 border-t border-[#e5e8f1]">
                    <div className="space-y-1.5">
                      <div className="font-mono-meta text-[10px] uppercase font-semibold text-[#963c29]">
                        What to improve in Loader
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-[#4a5572]">
                        {loadingScreenReview.whatToImprove.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-1.5">
                      <div className="font-mono-meta text-[10px] uppercase font-semibold text-[#245c4b]">
                        How to improve &amp; speed up
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-[#4a5572]">
                        {loadingScreenReview.howToFix.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 text-[13.5px] text-[#4a5572]">
                This report was created before standalone Loading Screen scoring was enabled. Re-audit to inspect initial preloader timing separately from main site paint.
              </div>
            )}
          </div>
        </section>

        {/* 01 / HUMAN REVIEW · MOTION & CONTROL */}
        {showDevSections && (
        <section
          id="arrival"
          className="print-dark-reset print-break w-full bg-[#141b33] text-[#faf9f4] py-20"
        >
          <div className="wrap-editorial space-y-10">
            <div className="max-w-[700px] space-y-3">
              <p className="font-eyebrow text-[#f5d565]">
                {report.arrival.eyebrow}
              </p>
              <h2 className="editorial-h2 text-[40px] sm:text-[52px]">
                {report.arrival.heading}
              </h2>
              <p className="text-[16px] leading-[1.6] text-[#cad2e6]">
                {report.arrival.summary}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              <div className="lg:col-span-7 space-y-4">
                <div
                  className="no-print flex flex-wrap items-center gap-2"
                  role="group"
                  aria-label="Viewport and journey mode"
                >
                  {(
                    [
                      { key: "desktop", label: "Desktop" },
                      { key: "skip", label: "With skip" },
                      { key: "mobile", label: "Mobile" },
                    ] as const
                  ).map((item) => {
                    const pressed = deviceKey === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        aria-pressed={pressed}
                        onClick={() => switchDevice(item.key)}
                        className={`rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                          pressed
                            ? "bg-[#f5d565] text-[#141b33]"
                            : "bg-[#222c4f] text-[#faf9f4] border border-[#3a4773] hover:bg-[#2c3863]"
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-[14px] bg-[#1e2645] border border-[#333f69] p-4 sm:p-6 flex items-center justify-center aspect-[1.6] overflow-hidden">
                  <img
                    src={activeStep.image}
                    alt={`${activeStep.title} (${activeStep.time})`}
                    loading="lazy"
                    decoding="async"
                    className="max-h-full max-w-full object-contain rounded-[6px] shadow-lg"
                  />
                </div>
              </div>

              <div className="lg:col-span-5 space-y-5 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono-meta text-[12px] text-[#c2cbe0]">
                    {currentDevice.meta}
                  </div>
                </div>

                {(() => {
                  const assessment = evaluateArrivalStepAssessment({
                    deviceKey,
                    step: activeStep,
                    report,
                  });
                  const pillStyle =
                    assessment.status === "good"
                      ? "bg-[#245c4b] text-[#e3f2ec] border-[#4ca68a]"
                      : assessment.status === "bad"
                        ? "bg-[#963c29] text-[#faf9f4] border-[#e36d43]"
                        : "bg-[#f5d565] text-[#141b33] border-[#e7c246]";
                  return (
                    <>
                      <div className="space-y-3">
                        <span
                          className={`inline-block rounded-full border px-3 py-1 font-mono-meta text-[11px] font-semibold uppercase tracking-wider ${pillStyle}`}
                        >
                          {assessment.badge}
                        </span>
                        <div className="font-editorial text-[44px] sm:text-[54px] leading-none text-[#f5d565]">
                          {activeStep.time}
                        </div>
                        <h3 className="font-editorial text-[24px] sm:text-[26px] text-[#faf9f4]">
                          {activeStep.title}
                        </h3>
                        <p className="text-[15px] leading-[1.6] text-[#d5dcf0]">
                          {activeStep.caption}
                        </p>
                      </div>

                      <div className="rounded-[12px] border border-[#333f69] bg-[#1e2645] p-4 space-y-3 text-[13px]">
                        <div>
                          <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#f5d565] mb-1">
                            {assessment.status === "good"
                              ? "Why this works well"
                              : "Why this needs improvement"}
                          </div>
                          <p className="text-[#e8ecf5] leading-relaxed">
                            {assessment.why}
                          </p>
                        </div>

                        <div className="border-t border-[#333f69] pt-2.5 space-y-1.5">
                          <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#9db0e0]">
                            What &amp; how to improve
                          </div>
                          <ul className="space-y-1 text-[#cad2e6] list-disc pl-4">
                            {assessment.whatToImprove.map((item, i) => (
                              <li key={`w-${i}`}>
                                <strong className="text-[#faf9f4]">What:</strong> {item}
                              </li>
                            ))}
                            {assessment.howToFix.map((tip, i) => (
                              <li key={`h-${i}`}>
                                <strong className="text-[#f5d565]">How:</strong> {tip}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </>
                  );
                })()}

                {currentDevice.steps.length > 1 && (
                  <div className="no-print flex flex-wrap gap-2 pt-2">
                    {currentDevice.steps.map((step, idx) => {
                      const active = idx === stepIndex;
                      return (
                        <button
                          key={step.label}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setStepIndex(idx)}
                          className={`rounded-full px-3.5 py-1.5 font-mono-meta text-[12px] transition-colors cursor-pointer ${
                            active
                              ? "bg-[#f5d565] text-[#141b33] font-semibold"
                              : "bg-[#222c4f] text-[#d5dcf0] border border-[#3a4773] hover:border-[#f5d565]"
                          }`}
                        >
                          {step.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
        )}

        {/* 02 / HUMAN REVIEW */}
        <section id="review" className="print-break wrap-editorial py-12 sm:py-16 lg:py-20 space-y-12 sm:space-y-16">
          <div className="space-y-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-eyebrow text-[#394982]">
                  {report.review.eyebrow} · Keys: J/K notes · 1/2/3 view mode
                </p>
                <InfoHintButton
                  term="UX vs UI Explained"
                  fallbackNote="UX (User Experience) is how easy, logical, and fast your site feels to use (navigation, finding projects, working buttons). UI (User Interface) is how clean it looks (fonts, colors, contrast, spacing, alignment)."
                  align="left"
                />
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-4">
                <h2 className="editorial-h2 text-[40px] sm:text-[52px] text-[#141b33]">
                  {report.review.heading}
                </h2>
                <span className="font-mono-meta text-[12px] text-[#4a5572]">
                  {report.review.rubricSubtitle}
                </span>
              </div>
              <div className="rounded-[12px] border border-[#dce1ee] bg-[#eef1f8]/70 px-4 py-2.5 text-[13px] text-[#4a5572]">
                <strong className="text-[#141b33]">In easy words:</strong>{" "}
                <strong>UX</strong> = how easily a visitor clicks, reads &amp; finishes tasks;{" "}
                <strong>UI</strong> = how clear the colors, typography, spacing &amp; buttons look.
              </div>
            </div>

            {groupedRootCauses && groupedRootCauses.length > 0 && (
              <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-eyebrow text-[#394982]">
                      SMART ISSUE GROUPING · SHARED ROOT CAUSES ({groupedRootCauses.length})
                    </div>
                    <div className="text-[13.5px] text-[#4a5572]">
                      Deduplicated repeated defects so you can fix shared components once instead of chasing dozens of duplicates
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {groupedRootCauses.map((grp) => (
                    <div
                      key={grp.id}
                      className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-semibold text-[#141b33]">
                          {grp.title}
                        </span>
                        <span className="rounded-full bg-[#fce8e6] text-[#963c29] px-2 py-0.5 font-mono-meta text-[10px] font-semibold shrink-0">
                          {grp.affectedCount} affected
                        </span>
                      </div>
                      <div className="font-mono-meta text-[10.5px] text-[#394982]">
                        Shared selector: {grp.sharedSelector} · Routes: {grp.affectedRoutes.join(", ")}
                      </div>
                      <p className="text-[12px] text-[#4a5572]">{grp.fixSummary}</p>
                      {grp.suggestedCode && (
                        <code className="block rounded bg-[#141b33] text-[#dce3f5] px-2.5 py-1.5 font-mono-meta text-[10.5px] break-all">
                          {grp.suggestedCode}
                        </code>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="overflow-x-auto border border-[#d4d8e4] rounded-[12px] bg-[#fffefa]">
              <table className="w-full min-w-[520px] border-collapse text-left text-[13px] sm:text-[14px]">
                <thead>
                  <tr className="border-b border-[#d4d8e4] font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
                    <th className="py-3.5 px-4 font-medium w-[150px]">Task</th>
                    <th className="py-3.5 px-4 font-medium">Desktop</th>
                    <th className="py-3.5 px-4 font-medium">Mobile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d4d8e4]">
                  {report.review.tasks.map((row) => (
                    <tr key={row.task} className="align-top">
                      <td className="py-4 px-4 font-medium text-[#141b33]">
                        {row.task}
                      </td>
                      <td className="py-4 px-4 space-y-1">
                        <div>
                          <GradeBadge grade={row.desktopGrade} />
                        </div>
                        <p className="text-[#4a5572]">{row.desktopNote}</p>
                      </td>
                      <td className="py-4 px-4 space-y-1">
                        <div>
                          <GradeBadge grade={row.mobileGrade} />
                        </div>
                        <p className="text-[#4a5572]">{row.mobileNote}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="font-mono-meta text-[12px] text-[#4a5572]">
              {report.review.keyboardNote}
            </p>

            {/* At-a-Glance Priority Showcase Strip */}
            {(() => {
              const strongItems = report.review.tasks
                .filter((t) => (t.desktopGrade ?? 0) >= 2 || (t.mobileGrade ?? 0) >= 2)
                .slice(0, 3);
              const fixItems = notesState.slice(0, 3);
              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div className="rounded-[14px] border border-[#b9decb] bg-[#eef7f3]/70 p-4 space-y-2">
                    <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#245c4b] font-semibold">
                      Top Wins Working Well ({strongItems.length})
                    </div>
                    {strongItems.length > 0 ? (
                      <ul className="space-y-1.5 text-[13px] text-[#141b33]">
                        {strongItems.map((t) => (
                          <li key={t.task} className="flex items-start gap-2">
                            <span className="text-[#245c4b] font-bold shrink-0">✓</span>
                            <span>
                              <strong>{t.task}:</strong>{" "}
                              <span className="text-[#333d58]">{t.desktopNote}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[13px] text-[#4a5572]">
                        Core fundamentals are ready to elevate — start with the top fixes on the right.
                      </p>
                    )}
                  </div>
                  <div className="rounded-[14px] border border-[#f0d890] bg-[#fef9eb] p-4 space-y-2">
                    <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#8a5612] font-semibold">
                      Highest-Impact Next Fixes ({fixItems.length})
                    </div>
                    <ul className="space-y-1.5 text-[13px] text-[#141b33]">
                      {fixItems.map((fn, fIdx) => (
                        <li key={fn.index} className="flex items-start justify-between gap-2">
                          <span className="flex items-start gap-2 min-w-0">
                            <span className="font-mono-meta text-[11px] font-semibold text-[#8a5612] shrink-0">
                              {fn.index}
                            </span>
                            <span className="truncate font-medium">{fn.title}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => jumpToNote(fIdx)}
                            className="shrink-0 rounded-full border border-[#d4be7a] bg-white px-2.5 py-0.5 font-mono-meta text-[10px] text-[#141b33] hover:bg-[#141b33] hover:text-[#f5d565] cursor-pointer transition-colors"
                          >
                            Inspect →
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="space-y-8 pt-6 border-t border-[#d4d8e4]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h3 className="editorial-h2 text-[32px] sm:text-[38px] text-[#141b33]">
                {report.review.notesHeading}
              </h3>

              <div className="no-print inline-flex flex-wrap items-center rounded-full border border-[#cbd0de] bg-[#fffefa] p-1 text-[13px] gap-0.5">
                <button
                  type="button"
                  onClick={() => setStageMode("screenshot")}
                  className={`rounded-full px-3.5 py-1 font-medium transition-colors cursor-pointer ${
                    stageMode === "screenshot"
                      ? "bg-[#141b33] text-[#f5d565]"
                      : "text-[#4a5572] hover:text-[#141b33]"
                  }`}
                >
                  Desktop pins
                </button>
                <button
                  type="button"
                  onClick={() => setStageMode("mobile")}
                  className={`rounded-full px-3.5 py-1 font-medium transition-colors cursor-pointer ${
                    stageMode === "mobile"
                      ? "bg-[#141b33] text-[#f5d565]"
                      : "text-[#4a5572] hover:text-[#141b33]"
                  }`}
                >
                  Mobile pins ({aToZAudit?.mobilePins?.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setStageMode("full")}
                  className={`rounded-full px-3.5 py-1 font-medium transition-colors cursor-pointer ${
                    stageMode === "full"
                      ? "bg-[#141b33] text-[#f5d565]"
                      : "text-[#4a5572] hover:text-[#141b33]"
                  }`}
                >
                  Full page
                </button>
                <button
                  type="button"
                  onClick={() => setStageMode("live")}
                  className={`rounded-full px-3.5 py-1 font-medium transition-colors cursor-pointer ${
                    stageMode === "live"
                      ? "bg-[#141b33] text-[#f5d565]"
                      : "text-[#4a5572] hover:text-[#141b33]"
                  }`}
                >
                  Live site preview
                </button>
              </div>
            </div>

            {stageMode === "screenshot" && (
              <div className="no-print flex flex-wrap items-center gap-1.5 text-[11px] font-mono-meta">
                <span className="text-[#4a5572] mr-1">PIN FILTER:</span>
                {(
                  [
                    { key: "all", label: "All pins" },
                    { key: "buttons", label: "Buttons & CTAs" },
                    { key: "layout", label: "Layout" },
                    { key: "accessibility", label: "Accessibility" },
                    { key: "performance", label: "Performance" },
                  ] as const
                ).map((pf) => (
                  <button
                    key={pf.key}
                    type="button"
                    onClick={() => setPinCategory(pf.key)}
                    className={`rounded-full border px-2.5 py-0.5 cursor-pointer transition-colors ${
                      pinCategory === pf.key
                        ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                        : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de] hover:bg-[#eef1f8]"
                    }`}
                  >
                    {pf.label}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start relative">
              <div className="lg:col-span-7 lg:sticky lg:top-[84px] lg:self-start min-w-0 space-y-3">
                {stageMode === "screenshot" ? (
                  <>
                    <div className="relative rounded-[14px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden shadow-sm">
                      <img
                        src={activeNote.image}
                        alt={`${activeNote.figureLabel} — ${activeNote.title}`}
                        className="w-full h-auto block object-cover"
                      />

                      {showPins &&
                        activeNote.pins
                          .filter(
                            (pin) =>
                              pinCategory === "all" ||
                              classifyPinCategory(
                                `${pin.label} ${activeNote.title} ${activeNote.recommendation}`
                              ) === pinCategory
                          )
                          .map((pin) => (
                            <AnnotatedPinMarker
                              key={pin.number}
                              pin={pin}
                              variant="note"
                              relatedNote={activeNote}
                            />
                          ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-meta text-[12px] text-[#4a5572]">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#141b33]">{activeNote.figureLabel}</span>
                        <span>· Note {activeNote.index} of {String(notesState.length).padStart(2, "0")}</span>
                      </div>
                      <div className="no-print flex items-center gap-2 sm:gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveNoteIndex((i) => Math.max(0, i - 1));
                            setNoteDetailTab("summary");
                          }}
                          disabled={activeNoteIndex === 0}
                          className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-2.5 py-0.5 text-[11px] text-[#141b33] hover:bg-[#eef1f8] disabled:opacity-40 cursor-pointer"
                        >
                          ← Prev
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveNoteIndex((i) => Math.min(notesState.length - 1, i + 1));
                            setNoteDetailTab("summary");
                          }}
                          disabled={activeNoteIndex >= notesState.length - 1}
                          className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-2.5 py-0.5 text-[11px] text-[#141b33] hover:bg-[#eef1f8] disabled:opacity-40 cursor-pointer"
                        >
                          Next →
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowPins((v) => !v)}
                          className="text-[#4a5572] hover:text-[#141b33] underline underline-offset-4 cursor-pointer"
                        >
                          {showPins ? "Hide pins" : "Show pins"}
                        </button>
                        <button
                          type="button"
                          onClick={() => dialogRef.current?.showModal()}
                          className="text-[#141b33] underline underline-offset-4 cursor-pointer"
                        >
                          Enlarge ⤢
                        </button>
                      </div>
                    </div>

                    {/* Quick Note Switcher Pills below Screenshot */}
                    <div className="no-print flex flex-wrap items-center gap-1.5 pt-1">
                      {notesState.map((n, nIdx) => (
                        <button
                          key={n.index}
                          type="button"
                          onClick={() => {
                            setActiveNoteIndex(nIdx);
                            setNoteDetailTab("summary");
                            setStageMode("screenshot");
                          }}
                          title={n.title}
                          className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[11px] border cursor-pointer transition-colors ${
                            nIdx === activeNoteIndex
                              ? "bg-[#141b33] text-[#f5d565] border-[#141b33] font-semibold"
                              : n.resolved
                                ? "bg-[#e3f2ec] text-[#245c4b] border-[#b7dccd]"
                                : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de] hover:bg-[#eef1f8]"
                          }`}
                        >
                          {n.index}
                        </button>
                      ))}
                    </div>
                  </>
                ) : stageMode === "mobile" ? (
                  <div className="space-y-4">
                    <div className="relative max-w-[360px] mx-auto rounded-[20px] border-2 border-[#141b33] bg-[#fffefa] overflow-hidden shadow-md">
                      <img
                        src={
                          report.arrival.devices.mobile.steps[0]?.image ||
                          report.hero.heroImage
                        }
                        alt={`Mobile 390px view of ${report.siteTitle} with pins`}
                        className="w-full h-auto block"
                      />
                      {showPins &&
                        (aToZAudit?.mobilePins || []).map((mp) => (
                          <div
                            key={mp.number}
                            style={{ left: `${mp.x}%`, top: `${mp.y}%` }}
                            className="no-print group/mpin absolute -translate-x-1/2 -translate-y-1/2 z-20 hover:z-40"
                          >
                            <button
                              type="button"
                              aria-label={`Mobile Pin ${mp.number}: ${mp.label}`}
                              className={`w-7 h-7 rounded-full font-mono-meta text-[11px] font-bold flex items-center justify-center shadow-md cursor-pointer ring-2 ring-white ${
                                mp.severity === "bad"
                                  ? "bg-[#963c29] text-white"
                                  : mp.severity === "warn"
                                    ? "bg-[#f5d565] text-[#141b33]"
                                    : "bg-[#245c4b] text-white"
                              }`}
                            >
                              {mp.number}
                            </button>
                            <div
                              role="tooltip"
                              className="pointer-events-none opacity-0 group-hover/mpin:opacity-100 group-focus-within/mpin:opacity-100 transition-opacity absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-56 rounded-[10px] border border-[#3a4773] bg-[#141b33] text-[#faf9f4] p-2.5 shadow-xl text-left text-[11px] z-50"
                            >
                              <div className="font-mono-meta text-[10px] uppercase text-[#f5d565] font-semibold">
                                Mobile Pin #{mp.number} · {mp.label}
                              </div>
                              <p className="mt-1 text-[#dce3f5]">{mp.issue}</p>
                              <p className="mt-1 text-[#a7dfc9] font-mono-meta text-[10px]">
                                Fix: {mp.fix}
                              </p>
                            </div>
                          </div>
                        ))}
                    </div>
                    {(aToZAudit?.mobilePins || []).length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                        {(aToZAudit?.mobilePins || []).map((mp) => (
                          <div
                            key={mp.number}
                            className="rounded-[10px] border border-[#cbd0de] bg-[#fffefa] p-3 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 font-mono-meta text-[10px]">
                              <span className="font-semibold text-[#141b33]">
                                Pin #{mp.number} · {mp.label}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 uppercase ${
                                  mp.severity === "bad"
                                    ? "bg-[#fce8e6] text-[#963c29]"
                                    : mp.severity === "warn"
                                      ? "bg-[#fef4d6] text-[#8a5612]"
                                      : "bg-[#eef7f3] text-[#245c4b]"
                                }`}
                              >
                                {mp.severity === "ok" ? "OK" : mp.severity}
                              </span>
                            </div>
                            <p className="text-[#4a5572]">{mp.issue}</p>
                            <p className="font-mono-meta text-[10px] text-[#394982]">
                              Fix: {mp.fix}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-center font-mono-meta text-[11px] text-[#4a5572]">
                        Run a Full A–Z audit to capture element-level Mobile Pins on 390px screens.
                      </p>
                    )}
                  </div>
                ) : stageMode === "full" ? (
                  <div className="space-y-2">
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] overflow-y-auto max-h-[560px] shadow-sm">
                      <img
                        src={report.hero.fullPageImage || report.hero.heroImage}
                        alt={`Full-page capture of ${report.siteTitle}`}
                        className="w-full h-auto block"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3 font-mono-meta text-[12px] text-[#4a5572]">
                      <span>FULL PAGE · Scroll vertically to inspect the full stitched capture</span>
                      <button
                        type="button"
                        onClick={() => dialogRef.current?.showModal()}
                        className="no-print text-[#141b33] underline underline-offset-4 cursor-pointer shrink-0"
                      >
                        Enlarge full page ⤢
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden shadow-sm">
                    <div className="px-4 py-2.5 border-b border-[#d4d8e4] bg-[#f4f5fa] flex items-center justify-between gap-3 text-[12px] font-mono-meta">
                      <span className="truncate text-[#4a5572]">
                        {report.targetUrl}
                      </span>
                      <a
                        href={report.targetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 text-[#141b33] underline underline-offset-4"
                      >
                        Open in new tab ↗
                      </a>
                    </div>
                    {embedStatus.blocked && !forceEmbed ? (
                      <div className="relative h-[340px] sm:h-[440px] lg:h-[500px] bg-[#141b33] overflow-hidden">
                        <img
                          src={report.hero.heroImage}
                          alt={`Captured preview of ${report.siteTitle}`}
                          className="w-full h-full object-cover opacity-30 scale-[1.01] blur-[1px]"
                        />
                        <div className="absolute inset-0 bg-[#141b33]/72 flex items-center justify-center p-6">
                          <div className="max-w-[460px] w-full rounded-[14px] border border-[#3a4773] bg-[#faf9f4] text-[#141b33] p-6 space-y-4 shadow-2xl">
                            <div className="space-y-1.5">
                              <div className="font-eyebrow text-[#394982]">
                                LIVE EMBED RESTRICTED BY SITE
                              </div>
                              <h4 className="font-editorial text-[24px] leading-tight text-[#141b33]">
                                {report.siteHost} prevents iframe embedding
                              </h4>
                              <p className="text-[13px] leading-relaxed text-[#4a5572]">
                                This website sends{" "}
                                <code className="font-mono-meta text-[11px] bg-[#eef1f8] px-1.5 py-0.5 rounded">
                                  {embedStatus.reason || "X-Frame-Options / CSP"}
                                </code>{" "}
                                so browsers block embedding it inside another page.
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2.5 pt-1">
                              <a
                                href={report.targetUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2 text-[13px] font-medium hover:bg-[#1f2a4d]"
                              >
                                Open live site in new tab ↗
                              </a>
                              <button
                                type="button"
                                onClick={() => setStageMode("full")}
                                className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-4 py-2 text-[13px] font-medium text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                              >
                                Inspect full-page capture
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => setForceEmbed(true)}
                              className="font-mono-meta text-[11px] text-[#4a5572] underline underline-offset-4 hover:text-[#141b33] cursor-pointer"
                            >
                              Try iframe embed anyway
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="relative h-[340px] sm:h-[440px] lg:h-[500px] bg-[#faf9f4]">
                          <iframe
                            src={report.targetUrl}
                            title={`Live interactive preview of ${report.siteTitle}`}
                            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                            className="w-full h-full border-0"
                            onError={() => setIframeFailedHint(true)}
                          />
                        </div>
                        <div className="px-4 py-2.5 border-t border-[#d4d8e4] bg-[#eef1f8] text-[12px] text-[#4a5572] flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {iframeFailedHint
                              ? "This site blocks embedded framing via X-Frame-Options/CSP."
                              : "If the frame looks blank, the target site restricts iframe embedding (X-Frame-Options / CSP)."}
                          </span>
                          <a
                            href={report.targetUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-[#141b33] underline underline-offset-4"
                          >
                            Open live site directly ↗
                          </a>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 divide-y divide-[#d4d8e4] border-t border-b border-[#d4d8e4]">
                {notesState.map((note, idx) => {
                  const isOpen = idx === activeNoteIndex;
                  const noteComments = comments.filter(
                    (c) => c.noteIndex === note.index
                  );
                  return (
                    <div key={note.index} className="print-avoid-break">
                      <button
                        ref={(el) => {
                          noteButtonRefs.current[idx] = el;
                        }}
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => {
                          setActiveNoteIndex(idx);
                          setNoteDetailTab("summary");
                          setStageMode("screenshot");
                        }}
                        className="w-full py-3.5 text-left flex items-baseline justify-between gap-4 cursor-pointer group"
                      >
                        <div className="flex items-baseline gap-3 min-w-0">
                          <span className="font-mono-meta text-[12px] text-[#394982]">
                            {note.index}
                          </span>
                          <span
                            className={`font-editorial text-[21px] transition-colors ${
                              note.resolved
                                ? "line-through text-[#6d7690]"
                                : isOpen
                                  ? "text-[#141b33]"
                                  : "text-[#4a5572] group-hover:text-[#141b33]"
                            }`}
                          >
                            {note.title}
                          </span>
                          {noteComments.length > 0 && (
                            <span className="rounded-full bg-[#e8ecf5] px-2 py-0.5 font-mono-meta text-[10px] text-[#394982]">
                              {noteComments.length}
                            </span>
                          )}
                        </div>
                        <span
                          className="no-print font-mono-meta text-[16px] text-[#4a5572]"
                          aria-hidden="true"
                        >
                          {isOpen ? "−" : "+"}
                        </span>
                      </button>

                      {isOpen && (() => {
                        const plain = classifyUxVsUi(note);
                        const hasCodeOrRewrite = Boolean(note.codeFix || note.rewriteBefore || note.rewriteAfter);
                        const currentTab =
                          noteDetailTab === "code" && !hasCodeOrRewrite
                            ? "summary"
                            : noteDetailTab;
                        return (
                          <div className="pb-5 pl-6 space-y-3 text-[14px] leading-[1.55] text-[#4a5572]">
                            {/* Compact Segmented Sub-Tabs — avoids long repetitive text walls */}
                            <div className="no-print flex flex-wrap items-center justify-between gap-2">
                              <div className="inline-flex flex-wrap rounded-full border border-[#dce1ee] bg-[#faf9f4] p-0.5 gap-0.5 font-mono-meta text-[10.5px]">
                                <button
                                  type="button"
                                  onClick={() => setNoteDetailTab("summary")}
                                  className={`rounded-full px-2.5 py-1 cursor-pointer transition-colors ${
                                    currentTab === "summary"
                                      ? "bg-[#141b33] text-[#f5d565] font-medium"
                                      : "text-[#4a5572] hover:text-[#141b33]"
                                  }`}
                                >
                                  Summary
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setNoteDetailTab("easy")}
                                  className={`rounded-full px-2.5 py-1 cursor-pointer transition-colors ${
                                    currentTab === "easy"
                                      ? "bg-[#141b33] text-[#f5d565] font-medium"
                                      : "text-[#4a5572] hover:text-[#141b33]"
                                  }`}
                                >
                                  In Easy Words
                                </button>
                                {hasCodeOrRewrite && (
                                  <button
                                    type="button"
                                    onClick={() => setNoteDetailTab("code")}
                                    className={`rounded-full px-2.5 py-1 cursor-pointer transition-colors ${
                                      currentTab === "code"
                                        ? "bg-[#141b33] text-[#f5d565] font-medium"
                                        : "text-[#4a5572] hover:text-[#141b33]"
                                    }`}
                                  >
                                    Code Fix
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setNoteDetailTab("discuss")}
                                  className={`rounded-full px-2.5 py-1 cursor-pointer transition-colors ${
                                    currentTab === "discuss"
                                      ? "bg-[#141b33] text-[#f5d565] font-medium"
                                      : "text-[#4a5572] hover:text-[#141b33]"
                                  }`}
                                >
                                  Discuss ({noteComments.length})
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => dialogRef.current?.showModal()}
                                className="lg:hidden rounded-full border border-[#cbd0de] bg-[#eef1f8] px-2.5 py-1 font-mono-meta text-[10px] text-[#394982] cursor-pointer"
                              >
                                View Figure ⤢
                              </button>
                            </div>

                            {currentTab === "summary" && (
                              <div className="space-y-3">
                                <p className="text-[#4a5572]">{note.body}</p>
                                <div className="rounded-[10px] border border-[#dce1ee] bg-[#fffefa] px-3.5 py-2.5 text-[#141b33] text-[13.5px] space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono-meta text-[10px] uppercase tracking-wider text-[#394982] font-semibold">
                                      Actionable Fix
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const prompt = `Explain the root cause and step-by-step fix for Issue #${note.index} (${note.title}): ${note.recommendation}`;
                                        void handleAskWebAi(prompt);
                                        if (showExpertSections) {
                                          document
                                            .getElementById("agents")
                                            ?.scrollIntoView({ behavior: "smooth", block: "end" });
                                        }
                                      }}
                                      className="no-print font-mono-meta text-[10.5px] text-[#394982] hover:underline cursor-pointer"
                                    >
                                      Ask AI Doctor ↗
                                    </button>
                                  </div>
                                  <p>{note.recommendation}</p>
                                  {!showExpertSections &&
                                    (aiBusy || aiAskError || aiAnswer) && (
                                      <div className="mt-2 rounded-[10px] border border-[#cbd0de] bg-[#eef1f8] p-3 space-y-1.5 text-[12.5px]">
                                        <div className="flex items-center justify-between gap-2 font-mono-meta text-[10px] uppercase text-[#394982]">
                                          <span>AI Website Doctor</span>
                                          {aiAnswer && <span>{aiAnswer.engine}</span>}
                                        </div>
                                        {aiBusy ? (
                                          <p className="text-[#4a5572]">
                                            Diagnosing root cause &amp; fix...
                                          </p>
                                        ) : aiAskError ? (
                                          <p className="text-[#963c29]">{aiAskError}</p>
                                        ) : aiAnswer ? (
                                          <pre className="whitespace-pre-wrap font-sans text-[12.5px] leading-[1.55] text-[#141b33]">
                                            {aiAnswer.answer}
                                          </pre>
                                        ) : null}
                                      </div>
                                    )}
                                </div>
                              </div>
                            )}

                            {currentTab === "easy" && (
                              <div className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3.5 space-y-2.5 text-[12.5px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono-meta text-[10px] uppercase tracking-wider text-[#394982] font-semibold">
                                    PLAIN-ENGLISH EXPLANATION
                                  </span>
                                  <span
                                    className={`rounded-full px-2 py-0.5 font-mono-meta text-[9.5px] uppercase font-semibold ${
                                      plain.hasIssue
                                        ? "bg-[#fef4d6] text-[#8a5612]"
                                        : "bg-[#e3f2ec] text-[#245c4b]"
                                    }`}
                                  >
                                    {plain.hasIssue ? "Improve" : "Healthy"}
                                  </span>
                                </div>
                                <p className="text-[#141b33] leading-[1.5]">
                                  {plain.inEasyWords}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                  <div className="rounded-[8px] border border-[#e5e8f1] bg-white px-2.5 py-2 text-[#4a5572]">
                                    <strong className="text-[#141b33]">UX:</strong>{" "}
                                    {plain.uxImpact}
                                  </div>
                                  <div className="rounded-[8px] border border-[#e5e8f1] bg-white px-2.5 py-2 text-[#4a5572]">
                                    <strong className="text-[#141b33]">UI:</strong>{" "}
                                    {plain.uiPolish}
                                  </div>
                                </div>
                              </div>
                            )}

                            {currentTab === "code" && hasCodeOrRewrite && (
                              <div className="space-y-3">
                                {(note.rewriteBefore || note.rewriteAfter) && (
                                  <div className="rounded-[10px] border border-[#cbd0de] bg-[#fffefa] p-3.5 space-y-2 text-[13px]">
                                    <div className="font-eyebrow text-[#394982]">
                                      BEFORE → SUGGESTED REWRITE
                                    </div>
                                    {note.rewriteBefore && (
                                      <div className="text-[#963c29] line-through">
                                        {note.rewriteBefore}
                                      </div>
                                    )}
                                    {note.rewriteAfter && (
                                      <div className="font-medium text-[#245c4b]">
                                        {note.rewriteAfter}
                                      </div>
                                    )}
                                  </div>
                                )}

                                {note.codeFix && (
                                  <div className="rounded-[10px] border border-[#cbd0de] bg-[#141b33] text-[#faf9f4] p-3.5 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-eyebrow text-[#f5d565]">
                                        SUGGESTED CODE / ARIA FIX
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          navigator.clipboard
                                            .writeText(note.codeFix || "")
                                            .catch(() => {});
                                          setCopiedFixIdx(note.index);
                                          setTimeout(() => setCopiedFixIdx(null), 2000);
                                        }}
                                        className="no-print rounded-full border border-[#3a4773] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#f5d565] cursor-pointer"
                                      >
                                        {copiedFixIdx === note.index ? "Copied ✓" : "Copy fix"}
                                      </button>
                                    </div>
                                    <pre className="whitespace-pre-wrap font-mono-meta text-[12px] text-[#e8ecf5] overflow-x-auto">
                                      {note.codeFix}
                                    </pre>
                                  </div>
                                )}
                              </div>
                            )}

                            {currentTab === "discuss" && (
                              <div className="no-print space-y-3 pt-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
                                    Discussion ({noteComments.length})
                                  </span>
                                  {!report.isPublicSample && userEmail && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleToggleResolve(
                                          note.index,
                                          Boolean(note.resolved)
                                        )
                                      }
                                      className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border cursor-pointer ${
                                        note.resolved
                                          ? "bg-[#e3f2ec] text-[#245c4b] border-[#b7dccd]"
                                          : "bg-[#faf9f4] text-[#4a5572] border-[#cbd0de] hover:text-[#141b33]"
                                      }`}
                                    >
                                      {note.resolved ? "Resolved ✓" : "Mark resolved"}
                                    </button>
                                  )}
                                </div>

                                {noteComments.length > 0 && (
                                  <div className="space-y-2">
                                    {noteComments.map((c) => (
                                      <div
                                        key={c.id}
                                        className="rounded-[10px] bg-[#eef1f8] px-3.5 py-2.5 text-[13px]"
                                      >
                                        <div className="font-mono-meta text-[11px] text-[#394982]">
                                          {c.authorName} · {c.authorEmail}
                                        </div>
                                        <p className="text-[#141b33] mt-0.5">{c.body}</p>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* Issue Management Tracker & False-Positive Feedback */}
                                {!report.isPublicSample && (isOwner || isAdmin) && (
                                  <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3 space-y-2 text-[12px]">
                                    <div className="font-mono-meta text-[10px] uppercase text-[#394982] font-semibold">
                                      Issue Management Board {issueSaveBusyIdx === note.index ? "(Saving…)" : ""}
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                      <select
                                        aria-label="Issue status"
                                        value={note.issueMeta?.status ?? (note.resolved ? "resolved" : "open")}
                                        onChange={(e) =>
                                          void handleUpdateIssueMeta(note.index, {
                                            priority: note.issueMeta?.priority ?? "medium",
                                            assignee: note.issueMeta?.assignee,
                                            dueDate: note.issueMeta?.dueDate,
                                            status: e.target.value as IssueManagementMeta["status"],
                                          })
                                        }
                                        className="rounded-[6px] border border-[#cbd0de] bg-[#fffefa] px-2 py-1 text-[11.5px]"
                                      >
                                        <option value="open">Open</option>
                                        <option value="in_progress">In Progress</option>
                                        <option value="resolved">Resolved</option>
                                      </select>
                                      <select
                                        aria-label="Issue priority"
                                        value={note.issueMeta?.priority ?? "medium"}
                                        onChange={(e) =>
                                          void handleUpdateIssueMeta(note.index, {
                                            status: note.issueMeta?.status ?? (note.resolved ? "resolved" : "open"),
                                            assignee: note.issueMeta?.assignee,
                                            dueDate: note.issueMeta?.dueDate,
                                            priority: e.target.value as IssueManagementMeta["priority"],
                                          })
                                        }
                                        className="rounded-[6px] border border-[#cbd0de] bg-[#fffefa] px-2 py-1 text-[11.5px]"
                                      >
                                        <option value="critical">Critical</option>
                                        <option value="high">High</option>
                                        <option value="medium">Medium</option>
                                        <option value="low">Low</option>
                                      </select>
                                      <input
                                        type="text"
                                        defaultValue={note.issueMeta?.assignee || ""}
                                        placeholder="Assignee..."
                                        onBlur={(e) =>
                                          void handleUpdateIssueMeta(note.index, {
                                            status: note.issueMeta?.status ?? (note.resolved ? "resolved" : "open"),
                                            priority: note.issueMeta?.priority ?? "medium",
                                            dueDate: note.issueMeta?.dueDate,
                                            assignee: e.target.value,
                                          })
                                        }
                                        className="rounded-[6px] border border-[#cbd0de] bg-[#fffefa] px-2 py-1 text-[11.5px]"
                                      />
                                      <input
                                        type="date"
                                        defaultValue={note.issueMeta?.dueDate || ""}
                                        onChange={(e) =>
                                          void handleUpdateIssueMeta(note.index, {
                                            status: note.issueMeta?.status ?? (note.resolved ? "resolved" : "open"),
                                            priority: note.issueMeta?.priority ?? "medium",
                                            assignee: note.issueMeta?.assignee,
                                            dueDate: e.target.value,
                                          })
                                        }
                                        className="rounded-[6px] border border-[#cbd0de] bg-[#fffefa] px-2 py-1 text-[11.5px]"
                                      />
                                    </div>
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] font-mono-meta text-[#4a5572]">
                                  <span>Was finding #{note.index} accurate?</span>
                                  {findingFeedbackSent[`note-${note.index}`] ? (
                                    <span className="text-[#245c4b]">
                                      {findingFeedbackSent[`note-${note.index}`]}
                                    </span>
                                  ) : (
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleSubmitFindingFeedback(
                                            `note-${note.index}`,
                                            note.title,
                                            true
                                          )
                                        }
                                        className="rounded-full border border-[#b9decb] bg-[#eef7f3] px-2.5 py-0.5 text-[#245c4b] cursor-pointer"
                                      >
                                        ✓ Accurate
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleSubmitFindingFeedback(
                                            `note-${note.index}`,
                                            note.title,
                                            false,
                                            "Intentional design or false positive"
                                          )
                                        }
                                        className="rounded-full border border-[#e6beb7] bg-[#fce8e6] px-2.5 py-0.5 text-[#963c29] cursor-pointer"
                                      >
                                        ✕ False positive
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {userEmail ? (
                                  <div className="flex flex-col sm:flex-row gap-2">
                                    <input
                                      type="text"
                                      value={commentInput[note.index] || ""}
                                      onChange={(e) =>
                                        setCommentInput((prev) => ({
                                          ...prev,
                                          [note.index]: e.target.value,
                                        }))
                                      }
                                      placeholder="Add feedback or reply..."
                                      className="flex-1 rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 sm:py-1.5 text-[13px] text-[#141b33]"
                                    />
                                    <button
                                      type="button"
                                      disabled={
                                        commentBusy ||
                                        !(commentInput[note.index] || "").trim()
                                      }
                                      onClick={() => void handleAddComment(note.index)}
                                      className="btn-interactive inline-flex items-center justify-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 sm:py-1.5 text-[12px] font-medium cursor-pointer disabled:opacity-50"
                                    >
                                      {commentBusy && <ButtonSpinner className="w-3 h-3" />}
                                      <span>{commentBusy ? "Posting…" : "Post"}</span>
                                    </button>
                                  </div>
                                ) : (
                                  <Link
                                    href={`/submit?callbackUrl=${encodeURIComponent(`/r/${report.slug}`)}`}
                                    className="inline-block font-mono-meta text-[11px] text-[#394982] underline underline-offset-4"
                                  >
                                    Sign in to comment on this note ↗
                                  </Link>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* PROJECTS & INSIDE-PROJECT DEEP REVIEW */}
        {showDevSections && (
        <section id="projects" className="border-t border-[#d4d8e4] bg-[#fffefa]">
          <div className="wrap-editorial py-16 space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2.5">
                <div className="font-eyebrow text-[#394982]">
                  PROJECTS &amp; INSIDE-PROJECT CASE STUDY REVIEW
                </div>
                <h2 className="editorial-h2 text-[32px] sm:text-[40px] text-[#141b33]">
                  Project depth &amp; inside-view audit
                </h2>
                <p className="text-[16px] leading-[1.6] text-[#4a5572]">
                  {projectReview
                    ? projectReview.summary
                    : "Run a Full A–Z Re-audit to open individual project folders/cards, click inside tabs & demo links, and score each case study."}
                </p>
              </div>
              {projectReview && (
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 font-mono-meta text-[12px] font-semibold">
                    AVG {projectReview.avgProjectScore}/10
                  </span>
                  <span className="rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-1.5 font-mono-meta text-[12px] text-[#141b33]">
                    {projectReview.projectsAuditedCount} projects · {projectReview.insideScreensAudited} inside checks
                  </span>
                </div>
              )}
            </div>

            {projectReview && projectReview.projects.length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {projectReview.projects.map((proj, pIdx) => {
                  const scoreTone =
                    proj.score >= 8
                      ? "bg-[#eef7f3] text-[#245c4b] border-[#b9decb]"
                      : proj.score >= 5
                        ? "bg-[#fdf6e2] text-[#78530b] border-[#ebd28a]"
                        : "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]";
                  return (
                    <article
                      key={`${proj.title}-${pIdx}`}
                      className="rounded-[16px] border border-[#cbd0de] bg-[#faf9f4] p-5 sm:p-6 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                              Found via: {proj.sourceContext}
                            </div>
                            <h3 className="font-editorial text-[24px] text-[#141b33] leading-tight">
                              {proj.title}
                            </h3>
                          </div>
                          <span
                            className={`rounded-full border px-3 py-1 font-mono-meta text-[11px] font-semibold shrink-0 ${scoreTone}`}
                          >
                            {proj.score}/10 · {proj.verdict}
                          </span>
                        </div>

                        {(proj.screenshot || proj.insideActionsTested?.some((a) => a.screenshot)) && (
                          <button
                            type="button"
                            onClick={() =>
                              setProjectLightbox({
                                title: proj.title,
                                image:
                                  proj.screenshot ||
                                  proj.insideActionsTested?.find((a) => a.screenshot)?.screenshot ||
                                  report.hero.heroImage,
                                detail: proj.summary,
                              })
                            }
                            className="group relative block w-full rounded-[12px] overflow-hidden border border-[#cbd0de] bg-[#fffefa] cursor-pointer text-left"
                          >
                            <SafeAuditImage
                              candidates={[
                                proj.screenshot,
                                proj.insideActionsTested?.find((a) => a.screenshot)?.screenshot,
                                report.hero.heroImage,
                              ]}
                              alt={`Project view: ${proj.title}`}
                              className="w-full h-52 object-cover group-hover:scale-[1.01] transition-transform"
                              fallbackText={`Opened "${proj.title}" — inspect actions & improvements below`}
                            />
                            <span className="absolute bottom-2.5 right-2.5 rounded-full bg-[#141b33]/90 text-[#faf9f4] px-2.5 py-1 font-mono-meta text-[10px]">
                              Expand view ↗
                            </span>
                          </button>
                        )}

                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: "Problem Statement", ok: proj.hasProblemStatement },
                            { label: "Role & Process", ok: proj.hasRoleOrProcess },
                            { label: "Metrics / Outcomes", ok: proj.hasMetricsOrOutcome },
                            { label: "Visual Proof", ok: proj.hasVisualProof },
                            { label: "Live / Repo Link", ok: proj.hasLiveOrRepoLink },
                          ].map((pill) => (
                            <span
                              key={pill.label}
                              className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[10px] ${
                                pill.ok
                                  ? "bg-[#eef7f3] border-[#b9decb] text-[#245c4b]"
                                  : "bg-[#fce8e6] border-[#e6beb7] text-[#963c29]"
                              }`}
                            >
                              {pill.ok ? "✓" : "✕"} {pill.label}
                            </span>
                          ))}
                        </div>

                        {proj.insideActionsTested.length > 0 && (
                          <div className="rounded-[10px] border border-[#dce1ee] bg-[#fffefa] p-3.5 space-y-2.5">
                            <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                              Inside-this-project buttons &amp; tabs ({proj.insideActionsTested.length})
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {proj.insideActionsTested.map((act, aIdx) => (
                                <div
                                  key={`${act.label}-${aIdx}`}
                                  className="rounded-[8px] border border-[#e5e8f1] bg-[#faf9f4] p-2.5 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium text-[12px] text-[#141b33] truncate">
                                      {act.label}
                                    </span>
                                    <span className="font-mono-meta text-[9px] uppercase rounded bg-[#eef1f8] text-[#394982] px-1.5 py-0.5">
                                      {act.outcome.replace("_", " ")}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#4a5572] line-clamp-2">
                                    {act.detail}
                                  </p>
                                  {act.screenshot && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setProjectLightbox({
                                          title: `${proj.title} · ${act.label}`,
                                          image: act.screenshot!,
                                          detail: act.detail,
                                        })
                                      }
                                      className="block w-full rounded overflow-hidden border border-[#cbd0de] cursor-pointer"
                                    >
                                      <SafeAuditImage
                                        candidates={[act.screenshot, proj.screenshot, report.hero.heroImage]}
                                        alt={`${proj.title} ${act.label}`}
                                        className="w-full h-24 object-cover"
                                        fallbackText={`Tested "${act.label}" inside ${proj.title}`}
                                      />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                          <div className="space-y-1">
                            <div className="font-mono-meta text-[10px] uppercase text-[#245c4b]">
                              What worked
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-[#4a5572]">
                              {proj.whatWorked.map((w, i) => (
                                <li key={i}>{w}</li>
                              ))}
                            </ul>
                          </div>
                          <div className="space-y-1">
                            <div className="font-mono-meta text-[10px] uppercase text-[#963c29]">
                              What &amp; how to improve
                            </div>
                            <ul className="list-disc pl-4 space-y-1 text-[#4a5572]">
                              {proj.whatToImprove.length > 0 ? (
                                proj.whatToImprove.map((w, i) => (
                                  <li key={i}>
                                    <strong className="text-[#141b33]">Fix:</strong> {w}{" "}
                                    {proj.howToImprove[i] ? `— ${proj.howToImprove[i]}` : ""}
                                  </li>
                                ))
                              ) : (
                                <li className="text-[#245c4b]">
                                  Strong case study structure — add a short 10s demo video or live interactive sandbox if not already embedded.
                                </li>
                              )}
                            </ul>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] p-6 text-[14px] text-[#4a5572]">
                No individual project drill-downs recorded yet on this report. Click{" "}
                <strong>Run Full A–Z Re-audit ↗</strong> to inspect projects and inside-project sub-views automatically.
              </div>
            )}

            {projectLightbox && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={`${projectLightbox.title} preview`}
                onClick={() => setProjectLightbox(null)}
                className="fixed inset-0 z-50 bg-[#141b33]/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-8"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="max-w-5xl w-full rounded-[16px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden shadow-2xl"
                >
                  <div className="px-5 py-3.5 border-b border-[#e5e8f1] flex items-center justify-between gap-4 bg-[#faf9f4]">
                    <h3 className="font-editorial text-[20px] text-[#141b33] truncate">
                      {projectLightbox.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setProjectLightbox(null)}
                      className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1 font-mono-meta text-[12px] text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                    >
                      Close ✕
                    </button>
                  </div>
                  <div className="bg-[#eef1f8] max-h-[75vh] overflow-auto p-3 flex justify-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={projectLightbox.image}
                      alt={projectLightbox.title}
                      className="max-w-full h-auto rounded-[8px] border border-[#cbd0de]"
                    />
                  </div>
                  <div className="px-5 py-3 text-[13px] text-[#4a5572] bg-[#faf9f4] border-t border-[#e5e8f1]">
                    {projectLightbox.detail}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
        )}

        {showDevSections && <AnimationSuggestionsSection report={report} />}

        {/* 03 / AI READABILITY + TECHNICAL VITALS & OG CARD */}
        {showExpertSections && (
        <section
          id="agents"
          className="print-break w-full bg-[#e8ecf5] text-[#141b33] py-20"
        >
          <div className="wrap-editorial space-y-12">
            <div className="max-w-[680px] space-y-3">
              <p className="font-eyebrow text-[#394982]">
                {report.agents.eyebrow}
              </p>
              <h2 className="editorial-h2 text-[40px] sm:text-[52px]">
                {report.agents.heading}
              </h2>
              <p className="text-[16px] leading-[1.6] text-[#4a5572]">
                {report.agents.summary}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              <div className="lg:col-span-5 space-y-3">
                {(["raw", "nojs", "rendered", "interactive"] as const).map(
                  (key) => {
                    const m = report.agents.modes[key];
                    const selected = agentMode === key;
                    const pct = m.total > 0 ? (m.score / m.total) * 100 : 0;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setAgentMode(key)}
                        className={`w-full text-left rounded-[12px] border p-4 transition-all cursor-pointer ${
                          selected
                            ? "bg-[#faf9f4] border-[#141b33] shadow-sm"
                            : "bg-[#f3f5fb] border-[#cbd0de] hover:border-[#394982]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 mb-2.5">
                          <span className="font-medium text-[15px] text-[#141b33]">
                            {m.name}
                          </span>
                          <span className="font-mono-meta text-[13px] text-[#394982]">
                            {m.score} / {m.total}
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-[#d8dfef] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#141b33] transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </button>
                    );
                  }
                )}
              </div>

              <div className="lg:col-span-7 rounded-[14px] border border-[#cbd0de] bg-[#faf9f4] p-6 sm:p-8 space-y-6">
                <div className="flex items-baseline justify-between gap-4 border-b border-[#d4d8e4] pb-4">
                  <h3 className="font-editorial text-[28px] text-[#141b33]">
                    {activeAgentMode.name}
                  </h3>
                  <span className="font-mono-meta text-[13px] text-[#394982]">
                    {activeAgentMode.score} of {activeAgentMode.total} established
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-[15px]">
                  {activeAgentMode.facts.map((fact) => (
                    <div
                      key={fact.label}
                      className="flex items-start justify-between gap-2 py-1.5 border-b border-[#eceef5]"
                    >
                      <div className="min-w-0">
                        <div className="text-[#141b33]">{fact.label}</div>
                        {fact.evidence && (
                          <div className="font-mono-meta text-[11px] text-[#4a5572] truncate max-w-[230px]" title={fact.evidence}>
                            {fact.evidence}
                          </div>
                        )}
                      </div>
                      {fact.found ? (
                        <span
                          className="font-mono-meta font-bold text-[#245c4b] shrink-0"
                          aria-label="Found"
                        >
                          ✓
                        </span>
                      ) : (
                        <span
                          className="font-mono-meta text-[#6d7690] shrink-0"
                          aria-label="Not established"
                        >
                          —
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {aiDiscovery && (
                  <div className="border-t border-[#d4d8e4] pt-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-eyebrow text-[#394982]">
                        WEB AI CRAWLER &amp; SEMANTIC READINESS
                      </div>
                      {typeof aiDiscovery.webAiScore === "number" && (
                        <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[11px] font-semibold">
                          Web AI {aiDiscovery.webAiScore}/100
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 font-mono-meta text-[11px]">
                      <span
                        className={`rounded-full px-2.5 py-0.5 border ${
                          aiDiscovery.hasLlmsTxt
                            ? "bg-[#eef7f3] border-[#b9decb] text-[#245c4b]"
                            : "bg-[#f3f5fb] border-[#cbd0de] text-[#4a5572]"
                        }`}
                      >
                        /llms.txt {aiDiscovery.hasLlmsTxt ? "✓" : "missing"}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 border ${
                          aiDiscovery.blockedAiBots && aiDiscovery.blockedAiBots.length > 0
                            ? "bg-[#fce8e6] border-[#e6beb7] text-[#963c29]"
                            : aiDiscovery.hasRobotsTxt
                              ? "bg-[#eef7f3] border-[#b9decb] text-[#245c4b]"
                              : "bg-[#f3f5fb] border-[#cbd0de] text-[#4a5572]"
                        }`}
                      >
                        {aiDiscovery.blockedAiBots && aiDiscovery.blockedAiBots.length > 0
                          ? `Blocked AI bots: ${aiDiscovery.blockedAiBots.join(", ")}`
                          : `robots.txt ${aiDiscovery.hasRobotsTxt ? "✓ (AI allowed)" : "—"}`}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 border ${
                          aiDiscovery.hasSitemapXml
                            ? "bg-[#eef7f3] border-[#b9decb] text-[#245c4b]"
                            : "bg-[#f3f5fb] border-[#cbd0de] text-[#4a5572]"
                        }`}
                      >
                        sitemap.xml {aiDiscovery.hasSitemapXml ? "✓" : "—"}
                      </span>
                      <span className="rounded-full px-2.5 py-0.5 border border-[#cbd0de] bg-[#fffefa] text-[#141b33]">
                        JSON-LD:{" "}
                        {aiDiscovery.jsonLdTypes.length > 0
                          ? aiDiscovery.jsonLdTypes.join(", ")
                          : "none"}
                      </span>
                      {typeof aiDiscovery.semanticTextRatioPct === "number" && (
                        <span className="rounded-full px-2.5 py-0.5 border border-[#cbd0de] bg-[#fffefa] text-[#141b33]">
                          Main-content ratio: {aiDiscovery.semanticTextRatioPct}%
                        </span>
                      )}
                      <span className="rounded-full px-2.5 py-0.5 border border-[#cbd0de] bg-[#fffefa] text-[#141b33]">
                        Landmarks: {aiDiscovery.landmarkCount} · Headings{" "}
                        {aiDiscovery.headingHierarchyValid ? "✓" : "skipped level"}
                      </span>
                      {typeof aiDiscovery.clickableDivCount === "number" &&
                        aiDiscovery.clickableDivCount > 0 && (
                          <span className="rounded-full px-2.5 py-0.5 border border-[#f0d890] bg-[#fef4d6] text-[#8a5612]">
                            Clickable &lt;div&gt;s: {aiDiscovery.clickableDivCount}
                          </span>
                        )}
                    </div>
                  </div>
                )}

                <div className="border-t border-[#d4d8e4] pt-5 space-y-1.5">
                  <div className="font-eyebrow text-[#394982]">
                    {activeAgentMode.reasonTitle}
                  </div>
                  <p className="text-[15px] leading-[1.6] text-[#4a5572]">
                    {activeAgentMode.reasonBody}
                  </p>
                </div>

                <div className="font-mono-meta text-[12px] text-[#6d7690]">
                  ✓ Found &nbsp;&nbsp; — Not established
                </div>
              </div>
            </div>

            {/* Web Vitals, Social Share Card, & Link Health */}
            {(vitals || seoOg || linkHealth || runtimeHealth) && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-4 border-t border-[#cbd0de]">
                {/* Web Vitals, Runtime & Link Health */}
                <div className="lg:col-span-6 rounded-[14px] border border-[#cbd0de] bg-[#faf9f4] p-6 space-y-5">
                  <div className="font-eyebrow text-[#394982]">
                    PERFORMANCE, RUNTIME &amp; LINK HEALTH
                  </div>

                  {vitals && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { label: "TTFB", value: `${vitals.ttfbMs} ms` },
                        { label: "FCP", value: `${vitals.fcpMs} ms` },
                        { label: "LCP", value: `${vitals.lcpMs} ms` },
                        { label: "CLS", value: String(vitals.cls) },
                      ].map((m) => (
                        <div
                          key={m.label}
                          className="rounded-[10px] border border-[#d4d8e4] bg-[#fffefa] p-3"
                        >
                          <div className="font-mono-meta text-[10px] text-[#4a5572]">
                            {m.label}
                          </div>
                          <div className="font-editorial text-[22px] text-[#141b33]">
                            {m.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {runtimeHealth && (
                    <div className="space-y-2 border-t border-[#eceef5] pt-3">
                      <div className="flex flex-wrap gap-2 font-mono-meta text-[11px]">
                        <span className="rounded-full bg-[#eef1f8] px-2.5 py-0.5 text-[#141b33]">
                          Transfer: {runtimeHealth.totalTransferKb} KB ({runtimeHealth.requestCount} reqs)
                        </span>
                        {typeof runtimeHealth.throttledMobileLcpMs === "number" && (
                          <span className="rounded-full bg-[#eef1f8] px-2.5 py-0.5 text-[#141b33]">
                            Mobile 4× CPU LCP: {runtimeHealth.throttledMobileLcpMs} ms
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2.5 py-0.5 ${
                            runtimeHealth.brokenImages.length > 0
                              ? "bg-[#fce8e6] text-[#963c29]"
                              : "bg-[#eef7f3] text-[#245c4b]"
                          }`}
                        >
                          Broken images: {runtimeHealth.brokenImages.length}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 ${
                            runtimeHealth.consoleErrors.length + runtimeHealth.pageErrors.length > 0
                              ? "bg-[#fce8e6] text-[#963c29]"
                              : "bg-[#eef7f3] text-[#245c4b]"
                          }`}
                        >
                          JS / Console errors: {runtimeHealth.consoleErrors.length + runtimeHealth.pageErrors.length}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 ${
                            runtimeHealth.failedRequests.length > 0
                              ? "bg-[#fce8e6] text-[#963c29]"
                              : "bg-[#eef7f3] text-[#245c4b]"
                          }`}
                        >
                          HTTP 4xx/5xx: {runtimeHealth.failedRequests.length}
                        </span>
                      </div>

                      {(runtimeHealth.consoleErrors.length > 0 ||
                        runtimeHealth.pageErrors.length > 0 ||
                        runtimeHealth.failedRequests.length > 0 ||
                        runtimeHealth.brokenImages.length > 0 ||
                        runtimeHealth.oversizedImages.length > 0) && (
                        <details className="rounded-[10px] border border-[#d4d8e4] bg-[#fffefa] p-3 text-[12px]">
                          <summary className="cursor-pointer font-mono-meta text-[#963c29]">
                            Inspect runtime &amp; asset warnings
                          </summary>
                          <ul className="mt-2 space-y-1 font-mono-meta text-[11px] text-[#4a5572]">
                            {runtimeHealth.brokenImages.map((img, i) => (
                              <li key={`bi-${i}`} className="text-[#963c29]">
                                Broken &lt;img&gt;: {img.src}
                              </li>
                            ))}
                            {runtimeHealth.failedRequests.map((req, i) => (
                              <li key={`fr-${i}`} className="text-[#963c29]">
                                HTTP {req.status} ({req.resourceType}): {req.url}
                              </li>
                            ))}
                            {runtimeHealth.consoleErrors.map((err, i) => (
                              <li key={`ce-${i}`} className="text-[#963c29]">
                                Console error: {err}
                              </li>
                            ))}
                            {runtimeHealth.pageErrors.map((err, i) => (
                              <li key={`pe-${i}`} className="text-[#963c29]">
                                Page error: {err}
                              </li>
                            ))}
                            {runtimeHealth.oversizedImages.map((oi, i) => (
                              <li key={`oi-${i}`}>
                                Large image ({oi.kb} KB): {oi.url}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}

                  {linkHealth && (
                    <div className="space-y-2 text-[13px] text-[#4a5572]">
                      <div className="flex flex-wrap gap-4 font-mono-meta text-[12px] text-[#141b33]">
                        <span>
                          Links checked: {linkHealth.totalChecked} (
                          {linkHealth.brokenLinks.length} broken)
                        </span>
                        <span>
                          Missing alt tags: {linkHealth.missingAltImages}/
                          {linkHealth.totalImages}
                        </span>
                        {report.diagnostics.mobileMetrics && (
                          <span>
                            Mobile tap targets &lt;44px:{" "}
                            {report.diagnostics.mobileMetrics.smallTapTargetCount}/
                            {report.diagnostics.mobileMetrics.totalTapTargets}
                          </span>
                        )}
                        {report.diagnostics.journeyPages && (
                          <span>
                            Views inspected:{" "}
                            {report.diagnostics.journeyPages.length}
                          </span>
                        )}
                      </div>
                      {linkHealth.brokenLinks.length > 0 && (
                        <ul className="space-y-2 text-[12px] text-[#963c29] font-mono-meta pt-1">
                          {linkHealth.brokenLinks.map((b) => (
                            <li
                              key={`${b.url}-${b.status}`}
                              className="rounded-[8px] border border-[#e6beb7] bg-[#fce8e6]/60 p-2.5 space-y-1"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold">HTTP {b.status}</span>
                                {b.anchorText && (
                                  <span className="text-[#141b33]">· Label: “{b.anchorText}”</span>
                                )}
                                {b.sourcePath && (
                                  <span className="rounded bg-[#fffefa] border border-[#cbd0de] px-1.5 py-0.5 text-[10px] text-[#394982]">
                                    Path on site: {b.sourcePath}
                                  </span>
                                )}
                              </div>
                              <a
                                href={b.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="block underline break-all"
                              >
                                {b.url}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                {/* Social Share Preview Card */}
                {seoOg && (
                  <div className="lg:col-span-6 rounded-[14px] border border-[#cbd0de] bg-[#faf9f4] p-6 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-eyebrow text-[#394982]">
                        SOCIAL SHARE PREVIEW (OG / TWITTER)
                      </span>
                      <span className="font-mono-meta text-[11px] text-[#4a5572]">
                        {seoOg.twitterCard || "no twitter:card"}
                      </span>
                    </div>

                    <div className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] overflow-hidden">
                      {seoOg.ogImage ? (
                        <img
                          src={seoOg.ogImage}
                          alt="OpenGraph preview"
                          className="w-full h-36 object-cover border-b border-[#d4d8e4]"
                        />
                      ) : (
                        <div className="h-24 bg-[#eef1f8] flex items-center justify-center font-mono-meta text-[12px] text-[#4a5572] border-b border-[#d4d8e4]">
                          No og:image meta tag detected
                        </div>
                      )}
                      <div className="p-4 space-y-1">
                        <div className="font-mono-meta text-[11px] uppercase text-[#4a5572]">
                          {report.siteHost}
                        </div>
                        <div className="font-medium text-[15px] text-[#141b33]">
                          {seoOg.ogTitle || seoOg.title || "Missing title"}
                        </div>
                        <p className="text-[13px] text-[#4a5572] line-clamp-2">
                          {seoOg.ogDescription ||
                            seoOg.description ||
                            "Missing meta description / og:description."}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Interactive Web AI Advisor */}
            <div className="no-print rounded-[16px] border border-[#cbd0de] bg-[#faf9f4] p-6 sm:p-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-eyebrow text-[#394982]">
                    INTERACTIVE WEB AI ADVISOR
                  </div>
                  <h3 className="font-editorial text-[24px] text-[#141b33]">
                    Ask SiteScope AI about {report.siteHost}
                  </h3>
                </div>
                <span className="font-mono-meta text-[11px] text-[#4a5572]">
                  Grounded in your Web Vitals, axe-core &amp; AI readability telemetry
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  "Rewrite my hero headline & CTA",
                  "How do I lift my Web AI & Initial HTML score?",
                  "Write the fix for the top accessibility issue",
                  "Generate Schema.org JSON-LD for this page",
                ].map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={aiBusy}
                    onClick={() => void handleAskWebAi(chip)}
                    className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3.5 py-1.5 text-[12px] text-[#141b33] hover:bg-[#eef1f8] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAskWebAi();
                }}
                className="flex flex-col sm:flex-row gap-2.5"
              >
                <label htmlFor="ask-web-ai-input" className="sr-only">
                  Ask a follow-up question about this audit
                </label>
                <input
                  id="ask-web-ai-input"
                  name="askWebAi"
                  type="text"
                  value={aiQuestion}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  placeholder={`Ask anything about ${report.siteTitle}'s UX, code fixes, or AI SEO...`}
                  className="flex-1 rounded-full border border-[#cbd0de] bg-[#fffefa] px-4 py-2.5 text-[14px] text-[#141b33]"
                />
                <button
                  type="submit"
                  disabled={aiBusy || !aiQuestion.trim()}
                  className="btn-interactive inline-flex items-center justify-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-6 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {aiBusy && <ButtonSpinner className="w-3.5 h-3.5" />}
                  <span>{aiBusy ? "Thinking..." : "Ask Web AI ↗"}</span>
                </button>
              </form>

              {aiBusy && (
                <div className="animate-fade-rise rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-2.5">
                  <div className="flex items-center gap-2 font-mono-meta text-[11px] text-[#394982]">
                    <ButtonSpinner className="w-3.5 h-3.5" />
                    <span>Analyzing your report telemetry…</span>
                  </div>
                  <div className="h-3 w-5/6 rounded-full bg-[#eef1f8] animate-pulse" />
                  <div className="h-3 w-2/3 rounded-full bg-[#eef1f8] animate-pulse" />
                </div>
              )}

              {aiAskError && (
                <div className="rounded-[10px] border border-[#e6beb7] bg-[#fce8e6] px-4 py-2.5 text-[13px] text-[#963c29]">
                  {aiAskError}
                </div>
              )}

              {aiAnswer && (
                <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eceef5] pb-2 font-mono-meta text-[11px] text-[#4a5572]">
                    <span>Q: {aiAnswer.question}</span>
                    <span>Engine: {aiAnswer.engine}</span>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-[14px] leading-[1.65] text-[#141b33]">
                    {aiAnswer.answer}
                  </pre>
                </div>
              )}
            </div>

            <div className="font-mono-meta text-[12px] text-[#4a5572] pt-2 border-t border-[#cbd0de] flex flex-wrap items-center justify-between gap-3">
              <span>{report.agents.coverageNote}</span>
              <span>
                Diagnostics: {report.diagnostics.axeDesktopViolations} desktop /{" "}
                {report.diagnostics.axeMobileViolations} mobile axe-core findings
                · Engine: {report.diagnostics.analysisEngine}
                {report.diagnostics.workerOrigin
                  ? ` · Worker: ${report.diagnostics.workerOrigin}`
                  : ""}
                {report.diagnostics.storageBackend
                  ? ` · DB: ${report.diagnostics.storageBackend}`
                  : ""}
              </span>
            </div>
          </div>
        </section>
        )}

        {/* 3.4 / ACCESSIBILITY SCORECARD, LCP ROOT-CAUSE ADVISOR, BENCHMARKING & SECURITY AUDIT */}
        {showDevSections && (a11yScorecard || lcpAnalysis || securityAudit || benchmarking) && (
          <section id="security" className="border-t border-[#d4d8e4] bg-[#f4f6fb]">
            <div className="wrap-editorial py-14 space-y-8">
              <div className="max-w-2xl space-y-2">
                <div className="font-eyebrow text-[#394982]">
                  TECHNICAL DEPTH · ACCESSIBILITY, PERFORMANCE &amp; SECURITY HYGIENE
                </div>
                <h2 className="editorial-h2 text-[32px] sm:text-[40px] text-[#141b33]">
                  Accessibility, LCP root cause &amp; security headers
                </h2>
              </div>

              {/* Journey / Custom Scenario Step Results */}
              {report.diagnostics.customScenarioResults && report.diagnostics.customScenarioResults.length > 0 && (
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                  <div className="font-eyebrow text-[#394982]">
                    VISITOR JOURNEY &amp; SCENARIO VERIFICATION ({report.diagnostics.customScenarioResults.length})
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {report.diagnostics.customScenarioResults.map((sc, sIdx) => (
                      <div
                        key={sIdx}
                        className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-editorial text-[20px] text-[#141b33]">
                            {sc.name}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[10.5px] uppercase ${
                              sc.passed
                                ? "bg-[#e3f2ec] text-[#245c4b]"
                                : "bg-[#fce8e6] text-[#963c29]"
                            }`}
                          >
                            {sc.passed ? "Passed ✓" : "Failed Step"}
                          </span>
                        </div>
                        <p className="text-[12.5px] text-[#4a5572]">
                          {sc.passed
                            ? `All ${sc.steps.length} step(s) passed cleanly.`
                            : `Failed at step ${(sc.steps.find((s) => !s.passed)?.index ?? 0) + 1} of ${sc.steps.length}.`}
                        </p>
                        <div className="space-y-1.5">
                          {sc.steps.map((st) => (
                            <div
                              key={st.index}
                              className={`flex items-center justify-between gap-2 rounded px-2.5 py-1.5 text-[11.5px] font-mono-meta border ${
                                st.passed
                                  ? "border-[#b9decb] bg-[#eef7f3]/70 text-[#245c4b]"
                                  : "border-[#e6beb7] bg-[#fce8e6] text-[#963c29]"
                              }`}
                            >
                              <span className="truncate">
                                {st.index + 1}. {st.action} ({st.target}) — {st.detail}
                              </span>
                              <span className="shrink-0">{st.durationMs}ms</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Benchmarking Strip */}
              {benchmarking && (
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 max-w-2xl">
                    <div className="font-eyebrow text-[#394982]">
                      CATEGORY QUALITY BENCHMARK · {benchmarking.source === "live_cohort" ? `LIVE COHORT (${benchmarking.sampleSize} AUDITS)` : "CURATED CATEGORY BASELINE"}
                    </div>
                    <p className="text-[14px] text-[#141b33] font-medium">
                      {benchmarking.headline}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 font-mono-meta text-[11px]">
                    <span className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-3 py-1 text-[#394982]">
                      Desktop: {benchmarking.desktopPercentile}th pct (med {benchmarking.categoryMedians.desktopScore}/10)
                    </span>
                    <span className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-3 py-1 text-[#394982]">
                      Mobile: {benchmarking.mobilePercentile}th pct (med {benchmarking.categoryMedians.mobileScore}/10)
                    </span>
                    <span className="rounded-full bg-[#eef1f8] border border-[#cbd0de] px-3 py-1 text-[#394982]">
                      AI: {benchmarking.aiPercentile}th pct (med {benchmarking.categoryMedians.aiScore}/9)
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Dedicated Accessibility Scorecard */}
                {a11yScorecard && (
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3 border-b border-[#e5e8f1] pb-3">
                      <div>
                        <div className="font-eyebrow text-[#394982]">ACCESSIBILITY SCORECARD</div>
                        <div className="font-editorial text-[26px] text-[#141b33]">
                          {a11yScorecard.score}/100 · Grade {a11yScorecard.grade}
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 font-mono-meta text-[11px] font-semibold ${
                          a11yScorecard.score >= 85
                            ? "bg-[#e3f2ec] text-[#245c4b]"
                            : a11yScorecard.score >= 65
                              ? "bg-[#fef4d6] text-[#8a5612]"
                              : "bg-[#fce8e6] text-[#963c29]"
                        }`}
                      >
                        {a11yScorecard.axeViolationsCount} rule(s) flagged
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[12px] font-mono-meta">
                      <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2.5">
                        <div className="text-[10px] text-[#4a5572]">MISSING ALT</div>
                        <div className="font-semibold text-[#141b33]">{a11yScorecard.missingAltImages}</div>
                      </div>
                      <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2.5">
                        <div className="text-[10px] text-[#4a5572]">UNLABELED UI</div>
                        <div className="font-semibold text-[#141b33]">{a11yScorecard.unlabeledButtonsCount}</div>
                      </div>
                      <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2.5">
                        <div className="text-[10px] text-[#4a5572]">SMALL TAPS</div>
                        <div className="font-semibold text-[#141b33]">{a11yScorecard.smallTapTargetCount}</div>
                      </div>
                      <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2.5">
                        <div className="text-[10px] text-[#4a5572]">TAB STOPS</div>
                        <div className="font-semibold text-[#141b33]">{a11yScorecard.keyboardTabStops}</div>
                      </div>
                    </div>

                    {a11yScorecard.topIssues.length > 0 && (
                      <ul className="space-y-1.5 text-[12.5px] text-[#4a5572]">
                        {a11yScorecard.topIssues.map((iss) => (
                          <li key={iss.id} className="rounded-[8px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-2">
                            <span className="font-mono-meta text-[11px] font-semibold text-[#141b33]">
                              [{iss.impact.toUpperCase()}] {iss.id}
                            </span>{" "}
                            · {iss.description} ({iss.nodes} node{iss.nodes === 1 ? "" : "s"})
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-[11.5px] text-[#4a5572]">{a11yScorecard.coverageNote}</p>
                  </div>
                )}

                {/* LCP Root-Cause Performance Advisor */}
                {lcpAnalysis && (
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                    <div className="flex items-center justify-between gap-3 border-b border-[#e5e8f1] pb-3">
                      <div>
                        <div className="font-eyebrow text-[#394982]">LCP PERFORMANCE ADVISOR</div>
                        <div className="font-editorial text-[26px] text-[#141b33]">
                          {(lcpAnalysis.lcpMs / 1000).toFixed(2)}s Largest Contentful Paint
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 font-mono-meta text-[11px] uppercase font-semibold ${
                          lcpAnalysis.verdict === "good"
                            ? "bg-[#e3f2ec] text-[#245c4b]"
                            : lcpAnalysis.verdict === "needs_improvement"
                              ? "bg-[#fef4d6] text-[#8a5612]"
                              : "bg-[#fce8e6] text-[#963c29]"
                        }`}
                      >
                        {lcpAnalysis.verdict.replace("_", " ")}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11.5px] font-mono-meta">
                      <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2.5">
                        <div className="text-[10px] text-[#4a5572]">LCP ELEMENT</div>
                        <div className="font-semibold text-[#141b33]">{lcpAnalysis.elementTag || "Viewport block"}</div>
                      </div>
                      <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2.5">
                        <div className="text-[10px] text-[#4a5572]">RENDERED / NATURAL</div>
                        <div className="font-semibold text-[#141b33]">
                          {lcpAnalysis.renderedSize
                            ? `${lcpAnalysis.renderedSize.width}×${lcpAnalysis.renderedSize.height}`
                            : "—"}
                          {lcpAnalysis.naturalSize
                            ? ` / ${lcpAnalysis.naturalSize.width}×${lcpAnalysis.naturalSize.height}`
                            : ""}
                        </div>
                      </div>
                      <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2.5">
                        <div className="text-[10px] text-[#4a5572]">BLOCKING HEAD TAGS</div>
                        <div className="font-semibold text-[#141b33]">{lcpAnalysis.renderBlockingCount}</div>
                      </div>
                    </div>

                    {lcpAnalysis.reasons.length > 0 && (
                      <div className="space-y-1 text-[12.5px]">
                        <div className="font-mono-meta text-[10px] uppercase text-[#963c29] font-semibold">
                          Root causes observed
                        </div>
                        <ul className="list-disc pl-4 text-[#4a5572] space-y-1">
                          {lcpAnalysis.reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="space-y-1 text-[12.5px]">
                      <div className="font-mono-meta text-[10px] uppercase text-[#245c4b] font-semibold">
                        Recommended optimizations
                      </div>
                      <ul className="list-disc pl-4 text-[#141b33] space-y-1">
                        {lcpAnalysis.recommendations.map((rec, i) => (
                          <li key={i}>{rec}</li>
                        ))}
                      </ul>
                    </div>

                    {lcpAnalysis.suggestedSnippet && (
                      <pre className="rounded-[8px] bg-[#141b33] text-[#dce3f5] p-3 font-mono-meta text-[10.5px] whitespace-pre-wrap break-all">
                        {lcpAnalysis.suggestedSnippet}
                      </pre>
                    )}
                  </div>
                )}
              </div>

              {/* Security & Privacy Header Audit */}
              {securityAudit && (
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e8f1] pb-3">
                    <div>
                      <div className="font-eyebrow text-[#394982]">
                        WEBSITE SECURITY &amp; PRIVACY HYGIENE AUDIT
                      </div>
                      <div className="font-editorial text-[26px] text-[#141b33]">
                        Score {securityAudit.score}/100 · Grade {securityAudit.grade}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 font-mono-meta text-[11px]">
                      <span className="rounded-full bg-[#eef1f8] px-3 py-1 text-[#394982]">
                        {securityAudit.thirdPartyHosts.length} third-party hosts
                      </span>
                      <span className="rounded-full bg-[#eef1f8] px-3 py-1 text-[#394982]">
                        {securityAudit.mixedContentCount} mixed-content URL(s)
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {securityAudit.checks.map((chk) => (
                      <div
                        key={chk.key}
                        className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[13px] text-[#141b33]">{chk.label}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono-meta text-[10px] uppercase font-semibold ${
                              chk.status === "pass"
                                ? "bg-[#e3f2ec] text-[#245c4b]"
                                : chk.status === "warn"
                                  ? "bg-[#fef4d6] text-[#8a5612]"
                                  : "bg-[#fce8e6] text-[#963c29]"
                            }`}
                          >
                            {chk.status}
                          </span>
                        </div>
                        <p className="text-[12px] text-[#4a5572]">{chk.whyItMatters}</p>
                        {chk.recommendedFix && chk.status !== "pass" && (
                          <div className="font-mono-meta text-[11px] text-[#394982]">
                            Suggested: {chk.recommendedFix}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {securityAudit.cookieIssues.length > 0 && (
                    <div className="rounded-[10px] border border-[#ebd28a] bg-[#fdf9ea] p-3 text-[12px] text-[#78530b] space-y-1">
                      <div className="font-mono-meta text-[10.5px] uppercase font-semibold">
                        Response Set-Cookie Flags Review
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {securityAudit.cookieIssues.map((ci, i) => (
                          <li key={i}>{ci}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <details className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] p-3.5">
                    <summary className="cursor-pointer font-mono-meta text-[11.5px] font-semibold text-[#394982]">
                      View tailored security headers snippet (next.config.ts) ▾
                    </summary>
                    <pre className="mt-3 rounded-[8px] bg-[#141b33] text-[#dce3f5] p-3 font-mono-meta text-[11px] whitespace-pre-wrap overflow-x-auto">
                      {securityAudit.suggestedNextConfig}
                    </pre>
                  </details>

                  <p className="text-[11.5px] text-[#4a5572]">{securityAudit.disclaimer}</p>
                </div>
              )}

              {/* Audit Coverage Map & Reproducible Environment Manifest */}
              {(auditCoverage || envManifest || changeDelta) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {auditCoverage && (
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-eyebrow text-[#394982]">
                          AUDIT COVERAGE MAP
                        </div>
                        <span className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-0.5 font-mono-meta text-[12px] font-semibold">
                          {auditCoverage.coveragePct}% Verified
                        </span>
                      </div>
                      <p className="text-[13px] text-[#4a5572]">{auditCoverage.summary}</p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono-meta">
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">PAGES TESTED</div>
                          <div className="font-semibold text-[#141b33]">
                            {auditCoverage.pagesTested}/{auditCoverage.pagesDiscovered}
                          </div>
                        </div>
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">CONTROLS</div>
                          <div className="font-semibold text-[#141b33]">
                            {auditCoverage.controlsTested}/{auditCoverage.controlsDiscovered}
                          </div>
                        </div>
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">SKIPPED PAGES</div>
                          <div className="font-semibold text-[#8a5612]">
                            {auditCoverage.pagesSkipped}
                          </div>
                        </div>
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">SKIPPED CTRL</div>
                          <div className="font-semibold text-[#8a5612]">
                            {auditCoverage.controlsSkipped}
                          </div>
                        </div>
                      </div>
                      {auditCoverage.skippedItems.length > 0 && (
                        <div className="space-y-1 text-[12px]">
                          <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                            Why some items were skipped
                          </div>
                          {auditCoverage.skippedItems.map((sk, idx) => (
                            <div key={idx} className="text-[#4a5572]">
                              • <strong className="text-[#141b33]">{sk.target}</strong> ({sk.reason}): {sk.detail}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {envManifest && (
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-eyebrow text-[#394982]">
                          REPRODUCIBLE ENVIRONMENT MANIFEST
                        </div>
                        <span className="font-mono-meta text-[11px] text-[#4a5572]">
                          {envManifest.engineVersion}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] font-mono-meta">
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">BROWSER</div>
                          <div className="font-semibold text-[#141b33] truncate">
                            {envManifest.browserName} {envManifest.browserVersion}
                          </div>
                        </div>
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">VIEWPORTS</div>
                          <div className="font-semibold text-[#141b33]">
                            {envManifest.desktopViewport} / {envManifest.mobileViewport}
                          </div>
                        </div>
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">NETWORK &amp; MODE</div>
                          <div className="font-semibold text-[#141b33] truncate">
                            {envManifest.auditMode} · {envManifest.networkProfile}
                          </div>
                        </div>
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2">
                          <div className="text-[#4a5572]">LOCALE / OS</div>
                          <div className="font-semibold text-[#141b33] truncate">
                            {envManifest.locale} · {envManifest.osPlatform}
                          </div>
                        </div>
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] p-2 col-span-2">
                          <div className="text-[#4a5572]">SIMULATIONS</div>
                          <div className="font-semibold text-[#141b33] truncate">
                            {envManifest.simulatedConditions.length > 0
                              ? envManifest.simulatedConditions.join(", ")
                              : "Standard (100% zoom, Light, Standard 4G+)"}
                          </div>
                        </div>
                      </div>
                      {changeDelta && (
                        <div className="rounded-[8px] border border-[#dce1ee] bg-[#eef1f8] px-3 py-2 text-[12px] text-[#141b33]">
                          <strong>Change Detector:</strong> {changeDelta.summary}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Technical SEO, Localization/RTL, Cookie Privacy & Real User RUM */}
              {(technicalSeoAudit || localizationAudit || cookiePrivacyAudit || rumSummary) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {technicalSeoAudit && (
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-eyebrow text-[#394982]">
                          TECHNICAL SEO &amp; DISCOVERABILITY
                        </div>
                        <span className="rounded-full bg-[#eef1f8] px-3 py-0.5 font-mono-meta text-[11px] font-semibold text-[#394982]">
                          {technicalSeoAudit.score}/100 · Grade {technicalSeoAudit.grade}
                        </span>
                      </div>
                      <div className="space-y-1.5 text-[12px]">
                        {technicalSeoAudit.checks.map((chk, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-1.5"
                          >
                            <span className="font-medium text-[#141b33]">{chk.label}</span>
                            <span
                              className={`font-mono-meta text-[10.5px] uppercase ${
                                chk.status === "pass"
                                  ? "text-[#245c4b]"
                                  : chk.status === "warn"
                                    ? "text-[#8a5612]"
                                    : "text-[#963c29]"
                              }`}
                            >
                              {chk.status} · {chk.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(localizationAudit || cookiePrivacyAudit || rumSummary) && (
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                      {localizationAudit && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-eyebrow text-[#394982]">
                              LOCALIZATION &amp; RTL AUDITOR
                            </span>
                            <span className="font-mono-meta text-[11px] uppercase text-[#141b33]">
                              {localizationAudit.verdict} · lang={localizationAudit.htmlLang || "missing"} ·{" "}
                              {localizationAudit.detectedScriptDirection.toUpperCase()}
                            </span>
                          </div>
                          <p className="text-[12.5px] text-[#4a5572]">{localizationAudit.summary}</p>
                        </div>
                      )}

                      {cookiePrivacyAudit && (
                        <div className="space-y-1.5 pt-3 border-t border-[#eceef5]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-eyebrow text-[#394982]">
                              COOKIE CONSENT &amp; PRIVACY UX
                            </span>
                            <span
                              className={`font-mono-meta text-[10.5px] uppercase font-semibold ${
                                cookiePrivacyAudit.verdict === "good"
                                  ? "text-[#245c4b]"
                                  : "text-[#8a5612]"
                              }`}
                            >
                              {cookiePrivacyAudit.verdict === "good" ? "PASS" : "REVIEW NEEDED"}
                            </span>
                          </div>
                          <p className="text-[12.5px] text-[#4a5572]">{cookiePrivacyAudit.summary}</p>
                          <p className="text-[11px] text-[#6d7894]">{cookiePrivacyAudit.disclaimer}</p>
                        </div>
                      )}

                      {rumSummary && (
                        <div className="space-y-1.5 pt-3 border-t border-[#eceef5]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-eyebrow text-[#394982]">
                              LAB CHROMIUM VS REAL VISITORS (RUM)
                            </span>
                            <span className="font-mono-meta text-[11px] text-[#245c4b]">
                              {rumSummary.sampleCount} real visit(s)
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono-meta">
                            <div className="rounded bg-[#faf9f4] border border-[#dce1ee] p-2">
                              <div>LCP (Lab vs p75)</div>
                              <div className="font-semibold text-[#141b33]">
                                {vitals?.lcpMs ?? "—"}ms / {rumSummary.p75LcpMs ?? "—"}ms
                              </div>
                            </div>
                            <div className="rounded bg-[#faf9f4] border border-[#dce1ee] p-2">
                              <div>CLS (Lab vs p75)</div>
                              <div className="font-semibold text-[#141b33]">
                                {vitals?.cls ?? "—"} / {rumSummary.p75Cls ?? "—"}
                              </div>
                            </div>
                            <div className="rounded bg-[#faf9f4] border border-[#dce1ee] p-2">
                              <div>Real p75 INP</div>
                              <div className="font-semibold text-[#141b33]">
                                {rumSummary.p75InpMs ?? "—"}ms
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* 3.5 / A-TO-Z INTERACTIVE COVERAGE EXPLORER */}
        {showDevSections && (
        <section
          id="atoz"
          className="border-t border-[#d4d8e4] bg-[#faf9f4]"
        >
          <div className="wrap-editorial py-16 space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2.5">
                <div className="font-eyebrow text-[#394982]">
                  04 / A–Z INTERACTIVE EXPLORER · APPS, TABS &amp; BUTTONS
                </div>
                <h2 className="editorial-h2 text-[32px] sm:text-[40px] text-[#141b33]">
                  Every app, tab &amp; button tested
                </h2>
                <p className="text-[16px] leading-[1.6] text-[#4a5572]">
                  {aToZAudit
                    ? `Discovered ${aToZAudit.discoveredCount} interactive controls and clicked through ${aToZAudit.testedCount} across dock apps (${aToZAudit.appsTested}), sidebar/category tabs (${aToZAudit.tabsTested}), buttons (${aToZAudit.buttonsTested}), and routes (${aToZAudit.routesTested}).`
                    : "Run an A–Z Full Audit to click through every app, folder, tab, and button on this site."}
                </p>
              </div>

              <Link
                href={`/submit?rereviewUrl=${encodeURIComponent(report.targetUrl)}&previousSlug=${encodeURIComponent(report.slug)}&auditDepth=full`}
                className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] shrink-0"
              >
                <span>Run Full A–Z Re-audit</span>
                <span aria-hidden="true">↗</span>
              </Link>
            </div>

            {aToZAudit && aToZAudit.items.length > 0 ? (
              <div className="space-y-6">
                {/* Advanced KPI Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {[
                    {
                      label: "Controls tested",
                      value: `${aToZAudit.testedCount}/${aToZAudit.discoveredCount}`,
                    },
                    {
                      label: "Pass rate",
                      value: `${aToZAudit.testedCount > 0 ? Math.round((aToZAudit.workingCount / aToZAudit.testedCount) * 100) : 100}%`,
                    },
                    {
                      label: "Screens captured",
                      value: String(
                        aToZAudit.items.filter((i) => Boolean(i.image)).length ||
                          aToZAudit.screenshotsCount ||
                          0
                      ),
                    },
                    {
                      label: "Avg response",
                      value: `${aToZAudit.avgLatencyMs ?? 0}ms`,
                    },
                    {
                      label: "Nested sub-views",
                      value: String(aToZAudit.nestedSubScreensTested ?? 0),
                    },
                    {
                      label: "Small <44px / dead",
                      value: `${aToZAudit.smallTouchTargetsCount ?? 0} · ${aToZAudit.noOpCount + aToZAudit.errorCount}`,
                    },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-3"
                    >
                      <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                        {stat.label}
                      </div>
                      <div className="font-editorial text-[22px] text-[#141b33]">
                        {stat.value}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Interactive Step-by-Step A-Z Audit Replay Player */}
                {(() => {
                  const replayItems = aToZAudit.items;
                  const safeIdx = Math.min(Math.max(0, replayIndex), Math.max(0, replayItems.length - 1));
                  const stepItem = replayItems[safeIdx];
                  const nextIssueIdx = replayItems.findIndex(
                    (it, idx) => idx > safeIdx && (!it.responsive || it.outcome === "error" || it.outcome === "no_op")
                  );
                  const firstIssueIdx = replayItems.findIndex(
                    (it) => !it.responsive || it.outcome === "error" || it.outcome === "no_op"
                  );
                  const targetIssueIdx = nextIssueIdx >= 0 ? nextIssueIdx : firstIssueIdx;
                  return (
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4 sm:p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#394982]">
                            SITESCOPE AUDIT REPLAY · CHRONOLOGICAL INTERACTION TIMELINE
                          </div>
                          <div className="text-[14px] font-medium text-[#141b33]">
                            Replay each clicked control, state delta, selector &amp; screenshot step-by-step
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setReplayOpen((v) => !v);
                            setReplayPlaying(false);
                          }}
                          className="btn-interactive rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 font-mono-meta text-[11px] hover:bg-[#1f2a4d] cursor-pointer"
                        >
                          {replayOpen ? "Hide Audit Replay" : `▶ Launch Audit Replay (${replayItems.length} steps)`}
                        </button>
                      </div>

                      {replayOpen && stepItem && (
                        <div className="space-y-4 border-t border-[#e5e8f1] pt-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setReplayPlaying(false);
                                  setReplayIndex((prev) => (prev - 1 + replayItems.length) % replayItems.length);
                                }}
                                className="rounded-full border border-[#cbd0de] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
                              >
                                ← Prev
                              </button>
                              <button
                                type="button"
                                onClick={() => setReplayPlaying((p) => !p)}
                                className="rounded-full bg-[#394982] text-[#faf9f4] px-3.5 py-1 font-mono-meta text-[11px] hover:bg-[#2b3867] cursor-pointer"
                              >
                                {replayPlaying ? "❚❚ Pause" : "▶ Play"}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplayPlaying(false);
                                  setReplayIndex((prev) => (prev + 1) % replayItems.length);
                                }}
                                className="rounded-full border border-[#cbd0de] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
                              >
                                Next →
                              </button>
                              {targetIssueIdx >= 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplayPlaying(false);
                                    setReplayIndex(targetIssueIdx);
                                  }}
                                  className="rounded-full border border-[#e6beb7] bg-[#fce8e6] px-3 py-1 font-mono-meta text-[11px] text-[#963c29] hover:bg-[#f9d6d2] cursor-pointer"
                                >
                                  Jump to failure #{targetIssueIdx + 1}
                                </button>
                              )}
                            </div>
                            <span className="font-mono-meta text-[11px] text-[#4a5572]">
                              Step {safeIdx + 1} of {replayItems.length}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr] gap-4 items-start">
                            <div className="rounded-[12px] border border-[#d4d8e4] bg-[#faf9f4] p-4 space-y-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded bg-[#eef1f8] px-2 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                                  {stepItem.kind}
                                </span>
                                <span
                                  className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[10px] uppercase ${
                                    stepItem.responsive && stepItem.outcome !== "error"
                                      ? "bg-[#e3f2ec] text-[#245c4b]"
                                      : "bg-[#fce8e6] text-[#963c29]"
                                  }`}
                                >
                                  {stepItem.outcome.replace(/_/g, " ")}
                                </span>
                                {typeof stepItem.latencyMs === "number" && (
                                  <span className="font-mono-meta text-[10px] text-[#4a5572]">
                                    {stepItem.latencyMs}ms
                                  </span>
                                )}
                                {stepItem.hitboxPx && (
                                  <span className="font-mono-meta text-[10px] text-[#4a5572]">
                                    {stepItem.hitboxPx.width}×{stepItem.hitboxPx.height}px
                                  </span>
                                )}
                              </div>
                              <div className="text-[16px] font-semibold text-[#141b33]">
                                {stepItem.label}
                              </div>
                              {stepItem.parentApp && (
                                <div className="font-mono-meta text-[11px] text-[#394982]">
                                  Inside: {stepItem.parentApp}
                                </div>
                              )}
                              <p className="text-[13px] text-[#4a5572]">{stepItem.detail}</p>
                              {stepItem.whatChanged && (
                                <p className="text-[12px] text-[#245c4b] bg-[#eef7f3] border border-[#cce4d8] rounded-[8px] px-3 py-2">
                                  <strong>State diff:</strong> {stepItem.whatChanged}
                                </p>
                              )}
                              {stepItem.selector && (
                                <code className="block font-mono-meta text-[10.5px] text-[#394982] bg-[#eef1f8] px-2.5 py-1.5 rounded break-all">
                                  Selector: {stepItem.selector}
                                </code>
                              )}
                            </div>

                            <div className="rounded-[12px] border border-[#d4d8e4] bg-[#141b33] overflow-hidden">
                              {stepItem.image ? (
                                <button
                                  type="button"
                                  onClick={() => setLightboxItem(stepItem)}
                                  className="block w-full text-left cursor-pointer group relative"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={stepItem.image}
                                    alt={`Replay step ${safeIdx + 1}: ${stepItem.label}`}
                                    className="w-full h-48 object-cover object-top"
                                  />
                                  <span className="absolute bottom-2 right-2 rounded-full bg-[#141b33]/90 text-[#f5d565] px-2.5 py-1 font-mono-meta text-[10px]">
                                    Enlarge / Before-After ↗
                                  </span>
                                </button>
                              ) : (
                                <div className="h-48 flex items-center justify-center px-4 text-center font-mono-meta text-[11px] text-[#cad2e6]">
                                  No visual screenshot captured for this control ({stepItem.outcome})
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { key: "all", label: `All (${aToZAudit.items.length})` },
                        {
                          key: "with_shots",
                          label: `With Screenshots (${aToZAudit.items.filter((i) => Boolean(i.image)).length})`,
                        },
                        {
                          key: "nested",
                          label: `Inside Views (${aToZAudit.items.filter((i) => Boolean(i.parentApp)).length})`,
                        },
                        { key: "app", label: `Apps & Folders (${aToZAudit.appsTested})` },
                        { key: "tab", label: `Tabs (${aToZAudit.tabsTested})` },
                        { key: "button", label: `Buttons (${aToZAudit.buttonsTested})` },
                        { key: "route", label: `Routes & Links (${aToZAudit.routesTested})` },
                        {
                          key: "issues",
                          label: `Needs Fix (${aToZAudit.items.filter((i) => !i.responsive || Boolean(i.missingA11yLabel)).length})`,
                        },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setAToZFilter(f.key)}
                        className={`rounded-full px-3.5 py-1 font-mono-meta text-[11px] border cursor-pointer transition-colors ${
                          aToZFilter === f.key
                            ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                            : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {aToZAudit.items.length > 6 && (
                      <input
                        type="search"
                        value={aToZQuery}
                        onChange={(e) => setAToZQuery(e.target.value)}
                        placeholder="Search controls, apps, routes..."
                        aria-label="Filter A to Z audited controls"
                        className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1 font-mono-meta text-[11px] text-[#141b33] placeholder:text-[#7c87a2] focus:outline-none focus:border-[#394982] w-48"
                      />
                    )}
                    <div className="font-mono-meta text-[12px] text-[#245c4b]">
                      {aToZAudit.workingCount} responsive · {aToZAudit.noOpCount} no-op ·{" "}
                      {aToZAudit.missingHoverFeedbackCount ?? 0} no-hover ·{" "}
                      {aToZAudit.errorCount} error(s)
                    </div>
                  </div>
                </div>

                {/* Point-to-Point Conversion Funnel, Forms & Sub-Page Sweep */}
                {(aToZAudit.funnelAudit ||
                  (aToZAudit.formChecks && aToZAudit.formChecks.length > 0) ||
                  (aToZAudit.subPagesAudited && aToZAudit.subPagesAudited.length > 0)) && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-[12px]">
                    {aToZAudit.funnelAudit && (
                      <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2 font-mono-meta text-[10px] uppercase text-[#394982]">
                          <span>User Conversion Funnel</span>
                          <span
                            className={`rounded-full px-2 py-0.5 ${
                              aToZAudit.funnelAudit.verdict === "smooth"
                                ? "bg-[#e3f2ec] text-[#245c4b]"
                                : "bg-[#fef4d6] text-[#8a5612]"
                            }`}
                          >
                            {aToZAudit.funnelAudit.maxClicksToGoal} clicks
                          </span>
                        </div>
                        <p className="font-medium text-[#141b33]">
                          {aToZAudit.funnelAudit.goal}
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {aToZAudit.funnelAudit.trail.map((step, sIdx) => (
                            <span
                              key={sIdx}
                              className="rounded bg-[#eef1f8] px-2 py-0.5 font-mono-meta text-[10px] text-[#141b33]"
                            >
                              {step}
                            </span>
                          ))}
                        </div>
                        <p className="text-[#4a5572]">{aToZAudit.funnelAudit.summary}</p>
                      </div>
                    )}

                    {aToZAudit.formChecks && aToZAudit.formChecks.length > 0 && (
                      <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-2">
                        <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                          Forms &amp; Inputs Stress Test ({aToZAudit.formChecks.length})
                        </div>
                        <div className="space-y-1.5">
                          {aToZAudit.formChecks.map((fc, fIdx) => (
                            <div
                              key={fIdx}
                              className="rounded-[8px] border border-[#e5e8f1] bg-[#faf9f4] px-2.5 py-2 flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-[#141b33] truncate">
                                  {fc.label} ({fc.fieldCount} fields)
                                </div>
                                <div className="text-[11px] text-[#4a5572]">
                                  {fc.validationMessage}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 font-mono-meta text-[9px] uppercase ${
                                  fc.verdict === "good"
                                    ? "bg-[#e3f2ec] text-[#245c4b]"
                                    : "bg-[#fef4d6] text-[#8a5612]"
                                }`}
                              >
                                {fc.verdict === "good" ? "PASS" : "FIX"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {aToZAudit.subPagesAudited && aToZAudit.subPagesAudited.length > 0 && (
                      <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-2">
                        <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                          Sub-Pages &amp; #Anchor Sweep ({Math.min(5, aToZAudit.subPagesAudited.length)})
                        </div>
                        <div className="space-y-1.5">
                          {aToZAudit.subPagesAudited.slice(0, 5).map((sp, spIdx) => (
                            <div
                              key={spIdx}
                              className="rounded-[8px] border border-[#e5e8f1] bg-[#faf9f4] px-2.5 py-1.5 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="font-mono-meta text-[11px] text-[#141b33] truncate">
                                  {sp.path}
                                </div>
                                <div className="text-[11px] text-[#4a5572] truncate">
                                  {sp.emptyStateIssue || `${sp.buttonsCount} controls · H1: ${sp.h1}`}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 font-mono-meta text-[9px] ${
                                  sp.status >= 200 && sp.status < 400 && sp.brokenAnchors === 0
                                    ? "bg-[#e3f2ec] text-[#245c4b]"
                                    : "bg-[#fce8e6] text-[#963c29]"
                                }`}
                              >
                                {sp.status || "ERR"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Custom User Test Scenarios Execution Trace */}
                {report.diagnostics.customScenarioResults &&
                  report.diagnostics.customScenarioResults.length > 0 && (
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-eyebrow text-[#394982]">
                            CUSTOM TEST SCENARIOS · END-TO-END ASSERTIONS
                          </div>
                          <div className="text-[14px] text-[#4a5572]">
                            User-defined interaction steps executed in Playwright Chromium
                          </div>
                        </div>
                        <span className="font-mono-meta text-[11px] text-[#394982]">
                          {report.diagnostics.customScenarioResults.filter((s) => s.passed).length}/
                          {report.diagnostics.customScenarioResults.length} passed
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {report.diagnostics.customScenarioResults.map((sc, sIdx) => (
                          <div
                            key={sIdx}
                            className="rounded-[12px] border border-[#d4d8e4] bg-[#faf9f4] p-4 space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[14px] font-semibold text-[#141b33]">
                                {sc.name}
                              </span>
                              <span
                                className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[10px] font-semibold ${
                                  sc.passed
                                    ? "bg-[#e3f2ec] text-[#245c4b]"
                                    : "bg-[#fce8e6] text-[#963c29]"
                                }`}
                              >
                                {sc.passed ? "PASSED ✓" : "FAILED ✕"}
                              </span>
                            </div>

                            <div className="space-y-1.5 text-[12px]">
                              {sc.steps.map((st) => (
                                <div
                                  key={st.index}
                                  className="rounded-[8px] border border-[#e5e8f1] bg-[#fffefa] px-3 py-2 flex items-start justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <span className="font-mono-meta text-[10px] uppercase text-[#394982]">
                                      {st.index}. {st.action} · {st.target}
                                    </span>
                                    <p className="text-[#4a5572] break-words">{st.detail}</p>
                                  </div>
                                  <span
                                    className={`shrink-0 font-mono-meta text-[10px] ${
                                      st.passed ? "text-[#245c4b]" : "text-[#963c29]"
                                    }`}
                                  >
                                    {st.passed ? "PASS" : "FAIL"} · {st.durationMs}ms
                                  </span>
                                </div>
                              ))}
                            </div>

                            {sc.screenshot && (
                              <div className="rounded-[8px] border border-[#d4d8e4] overflow-hidden bg-[#141b33]">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={sc.screenshot}
                                  alt={`Custom scenario: ${sc.name}`}
                                  className="w-full h-36 object-cover object-top"
                                />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                {/* Website Structure & Discovered Route Map */}
                {((aToZAudit.subPagesAudited && aToZAudit.subPagesAudited.length > 0) ||
                  (report.diagnostics.journeyPages && report.diagnostics.journeyPages.length > 0)) && (() => {
                  const subPages = aToZAudit.subPagesAudited || [];
                  const discoveredRoutes = Array.from(
                    new Set([
                      "/",
                      ...(report.diagnostics.journeyPages || []).map((u) => {
                        try {
                          return new URL(u).pathname || "/";
                        } catch {
                          return u;
                        }
                      }),
                      ...subPages.map((s) => s.path || "/"),
                    ])
                  ).slice(0, 12);
                  const deadOrBrokenCount = subPages.filter(
                    (s) => s.status >= 400 || s.buttonsCount === 0 || s.brokenAnchors > 0
                  ).length;

                  return (
                    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-eyebrow text-[#394982]">
                            WEBSITE STRUCTURE EXPLORER · ROUTE &amp; DEAD-END MAP
                          </div>
                          <div className="text-[14px] text-[#4a5572]">
                            Discovered {discoveredRoutes.length} internal route(s) from root navigation &amp; A–Z crawl
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-3 py-1 font-mono-meta text-[11px] font-semibold ${
                            deadOrBrokenCount > 0
                              ? "bg-[#fef4d6] text-[#8a5612]"
                              : "bg-[#e3f2ec] text-[#245c4b]"
                          }`}
                        >
                          {deadOrBrokenCount > 0
                            ? `${deadOrBrokenCount} weak/orphan route(s)`
                            : "All discovered routes connected ✓"}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[12px]">
                        {discoveredRoutes.map((routePath) => {
                          const detail = subPages.find((s) => (s.path || "/") === routePath);
                          const isWeak = Boolean(
                            detail && (detail.status >= 400 || detail.buttonsCount === 0 || detail.brokenAnchors > 0)
                          );
                          return (
                            <div
                              key={routePath}
                              className={`rounded-[10px] border px-3 py-2.5 space-y-1 ${
                                isWeak
                                  ? "border-[#f0d890] bg-[#fdf9ea]"
                                  : "border-[#e5e8f1] bg-[#faf9f4]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono-meta text-[11.5px] font-semibold text-[#141b33] truncate">
                                  {routePath === "/" ? "/ (Root Entry)" : routePath}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 font-mono-meta text-[9.5px] ${
                                    isWeak
                                      ? "bg-[#fce8e6] text-[#963c29]"
                                      : "bg-[#e3f2ec] text-[#245c4b]"
                                  }`}
                                >
                                  {detail ? `HTTP ${detail.status || 200}` : "LINKED"}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#4a5572] truncate">
                                {detail
                                  ? detail.emptyStateIssue ||
                                    `${detail.buttonsCount} controls · H1: ${detail.h1 || "detected"}`
                                  : "Reachable via main navigation"}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
                  {aToZAudit.items
                    .filter((item) => {
                      const q = aToZQuery.trim().toLowerCase();
                      if (q) {
                        const hay = `${item.label} ${item.parentApp || ""} ${item.detail} ${item.selector || ""}`.toLowerCase();
                        if (!hay.includes(q)) return false;
                      }
                      if (aToZFilter === "all") return true;
                      if (aToZFilter === "with_shots") return Boolean(item.image);
                      if (aToZFilter === "nested") return Boolean(item.parentApp);
                      if (aToZFilter === "route") return item.kind === "route" || item.kind === "external";
                      if (aToZFilter === "issues") return !item.responsive || Boolean(item.missingA11yLabel);
                      return item.kind === aToZFilter;
                    })
                    .slice()
                    .sort((a, b) => {
                      const aScore = (a.image ? 2 : 0) + (!a.responsive ? 1 : 0);
                      const bScore = (b.image ? 2 : 0) + (!b.responsive ? 1 : 0);
                      return bScore - aScore;
                    })
                    .map((item, idx) => {
                      const badgeStyle =
                        item.outcome === "error"
                          ? "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]"
                          : item.outcome === "no_op"
                            ? "bg-[#fef4d6] text-[#8a5612] border-[#f0d890]"
                            : "bg-[#eef7f3] text-[#245c4b] border-[#b9decb]";
                      const badgeLabel =
                        item.outcome === "opened_view"
                          ? "OPENED VIEW"
                          : item.outcome === "switched_state"
                            ? "SWITCHED TAB"
                            : item.outcome === "navigated"
                              ? item.kind !== "route"
                                ? "MODE / VIEW"
                                : "NAVIGATED"
                              : item.outcome === "external_tab"
                                ? "EXTERNAL OK"
                                : item.outcome === "error"
                                  ? "ERROR"
                                  : "NO-OP";
                      return (
                        <div
                          key={`${item.kind}-${item.label}-${idx}`}
                          className="card-lift rounded-[14px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden flex flex-col justify-between"
                        >
                          {item.image ? (
                            <button
                              type="button"
                              onClick={() => setLightboxItem(item)}
                              className="group relative aspect-[16/10] w-full overflow-hidden bg-[#eef1f8] border-b border-[#e5e8f1] cursor-pointer text-left"
                              title={`Click to enlarge ${item.label} capture`}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={item.image}
                                alt={`Screenshot captured after clicking ${item.label}`}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
                              />
                              {item.boundsPct &&
                                (item.outcome === "no_op" || item.outcome === "error") &&
                                item.boundsPct.width > 0 &&
                                item.boundsPct.height > 0 &&
                                item.boundsPct.y >= 0 &&
                                item.boundsPct.y <= 92 && (
                                <span
                                  aria-hidden="true"
                                  style={{
                                    left: `${Math.max(1, Math.min(92, item.boundsPct.x))}%`,
                                    top: `${Math.max(1, Math.min(88, item.boundsPct.y))}%`,
                                    width: `${Math.max(5, Math.min(35, item.boundsPct.width))}%`,
                                    height: `${Math.max(6, Math.min(28, item.boundsPct.height))}%`,
                                  }}
                                  className="pointer-events-none absolute border-2 border-[#e36d43] bg-[#f5d565]/20 rounded shadow-sm"
                                >
                                  <span className="absolute -top-2.5 -left-2 w-4 h-4 rounded-full bg-[#141b33] text-[#f5d565] font-mono-meta text-[9px] flex items-center justify-center">
                                    {idx + 1}
                                  </span>
                                </span>
                              )}
                              <span className="absolute bottom-2 right-2 rounded-full bg-[#141b33]/85 text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[10px]">
                                Before / After ⤢
                              </span>
                            </button>
                          ) : (
                            <div className="px-4 py-3 border-b border-[#eceef5] bg-gradient-to-br from-[#faf9f4] to-[#eef1f8]/60 space-y-1.5">
                              <div className="flex items-center justify-between font-mono-meta text-[10px] text-[#4a5572]">
                                <span className="uppercase tracking-wide">
                                  {item.kind === "external"
                                    ? "EXTERNAL LINK CHECK"
                                    : item.kind === "route"
                                      ? "INTERNAL ROUTE VERIFIED"
                                      : "DOM STATE PROBE"}
                                </span>
                                {typeof item.latencyMs === "number" && (
                                  <span className="rounded bg-[#fffefa] border border-[#dce1ee] px-1.5 py-0.5 text-[#141b33]">
                                    {item.latencyMs}ms
                                  </span>
                                )}
                              </div>
                              {(item.urlAfter || item.newHeading || item.selector) && (
                                <div className="rounded-[8px] border border-[#dce1ee] bg-[#fffefa] px-2.5 py-1.5 font-mono-meta text-[11px] text-[#394982] truncate">
                                  {item.urlAfter
                                    ? item.urlAfter.replace(/^https?:\/\//, "")
                                    : item.newHeading || item.selector}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                            <div className="space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  <span className="rounded bg-[#eef1f8] px-1.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                                    {item.kind}
                                  </span>
                                  <span className="font-medium text-[14px] text-[#141b33] truncate">
                                    {item.label}
                                  </span>
                                </div>
                                <span
                                  className={`rounded-full border px-2 py-0.5 font-mono-meta text-[10px] shrink-0 ${badgeStyle}`}
                                >
                                  {badgeLabel}
                                </span>
                              </div>

                              {item.parentApp && (
                                <div className="inline-flex items-center gap-1 rounded bg-[#eef1f8] px-2 py-0.5 font-mono-meta text-[10px] text-[#394982]">
                                  <span>↳ Inside:</span>
                                  <span className="font-medium text-[#141b33]">{item.parentApp}</span>
                                </div>
                              )}

                              <p className="text-[12.5px] leading-[1.48] text-[#141b33] font-medium">
                                {item.whatChanged || item.detail}
                              </p>

                              {item.aiInsight && (
                                <div
                                  className={`rounded-[9px] border px-2.5 py-2 text-[11.5px] leading-[1.45] ${
                                    item.uxVerdict === "broken"
                                      ? "bg-[#fce8e6]/60 border-[#e6beb7] text-[#7a281c]"
                                      : item.uxVerdict === "needs_polish"
                                        ? "bg-[#fef9eb] border-[#f0d890] text-[#6d460e]"
                                        : "bg-[#eef7f3]/70 border-[#b9decb] text-[#1e4a3d]"
                                  }`}
                                >
                                  <span className="font-mono-meta text-[9.5px] uppercase tracking-wider font-semibold mr-1.5">
                                    {item.uxVerdict === "broken"
                                      ? "AI AUDIT · FIX"
                                      : item.uxVerdict === "needs_polish"
                                        ? "AI AUDIT · POLISH"
                                        : "AI AUDIT · GOOD"}
                                  </span>
                                  <span>{item.aiInsight}</span>
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#eceef5] font-mono-meta text-[10px] text-[#4a5572]">
                              {typeof item.latencyMs === "number" && (
                                <span className="rounded bg-[#faf9f4] border border-[#dce1ee] px-1.5 py-0.5">
                                  {item.latencyMs}ms
                                </span>
                              )}
                              {item.hitboxPx && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 ${
                                    item.hitboxPx.width < 44 || item.hitboxPx.height < 44
                                      ? "bg-[#fef4d6] border-[#f0d890] text-[#8a5612]"
                                      : "bg-[#eef7f3] border-[#b9decb] text-[#245c4b]"
                                  }`}
                                >
                                  {item.hitboxPx.width}×{item.hitboxPx.height}px
                                </span>
                              )}
                              {typeof item.hoverFeedback === "boolean" && (
                                <span
                                  className={`rounded px-1.5 py-0.5 ${
                                    item.hoverFeedback
                                      ? "bg-[#eef7f3] text-[#245c4b]"
                                      : "bg-[#fce8e6] text-[#963c29]"
                                  }`}
                                >
                                  {item.hoverFeedback ? "Hover ✓" : "No hover"}
                                </span>
                              )}
                              {typeof item.focusVisible === "boolean" && (
                                <span
                                  className={`rounded px-1.5 py-0.5 ${
                                    item.focusVisible
                                      ? "bg-[#eef7f3] text-[#245c4b]"
                                      : "bg-[#fef4d6] text-[#8a5612]"
                                  }`}
                                >
                                  {item.focusVisible ? "Focus ✓" : "No ring"}
                                </span>
                              )}
                              {typeof item.textDelta === "number" && item.textDelta > 0 && (
                                <span className="rounded bg-[#eef7f3] text-[#245c4b] px-1.5 py-0.5">
                                  +{item.textDelta} chars
                                </span>
                              )}
                              {item.missingA11yLabel && (
                                <span className="rounded bg-[#fef4d6] text-[#8a5612] border border-[#f0d890] px-1.5 py-0.5">
                                  Missing aria-label
                                </span>
                              )}
                              {item.suggestedFix && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedFixIdx((cur) => (cur === idx ? null : idx))
                                  }
                                  className="rounded bg-[#e8ecf5] text-[#394982] px-1.5 py-0.5 hover:bg-[#dce3f2] cursor-pointer"
                                >
                                  {expandedFixIdx === idx ? "Hide CSS fix" : "CSS fix"}
                                </button>
                              )}
                              {item.urlAfter && (
                                <a
                                  href={item.urlAfter}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="ml-auto text-[#394982] underline underline-offset-2"
                                >
                                  Open ↗
                                </a>
                              )}
                            </div>
                            {expandedFixIdx === idx && item.suggestedFix && (
                              <div className="mt-2 rounded-[8px] border border-[#cbd0de] bg-[#141b33] text-[#faf9f4] p-2.5 text-[10px] font-mono-meta space-y-1">
                                {item.selector && (
                                  <div className="text-[#f5d565]">Selector: {item.selector}</div>
                                )}
                                <pre className="whitespace-pre-wrap break-all text-[#dce3f5]">
                                  {item.suggestedFix}
                                </pre>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>

                {/* Lightbox Modal for Enlarged Before / After & Pin Target Capture */}
                {lightboxItem && lightboxItem.image && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-label={`${lightboxItem.label} capture`}
                    onClick={() => setLightboxItem(null)}
                    className="fixed inset-0 z-50 bg-[#141b33]/80 backdrop-blur-xs flex items-center justify-center p-4 sm:p-8"
                  >
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="max-w-5xl w-full rounded-[16px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden shadow-2xl"
                    >
                      <div className="px-5 py-3.5 border-b border-[#e5e8f1] flex items-center justify-between gap-4 bg-[#faf9f4]">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="rounded bg-[#141b33] text-[#f5d565] px-2 py-0.5 font-mono-meta text-[10px] uppercase">
                            {lightboxItem.kind}
                          </span>
                          <h3 className="font-editorial text-[20px] text-[#141b33] truncate">
                            {lightboxItem.label}
                          </h3>
                          {lightboxItem.selector && (
                            <code className="font-mono-meta text-[11px] bg-[#eef1f8] px-2 py-0.5 rounded text-[#394982]">
                              {lightboxItem.selector}
                            </code>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setLightboxItem(null)}
                          className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1 font-mono-meta text-[12px] text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                        >
                          Close ✕
                        </button>
                      </div>
                      <div className="bg-[#eef1f8] max-h-[75vh] overflow-auto p-3 sm:p-4 space-y-3">
                        <div
                          className={`grid gap-3 ${
                            lightboxItem.beforeImage ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
                          }`}
                        >
                          {lightboxItem.beforeImage && (
                            <div className="space-y-1.5">
                              <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                                1. Before Click (Target Highlighted)
                              </div>
                              <div className="relative rounded-[8px] overflow-hidden border border-[#cbd0de] bg-white">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={lightboxItem.beforeImage}
                                  alt={`Before clicking ${lightboxItem.label}`}
                                  className="w-full h-auto block"
                                />
                                {lightboxItem.boundsPct &&
                                  lightboxItem.boundsPct.y >= 0 &&
                                  lightboxItem.boundsPct.y <= 92 && (
                                  <span
                                    aria-hidden="true"
                                    style={{
                                      left: `${Math.max(1, Math.min(92, lightboxItem.boundsPct.x))}%`,
                                      top: `${Math.max(1, Math.min(88, lightboxItem.boundsPct.y))}%`,
                                      width: `${Math.max(5, Math.min(35, lightboxItem.boundsPct.width))}%`,
                                      height: `${Math.max(6, Math.min(28, lightboxItem.boundsPct.height))}%`,
                                    }}
                                    className="pointer-events-none absolute border-2 border-[#e36d43] bg-[#f5d565]/30 rounded shadow-md"
                                  />
                                )}
                              </div>
                            </div>
                          )}
                          <div className="space-y-1.5">
                            <div className="font-mono-meta text-[10px] uppercase text-[#245c4b]">
                              {lightboxItem.beforeImage ? "2. After Click Result" : "Captured Result"}
                            </div>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={lightboxItem.image}
                              alt={`Full screenshot of ${lightboxItem.label}`}
                              className="w-full h-auto rounded-[8px] border border-[#cbd0de]"
                            />
                          </div>
                        </div>
                        {lightboxItem.suggestedFix && (
                          <div className="rounded-[10px] bg-[#141b33] text-[#faf9f4] p-3 font-mono-meta text-[11px] space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#f5d565]">Point-to-Point Fix for {lightboxItem.label}:</span>
                              <button
                                type="button"
                                onClick={async () => {
                                  const promptText = `Fix "${lightboxItem.label}" (${lightboxItem.selector || lightboxItem.kind}) on ${report.targetUrl}:\n${lightboxItem.suggestedFix}`;
                                  await navigator.clipboard.writeText(promptText).catch(() => {});
                                  setCopiedLightboxFix(true);
                                  setTimeout(() => setCopiedLightboxFix(false), 2000);
                                }}
                                className="rounded-full bg-[#faf9f4]/15 hover:bg-[#faf9f4]/25 px-2.5 py-0.5 text-[10px] text-[#f5d565] cursor-pointer transition-colors"
                              >
                                {copiedLightboxFix ? "Copied ✓" : "Copy Fix"}
                              </button>
                            </div>
                            <pre className="whitespace-pre-wrap text-[#dce3f5]">{lightboxItem.suggestedFix}</pre>
                          </div>
                        )}
                      </div>
                      <div className="px-5 py-3 text-[13px] text-[#4a5572] space-y-1.5 bg-[#faf9f4] border-t border-[#e5e8f1]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[#141b33] font-medium">
                            {lightboxItem.whatChanged || lightboxItem.detail}
                          </span>
                          <span className="font-mono-meta text-[11px]">
                            {lightboxItem.settleTimeMs ? `Settle ${lightboxItem.settleTimeMs}ms · ` : ""}
                            {lightboxItem.latencyMs ? `${lightboxItem.latencyMs}ms · ` : ""}
                            {lightboxItem.outcome}
                          </span>
                        </div>
                        {lightboxItem.aiInsight && (
                          <div className="text-[12px] text-[#394982]">
                            <strong>AI Insight:</strong> {lightboxItem.aiInsight}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-6 text-[14px] text-[#4a5572]">
                This report was generated before A–Z Explorer telemetry was recorded. Click{" "}
                <strong>Run Full A–Z Re-audit ↗</strong> to inspect every app, tab, and button on{" "}
                {report.siteHost}.
              </div>
            )}
          </div>
        </section>
        )}

        {/* 05 / RÉSUMÉ & 2026 AI SKILLS BENCHMARK */}
        {showResumeSection && (
        <section
          id="resume"
          className="border-t border-[#d4d8e4] bg-[#eef1f8]"
        >
          <div className="wrap-editorial py-16 space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2.5">
                <div className="font-eyebrow text-[#394982]">
                  05 / RÉSUMÉ &amp; ONGOING 2026 + AI SKILLS BENCHMARK
                </div>
                <h2 className="editorial-h2 text-[32px] sm:text-[40px] text-[#141b33]">
                  Skills &amp; AI readiness review
                </h2>
                <p className="text-[16px] leading-[1.6] text-[#4a5572]">
                  {resumeReview
                    ? resumeReview.summary
                    : "Run a fresh audit or attach a Résumé PDF / text on the submit desk to benchmark skills against ongoing 2026 role expectations and AI tooling."}
                </p>
              </div>

              {resumeReview?.resumeUrl && (
                <a
                  href={resumeReview.resumeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-interactive inline-flex items-center gap-2 rounded-full border border-[#141b33] bg-[#fffefa] text-[#141b33] px-5 py-2.5 text-[13px] font-medium hover:bg-[#faf9f4] shrink-0"
                >
                  <span>Open Résumé Source</span>
                  <span aria-hidden="true">↗</span>
                </a>
              )}
            </div>

            {resumeReview ? (
              <div className="space-y-6">
                {resumeReview.identityMismatch?.mismatch && (
                  <div
                    role="alert"
                    className="rounded-[16px] border-2 border-[#e36d43] bg-[#fce8e6] px-5 py-4 text-[#141b33] space-y-1.5 shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono-meta text-[11px] font-semibold uppercase tracking-wider text-[#963c29]">
                        <span>⚠ PORTFOLIO VS RÉSUMÉ MISMATCH NOTICE</span>
                      </div>
                      {(resumeReview.identityMismatch.portfolioIdentity ||
                        resumeReview.identityMismatch.resumeIdentity) && (
                        <span className="font-mono-meta text-[11px] text-[#7a2b1c]">
                          Site: {resumeReview.identityMismatch.portfolioIdentity || "?"} ≠ Résumé:{" "}
                          {resumeReview.identityMismatch.resumeIdentity || "?"}
                        </span>
                      )}
                    </div>
                    <h3 className="font-editorial text-[22px] text-[#7a2b1c]">
                      {resumeReview.identityMismatch.headline}
                    </h3>
                    <p className="text-[13.5px] leading-[1.55] text-[#4a1c13]">
                      {resumeReview.identityMismatch.reason}
                    </p>
                    <p className="text-[12px] text-[#7a2b1c]">
                      <strong>What to do:</strong> {resumeReview.identityMismatch.suggestion}
                    </p>
                  </div>
                )}

                {/* Summary Scorecard Cards */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-meta text-[11px] uppercase text-[#4a5572]">
                        Role Benchmark · {resumeReview.source.replace("_", " ")}
                      </span>
                      <InfoHintButton
                        term="Role Benchmark"
                        fallbackNote="We match your résumé & portfolio content against real 2026 expectations for your detected role so you know what stands out and what hiring managers miss."
                      />
                    </div>
                    <div className="font-editorial text-[24px] text-[#141b33]">
                      {resumeReview.candidateRole}
                    </div>
                    <div className="font-mono-meta text-[11px] text-[#394982]">
                      {resumeReview.experienceLevelLabel}
                    </div>
                  </div>

                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono-meta text-[11px] uppercase text-[#4a5572]">
                        <span>
                          {resumeReview.source === "site_pdf"
                            ? "Downloaded PDF · Core Fit"
                            : "Résumé & Core Fit"}
                        </span>
                        <InfoHintButton
                          term="Résumé & Core Fit Score"
                          fallbackNote="Measures how strongly your skills, real project metrics (like %, latency, users), and readability match top candidates in this role."
                        />
                      </span>
                      <span className="font-editorial text-[28px] text-[#141b33]">
                        {resumeReview.resumeScore}/100
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#eef1f8] overflow-hidden">
                      <div
                        className="h-full bg-[#141b33]"
                        style={{ width: `${resumeReview.resumeScore}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[#4a5572]">
                      {resumeReview.resumeScore >= 80
                        ? "Strong role clarity — focus on quantifying impact metrics."
                        : `Lacks ${Math.max(0, 100 - resumeReview.resumeScore)} pts in missing 2026 core keywords or measurable metrics.`}
                    </p>
                  </div>

                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono-meta text-[11px] uppercase text-[#4a5572]">
                        <span>2026 AI Usage &amp; Workflow Score</span>
                        <InfoHintButton
                          term="2026 AI Usage & Workflow Score"
                          fallbackNote="Checks whether you show practical AI building skills (RAG, Tool Calling / Agents, Evals, Structured Output, Cost/Fine-Tuning) instead of generic buzzwords."
                        />
                      </span>
                      <span className="font-editorial text-[28px] text-[#245c4b]">
                        {resumeReview.aiSkillsScore}/100
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#eef1f8] overflow-hidden">
                      <div
                        className="h-full bg-[#245c4b]"
                        style={{ width: `${resumeReview.aiSkillsScore}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[#4a5572]">
                      {resumeReview.aiSkillsScore >= 75
                        ? "Solid applied AI workflow signals detected."
                        : "Add Agent tool-calling, Automated Evals, or Multi-model routing examples to jump to 80+."}
                    </p>
                  </div>
                </div>

                {/* Plain-English What's There / What's Not There / What to Work On */}
                <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
                      <span>IN EASY WORDS · COMPLETE RÉSUMÉ INVENTORY</span>
                      <InfoHintButton
                        term="Résumé Inventory Guide"
                        fallbackNote="Green shows skills and strengths already present in your résumé. Red/amber shows what recruiters check for that is missing. Right column tells you exactly what to fix first."
                        align="left"
                      />
                    </div>
                    <span className="font-mono-meta text-[11px] text-[#4a5572]">
                      Scanned {resumeReview.extractedCharCount} chars ({resumeReview.detectedSkills.length} skills found)
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-[13px]">
                    <div className="rounded-[12px] border border-[#b9decb] bg-[#eef7f3]/70 p-4 space-y-2.5">
                      <div className="font-mono-meta text-[11px] uppercase font-semibold text-[#245c4b]">
                        1. What IS There (Found ✓)
                      </div>
                      <ul className="space-y-1.5 text-[#141b33] list-disc pl-4">
                        {resumeReview.strengths.slice(0, 3).map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                        {resumeReview.detectedSkills.length > 0 && (
                          <li>
                            <strong>Detected skills:</strong>{" "}
                            {resumeReview.detectedSkills.slice(0, 8).join(", ")}
                          </li>
                        )}
                      </ul>
                    </div>

                    <div className="rounded-[12px] border border-[#e6beb7] bg-[#fce8e6]/60 p-4 space-y-2.5">
                      <div className="font-mono-meta text-[11px] uppercase font-semibold text-[#963c29]">
                        2. What Is NOT There (Missing ✕)
                      </div>
                      <ul className="space-y-1.5 text-[#141b33] list-disc pl-4">
                        {resumeReview.skillComparison
                          .filter((s) => s.status !== "matched")
                          .slice(0, 4)
                          .map((s) => (
                            <li key={s.skill}>
                              <strong>{s.skill}:</strong> {s.note}
                            </li>
                          ))}
                        {resumeReview.skillComparison.filter((s) => s.status !== "matched")
                          .length === 0 && (
                          <li>
                            Core 2026 skills are covered — next gap is adding more quantified outcomes (latency/revenue/% gains).
                          </li>
                        )}
                      </ul>
                    </div>

                    <div className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8]/70 p-4 space-y-2.5">
                      <div className="font-mono-meta text-[11px] uppercase font-semibold text-[#394982]">
                        3. What You Need to Work On →
                      </div>
                      <ul className="space-y-1.5 text-[#141b33] list-disc pl-4">
                        {resumeReview.improvements.slice(0, 3).map((fix, i) => (
                          <li key={i}>{fix}</li>
                        ))}
                        {resumeReview.aiUsageInsights.recommendedAiUpgrades.slice(0, 1).map((rec, i) => (
                          <li key={`ai-${i}`}>
                            <strong>AI Upgrade:</strong> {rec}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                {resumeReview.inSiteResumeNote && (
                  <div className="rounded-[12px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[12px] text-[#4a5572] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong className="text-[#141b33]">Site Preview Note:</strong>{" "}
                      {resumeReview.inSiteResumeNote}
                    </span>
                    <span className="rounded-full bg-[#eef7f3] border border-[#b9decb] px-2.5 py-0.5 font-mono-meta text-[10px] text-[#245c4b]">
                      PDF-ONLY AUDIT ACTIVE ✓
                    </span>
                  </div>
                )}

                {/* Direct ATS Score & Breakdown (auto-evaluated + optional custom JD comparison) */}
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="font-eyebrow text-[#394982]">
                        {atsResult?.mode === "custom_jd"
                          ? "ATS MATCH VS CUSTOM JOB DESCRIPTION"
                          : "DIRECT ATS SCORE · 2026 ROLE BENCHMARK"}{" "}
                        ·{" "}
                        {resumeReview.source === "site_pdf"
                          ? "DOWNLOADED PDF ONLY"
                          : resumeReview.source.replace("_", " ").toUpperCase()}
                      </div>
                      <h3 className="font-editorial text-[24px] text-[#141b33]">
                        {atsResult
                          ? `Your ATS Score: ${atsResult.atsScore}/100 — ${atsResult.verdictLabel}`
                          : "Your ATS Score: Ready once résumé text is detected"}
                      </h3>
                    </div>

                    {atsResult && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-3 py-1 font-mono-meta text-[12px] font-bold ${
                            atsResult.atsScore >= 78
                              ? "border-[#b9decb] bg-[#eef7f3] text-[#245c4b]"
                              : atsResult.atsScore >= 58
                                ? "border-[#ebd28a] bg-[#fdf6e2] text-[#78530b]"
                                : "border-[#e6beb7] bg-[#fce8e6] text-[#963c29]"
                          }`}
                        >
                          ATS {atsResult.atsScore}/100
                        </span>
                        {atsResult.checkedPdfUrl && (
                          <a
                            href={atsResult.checkedPdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3 py-1.5 font-mono-meta text-[11px] text-[#141b33] hover:bg-[#eef1f8]"
                          >
                            PDF Checked ↗
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowAtsRecheckForm((v) => !v)}
                          className="btn-interactive rounded-full border border-[#141b33] bg-[#eef1f8] px-3.5 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#dfe6f5] cursor-pointer"
                        >
                          {showAtsRecheckForm
                            ? "Hide custom JD box"
                            : atsResult.mode === "custom_jd"
                              ? "Test another JD"
                              : "Compare vs specific JD"}
                        </button>
                      </div>
                    )}
                  </div>

                  {atsResult && atsResult.mode === "auto_benchmark" && (
                    <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] px-4 py-2.5 text-[12px] text-[#4a5572]">
                      Measured directly against <strong className="text-[#141b33]">{atsResult.jobTitleDetected}</strong> keywords, PDF parsability, and quantified impact metrics. Want to score against an exact job posting? Click <strong className="text-[#141b33]">Compare vs specific JD</strong> above.
                    </div>
                  )}

                  {atsResult && (
                    <div className="space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {[
                          { label: "Keyword Match · 45%", val: atsResult.breakdown.keywordMatchPct },
                          { label: "Role & Seniority · 20%", val: atsResult.breakdown.roleSeniorityPct },
                          { label: "PDF Parsability · 20%", val: atsResult.breakdown.atsParsabilityPct },
                          { label: "Impact Evidence · 15%", val: atsResult.breakdown.impactEvidencePct },
                        ].map((metric) => (
                          <div
                            key={metric.label}
                            className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                                {metric.label}
                              </span>
                              <span className="font-editorial text-[20px] text-[#141b33]">
                                {metric.val}%
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-[#eef1f8] overflow-hidden">
                              <div
                                className="h-full bg-[#141b33]"
                                style={{ width: `${metric.val}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                        <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2">
                          <div className="font-mono-meta text-[10px] uppercase text-[#245c4b]">
                            Matched JD Keywords ({atsResult.matchedKeywords.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {atsResult.matchedKeywords.length > 0 ? (
                              atsResult.matchedKeywords.map((kw) => (
                                <span
                                  key={kw}
                                  className="rounded-full border border-[#b9decb] bg-[#eef7f3] px-2.5 py-0.5 font-mono-meta text-[10px] text-[#245c4b]"
                                >
                                  ✓ {kw}
                                </span>
                              ))
                            ) : (
                              <span className="text-[12px] text-[#4a5572]">
                                No exact JD keywords matched.
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2">
                          <div className="font-mono-meta text-[10px] uppercase text-[#963c29]">
                            Missing Required Keywords ({atsResult.missingRequiredKeywords.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {atsResult.missingRequiredKeywords.length > 0 ? (
                              atsResult.missingRequiredKeywords.map((kw) => (
                                <span
                                  key={kw}
                                  className="rounded-full border border-[#e6beb7] bg-[#fce8e6] px-2.5 py-0.5 font-mono-meta text-[10px] text-[#963c29]"
                                >
                                  + {kw}
                                </span>
                              ))
                            ) : (
                              <span className="text-[12px] text-[#245c4b]">
                                All required JD terms covered ✓
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2">
                          <div className="font-mono-meta text-[10px] uppercase text-[#78530b]">
                            Missing Preferred / Bonus ({atsResult.missingPreferredKeywords.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {atsResult.missingPreferredKeywords.length > 0 ? (
                              atsResult.missingPreferredKeywords.map((kw) => (
                                <span
                                  key={kw}
                                  className="rounded-full border border-[#ebd28a] bg-[#fdf6e2] px-2.5 py-0.5 font-mono-meta text-[10px] text-[#78530b]"
                                >
                                  {kw}
                                </span>
                              ))
                            ) : (
                              <span className="text-[12px] text-[#4a5572]">
                                No additional preferred keywords missing.
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2.5">
                          <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                            PDF &amp; ATS Parsability Checks
                          </div>
                          <div className="space-y-2">
                            {atsResult.parsabilityChecks.map((chk) => (
                              <div key={chk.label} className="text-[12px] flex items-start gap-2">
                                <span
                                  className={`font-mono-meta text-[11px] shrink-0 ${
                                    chk.passed ? "text-[#245c4b]" : "text-[#963c29]"
                                  }`}
                                >
                                  {chk.passed ? "PASS ✓" : "FIX ✕"}
                                </span>
                                <div>
                                  <span className="font-medium text-[#141b33]">{chk.label}: </span>
                                  <span className="text-[#4a5572]">{chk.detail}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2.5">
                          <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                            Tailoring Actions{atsResult.jobTitleDetected ? ` · ${atsResult.jobTitleDetected}` : ""}
                          </div>
                          <ul className="space-y-1.5 text-[12px] text-[#4a5572] list-disc pl-4">
                            {atsResult.tailoringSuggestions.map((tip, i) => (
                              <li key={i}>{tip}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}

                  {(!atsResult || showAtsRecheckForm) && (
                    <form onSubmit={handleRunAtsMatch} className="space-y-3 pt-1">
                      <textarea
                        rows={4}
                        value={jdText}
                        onChange={(e) => setJdText(e.target.value)}
                        placeholder="Paste the complete Job Description here (title, responsibilities, required skills, preferred qualifications)..."
                        className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2.5 text-[13px] text-[#141b33] focus:outline-none focus:border-[#141b33]"
                      />
                      {atsError && (
                        <div className="rounded-[8px] border border-[#e6beb7] bg-[#fce8e6] px-3 py-2 text-[12px] text-[#963c29]">
                          {atsError}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="font-mono-meta text-[11px] text-[#4a5572]">
                          Checks {resumeReview.extractedCharCount} extracted chars strictly from{" "}
                          {resumeReview.source.replace("_", " ")}
                        </span>
                        <button
                          type="submit"
                          disabled={atsBusy}
                          className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] px-5 py-2 text-[13px] font-medium text-[#faf9f4] hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
                        >
                          {atsBusy && <ButtonSpinner className="w-3.5 h-3.5 text-[#f5d565]" />}
                          <span>{atsBusy ? "Checking ATS..." : "Run ATS Match against JD"}</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Detected Skills Badges */}
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-eyebrow text-[#394982]">
                      EXTRACTED SKILLS ({resumeReview.detectedSkills.length}) &amp; AI STACK (
                      {resumeReview.detectedAiTools.length})
                    </span>
                    <span className="font-mono-meta text-[11px] text-[#4a5572]">
                      Parsed {resumeReview.extractedCharCount} chars
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {resumeReview.detectedSkills.length > 0 ? (
                      resumeReview.detectedSkills.map((skill) => {
                        const isAi = resumeReview.detectedAiTools.includes(skill);
                        return (
                          <span
                            key={skill}
                            className={`rounded-full border px-3 py-1 font-mono-meta text-[11px] ${
                              isAi
                                ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                                : "bg-[#faf9f4] text-[#141b33] border-[#cbd0de]"
                            }`}
                          >
                            {isAi ? `⚡ ${skill}` : skill}
                          </span>
                        );
                      })
                    ) : (
                      <span className="text-[13px] text-[#4a5572]">
                        Minimal explicit skill keywords were found. Expose a linked PDF or list skills explicitly.
                      </span>
                    )}
                  </div>
                </div>

                {/* Comparison Against Ongoing 2026 Skills & AI Usage */}
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
                      <span>SKILLS VS LATEST ONGOING 2026 &amp; AI EXPECTATIONS</span>
                      <InfoHintButton
                        term="2026 Skill Benchmark"
                        fallbackNote="We compare your portfolio & résumé skills against what hiring teams in AI and product engineering expect right now. Click any skill's ⓘ icon for a plain-English explanation."
                        align="left"
                      />
                    </div>
                    <span className="font-mono-meta text-[11px] text-[#4a5572]">
                      Tap any ⓘ icon for an easy-words guide
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {resumeReview.skillComparison.map((row) => {
                      const statusStyle =
                        row.status === "matched"
                          ? "bg-[#eef7f3] text-[#245c4b] border-[#b9decb]"
                          : row.status === "emerging"
                            ? "bg-[#fdf6e2] text-[#78530b] border-[#ebd28a]"
                            : "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]";
                      const statusLabel =
                        row.status === "matched"
                          ? "MATCHED ✓"
                          : row.status === "emerging"
                            ? "ADD AI SKILL"
                            : "MISSING CORE";
                      return (
                        <div
                          key={row.skill}
                          className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3.5 flex items-start justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-[#eef1f8] px-1.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                                {row.category}
                              </span>
                              <span className="font-medium text-[14px] text-[#141b33]">
                                {row.skill}
                              </span>
                              <InfoHintButton
                                term={row.skill}
                                fallbackNote={row.note}
                                align="left"
                              />
                            </div>
                            <p className="text-[12px] leading-[1.45] text-[#4a5572]">
                              {row.note}
                            </p>
                          </div>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[10px] shrink-0 ${statusStyle}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Strengths, AI Usage Insights & Upgrades */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                    <div className="font-eyebrow text-[#394982]">
                      AI USAGE ASSESSMENT &amp; UPGRADES
                    </div>
                    <p className="text-[14px] font-medium text-[#141b33]">
                      {resumeReview.aiUsageInsights.verdict}
                    </p>
                    <div className="space-y-2">
                      <div className="font-mono-meta text-[11px] uppercase text-[#4a5572]">
                        Recommended 2026 AI Upgrades
                      </div>
                      <ul className="space-y-1.5 text-[13px] text-[#4a5572] list-disc pl-5">
                        {resumeReview.aiUsageInsights.recommendedAiUpgrades.map((up, i) => (
                          <li key={i}>{up}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                    <div className="font-eyebrow text-[#394982]">
                      RÉSUMÉ STRENGTHS &amp; PRIORITY FIXES
                    </div>
                    <div className="space-y-2">
                      <div className="font-mono-meta text-[11px] uppercase text-[#245c4b]">
                        Strengths
                      </div>
                      <ul className="space-y-1 text-[13px] text-[#141b33] list-disc pl-5">
                        {resumeReview.strengths.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-2 pt-2 border-t border-[#eceef5]">
                      <div className="font-mono-meta text-[11px] uppercase text-[#963c29]">
                        Improvements to make next
                      </div>
                      <ul className="space-y-1 text-[13px] text-[#4a5572] list-disc pl-5">
                        {resumeReview.improvements.map((imp, i) => (
                          <li key={i}>{imp}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                {/* SiteScope Résumé Intelligence 2.0: 6-Category Scorecard, Parsing Diagnostics, Recruiter Review, Skill Matrix & Bullet Improver */}
                {resumeReview.sixDimensions && (
                  <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-eyebrow text-[#394982]">
                          SITESCOPE RÉSUMÉ INTELLIGENCE · 6-CATEGORY EVALUATION
                        </div>
                        <p className="text-[12px] text-[#4a5572]">
                          {resumeReview.sixDimensions.disclaimer}
                        </p>
                      </div>
                      <span className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1 font-mono-meta text-[12px] font-semibold">
                        Estimated Overall: {resumeReview.sixDimensions.overall}/100
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-[12px]">
                      {[
                        { label: "ATS Parsing", val: resumeReview.sixDimensions.atsParsing },
                        { label: "JD Match", val: resumeReview.sixDimensions.jobMatch },
                        { label: "Technical Skills", val: resumeReview.sixDimensions.technicalSkills },
                        { label: "Experience & Impact", val: resumeReview.sixDimensions.experienceImpact },
                        { label: "Projects & Evidence", val: resumeReview.sixDimensions.projectsEvidence },
                        { label: "Readability", val: resumeReview.sixDimensions.presentationReadability },
                      ].map((dim) => (
                        <div key={dim.label} className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3 space-y-1">
                          <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                            {dim.label}
                          </div>
                          <div className="font-editorial text-[24px] text-[#141b33]">
                            {dim.val}/100
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {resumeReview.parsingDiagnostics && (
                        <div className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2.5 text-[12.5px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-meta text-[10.5px] uppercase text-[#394982] font-semibold">
                              ATS Parsing Health Check
                            </span>
                            <span className="font-mono-meta text-[10.5px] uppercase font-semibold text-[#245c4b]">
                              {resumeReview.parsingDiagnostics.status.replace("_", " ")}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono-meta">
                            {[
                              { k: "Text Layer", ok: resumeReview.parsingDiagnostics.extractableText },
                              { k: "Contact", ok: resumeReview.parsingDiagnostics.contactDetected },
                              { k: "Experience", ok: resumeReview.parsingDiagnostics.experienceDetected },
                              { k: "Skills", ok: resumeReview.parsingDiagnostics.skillsDetected },
                              { k: "Projects", ok: resumeReview.parsingDiagnostics.projectsDetected },
                              { k: "Education", ok: resumeReview.parsingDiagnostics.educationDetected },
                            ].map((f) => (
                              <span
                                key={f.k}
                                className={`rounded-full px-2.5 py-0.5 border ${
                                  f.ok
                                    ? "bg-[#e3f2ec] text-[#245c4b] border-[#b9decb]"
                                    : "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]"
                                }`}
                              >
                                {f.ok ? "✓" : "✕"} {f.k}
                              </span>
                            ))}
                          </div>
                          {resumeReview.parsingDiagnostics.warnings.length > 0 && (
                            <ul className="list-disc pl-4 text-[#8a5612] space-y-0.5">
                              {resumeReview.parsingDiagnostics.warnings.map((w, i) => (
                                <li key={i}>{w}</li>
                              ))}
                            </ul>
                          )}
                          <details className="pt-1">
                            <summary className="cursor-pointer font-mono-meta text-[11px] text-[#394982]">
                              Inspect raw text SiteScope extracted from your file ▾
                            </summary>
                            <pre className="mt-2 max-h-40 overflow-auto rounded bg-[#fffefa] border border-[#cbd0de] p-2.5 font-mono-meta text-[10.5px] whitespace-pre-wrap text-[#141b33]">
                              {resumeReview.parsingDiagnostics.extractedPreview}
                            </pre>
                          </details>
                        </div>
                      )}

                      {resumeReview.recruiterReview && (
                        <div className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-2 text-[12.5px]">
                          <div className="font-mono-meta text-[10.5px] uppercase text-[#394982] font-semibold">
                            Recruiter 6-Second First-Impression Review
                          </div>
                          <p className="font-medium text-[#141b33]">
                            {resumeReview.recruiterReview.verdict} — {resumeReview.recruiterReview.roleClarity}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
                            <div>
                              <div className="font-mono-meta text-[10px] uppercase text-[#245c4b]">What Works</div>
                              <ul className="list-disc pl-4 text-[#4a5572] space-y-0.5">
                                {resumeReview.recruiterReview.whatWorks.map((w, i) => (
                                  <li key={i}>{w}</li>
                                ))}
                              </ul>
                            </div>
                            <div>
                              <div className="font-mono-meta text-[10px] uppercase text-[#963c29]">Improve Next</div>
                              <ul className="list-disc pl-4 text-[#4a5572] space-y-0.5">
                                {resumeReview.recruiterReview.whatNeedsImprovement.map((w, i) => (
                                  <li key={i}>{w}</li>
                                ))}
                              </ul>
                            </div>
                          </div>
                          <p className="text-[11.5px] text-[#394982]">
                            <strong>Suggested Priority:</strong> {resumeReview.recruiterReview.suggestedPriority}
                          </p>
                        </div>
                      )}
                    </div>

                    {resumeReview.skillEvidenceMatrix && resumeReview.skillEvidenceMatrix.length > 0 && (
                      <div className="space-y-2">
                        <div className="font-mono-meta text-[10.5px] uppercase text-[#394982] font-semibold">
                          Evidence-Based Skill Gap &amp; Portfolio Cross-Check
                        </div>
                        <div className="overflow-x-auto rounded-[10px] border border-[#dce1ee]">
                          <table className="w-full min-w-[540px] border-collapse text-left text-[12px]">
                            <thead className="bg-[#f4f5fa] font-mono-meta text-[10px] uppercase text-[#4a5572]">
                              <tr>
                                <th className="py-2 px-3">Skill</th>
                                <th className="py-2 px-3">Status</th>
                                <th className="py-2 px-3">Résumé Evidence</th>
                                <th className="py-2 px-3">Portfolio Check</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#e5e8f1]">
                              {resumeReview.skillEvidenceMatrix.map((row) => (
                                <tr key={row.skill}>
                                  <td className="py-2 px-3 font-medium text-[#141b33]">{row.skill}</td>
                                  <td className="py-2 px-3">
                                    <span
                                      className={`rounded-full px-2 py-0.5 font-mono-meta text-[10px] uppercase ${
                                        row.status === "demonstrated"
                                          ? "bg-[#e3f2ec] text-[#245c4b]"
                                          : row.status === "mentioned" || row.status === "unclear"
                                            ? "bg-[#fef4d6] text-[#8a5612]"
                                            : "bg-[#fce8e6] text-[#963c29]"
                                      }`}
                                    >
                                      {row.status.replace("_", " ")}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-[#4a5572]">{row.resumeEvidence}</td>
                                  <td className="py-2 px-3 text-[#4a5572]">{row.portfolioEvidence}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Interactive AI Bullet & Achievement Improver */}
                    <div className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8]/60 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-meta text-[10.5px] uppercase text-[#394982] font-semibold">
                          AI Achievement &amp; Bullet Improver (Never fabricates metrics)
                        </span>
                        {resumeReview.candidateBullets && resumeReview.candidateBullets.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {resumeReview.candidateBullets.slice(0, 3).map((b, bIdx) => (
                              <button
                                key={bIdx}
                                type="button"
                                onClick={() => setBulletDraft(b)}
                                className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-2.5 py-0.5 font-mono-meta text-[10px] text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                              >
                                Use bullet #{bIdx + 1}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        value={bulletDraft}
                        onChange={(e) => setBulletDraft(e.target.value)}
                        placeholder="Paste any résumé bullet (e.g. Worked on a website using React) to tighten wording, technical depth, or measurable impact..."
                        className="w-full rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[13px]"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={bulletBusy}
                          onClick={() => void handleImproveBullet("wording")}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 font-mono-meta text-[11px] cursor-pointer disabled:opacity-60"
                        >
                          Improve wording
                        </button>
                        <button
                          type="button"
                          disabled={bulletBusy}
                          onClick={() => void handleImproveBullet("technical")}
                          className="rounded-full border border-[#141b33] bg-[#fffefa] text-[#141b33] px-3.5 py-1.5 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer disabled:opacity-60"
                        >
                          Make it more technical
                        </button>
                        <button
                          type="button"
                          disabled={bulletBusy}
                          onClick={() => void handleImproveBullet("impact")}
                          className="rounded-full border border-[#394982] bg-[#fffefa] text-[#394982] px-3.5 py-1.5 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer disabled:opacity-60"
                        >
                          Highlight measurable impact
                        </button>
                      </div>
                      {bulletErr && <p className="text-[12px] text-[#963c29]">{bulletErr}</p>}
                      {bulletImproved && (
                        <div className="rounded-[10px] border border-[#cbd0de] bg-[#fffefa] p-3.5 space-y-2 text-[12.5px]">
                          <div className="text-[#963c29] line-through">
                            Original: {bulletImproved.original}
                          </div>
                          <div className="font-semibold text-[#245c4b]">
                            Improved: {bulletImproved.improvedVersion}
                          </div>
                          <p className="text-[#4a5572]">
                            <strong>Why:</strong> {bulletImproved.identifiedProblem} {bulletImproved.explanation}
                          </p>
                          <p className="text-[#8a5612] bg-[#fef4d6] rounded px-2.5 py-1.5">
                            <strong>Confirm before using:</strong> {bulletImproved.questionToConfirm}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-6 text-[14px] text-[#4a5572]">
                Re-audit this URL (or provide your Résumé link/text on `/submit`) to inspect extracted skills and 2026 AI readiness.
              </div>
            )}
          </div>
        </section>
        )}

        {/* 04 / OPTIONAL CODING AGENT PROMPT */}
        {showDevSections && (
        <section className="no-print wrap-editorial pt-16">
          <details
            open={promptOpen}
            onToggle={(e) => setPromptOpen(e.currentTarget.open)}
            className="rounded-[8px] border border-[#b9c3dc] bg-[#fffefa]"
          >
            <summary className="list-none cursor-pointer px-6 py-5 flex items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="font-eyebrow text-[#394982]">
                  {report.prompt.eyebrow}
                </div>
                <div className="font-editorial text-[24px] text-[#141b33]">
                  {report.prompt.summary}
                </div>
              </div>
              <span
                className="font-mono-meta text-[20px] text-[#394982] shrink-0"
                aria-hidden="true"
              >
                {promptOpen ? "−" : "+"}
              </span>
            </summary>

            <div className="px-6 pb-6 pt-2 border-t border-[#e5e8f1] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    className="rounded-full bg-[#141b33] text-[#faf9f4] px-5 py-2 text-[13px] font-medium hover:bg-[#1f2a4d] transition-colors cursor-pointer"
                  >
                    {promptTab === "llms" && recommendedLlmsTxt
                      ? "Copy /llms.txt"
                      : promptTab === "jsonld" && recommendedJsonLd
                        ? "Copy JSON-LD"
                        : "Copy prompt"}
                  </button>
                  <span
                    role="status"
                    className="font-mono-meta text-[12px] text-[#245c4b]"
                  >
                    {copiedPrompt ? "Copied to clipboard" : ""}
                  </span>
                </div>

                {(recommendedLlmsTxt || recommendedJsonLd) && (
                  <div className="inline-flex flex-wrap rounded-full border border-[#cbd0de] bg-[#faf9f4] p-0.5 font-mono-meta text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPromptTab("brief")}
                      className={`px-3 py-1 rounded-full cursor-pointer ${
                        promptTab === "brief"
                          ? "bg-[#141b33] text-[#f5d565]"
                          : "text-[#4a5572]"
                      }`}
                    >
                      Agent fix brief
                    </button>
                    {recommendedLlmsTxt && (
                      <button
                        type="button"
                        onClick={() => setPromptTab("llms")}
                        className={`px-3 py-1 rounded-full cursor-pointer ${
                          promptTab === "llms"
                            ? "bg-[#141b33] text-[#f5d565]"
                            : "text-[#4a5572]"
                        }`}
                      >
                        Generated /llms.txt
                      </button>
                    )}
                    {recommendedJsonLd && (
                      <button
                        type="button"
                        onClick={() => setPromptTab("jsonld")}
                        className={`px-3 py-1 rounded-full cursor-pointer ${
                          promptTab === "jsonld"
                            ? "bg-[#141b33] text-[#f5d565]"
                            : "text-[#4a5572]"
                        }`}
                      >
                        Generated JSON-LD
                      </button>
                    )}
                  </div>
                )}
              </div>

              <pre className="whitespace-pre-wrap font-mono-meta text-[13px] leading-[1.6] text-[#141b33] bg-[#faf9f4] border border-[#d4d8e4] rounded-[8px] p-5 overflow-x-auto">
                {promptTab === "llms" && recommendedLlmsTxt
                  ? recommendedLlmsTxt
                  : promptTab === "jsonld" && recommendedJsonLd
                    ? recommendedJsonLd
                    : report.prompt.promptText}
              </pre>
            </div>
          </details>
        </section>
        )}

        {/* 05 / NEXT STEPS */}
        <section id="plan" className="wrap-editorial py-20 space-y-10">
          <div className="space-y-2">
            <p className="font-eyebrow text-[#394982]">
              {report.plan.eyebrow}
            </p>
            <h2 className="editorial-h2 text-[40px] sm:text-[52px] text-[#141b33]">
              {report.plan.heading}
            </h2>
            <p className="text-[15px] text-[#4a5572]">{report.plan.subtitle}</p>
          </div>

          <div className="divide-y divide-[#d4d8e4] border-t border-b border-[#d4d8e4]">
            {report.plan.tasks.map((task, idx) => {
              const checked = Boolean(checkedTasks[idx]);
              return (
                <label
                  key={task.id}
                  className="py-5 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center cursor-pointer hover:bg-[#f2f4fa] px-2 transition-colors"
                >
                  <div className="flex items-center gap-3.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePlanTask(idx)}
                      className="w-5 h-5 accent-[#141b33] rounded cursor-pointer"
                    />
                    <span
                      className={`text-[17px] font-medium ${
                        checked
                          ? "line-through text-[#6d7690]"
                          : "text-[#141b33]"
                      }`}
                    >
                      {task.label}
                    </span>
                  </div>
                  <div className="sm:text-right font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
                    {task.tag}
                  </div>
                </label>
              );
            })}
          </div>

          <div className="no-print flex flex-wrap items-center justify-between gap-4 font-mono-meta text-[12px] text-[#4a5572]">
            <span>
              {completedCount} of {report.plan.tasks.length} tried
            </span>
            <button
              type="button"
              onClick={resetPlanTasks}
              className="underline underline-offset-4 hover:text-[#141b33] cursor-pointer"
            >
              Clear progress
            </button>
          </div>

          {(() => {
            const simItems = extractFixChecklistItems(report);
            if (simItems.length === 0) return null;
            const gainedPts = simItems.reduce(
              (acc, item) => acc + (fixSimulatorChecked[item.id] ? item.estimatedPointGain : 0),
              0
            );
            const totalPossiblePts = simItems.reduce((acc, item) => acc + item.estimatedPointGain, 0);
            const allSimExpanded = simItems.every((it) => Boolean(simExpandedIds[it.id]));
            return (
              <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-eyebrow text-[#394982]">
                      POINT-TO-POINT FIX SCORE GAIN SIMULATOR
                    </div>
                    <h3 className="font-editorial text-[24px] text-[#141b33]">
                      Tick fixes below to estimate your score &amp; leaderboard lift
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        simItems.forEach((it) => {
                          next[it.id] = !allSimExpanded;
                        });
                        setSimExpandedIds(next);
                      }}
                      className="no-print rounded-full border border-[#cbd0de] bg-[#eef1f8] px-3 py-1.5 font-mono-meta text-[11px] text-[#394982] hover:bg-[#dfe6f5] cursor-pointer"
                    >
                      {allSimExpanded ? "Collapse all ▴" : "Expand all where & fixes ▾"}
                    </button>
                    <div className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 font-mono-meta text-[13px] font-semibold">
                      Simulated lift: +{gainedPts} / +{totalPossiblePts} pts
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 items-start">
                  {simItems.map((si) => {
                    const checked = Boolean(fixSimulatorChecked[si.id]);
                    const isOpen = Boolean(simExpandedIds[si.id]);
                    return (
                      <div
                        key={si.id}
                        className={`rounded-[12px] border transition-colors ${
                          checked
                            ? "border-[#b9decb] bg-[#eef7f3]/70"
                            : "border-[#dce1ee] bg-[#faf9f4]"
                        }`}
                      >
                        <div className="px-3.5 py-2.5 flex items-start justify-between gap-2.5">
                          <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setFixSimulatorChecked((prev) => ({
                                  ...prev,
                                  [si.id]: !prev[si.id],
                                }))
                              }
                              className="mt-1 w-4 h-4 accent-[#245c4b] cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <div
                                className={`text-[13px] font-medium ${
                                  checked ? "line-through text-[#4a5572]" : "text-[#141b33]"
                                }`}
                              >
                                {si.label}
                              </div>
                              <div className="font-mono-meta text-[10.5px] text-[#394982] truncate">
                                Where: {si.whereLabel}
                              </div>
                            </div>
                          </label>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="rounded-full bg-[#e8ecf5] text-[#394982] px-2 py-0.5 font-mono-meta text-[10px]">
                              +{si.estimatedPointGain} pts
                            </span>
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              aria-label={`Toggle where and fix details for ${si.label}`}
                              onClick={() =>
                                setSimExpandedIds((prev) => ({
                                  ...prev,
                                  [si.id]: !prev[si.id],
                                }))
                              }
                              className="no-print rounded-full border border-[#cbd0de] bg-white px-2.5 py-0.5 font-mono-meta text-[10px] text-[#141b33] hover:bg-[#141b33] hover:text-[#f5d565] cursor-pointer transition-colors"
                            >
                              {isOpen ? "Hide ▴" : "Where ▾"}
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="px-3.5 pb-3 pt-2 border-t border-[#dce1ee] bg-white/80 rounded-b-[12px] space-y-2 text-[12px]">
                            <div>
                              <span className="font-mono-meta text-[10px] uppercase tracking-wider text-[#394982] font-semibold">
                                Exact Location:{" "}
                              </span>
                              <span className="text-[#141b33] font-medium">{si.whereLabel}</span>
                            </div>
                            <p className="text-[#4a5572] leading-[1.45]">
                              <strong className="text-[#141b33]">How to fix:</strong> {si.whatToDo}
                            </p>
                            {si.codeSnippet && (
                              <pre className="rounded-[8px] bg-[#141b33] text-[#dce3f5] p-2.5 font-mono-meta text-[10.5px] whitespace-pre-wrap break-all">
                                {si.codeSnippet}
                              </pre>
                            )}
                            <div className="no-print flex flex-wrap items-center gap-2 pt-0.5">
                              {typeof si.jumpNoteIndex === "number" ? (
                                <button
                                  type="button"
                                  onClick={() => jumpToNote(si.jumpNoteIndex!)}
                                  className="rounded-full bg-[#e8ecf5] text-[#394982] px-2.5 py-1 font-mono-meta text-[10px] font-medium hover:bg-[#dfe6f5] cursor-pointer"
                                >
                                  Jump to Note {String(si.jumpNoteIndex + 1).padStart(2, "0")} ↗
                                </button>
                              ) : si.jumpMobilePins ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setStageMode("mobile");
                                    document.getElementById("review")?.scrollIntoView({ behavior: "smooth" });
                                  }}
                                  className="rounded-full bg-[#e8ecf5] text-[#394982] px-2.5 py-1 font-mono-meta text-[10px] font-medium hover:bg-[#dfe6f5] cursor-pointer"
                                >
                                  Inspect on Mobile Pins ↗
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    document.getElementById(si.jumpSection || "atoz")?.scrollIntoView({ behavior: "smooth" });
                                  }}
                                  className="rounded-full bg-[#e8ecf5] text-[#394982] px-2.5 py-1 font-mono-meta text-[10px] font-medium hover:bg-[#dfe6f5] cursor-pointer"
                                >
                                  Inspect in A–Z Explorer ↗
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          <div className="rounded-[10px] bg-[#e8ecf5] border-l-[3px] border-[#394982] p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-[680px]">
              <div className="font-medium text-[16px] text-[#141b33]">
                Applied fixes from above? Verify them with AI Website Doctor
              </div>
              <p className="text-[14px] text-[#4a5572]">
                Ship your updates and run a versioned follow-up re-audit of{" "}
                {report.siteHost}. SiteScope automatically compares every v{report.version} issue and marks what is Fixed, Unresolved, or Regressed.
              </p>
            </div>
            <Link
              href={`/submit?rereviewUrl=${encodeURIComponent(
                report.targetUrl
              )}&previousSlug=${encodeURIComponent(report.slug)}`}
              className="no-print rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] transition-colors shrink-0"
            >
              Re-review this site ↗
            </Link>
          </div>
        </section>
      </main>

      {/* Share Dialog */}
      <dialog
        ref={shareDialogRef}
        onClick={(e) => {
          if (e.target === e.currentTarget) shareDialogRef.current?.close();
        }}
        className="backdrop:bg-[#0c1021]/75 bg-transparent max-w-[520px] w-[92vw] m-auto p-0 rounded-[16px]"
      >
        <div className="bg-[#faf9f4] text-[#141b33] border border-[#cbd0de] rounded-[16px] p-6 sm:p-7 space-y-6 shadow-xl">
          <div className="flex items-start justify-between gap-4 border-b border-[#d4d8e4] pb-4">
            <div className="space-y-1">
              <p className="font-eyebrow text-[#394982]">SHARE REPORT</p>
              <h2 className="font-editorial text-[26px] text-[#141b33]">
                {report.siteTitle}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => shareDialogRef.current?.close()}
              className="rounded-full border border-[#cbd0de] px-3 py-1 font-mono-meta text-[12px] text-[#4a5572] hover:text-[#141b33] cursor-pointer"
            >
              Close ×
            </button>
          </div>

          {shareError && (
            <div
              role="alert"
              className="rounded-[10px] border border-[#963c29]/30 bg-[#963c29]/5 px-4 py-2.5 text-[13px] text-[#963c29]"
            >
              {shareError}
            </div>
          )}

          {shareFeedback && (
            <div
              role="status"
              className="rounded-[10px] border border-[#b7dccd] bg-[#e3f2ec] px-4 py-2.5 text-[13px] text-[#245c4b]"
            >
              {shareFeedback}
            </div>
          )}

          <div className="space-y-2.5">
            <span className="block font-eyebrow text-[#394982]">
              Who can access this link
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    value: "private",
                    title: "Private",
                    desc: "Owner + invited",
                  },
                  {
                    value: "authenticated",
                    title: "Signed-in users",
                    desc: "Any logged-in user",
                  },
                  {
                    value: "public",
                    title: "Public link",
                    desc: "Anyone on the web",
                  },
                ] as const
              ).map((opt) => {
                const active = visibility === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={shareBusy}
                    onClick={() => updateSharing({ visibility: opt.value })}
                    className={`rounded-[10px] border p-3 text-left transition-colors cursor-pointer ${
                      active
                        ? "bg-[#141b33] text-[#faf9f4] border-[#141b33]"
                        : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                    }`}
                  >
                    <div
                      className={`text-[13px] font-medium ${
                        active ? "text-[#f5d565]" : "text-[#141b33]"
                      }`}
                    >
                      {opt.title}
                    </div>
                    <div
                      className={`text-[11px] ${
                        active ? "text-[#cad2e6]" : "text-[#4a5572]"
                      }`}
                    >
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (inviteEmail.trim()) {
                void updateSharing({ addEmail: inviteEmail });
              }
            }}
            className="space-y-2.5"
          >
            <label
              htmlFor="share-invite-email"
              className="block font-eyebrow text-[#394982]"
            >
              Invite people by email
            </label>
            <div className="flex gap-2">
              <input
                id="share-invite-email"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@domain.com"
                className="flex-1 rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px] text-[#141b33]"
              />
              <button
                type="submit"
                disabled={shareBusy || !inviteEmail.trim()}
                className="btn-interactive inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-50"
              >
                {shareBusy && <ButtonSpinner className="w-3.5 h-3.5" />}
                <span>{shareBusy ? "Saving…" : "Invite"}</span>
              </button>
            </div>
            {sharedWith.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {sharedWith.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-2 rounded-full bg-[#e8ecf5] px-3 py-1 font-mono-meta text-[12px] text-[#141b33]"
                  >
                    <span>{email}</span>
                    <button
                      type="button"
                      disabled={shareBusy}
                      aria-label={`Remove ${email}`}
                      onClick={() => updateSharing({ removeEmail: email })}
                      className="text-[#4a5572] hover:text-[#963c29] cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </form>

          <div className="pt-2 border-t border-[#d4d8e4] flex flex-wrap items-center justify-between gap-3">
            <span className="font-mono-meta text-[12px] text-[#4a5572] truncate max-w-[300px]">
              /r/{report.slug}
            </span>
            <button
              type="button"
              onClick={handleCopyShareUrl}
              className="rounded-full border border-[#141b33] px-4 py-2 text-[13px] font-medium text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
            >
              {copiedShareLink ? "Copied share link ✓" : "Copy share link"}
            </button>
          </div>
        </div>
      </dialog>

      <dialog
        ref={dialogRef}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialogRef.current?.close();
        }}
        className="backdrop:bg-[#0c1021]/85 bg-transparent max-w-[96vw] max-h-[92vh] m-auto p-0 rounded-[12px] overflow-visible"
      >
        <div className="relative bg-[#141b33] p-3 sm:p-4 rounded-[12px] border border-[#3a4773] space-y-3">
          <div className="flex items-center justify-between gap-4 text-[#faf9f4] font-mono-meta text-[12px]">
            <span>
              {stageMode === "full"
                ? `FULL PAGE — ${report.siteTitle}`
                : `${activeNote.figureLabel} — ${activeNote.title}`}
            </span>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-full border border-[#3a4773] px-3 py-1 text-[#f5d565] hover:bg-[#222c4f] cursor-pointer"
            >
              Close ×
            </button>
          </div>
          <div className="relative inline-block max-h-[82vh] overflow-y-auto">
            <img
              src={
                stageMode === "full"
                  ? report.hero.fullPageImage || report.hero.heroImage
                  : activeNote.image
              }
              alt={stageMode === "full" ? `Full page of ${report.siteTitle}` : activeNote.figureLabel}
              className="max-w-[92vw] w-auto h-auto rounded-[6px] object-contain block"
            />
            {stageMode !== "full" && activeNote.pins.map((pin) => (
              <AnnotatedPinMarker
                key={pin.number}
                pin={pin}
                variant="lightbox"
                relatedNote={activeNote}
              />
            ))}
          </div>
        </div>
      </dialog>

      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Scroll back to top of report"
          className="no-print fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-30 inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#fffefa]/92 backdrop-blur-md px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-[12px] font-medium text-[#141b33] shadow-lg hover:bg-[#141b33] hover:text-[#f5d565] transition-all cursor-pointer"
        >
          <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Top</span>
        </button>
      )}
    </div>
  );
}
