import type {
  LeaderboardDomain,
  LeaderboardDomainOption,
  LeaderboardPointBreakdownItem,
  ReportData,
} from "@/types/review";

export const LEADERBOARD_DOMAINS: LeaderboardDomainOption[] = [
  {
    id: "ui-ux",
    label: "UI/UX & Product Design",
    shortLabel: "UI/UX Design",
    description: "Case studies, OS-themed portfolios, design systems, and product craft",
  },
  {
    id: "fullstack",
    label: "Full-Stack Engineering",
    shortLabel: "Full-Stack",
    description: "End-to-end web apps, APIs, developer portfolios, and system builds",
  },
  {
    id: "frontend",
    label: "Frontend & Creative Dev",
    shortLabel: "Frontend / Creative",
    description: "Interactive UI, WebGL, motion design, and micro-interactions",
  },
  {
    id: "ai-ml",
    label: "AI / ML Engineering",
    shortLabel: "AI / ML",
    description: "Agents, LLM apps, research showcases, and ML workflows",
  },
  {
    id: "saas",
    label: "SaaS & Startup",
    shortLabel: "SaaS / Product",
    description: "Product marketing pages, launch sites, and startup storefronts",
  },
  {
    id: "mobile",
    label: "Mobile & App Dev",
    shortLabel: "Mobile Dev",
    description: "iOS, Android, React Native, and cross-platform showcases",
  },
  {
    id: "student",
    label: "Student / Fresher Portfolio",
    shortLabel: "Student / Fresher",
    description: "Early-career portfolios, internship projects, and graduation builds",
  },
  {
    id: "other",
    label: "Other / Multidisciplinary",
    shortLabel: "Other",
    description: "Personal blogs, agencies, experiments, and hybrid portfolios",
  },
];

export const VALID_LEADERBOARD_DOMAINS = new Set<LeaderboardDomain>(
  LEADERBOARD_DOMAINS.map((d) => d.id)
);

export function getDomainLabel(domain?: string | null): string {
  const found = LEADERBOARD_DOMAINS.find((d) => d.id === domain);
  return found ? found.label : "UI/UX & Product Design";
}

export function getDomainShortLabel(domain?: string | null): string {
  const found = LEADERBOARD_DOMAINS.find((d) => d.id === domain);
  return found ? found.shortLabel : "UI/UX";
}

export function inferDefaultDomain(report: ReportData): LeaderboardDomain {
  const hay = `${report.targetRole} ${report.siteTitle} ${report.siteCategory} ${report.hero.lead}`.toLowerCase();
  if (/\b(ai|ml|llm|machine learning|data scientist|deep learning)\b/.test(hay)) {
    return "ai-ml";
  }
  if (report.siteCategory === "saas") return "saas";
  if (/\b(ui\/ux|ux|product designer|design system|figma|designer)\b/.test(hay)) {
    return "ui-ux";
  }
  if (/\b(frontend|creative dev|react|next\.js|webgl|three\.js|motion)\b/.test(hay)) {
    return "frontend";
  }
  if (/\b(full[- ]?stack|backend|software engineer|sde|developer)\b/.test(hay)) {
    return "fullstack";
  }
  if (/\b(mobile|ios|android|flutter|react native)\b/.test(hay)) {
    return "mobile";
  }
  if (report.reviewLevel === "beginner" || /\b(student|fresher|intern|graduate)\b/.test(hay)) {
    return "student";
  }
  return "other";
}

export function validateLinkedinUrl(rawUrl: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: "LinkedIn profile URL is required to publish on the leaderboard." };
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith("linkedin.com")) {
      return {
        valid: false,
        error: "Please enter a valid linkedin.com profile link (e.g. https://linkedin.com/in/your-name).",
      };
    }
    if (parsed.pathname.length < 3 || parsed.pathname === "/") {
      return {
        valid: false,
        error: "Please include your LinkedIn profile path (e.g. /in/your-handle).",
      };
    }
    return { valid: true, normalized: parsed.toString() };
  } catch {
    return { valid: false, error: "That LinkedIn URL could not be parsed." };
  }
}

export function validateOptionalSocialUrl(
  rawUrl: string | undefined,
  expectedHost?: string
): string | undefined {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return undefined;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }
  if (expectedHost && !parsed.hostname.toLowerCase().endsWith(expectedHost)) {
    throw new Error(`Please provide a valid ${expectedHost} URL.`);
  }
  return parsed.toString();
}

export function getIsoWeekKey(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : new Date(dateInput.getTime());
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utc.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export const WEEKLY_POST_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export function getWeeklyPostEligibility(lastPostAt?: string | null): {
  canPost: boolean;
  nextEligibleAt?: string;
  remainingHuman?: string;
} {
  if (!lastPostAt) return { canPost: true };
  const lastMs = new Date(lastPostAt).getTime();
  if (!Number.isFinite(lastMs)) return { canPost: true };
  const elapsed = Date.now() - lastMs;
  if (elapsed >= WEEKLY_POST_COOLDOWN_MS) {
    return { canPost: true };
  }
  const remainingMs = WEEKLY_POST_COOLDOWN_MS - elapsed;
  const days = Math.floor(remainingMs / (24 * 60 * 60 * 1000));
  const hours = Math.ceil((remainingMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  const nextEligibleAt = new Date(lastMs + WEEKLY_POST_COOLDOWN_MS).toISOString();
  const remainingHuman = days > 0 ? `${days}d ${hours}h` : `${Math.max(1, hours)}h`;
  return { canPost: false, nextEligibleAt, remainingHuman };
}

/**
 * Deterministic SiteScope Leaderboard Points (0 – 1,000 pts) derived directly from
 * verified Human UX, Web AI, Web Vitals, A–Z controls, Projects, and Accessibility signals.
 */
export function computeLeaderboardPoints(report: ReportData): {
  totalPoints: number;
  tier: "Flagship" | "Standout" | "Rising" | "Starter";
  breakdown: LeaderboardPointBreakdownItem[];
} {
  const scores = report.diagnostics.scores;
  const desktopScore = scores?.desktopScore ?? 6;
  const mobileScore = scores?.mobileScore ?? 6;
  const aiScore = scores?.aiScore ?? report.agents.modes.rendered.score;
  const webAiScore = report.diagnostics.aiDiscovery?.webAiScore;

  // 1. Human Desktop & Mobile UX (max 300)
  const uxPoints = Math.round(((desktopScore + mobileScore) / 20) * 300);

  // 2. AI Readability & Web AI Discoverability (max 200)
  const aiPoints =
    typeof webAiScore === "number"
      ? Math.round((Math.min(100, Math.max(0, webAiScore)) / 100) * 200)
      : Math.round((Math.min(9, Math.max(0, aiScore)) / 9) * 200);

  // 3. Speed & Core Web Vitals (max 120)
  const lcp = report.diagnostics.webVitals?.lcpMs ?? report.diagnostics.loadTimeMs ?? 3200;
  const cls = report.diagnostics.webVitals?.cls ?? 0.05;
  const lcpPart =
    lcp <= 1800 ? 80 : lcp <= 2500 ? 68 : lcp <= 4000 ? 48 : lcp <= 6000 ? 28 : 14;
  const clsPart = cls <= 0.05 ? 40 : cls <= 0.1 ? 32 : cls <= 0.2 ? 18 : 6;
  const speedPoints = lcpPart + clsPart;

  // 4. Accessibility & Runtime Hygiene (max 120)
  const axeTotal =
    (report.diagnostics.axeDesktopViolations ?? 0) +
    (report.diagnostics.axeMobileViolations ?? 0);
  const consoleErrs = report.diagnostics.runtimeHealth?.consoleErrors.length ?? 0;
  const brokenLinks = report.diagnostics.linkHealth?.brokenLinks.length ?? 0;
  const hygienePoints = Math.max(
    15,
    120 - Math.min(60, axeTotal * 8) - Math.min(30, consoleErrs * 10) - Math.min(30, brokenLinks * 15)
  );

  // 5. A–Z Interactive Controls Working Rate (max 100)
  const az = report.diagnostics.aToZAudit;
  let azPoints = 55;
  if (az && az.testedCount > 0) {
    const rate = az.workingCount / az.testedCount;
    const coverageBonus = Math.min(20, az.testedCount * 2);
    azPoints = Math.min(100, Math.round(rate * 80 + coverageBonus));
  }

  // 6. Projects & Inside-Project Case Studies (max 100)
  const pr = report.diagnostics.projectReview;
  let projectPoints = 40;
  if (pr && pr.projects.length > 0) {
    const avgProj =
      pr.projects.reduce((s, p) => s + p.score, 0) / pr.projects.length;
    const insideTotal = pr.projects.reduce(
      (s, p) => s + (p.insideActionsTested?.length ?? 0),
      0
    );
    projectPoints = Math.min(
      100,
      Math.round((avgProj / 10) * 70 + Math.min(20, pr.projects.length * 6) + Math.min(10, insideTotal * 5))
    );
  }

  // 7. Loading Screen & Polish Bonus (max 60)
  const loader = report.diagnostics.loadingScreenReview;
  let polishPoints = 35;
  if (loader) {
    polishPoints =
      loader.verdict === "good" ? 60 : loader.verdict === "needs_work" ? 38 : 24;
  }

  const breakdown: LeaderboardPointBreakdownItem[] = [
    {
      key: "ux",
      label: "Human UX (Desktop & Mobile)",
      points: uxPoints,
      maxPoints: 300,
      reason: `Desktop ${desktopScore}/10 + Mobile ${mobileScore}/10`,
    },
    {
      key: "ai",
      label: "AI & Web AI Readiness",
      points: aiPoints,
      maxPoints: 200,
      reason:
        typeof webAiScore === "number"
          ? `Web AI ${webAiScore}/100 · Loaded ${aiScore}/9`
          : `Loaded AI signals ${aiScore}/9`,
    },
    {
      key: "speed",
      label: "Speed & Visual Stability",
      points: speedPoints,
      maxPoints: 120,
      reason: `LCP ${Math.round(lcp)}ms · CLS ${cls}`,
    },
    {
      key: "hygiene",
      label: "Accessibility, Links & Clean Console",
      points: hygienePoints,
      maxPoints: 120,
      reason: `${axeTotal} axe issues · ${brokenLinks} broken links · ${consoleErrs} console errs`,
    },
    {
      key: "atoz",
      label: "A–Z Interactive Controls",
      points: azPoints,
      maxPoints: 100,
      reason: az ? `${az.workingCount}/${az.testedCount} controls responsive` : "Standard navigation baseline",
    },
    {
      key: "projects",
      label: "Projects & Case Study Depth",
      points: projectPoints,
      maxPoints: 100,
      reason: pr ? `${pr.projects.length} project(s) audited inside` : "Baseline project signals",
    },
    {
      key: "polish",
      label: "First-Screen Entry / Loader UX",
      points: polishPoints,
      maxPoints: 60,
      reason: loader ? `${loader.verdict.replace("_", " ")} entry experience` : "Direct arrival baseline",
    },
  ];

  const totalPoints = Math.min(
    1000,
    breakdown.reduce((sum, item) => sum + item.points, 0)
  );
  const tier: "Flagship" | "Standout" | "Rising" | "Starter" =
    totalPoints >= 840
      ? "Flagship"
      : totalPoints >= 700
        ? "Standout"
        : totalPoints >= 540
          ? "Rising"
          : "Starter";

  return { totalPoints, tier, breakdown };
}
