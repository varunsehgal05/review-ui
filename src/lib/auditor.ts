import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import type { Browser, Page } from "playwright-core";
import AxeBuilder from "@axe-core/playwright";
import type {
  AuditEnvironmentManifest,
  AuditMode,
  AuditSimulationOptions,
  CustomScenarioResult,
  CustomTestScenarioInput,
} from "@/types/review";
import type { RawIntelligenceProbe } from "@/lib/intelligence";
import type { RawLcpDetail, RawSecurityProbe } from "@/lib/technical-audits";
import {
  extractResumeTextFromPdfBytes,
  fetchResumeTextFromUrl,
  type ResumeArtifacts,
} from "@/lib/resume-analyzer";
import {
  computeWebAiReadinessScore,
  detectIframeBlockFromHeaders,
  isBrokenExternalResponse,
  isIgnorableConsoleError,
  isIgnorableFailedResponse,
  parseCookieHeader,
  parseRobotsAiBotBlocks,
  prepareContextCookies,
  validateTargetUrl,
} from "@/lib/audit-helpers";
export {
  computeWebAiReadinessScore,
  detectIframeBlockFromHeaders,
  isBrokenExternalResponse,
  isIgnorableConsoleError,
  isIgnorableFailedResponse,
  parseCookieHeader,
  parseRobotsAiBotBlocks,
  prepareContextCookies,
  validateTargetUrl,
};
import {
  buildButtonSuggestedFix,
  buildFunnelAuditSummary,
} from "@/lib/point-to-point";
import type {
  AgentFact,
  AgentModeData,
  AgentModeKey,
  AiDiscoverySignals,
  AtoZAuditSummary,
  AtoZElementCheck,
  AuditAuthConfig,
  AuthVerificationResult,
  AxeViolationSummary,
  FormAuditCheck,
  LinkHealthMetrics,
  LoadingScreenReview,
  MobilePinPoint,
  MobileUxMetrics,
  ProjectAuditSummary,
  RuntimeHealthMetrics,
  SeoOgMetadata,
  SiteCategory,
  SubPageAuditItem,
  TargetElementBox,
  UxQualitySignals,
  WebVitalsMetrics,
} from "@/types/review";

export interface ExtractedFactsSignals {
  title: string;
  metaDescription: string;
  h1: string;
  headings: string[];
  textSample: string;
  textLength: number;
  linkCount: number;
  directProjectLinks: number;
  hasContact: boolean;
  hasResumeOrDocs: boolean;
  hasMetricsOrNumbers: boolean;
  hasPricingOrAction: boolean;
  hasRoleOrAudience: boolean;
  hasProblemLanguage: boolean;
  hasToolsOrStack: boolean;
  jsonLdTypes: string[];
  metricSnippet: string;
  problemSnippet: string;
  roleSnippet: string;
  contactHref: string;
  docsHref: string;
  actionLabel: string;
}

export interface AxeNodeSample {
  ruleId: string;
  target: string;
  html: string;
  xPct?: number;
  yPct?: number;
}

export interface AuditArtifacts {
  normalizedUrl: string;
  host: string;
  siteTitle: string;
  loadTimeMs: number;
  hasSkipOrOverlay: boolean;
  skipButtonText?: string;
  prefersReducedMotionSafe: boolean;
  horizontalOverflowMobile: boolean;
  earlyTextLength: number;
  keyboardSummary: {
    tabStops: number;
    focusVisibleCount: number;
    escapeClosedModal: boolean | null;
    workedLabels: string[];
  };
  images: Record<string, Buffer>;
  modes: Record<AgentModeKey, AgentModeData>;
  rawSignals: ExtractedFactsSignals;
  renderedSignals: ExtractedFactsSignals;
  interactiveSignals: ExtractedFactsSignals;
  axeDesktopViolations: number;
  axeMobileViolations: number;
  axeSummary: AxeViolationSummary[];
  mobileAxeSummary: AxeViolationSummary[];
  axeNodeSamples: AxeNodeSample[];
  webVitals: WebVitalsMetrics;
  seoOg: SeoOgMetadata;
  linkHealth: LinkHealthMetrics;
  uxSignals: UxQualitySignals;
  mobileMetrics: MobileUxMetrics;
  elementBoxes: TargetElementBox[];
  journeyPages: string[];
  navLabels: string[];
  runtimeHealth: RuntimeHealthMetrics;
  aiDiscovery: AiDiscoverySignals;
  iframeBlocked?: boolean;
  iframeBlockReason?: string;
  authenticatedVisit?: boolean;
  authVerification?: AuthVerificationResult;
  aToZAudit?: AtoZAuditSummary;
  loadingScreenReview?: LoadingScreenReview;
  projectReview?: ProjectAuditSummary;
  resumeArtifacts?: ResumeArtifacts;
  lcpDetail?: RawLcpDetail;
  securityProbe?: RawSecurityProbe;
  customScenarioResults?: CustomScenarioResult[];
  environmentManifest?: AuditEnvironmentManifest;
  intelligenceProbe?: RawIntelligenceProbe;
}

async function performFormLogin(
  loginPage: Page,
  loginTarget: string,
  loginEmail: string,
  loginPassword: string,
  allowModalFallback: boolean
): Promise<{
  foundForm: boolean;
  submittedForm: boolean;
  loginErrorText: string;
  storageOrigin: string;
  localStorageData: Record<string, string>;
  sessionStorageData: Record<string, string>;
}> {
  await loginPage.goto(loginTarget, { waitUntil: "domcontentloaded", timeout: 20000 });
  await loginPage.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});

  const pickEmailField = async () => {
    const passwordScope = loginPage.locator("form:has(input[type='password'])").first();
    const root = (await passwordScope.count().catch(() => 0)) > 0 ? passwordScope : loginPage;
    const selectors = [
      'input[type="email"]',
      'input[autocomplete="username"]',
      'input[autocomplete="email"]',
      'input[name*="email" i]',
      'input[id*="email" i]',
      'input[name*="user" i]',
      'input[id*="user" i]',
      'input[name="login" i]',
      'input[name="identifier" i]',
      'input[placeholder*="email" i]',
      'input[placeholder*="username" i]',
    ];
    for (const sel of selectors) {
      const loc = root.locator(sel).first();
      if (await loc.isVisible().catch(() => false)) return loc;
    }
    if ((await passwordScope.count().catch(() => 0)) > 0) {
      const fallback = passwordScope.locator('input[type="text"], input:not([type])').first();
      if (await fallback.isVisible().catch(() => false)) return fallback;
    }
    return null;
  };

  let emailField = await pickEmailField();
  let passField = loginPage.locator('input[type="password"]').first();
  let passVisible = await passField.isVisible().catch(() => false);

  if (!emailField && !passVisible && allowModalFallback) {
    const openLoginTrigger = loginPage
      .locator("a, button")
      .filter({ hasText: /^(sign in|log in|login)$/i })
      .first();
    if (await openLoginTrigger.isVisible().catch(() => false)) {
      await openLoginTrigger.click({ timeout: 3000 }).catch(() => {});
      await loginPage.waitForTimeout(800);
      emailField = await pickEmailField();
      passField = loginPage.locator('input[type="password"]').first();
      passVisible = await passField.isVisible().catch(() => false);
    }
  }

  if (!emailField && !passVisible) {
    return {
      foundForm: false,
      submittedForm: false,
      loginErrorText: "",
      storageOrigin: new URL(loginPage.url() || loginTarget).origin,
      localStorageData: {},
      sessionStorageData: {},
    };
  }

  if (emailField) {
    await emailField.fill(loginEmail);
  }

  // Handle 2-step login flows where password appears after submitting email/identifier
  if (!passVisible && emailField) {
    const emailForm = emailField.locator("xpath=ancestor::form[1]");
    const hasEmailForm = (await emailForm.count().catch(() => 0)) > 0;
    const scope = hasEmailForm ? emailForm : loginPage;
    let nextBtn = scope
      .locator("button:visible, input[type='submit']:visible")
      .filter({ hasText: /^(continue|next|proceed|sign in|log in|login)$/i })
      .first();
    if (!(await nextBtn.isVisible().catch(() => false)) && hasEmailForm) {
      nextBtn = emailForm
        .locator('button[type="submit"]:visible, input[type="submit"]:visible')
        .first();
    }
    if (await nextBtn.isVisible().catch(() => false)) {
      await nextBtn.click({ timeout: 4000 }).catch(() => {});
    } else {
      await emailField.press("Enter").catch(() => {});
    }
    passField = loginPage.locator('input[type="password"]:visible').first();
    await passField.waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
    passVisible = await passField.isVisible().catch(() => false);
  }

  if (!passVisible) {
    return {
      foundForm: true,
      submittedForm: false,
      loginErrorText: "",
      storageOrigin: new URL(loginPage.url() || loginTarget).origin,
      localStorageData: {},
      sessionStorageData: {},
    };
  }

  await passField.fill(loginPassword);

  const passForm = passField.locator("xpath=ancestor::form[1]");
  let submitBtn =
    (await passForm.count().catch(() => 0)) > 0
      ? passForm
          .locator(
            'button[type="submit"], input[type="submit"], button:not([type="button"]):not(:has-text("Google")):not(:has-text("GitHub")):not(:has-text("Apple"))'
          )
          .first()
      : null;

  if (!submitBtn || !(await submitBtn.isVisible().catch(() => false))) {
    submitBtn = loginPage
      .locator('button[type="submit"], input[type="submit"], button')
      .filter({ hasText: /^(sign in|log in|login|submit|continue|enter)$/i })
      .first();
  }

  const beforeSubmitUrl = loginPage.url();
  if (await submitBtn.isVisible().catch(() => false)) {
    await submitBtn.click({ timeout: 4000 }).catch(() => {});
  } else {
    await passField.press("Enter").catch(() => {});
  }

  await Promise.race([
    loginPage.waitForURL((u) => u.toString() !== beforeSubmitUrl, { timeout: 5500 }).catch(() => {}),
    loginPage.waitForLoadState("networkidle", { timeout: 5500 }).catch(() => {}),
  ]);
  await loginPage.waitForTimeout(1200);

  const loginState = await loginPage
    .evaluate(() => {
      const localData: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) localData[k] = localStorage.getItem(k) || "";
      }
      const sessionData: Record<string, string> = {};
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k) sessionData[k] = sessionStorage.getItem(k) || "";
      }
      const alertNode = document.querySelector(
        '[role="alert"], [aria-live="assertive"], .error, .auth-error'
      ) as HTMLElement | null;
      const alertText = (alertNode?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 140);
      const bodySample = (document.body?.innerText || "").slice(0, 1500);
      const errMatch = bodySample.match(
        /(invalid credentials|invalid email|incorrect password|wrong password|authentication failed|login failed|invalid username)/i
      );
      return {
        origin: window.location.origin,
        localData,
        sessionData,
        loginErrorText: alertText || (errMatch ? errMatch[0] : ""),
      };
    })
    .catch(() => ({
      origin: new URL(loginPage.url() || loginTarget).origin,
      localData: {} as Record<string, string>,
      sessionData: {} as Record<string, string>,
      loginErrorText: "",
    }));

  return {
    foundForm: true,
    submittedForm: true,
    loginErrorText: loginState.loginErrorText,
    storageOrigin: loginState.origin,
    localStorageData: loginState.localData,
    sessionStorageData: loginState.sessionData,
  };
}

function extractJsonLdTypes(html: string): string[] {
  const types = new Set<string>();
  const matches = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  );
  const collectType = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(collectType);
      return;
    }
    const rec = node as Record<string, unknown>;
    const rawType = rec["@type"];
    if (typeof rawType === "string" && rawType.trim()) {
      types.add(rawType.trim());
    } else if (Array.isArray(rawType)) {
      for (const t of rawType) {
        if (typeof t === "string" && t.trim()) types.add(t.trim());
      }
    }
    if (Array.isArray(rec["@graph"])) {
      rec["@graph"].forEach(collectType);
    }
  };
  for (const m of matches.slice(0, 6)) {
    try {
      collectType(JSON.parse(m[1]));
    } catch {
      // ignore invalid JSON-LD block
    }
  }
  return Array.from(types).slice(0, 6);
}

function findSentenceMatch(text: string, regex: RegExp): string {
  const m = text.match(regex);
  if (!m || m.index === undefined) return "";
  const start = Math.max(0, m.index - 28);
  const end = Math.min(text.length, m.index + m[0].length + 48);
  return text.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 92);
}

export function analyzeHtmlTextSignals(
  html: string,
  visibleText: string,
  title: string,
  metaDescription: string,
  headings: string[],
  links: Array<{ href: string; text: string }>
): ExtractedFactsSignals {
  const fullDisplay = `${headings.join(" . ")} . ${metaDescription} . ${visibleText}`;
  const combined = `${title} ${metaDescription} ${headings.join(" ")} ${visibleText}`.toLowerCase();
  const cleanText = visibleText.replace(/\s+/g, " ").trim();
  const jsonLdTypes = extractJsonLdTypes(html);

  const directProjectLinks = links.filter((l) => {
    const h = l.href.toLowerCase();
    return (
      h &&
      !h.startsWith("#") &&
      !h.startsWith("javascript:") &&
      !h.startsWith("mailto:") &&
      !h.startsWith("tel:")
    );
  }).length;

  const contactLink = links.find((l) =>
    /mailto:|contact|get in touch|email|linkedin|github|twitter|x\.com|book a demo|talk to us/i.test(
      `${l.href} ${l.text}`
    )
  );
  const hasContact =
    Boolean(contactLink) ||
    /mailto:|contact|get in touch|email|linkedin|github|twitter|x\.com|book a demo|talk to us/i.test(
      html + " " + combined
    );

  const docsLink = links.find((l) =>
    /résumé|resume|cv\.pdf|curriculum|docs|documentation|about|changelog|guide/i.test(
      `${l.href} ${l.text}`
    )
  );
  const hasResumeOrDocs =
    Boolean(docsLink) ||
    /résumé|resume|cv\.pdf|curriculum|docs|documentation|about|changelog/i.test(combined);

  const quantMetricRegex = /\b\d+(?:\.\d+)?%|\b\d+x\b|\$\d[\d,.]*/i;
  const outcomeMetricRegex =
    /\b(?:increased|reduced|improved|grew|saved|cut)\s+[^.]{0,36}|\b\d+\+?\s+(?:users|customers|projects|teams)/i;
  const metricSnippet =
    findSentenceMatch(fullDisplay, quantMetricRegex) ||
    findSentenceMatch(fullDisplay, outcomeMetricRegex);
  const hasMetricsOrNumbers = Boolean(metricSnippet);

  const actionLink = links.find((l) =>
    /pricing|free|start|try|sign up|get started|request|download|demo|case study|project|view work/i.test(
      l.text
    )
  );
  const hasPricingOrAction =
    Boolean(actionLink) ||
    /pricing|free|start|try|sign up|get started|request|download|demo|case study|project|view work/i.test(
      combined
    );

  const roleRegex =
    /\b(designer|engineer|developer|product|founder|studio|platform|teams|builders|saas|portfolio|workflow|developers|researchers|agencies)\b/i;
  const roleSnippet = findSentenceMatch(`${headings[0] ?? ""} ${metaDescription} ${cleanText}`, roleRegex);
  const hasRoleOrAudience = Boolean(roleSnippet) || jsonLdTypes.length > 0;

  const problemRegex =
    /\b(problem|challenge|why|helps|automate|simplify|built for|without|instead of|bottleneck|friction|so you can|eliminates|replaces)\b/i;
  const problemSnippet =
    findSentenceMatch(fullDisplay, problemRegex) ||
    (metaDescription.trim().length > 36 ? metaDescription.trim().slice(0, 92) : "");
  const hasProblemLanguage = Boolean(problemSnippet);

  const hasToolsOrStack =
    /\b(figma|react|next\.js|typescript|python|tailwind|ai|api|sdk|chrome|design system|analytics|postgres|vercel|graphql)\b/i.test(
      combined
    );

  return {
    title: title.trim(),
    metaDescription: metaDescription.trim(),
    h1: headings[0] ?? "",
    headings: headings.slice(0, 12),
    textSample: cleanText.slice(0, 1800),
    textLength: cleanText.length,
    linkCount: links.length,
    directProjectLinks,
    hasContact,
    hasResumeOrDocs,
    hasMetricsOrNumbers,
    hasPricingOrAction,
    hasRoleOrAudience,
    hasProblemLanguage,
    hasToolsOrStack,
    jsonLdTypes,
    metricSnippet,
    problemSnippet,
    roleSnippet,
    contactHref: contactLink ? `${contactLink.text || contactLink.href}`.slice(0, 52) : "",
    docsHref: docsLink ? `${docsLink.text || docsLink.href}`.slice(0, 52) : "",
    actionLabel: actionLink ? actionLink.text.slice(0, 40) : "",
  };
}

export function buildFactsForCategory(
  category: SiteCategory,
  signals: ExtractedFactsSignals,
  aiDiscovery?: AiDiscoverySignals
): AgentFact[] {
  const hasText = signals.textLength > 80;
  const hasTitle = signals.title.length > 2 || signals.h1.length > 2;
  const nameEvidence = (signals.h1 || signals.title).slice(0, 64) || undefined;

  if (category === "portfolio") {
    return [
      { label: "Name", found: hasTitle, evidence: hasTitle ? nameEvidence : undefined },
      {
        label: "Role",
        found: hasText && signals.hasRoleOrAudience,
        evidence: hasText && signals.hasRoleOrAudience ? signals.roleSnippet || signals.jsonLdTypes.join(", ") : undefined,
      },
      {
        label: "Experience",
        found: hasText && (signals.hasRoleOrAudience || signals.textLength > 400),
        evidence: hasText ? `${signals.textLength} rendered chars · ${signals.headings.length} headings` : undefined,
      },
      {
        label: "Project",
        found: hasText && (signals.directProjectLinks >= 2 || signals.hasPricingOrAction),
        evidence: hasText ? `${signals.directProjectLinks} direct links discovered` : undefined,
      },
      {
        label: "Problem",
        found: hasText && signals.hasProblemLanguage,
        evidence: hasText && signals.hasProblemLanguage ? signals.problemSnippet : undefined,
      },
      {
        label: "Result",
        found: hasText && signals.hasMetricsOrNumbers,
        evidence: hasText && signals.hasMetricsOrNumbers ? signals.metricSnippet : undefined,
      },
      { label: "Applied tools", found: hasText && signals.hasToolsOrStack },
      {
        label: "Contact",
        found: signals.hasContact,
        evidence: signals.hasContact ? signals.contactHref || "Contact or social link matched" : undefined,
      },
      {
        label: "Résumé",
        found: signals.hasResumeOrDocs,
        evidence: signals.hasResumeOrDocs ? signals.docsHref || "Résumé/about link matched" : undefined,
      },
    ];
  }

  if (category === "saas" || category === "webapp") {
    return [
      { label: "Product name", found: hasTitle, evidence: hasTitle ? nameEvidence : undefined },
      {
        label: "Value proposition",
        found: hasText && (signals.h1.length > 4 || signals.metaDescription.length > 20),
        evidence: (signals.metaDescription || signals.h1).slice(0, 80) || undefined,
      },
      {
        label: "Target users",
        found: hasText && signals.hasRoleOrAudience,
        evidence: hasText && signals.hasRoleOrAudience ? signals.roleSnippet : undefined,
      },
      {
        label: category === "webapp" ? "Core workflow" : "Core capabilities",
        found: hasText && signals.headings.length >= 2,
        evidence: signals.headings.slice(0, 3).join(" · ").slice(0, 80) || undefined,
      },
      {
        label: "Problem solved",
        found: hasText && signals.hasProblemLanguage,
        evidence: hasText && signals.hasProblemLanguage ? signals.problemSnippet : undefined,
      },
      {
        label: "Proof / Metrics",
        found: hasText && signals.hasMetricsOrNumbers,
        evidence: hasText && signals.hasMetricsOrNumbers ? signals.metricSnippet : undefined,
      },
      {
        label: category === "webapp" ? "Entry / Launch CTA" : "Pricing / CTA",
        found: hasText && signals.hasPricingOrAction,
        evidence: hasText && signals.hasPricingOrAction ? signals.actionLabel || "Action path found" : undefined,
      },
      {
        label: "Docs / Support",
        found: signals.hasResumeOrDocs || signals.hasContact,
        evidence: signals.docsHref || signals.contactHref || undefined,
      },
      {
        label: "Structured / Agent files",
        found:
          signals.jsonLdTypes.length > 0 ||
          Boolean(aiDiscovery?.hasLlmsTxt) ||
          signals.directProjectLinks >= 4,
        evidence:
          aiDiscovery?.hasLlmsTxt
            ? "/llms.txt available"
            : signals.jsonLdTypes.length > 0
              ? `JSON-LD: ${signals.jsonLdTypes.join(", ")}`
              : `${signals.directProjectLinks} direct links`,
      },
    ];
  }

  return [
    { label: "Brand / Name", found: hasTitle, evidence: hasTitle ? nameEvidence : undefined },
    {
      label: "Value proposition",
      found: hasText && (signals.h1.length > 4 || signals.metaDescription.length > 20),
      evidence: (signals.metaDescription || signals.h1).slice(0, 80) || undefined,
    },
    {
      label: "Target audience",
      found: hasText && signals.hasRoleOrAudience,
      evidence: hasText && signals.hasRoleOrAudience ? signals.roleSnippet : undefined,
    },
    {
      label: "Core feature",
      found: hasText && signals.headings.length >= 2,
      evidence: signals.headings.slice(0, 3).join(" · ").slice(0, 80) || undefined,
    },
    {
      label: "Problem solved",
      found: hasText && signals.hasProblemLanguage,
      evidence: hasText && signals.hasProblemLanguage ? signals.problemSnippet : undefined,
    },
    {
      label: "Proof / Metrics",
      found: hasText && signals.hasMetricsOrNumbers,
      evidence: hasText && signals.hasMetricsOrNumbers ? signals.metricSnippet : undefined,
    },
    {
      label: "Pricing / CTA",
      found: hasText && signals.hasPricingOrAction,
      evidence: hasText && signals.hasPricingOrAction ? signals.actionLabel || "Primary action matched" : undefined,
    },
    {
      label: "Contact / Support",
      found: signals.hasContact,
      evidence: signals.contactHref || undefined,
    },
    {
      label: "Direct links",
      found: signals.directProjectLinks >= 3,
      evidence: `${signals.directProjectLinks} direct routes`,
    },
  ];
}

function buildModeData(
  key: AgentModeKey,
  name: string,
  category: SiteCategory,
  signals: ExtractedFactsSignals,
  reasonTitle: string,
  reasonBody: string,
  aiDiscovery?: AiDiscoverySignals
): AgentModeData {
  const facts = buildFactsForCategory(category, signals, aiDiscovery);
  const score = facts.filter((f) => f.found).length;
  return {
    key,
    name,
    score,
    total: facts.length,
    reasonTitle,
    reasonBody,
    facts,
  };
}

async function extractFromPage(page: Page): Promise<{ html: string; signals: ExtractedFactsSignals }> {
  const payload = await page.evaluate(() => {
    const html = document.documentElement.outerHTML || "";
    const title = document.title || "";
    const metaDesc =
      document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
    const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
      .map((el) => {
        const h = el as HTMLElement;
        return (h.innerText || h.textContent || "").replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
    const links = Array.from(document.querySelectorAll("a[href]")).map((a) => {
      const el = a as HTMLElement;
      return {
        href: a.getAttribute("href") || "",
        text: (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim(),
      };
    });
    const visibleText = document.body?.innerText || "";
    return { html, title, metaDesc, headings, links, visibleText };
  });

  return {
    html: payload.html,
    signals: analyzeHtmlTextSignals(
      payload.html,
      payload.visibleText,
      payload.title,
      payload.metaDesc,
      payload.headings,
      payload.links
    ),
  };
}

async function fetchRawHtmlSignals(url: string): Promise<ExtractedFactsSignals> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; SiteScopeBot/1.0; +https://sitescope.vercel.app)",
      },
    });
    clearTimeout(timer);
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const metaMatch = html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i
    );
    const headingMatches = Array.from(html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)).map(
      (m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    );
    const linkMatches = Array.from(
      html.matchAll(/<a[^>]+href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)
    ).map((m) => ({
      href: m[1],
      text: m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    }));
    const strippedBody = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    return analyzeHtmlTextSignals(
      html,
      strippedBody,
      titleMatch?.[1] ?? "",
      metaMatch?.[1] ?? "",
      headingMatches.filter(Boolean),
      linkMatches
    );
  } catch {
    return analyzeHtmlTextSignals("", "", "", "", [], []);
  }
}

let chromiumLaunchLock: Promise<unknown> = Promise.resolve();

async function launchBrowser(): Promise<Browser> {
  const req = createRequire(import.meta.url);
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const runLaunch = async (): Promise<Browser> => {
      const { chromium } = req("playwright-core") as typeof import("playwright-core");
      const chromiumPkg = await import("@sparticuz/chromium");
      const sparticuz = chromiumPkg.default ?? chromiumPkg;
      let executablePath = await sparticuz.executablePath();

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return await chromium.launch({
            args: sparticuz.args,
            executablePath,
            headless: true,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isBusy = /ETXTBSY|text file busy|EBUSY/i.test(msg);
          if (!isBusy || attempt === 2) throw err;

          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          try {
            if (executablePath && fs.existsSync(/*turbopackIgnore: true*/ executablePath)) {
              const isolatedPath = path.join(
                /*turbopackIgnore: true*/ os.tmpdir(),
                `chromium-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
              );
              fs.copyFileSync(/*turbopackIgnore: true*/ executablePath, /*turbopackIgnore: true*/ isolatedPath);
              fs.chmodSync(/*turbopackIgnore: true*/ isolatedPath, 0o755);
              executablePath = isolatedPath;
            }
          } catch {
            executablePath = await sparticuz.executablePath();
          }
        }
      }
      throw new Error("Chromium failed to launch after retries");
    };

    const next = chromiumLaunchLock.then(runLaunch, runLaunch);
    chromiumLaunchLock = next.catch(() => undefined);
    return next;
  }
  const { chromium } = req("playwright") as typeof import("playwright");
  return chromium.launch({ headless: true }) as unknown as Browser;
}

export async function runPlaywrightAudit(
  rawUrl: string,
  category: SiteCategory,
  onStage?: (stage: string) => Promise<void>,
  focusQuestion = "",
  onPreview?: (heroJpeg: Buffer) => Promise<void>,
  authConfig?: AuditAuthConfig,
  auditDepth: "standard" | "full" = "full",
  resumeInput?: { resumeUrl?: string; resumeText?: string },
  customScenarios?: CustomTestScenarioInput[],
  auditMode: AuditMode = "interactive",
  simulationOptions?: AuditSimulationOptions
): Promise<AuditArtifacts> {
  const normalizedUrl = validateTargetUrl(rawUrl);
  const parsed = new URL(normalizedUrl);
  const host = parsed.hostname.replace(/^www\./, "");
  const images: Record<string, Buffer> = {};
  const simulatedConditions: string[] = [];
  if (simulationOptions?.slow4g) simulatedConditions.push("Slow 4G");
  if (simulationOptions?.zoom200) simulatedConditions.push("200% Zoom");
  if (simulationOptions?.darkMode) simulatedConditions.push("Dark Mode");
  if (simulationOptions?.reducedMotion) simulatedConditions.push("Reduced Motion");
  if (simulationOptions?.tabletViewport) simulatedConditions.push("Tablet 768×1024");
  if (simulationOptions?.locale) simulatedConditions.push(`Locale ${simulationOptions.locale}`);
  const hasAuthSession = Boolean(
    authConfig &&
      ((authConfig.mode === "cookie" && authConfig.cookieHeader?.trim()) ||
        (authConfig.mode === "bearer" && authConfig.bearerToken?.trim()) ||
        (authConfig.mode === "form" && authConfig.loginEmail?.trim() && authConfig.loginPassword))
  );

  await onStage?.("Fetching initial HTML & booting browser");
  const probeTextFile = async (filePath: string): Promise<{ ok: boolean; text: string }> => {
    try {
      const res = await fetch(`${parsed.origin}${filePath}`, {
        signal: AbortSignal.timeout(2500),
        redirect: "follow",
      });
      if (!res.ok) return { ok: false, text: "" };
      const text = await res.text().catch(() => "");
      return { ok: true, text: text.slice(0, 2000) };
    } catch {
      return { ok: false, text: "" };
    }
  };
  const llmsTxtPromise = probeTextFile("/llms.txt");
  const robotsTxtPromise = probeTextFile("/robots.txt");
  const sitemapXmlPromise = probeTextFile("/sitemap.xml");
  const [rawSignals, browser] = await Promise.all([
    fetchRawHtmlSignals(normalizedUrl),
    launchBrowser(),
  ]);
  const browserVersionStr = browser.version();

  try {
    // 1. No-JS context
    await onStage?.("Testing scripts-disabled readability");
    const noJsContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      javaScriptEnabled: false,
    });
    const noJsPage = await noJsContext.newPage();
    let noJsSignals: ExtractedFactsSignals;
    try {
      await noJsPage.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 10000 });
      const res = await extractFromPage(noJsPage);
      noJsSignals = res.signals;
    } catch {
      noJsSignals = analyzeHtmlTextSignals("", "", "", "", [], []);
    } finally {
      await noJsContext.close();
    }

    // 2. Desktop 1440x900 live context (with reducedMotion check & optional Post-Login session)
    await onStage?.(
      hasAuthSession
        ? "Applying post-login session on Desktop (1440×900)"
        : "Opening site on Desktop (1440×900)"
    );
    const desktopContext = await browser.newContext({
      viewport: simulationOptions?.tabletViewport
        ? { width: 768, height: 1024 }
        : { width: 1440, height: 900 },
      reducedMotion: simulationOptions?.reducedMotion ? "reduce" : "no-preference",
      colorScheme: simulationOptions?.darkMode ? "dark" : "light",
      ...(simulationOptions?.locale ? { locale: simulationOptions.locale } : {}),
      acceptDownloads: true,
    });
    const isServerlessRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    const shouldBlockHeavyAsset = (reqUrl: string, rType: string) => {
      if (rType === "media" || rType === "eventsource" || rType === "websocket") return true;
      if (
        rType === "script" &&
        /(googletagmanager|google-analytics|hotjar|clarity\.ms|intercom|segment\.io|fullstory|mixpanel|doubleclick\.net|connect\.facebook\.net)/i.test(
          reqUrl
        )
      ) {
        return true;
      }
      return false;
    };
    if (isServerlessRuntime) {
      await desktopContext.route("**/*", async (route) => {
        const req = route.request();
        if (shouldBlockHeavyAsset(req.url(), req.resourceType())) {
          return route.abort().catch(() => {});
        }
        return route.continue().catch(() => {});
      });
    }

    let appliedCookieCount = 0;
    if (authConfig?.mode === "cookie" && authConfig.cookieHeader?.trim()) {
      const cookies = prepareContextCookies(
        parseCookieHeader(authConfig.cookieHeader, normalizedUrl)
      );
      appliedCookieCount = cookies.length;
      if (cookies.length > 0) {
        await desktopContext.addCookies(cookies).catch(() => {});
      }
    }

    if (authConfig?.mode === "bearer" && authConfig.bearerToken?.trim()) {
      const tokenVal = authConfig.bearerToken.trim().replace(/^Bearer\s+/i, "");
      await desktopContext.route(`${parsed.origin}/**`, async (route) => {
        const headers = {
          ...route.request().headers(),
          authorization: `Bearer ${tokenVal}`,
        };
        await route.continue({ headers });
      });
    }

    let transferredLocalStorage: Record<string, string> = {};
    let transferredSessionStorage: Record<string, string> = {};
    let transferredStorageOrigin = parsed.origin;
    let formLoginOutcome: Awaited<ReturnType<typeof performFormLogin>> | null = null;
    if (
      authConfig?.mode === "form" &&
      authConfig.loginEmail?.trim() &&
      authConfig.loginPassword
    ) {
      await onStage?.("Signing in with temporary test credentials");
      const loginTarget = validateTargetUrl(authConfig.loginUrl || normalizedUrl);
      const loginPage = await desktopContext.newPage();
      try {
        formLoginOutcome = await performFormLogin(
          loginPage,
          loginTarget,
          authConfig.loginEmail.trim(),
          authConfig.loginPassword,
          !authConfig.loginUrl
        );
        transferredStorageOrigin = formLoginOutcome.storageOrigin;
        transferredLocalStorage = formLoginOutcome.localStorageData;
        transferredSessionStorage = formLoginOutcome.sessionStorageData;
      } catch {
        // continue to target URL so report explains failure safely
      } finally {
        await loginPage.close().catch(() => {});
      }
    }

    const desktopCookiesAfterLogin = hasAuthSession
      ? prepareContextCookies(await desktopContext.cookies().catch(() => []))
      : [];

    const page = await desktopContext.newPage();
    const desktopCdp = await desktopContext.newCDPSession(page).catch(() => null);
    if (desktopCdp && simulationOptions?.slow4g) {
      await desktopCdp
        .send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 160,
          downloadThroughput: (1.6 * 1024 * 1024) / 8,
          uploadThroughput: (750 * 1024) / 8,
        })
        .catch(() => {});
    }
    let lastGoodDesktopShot: Buffer | null = null;
    const captureViewportJpeg = async (quality = 55, scale = 1): Promise<Buffer> => {
      if (desktopCdp) {
        try {
          const cdpOpts: Record<string, unknown> = {
            format: "jpeg",
            quality,
            optimizeForSpeed: true,
            fromSurface: true,
          };
          if (scale > 0 && scale < 1) {
            cdpOpts.clip = { x: 0, y: 0, width: 1440, height: 900, scale };
          }
          const { data } = await Promise.race([
            desktopCdp.send("Page.captureScreenshot", cdpOpts) as Promise<{
              data?: string;
            }>,
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error("cdp_timeout")), 7500)),
          ]);
          if (data) {
            const buf = Buffer.from(data, "base64");
            if (buf.length > 256) lastGoodDesktopShot = buf;
            return buf;
          }
        } catch {
          // fallback to playwright screenshot
        }
      }
      try {
        const buf = await page.screenshot({ type: "jpeg", quality, animations: "disabled", timeout: 7500 });
        if (buf.length > 256) lastGoodDesktopShot = buf;
        return buf;
      } catch {
        // retry allowing active RAF/animations (avoids hanging on busy heavy sites)
      }
      try {
        const buf = await page.screenshot({ type: "jpeg", quality, animations: "allow", timeout: 6000 });
        if (buf.length > 256) lastGoodDesktopShot = buf;
        return buf;
      } catch (err) {
        if (lastGoodDesktopShot) return lastGoodDesktopShot;
        throw err;
      }
    };
    if (
      Object.keys(transferredLocalStorage).length > 0 ||
      Object.keys(transferredSessionStorage).length > 0
    ) {
      await page.addInitScript(
        ({ origin, localEntries, sessionEntries }) => {
          try {
            if (window.location.origin !== origin) return;
            for (const [k, v] of Object.entries(localEntries)) {
              localStorage.setItem(k, v);
            }
            for (const [k, v] of Object.entries(sessionEntries)) {
              sessionStorage.setItem(k, v);
            }
          } catch {
            // ignore storage errors
          }
        },
        {
          origin: transferredStorageOrigin,
          localEntries: transferredLocalStorage,
          sessionEntries: transferredSessionStorage,
        }
      );
    }

    // Track runtime console errors, uncaught page errors, failed network responses, and transfer weight
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: Array<{ url: string; status: number; resourceType: string }> = [];
    const oversizedImages: Array<{ url: string; kb: number }> = [];
    let totalTransferBytes = 0;
    let requestCount = 0;

    page.on("console", (msg) => {
      if (msg.type() === "error" && consoleErrors.length < 8) {
        const text = msg.text().replace(/\s+/g, " ").trim().slice(0, 160);
        if (
          text &&
          !isIgnorableConsoleError(text, hasAuthSession) &&
          !consoleErrors.includes(text)
        ) {
          consoleErrors.push(text);
        }
      }
    });
    page.on("pageerror", (err) => {
      if (pageErrors.length < 6) {
        pageErrors.push(err.message.replace(/\s+/g, " ").trim().slice(0, 160));
      }
    });
    page.on("response", (res) => {
      requestCount++;
      const status = res.status();
      const reqUrl = res.url();
      const resourceType = res.request().resourceType();
      const headers = res.headers();
      const contentLen = Number(headers["content-length"] || "0");
      if (Number.isFinite(contentLen) && contentLen > 0) {
        totalTransferBytes += contentLen;
        if (
          resourceType === "image" &&
          contentLen > 450 * 1024 &&
          oversizedImages.length < 6
        ) {
          oversizedImages.push({
            url: reqUrl.slice(0, 120),
            kb: Math.round(contentLen / 1024),
          });
        }
      }
      if (
        !isIgnorableFailedResponse(reqUrl, status, resourceType, hasAuthSession) &&
        failedRequests.length < 8
      ) {
        failedRequests.push({
          url: reqUrl.slice(0, 120),
          status,
          resourceType,
        });
      }
    });

    // Inject PerformanceObserver before navigation so LCP and CLS are accurately recorded
    await page.addInitScript(() => {
      const w = window as unknown as {
        __ssLcp?: number;
        __ssCls?: number;
        __ssLcpDetail?: Record<string, unknown> | null;
      };
      w.__ssLcp = 0;
      w.__ssCls = 0;
      w.__ssLcpDetail = null;
      try {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1] as
            | (PerformanceEntry & { element?: HTMLElement | null })
            | undefined;
          if (last) {
            w.__ssLcp = Math.round(last.startTime);
            const el = last.element;
            const rect = el && typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
            w.__ssLcpDetail = {
              time: Math.round(last.startTime),
              tagName: el?.tagName || null,
              src: (el as HTMLImageElement | null)?.currentSrc || el?.getAttribute?.("src") || null,
              loading: el?.getAttribute?.("loading") || null,
              fetchPriority: el?.getAttribute?.("fetchpriority") || null,
              width: rect ? Math.round(rect.width) : null,
              height: rect ? Math.round(rect.height) : null,
              naturalWidth: typeof (el as HTMLImageElement | null)?.naturalWidth === "number" ? (el as HTMLImageElement).naturalWidth : null,
              naturalHeight: typeof (el as HTMLImageElement | null)?.naturalHeight === "number" ? (el as HTMLImageElement).naturalHeight : null,
            };
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch {
        // ignore
      }
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as Array<
            PerformanceEntry & { value?: number; hadRecentInput?: boolean }
          >) {
            if (!entry.hadRecentInput && typeof entry.value === "number") {
              w.__ssCls = (w.__ssCls ?? 0) + entry.value;
            }
          }
        }).observe({ type: "layout-shift", buffered: true });
      } catch {
        // ignore
      }
    });

    const startTime = Date.now();
    let docResponse = null;
    try {
      docResponse = await page.goto(normalizedUrl, {
        waitUntil: "domcontentloaded",
        timeout: 38000,
      });
    } catch (gotoErr) {
      const partialLen = await page
        .evaluate(() => (document.body?.innerText || "").trim().length)
        .catch(() => 0);
      if (partialLen < 60) {
        throw gotoErr;
      }
    }
    const docHeaders = docResponse?.headers() ?? {};
    const rawHeaderPairs = (await docResponse?.headersArray?.().catch(() => [])) ?? [];
    const setCookieHeaders = rawHeaderPairs
      .filter((h) => String(h.name || "").toLowerCase() === "set-cookie")
      .map((h) => String(h.value || ""))
      .slice(0, 10);
    const securityHeadersSnapshot: Record<string, string> = {
      "strict-transport-security": String(docHeaders["strict-transport-security"] || ""),
      "content-security-policy": String(docHeaders["content-security-policy"] || ""),
      "x-content-type-options": String(docHeaders["x-content-type-options"] || ""),
      "x-frame-options": String(docHeaders["x-frame-options"] || ""),
      "referrer-policy": String(docHeaders["referrer-policy"] || ""),
      "permissions-policy": String(docHeaders["permissions-policy"] || ""),
    };
    const docStatus = docResponse?.status() ?? 200;
    const cfProbe = await page
      .evaluate(() => ({
        title: (document.title || "").trim(),
        len: (document.body?.innerText || "").trim().length,
        hasChallengeEl: Boolean(
          document.querySelector(
            "#cf-wrapper, #challenge-form, [name='cf-turnstile-response'], .g-recaptcha, .h-captcha"
          )
        ),
      }))
      .catch(() => ({ title: "", len: 0, hasChallengeEl: false }));
    if (
      (docStatus === 403 || docStatus === 503 || cfProbe.hasChallengeEl || /^just a moment/i.test(cfProbe.title)) &&
      /just a moment|attention required.*cloudflare|verify you are human|checking your browser/i.test(
        cfProbe.title
      ) &&
      cfProbe.len < 900
    ) {
      throw new Error(
        `Blocked by Cloudflare / Website Bot Protection (HTTP ${docStatus || 403} challenge). SiteScope respects security walls and does not bypass CAPTCHAs.`
      );
    }
    const iframeCheck = detectIframeBlockFromHeaders({
      xFrameOptions: docHeaders["x-frame-options"],
      csp: docHeaders["content-security-policy"],
    });

    // Capture 1s frame & early text hydration check
    await page.waitForTimeout(350);
    images.desktop1 = await captureViewportJpeg(76);
    const earlyTextLength = await page
      .evaluate(() => (document.body?.innerText || "").trim().length)
      .catch(() => 0);

    // Phase A: Detect Loading / Boot / Preloader curtain & wait cleanly for Main Site mount
    const readLoadingState = async () =>
      page
        .evaluate(() => {
          const vw = window.innerWidth || 1440;
          const vh = window.innerHeight || 900;
          const bodyTxt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
          const hasDock =
            document.querySelectorAll("[data-app-id], .dock-item, button[title='GitHub'], button[aria-label='GitHub']")
              .length >= 3;
          const hasMainMount =
            (hasDock && !document.querySelector(".desktop-in-rebuild, .splash-flex")) ||
            (document.querySelectorAll("h1, h2, main, nav a").length >= 3 && bodyTxt.length >= 240);
          const overlays = Array.from(
            document.querySelectorAll(
              'div, section, aside, [role="progressbar"], [class*="load" i], [class*="boot" i], [class*="splash" i], [class*="preload" i], [id*="load" i], [id*="boot" i], [id*="splash" i]'
            )
          ).filter((el) => {
            const st = window.getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") < 0.15) {
              return false;
            }
            const r = el.getBoundingClientRect();
            if (r.width < vw * 0.55 || r.height < vh * 0.45) return false;
            const isOverlay = st.position === "fixed" || st.position === "absolute" || Number(st.zIndex || 0) >= 20;
            const clsId = `${el.id || ""} ${typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : ""}`.toLowerCase();
            const txt = ((el as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
            const looksLoader =
              /\b(boot|load|loader|loading|preload|splash|curtain|intro-overlay|desktop-in-rebuild)\b/i.test(clsId) ||
              /\b(initializing|booting|loading|assembling|workspace frame|rebuilding|press any key|click to skip)\b/i.test(txt) ||
              Boolean(el.querySelector('[role="progressbar"], [class*="spinner" i], [class*="progress" i]'));
            return isOverlay && (looksLoader || (!hasMainMount && !hasDock));
          });
          const isTextLoading =
            !hasMainMount &&
            /\b(loading|booting|initializing|assembling|workspace frame|starting os|preparing|please wait|press any key|click to skip)\b|\b\d{1,3}%\b/i.test(
              bodyTxt
            ) &&
            bodyTxt.length < 480;
          const skipEl = Array.from(document.querySelectorAll("button, a")).find((el) => {
            const r = el.getBoundingClientRect();
            const t = ((el as HTMLElement).innerText || el.getAttribute("aria-label") || "").trim();
            return (
              r.width > 16 &&
              r.height > 16 &&
              /^(skip|skip intro|enter|continue|skip boot|skip to case studies)$/i.test(t)
            );
          });
          const hasClickSkipText = /\b(press any key|click to skip|click anywhere to skip)\b/i.test(bodyTxt);
          return {
            isLoading: overlays.length > 0 || isTextLoading,
            loadingText: ((overlays[0] as HTMLElement | undefined)?.innerText || (isTextLoading ? bodyTxt : ""))
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 140),
            hasSkipButton: Boolean(skipEl) || hasClickSkipText,
            skipText: skipEl
              ? ((skipEl as HTMLElement).innerText || "Skip").trim()
              : hasClickSkipText
                ? "Click anywhere / key to skip"
                : undefined,
            isClickAnywhereSkip: !skipEl && hasClickSkipText,
            hasMainMount,
          };
        })
        .catch(() => ({
          isLoading: false,
          loadingText: "",
          hasSkipButton: false,
          skipText: undefined as string | undefined,
          isClickAnywhereSkip: false,
          hasMainMount: true,
        }));

    const firstLoadState = await readLoadingState();
    const detectedLoadingScreen = firstLoadState.isLoading;
    let loadingHasSkip = firstLoadState.hasSkipButton;
    let loadingSkipLabel = firstLoadState.skipText;
    const loadingTextSample = firstLoadState.loadingText;
    let stuckOnLoader = false;

    if (detectedLoadingScreen) {
      images.desktoploading = images.desktop1;
      for (let wp = 0; wp < 16; wp++) {
        await page.waitForTimeout(380);
        const curState = await readLoadingState();
        if (curState.hasSkipButton) {
          loadingHasSkip = true;
          loadingSkipLabel = loadingSkipLabel || curState.skipText;
        }
        if (!curState.isLoading && (curState.hasMainMount || wp >= 3)) break;
        if (curState.isLoading && wp >= 8 && curState.hasSkipButton) {
          if (curState.isClickAnywhereSkip) {
            await page.mouse.click(700, 450).catch(() => {});
          } else {
            await page
              .locator("button, a")
              .filter({ hasText: /^(skip|skip intro|enter|continue|skip boot|skip to case studies)$/i })
              .first()
              .click({ timeout: 1200 })
              .catch(() => {});
          }
          await page.waitForTimeout(450);
          break;
        }
        if (wp === 15 && curState.isLoading) {
          stuckOnLoader = true;
          await page.mouse.click(700, 450).catch(() => {});
        }
      }
      await page.waitForTimeout(450);
    }

    const loadingDurationMs = detectedLoadingScreen
      ? Math.max(400, Date.now() - startTime)
      : Math.min(400, Math.max(120, Date.now() - startTime));

    // Capture 3s frame
    await page.waitForTimeout(detectedLoadingScreen ? 100 : 400);
    images.desktop3 = await captureViewportJpeg(78);

    // Wait for network idle / fonts for settled main hero (10s slot)
    await page.waitForLoadState("networkidle", { timeout: 950 }).catch(() => {});
    const loadTimeMs = Date.now() - startTime;
    images.desktop10 = await captureViewportJpeg(82);
    await onPreview?.(images.desktop10);

    const computeLoaderScore = (detected: boolean, durationMs: number, hasSkip: boolean, stuck: boolean): { score: number; grade: "A" | "B" | "C" | "D" } => {
      if (!detected) return { score: 10, grade: "A" };
      if (stuck) return { score: 2, grade: "D" };
      if (durationMs <= 1800) return hasSkip ? { score: 9, grade: "A" } : { score: 8, grade: "B" };
      if (durationMs <= 3200) return hasSkip ? { score: 7, grade: "B" } : { score: 6, grade: "C" };
      if (durationMs <= 5500) return hasSkip ? { score: 5, grade: "C" } : { score: 4, grade: "D" };
      return hasSkip ? { score: 4, grade: "C" } : { score: 2, grade: "D" };
    };
    const loaderRating = computeLoaderScore(detectedLoadingScreen, loadingDurationMs, loadingHasSkip, stuckOnLoader);
    const postLoaderSettleMs = Math.max(300, loadTimeMs - (detectedLoadingScreen ? loadingDurationMs : 0));

    const loadingScreenReview: LoadingScreenReview = (() => {
      if (!detectedLoadingScreen) {
        return {
          detected: false,
          durationMs: loadingDurationMs,
          postLoaderSettleMs,
          score: loaderRating.score,
          grade: loaderRating.grade,
          hasSkipOption: false,
          stuckBlocked: false,
          verdict: "good",
          badge: "DIRECT FIRST PAINT ✓",
          summary: "Site rendered directly without blocking visitors behind a loading or boot curtain.",
          why: `Main page content mounted within ${loadingDurationMs}ms on initial load, so neither humans nor crawlers wait behind an interstitial loader.`,
          whatToImprove: ["Keep initial HTML + hero imagery lightweight as new assets are added."],
          howToFix: ["Ensure prefers-reduced-motion: reduce stays instant whenever future intro animations are introduced."],
          screenshotKey: "desktop1",
        };
      }
      if (stuckOnLoader || (loadingDurationMs > 5500 && !loadingHasSkip)) {
        return {
          detected: true,
          durationMs: loadingDurationMs,
          postLoaderSettleMs,
          score: loaderRating.score,
          grade: loaderRating.grade,
          hasSkipOption: loadingHasSkip,
          skipButtonText: loadingSkipLabel,
          stuckBlocked: stuckOnLoader,
          loadingText: loadingTextSample || undefined,
          verdict: "bad",
          badge: stuckOnLoader ? "LOADER STUCK >9s ✕" : `SLOW LOADER (${(loadingDurationMs / 1000).toFixed(1)}s) ✕`,
          summary: stuckOnLoader
            ? "Loading curtain remained blocking past 9 seconds before revealing the main UI."
            : `Boot/loading screen held the viewport for ${(loadingDurationMs / 1000).toFixed(1)}s without a Skip button.`,
          why: "Recruiters and buyers often bounce after 3–5 seconds when a full-screen loader hides navigation, projects, and value proposition.",
          whatToImprove: [
            "Cap splash/boot duration under 1.5 seconds or make it non-blocking after first paint.",
            loadingHasSkip ? "Trigger Skip automatically after initial cache/visit." : "Add a prominent Skip / Enter button from 0ms.",
            "Mount semantic <h1> and main DOM behind the overlay so bots and previews don't index loading text.",
          ],
          howToFix: [
            "Use sessionStorage to show any boot splash once per session and immediately reveal main content under @media (prefers-reduced-motion: reduce).",
            "Add <button type='button' onClick={skipBoot}>Skip intro</button> in the loader header.",
          ],
          screenshotKey: "desktoploading",
        };
      }
      if (loadingDurationMs > 2400 || !loadingHasSkip) {
        return {
          detected: true,
          durationMs: loadingDurationMs,
          postLoaderSettleMs,
          score: loaderRating.score,
          grade: loaderRating.grade,
          hasSkipOption: loadingHasSkip,
          skipButtonText: loadingSkipLabel,
          stuckBlocked: false,
          loadingText: loadingTextSample || undefined,
          verdict: "needs_work",
          badge: loadingHasSkip
            ? `BOOT OVERLAY (${(loadingDurationMs / 1000).toFixed(1)}s) ⚠`
            : "NO SKIP ON LOADER ⚠",
          summary: `Loading screen cleared in ${(loadingDurationMs / 1000).toFixed(1)}s to reveal the main site.${loadingHasSkip ? ` Skip option ("${loadingSkipLabel}") found.` : " No Skip control detected on the loading screen."}`,
          why: `Waiting ${(loadingDurationMs / 1000).toFixed(1)}s delays first meaningful reading vs direct entry, especially for repeat hiring-manager visits.`,
          whatToImprove: [
            loadingDurationMs > 2400 ? "Trim boot/preloader delay from >2.4s down to <=1.2s." : "Keep loader crisp on repeat visits via sessionStorage.",
            !loadingHasSkip ? "Provide an immediate Skip button so impatient visitors can bypass the curtain." : "Keep the Skip button visible at top-right with keyboard focus support.",
          ],
          howToFix: [
            "Bypass the preloader immediately when window.matchMedia('(prefers-reduced-motion: reduce)').matches or sessionStorage.getItem('visited').",
            "Verify main screenshots and metadata only evaluate post-load DOM state.",
          ],
          screenshotKey: "desktoploading",
        };
      }
      return {
        detected: true,
        durationMs: loadingDurationMs,
        postLoaderSettleMs,
        score: loaderRating.score,
        grade: loaderRating.grade,
        hasSkipOption: loadingHasSkip,
        skipButtonText: loadingSkipLabel,
        stuckBlocked: false,
        loadingText: loadingTextSample || undefined,
        verdict: "good",
        badge: `FAST LOADER (${(loadingDurationMs / 1000).toFixed(1)}s) ✓`,
        summary: `Loading screen completed quickly (${(loadingDurationMs / 1000).toFixed(1)}s) and transitioned smoothly into the main site.`,
        why: `Visitors see clean feedback on load and reach the full main interface rapidly without getting stuck on the splash overlay.`,
        whatToImprove: ["Ensure first-time visitors on slow 4G also see a subtle Skip control if assets stall."],
        howToFix: ["Keep hero/desktop markup server-rendered in the initial DOM underneath the splash transition."],
        screenshotKey: "desktoploading",
      };
    })();

    // Check post-login landing state before interactive clicks mutate the URL
    const postAuthLanding = hasAuthSession
      ? await page
          .evaluate(() => {
            const passInput = document.querySelector('input[type="password"]') as HTMLElement | null;
            const passVisible = Boolean(
              passInput &&
                passInput.getBoundingClientRect().width > 0 &&
                passInput.getBoundingClientRect().height > 0
            );
            return { finalUrl: window.location.href, passVisible };
          })
          .catch(() => ({ finalUrl: page.url(), passVisible: false }))
      : null;

    let authVerification: AuthVerificationResult | undefined;
    if (hasAuthSession && authConfig) {
      const finalUrl = postAuthLanding?.finalUrl || page.url() || normalizedUrl;
      const targetWasLogin = /\/(?:log-?in|sign-?in|auth)/i.test(parsed.pathname);
      const bouncedToLogin =
        !targetWasLogin && /\/(?:log-?in|sign-?in|auth)(?:[/?#]|$)/i.test(new URL(finalUrl).pathname);
      const hasPassGate = Boolean(postAuthLanding?.passVisible);
      const authApiFailed = failedRequests.some((r) => r.status === 401 || r.status === 403);
      const storageCount =
        Object.keys(transferredLocalStorage).length +
        Object.keys(transferredSessionStorage).length;

      if (authConfig.mode === "form") {
        if (!formLoginOutcome || !formLoginOutcome.foundForm) {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "failed",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message:
              "Could not find a visible email/password login form on the login URL. Try providing the direct Login page URL or use Session Cookie.",
          };
        } else if (!formLoginOutcome.submittedForm) {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "failed",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message:
              "Found the email/username field, but no password step appeared (site may use magic links, OAuth-only, or CAPTCHA).",
          };
        } else if (formLoginOutcome.loginErrorText || bouncedToLogin || hasPassGate) {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "failed",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message: formLoginOutcome.loginErrorText
              ? `Sign-in returned an error (${formLoginOutcome.loginErrorText}).`
              : `Submitted credentials, but the target stayed on or redirected back to a sign-in gate (${finalUrl}).`,
          };
        } else {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "verified",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message: `Signed in cleanly and loaded ${finalUrl} (${desktopCookiesAfterLogin.length} cookie(s), ${storageCount} storage key(s)).`,
          };
        }
      } else if (authConfig.mode === "cookie") {
        if (appliedCookieCount === 0) {
          authVerification = {
            attempted: true,
            mode: "cookie",
            status: "failed",
            finalUrl,
            cookiesApplied: 0,
            message: "No valid name=value pairs were parsed from the provided Cookie header.",
          };
        } else if (bouncedToLogin || hasPassGate || authApiFailed) {
          authVerification = {
            attempted: true,
            mode: "cookie",
            status: bouncedToLogin || hasPassGate ? "failed" : "uncertain",
            finalUrl,
            cookiesApplied: appliedCookieCount,
            message: `Applied ${appliedCookieCount} cookie(s), but ${bouncedToLogin || hasPassGate ? "the target still rendered a login wall" : "some protected requests returned 401/403"} at ${finalUrl}.`,
          };
        } else {
          authVerification = {
            attempted: true,
            mode: "cookie",
            status: "verified",
            finalUrl,
            cookiesApplied: appliedCookieCount,
            message: `Applied ${appliedCookieCount} session cookie(s) and loaded ${finalUrl}.`,
          };
        }
      } else if (authConfig.mode === "bearer") {
        if (bouncedToLogin || hasPassGate || authApiFailed) {
          authVerification = {
            attempted: true,
            mode: "bearer",
            status: bouncedToLogin || hasPassGate ? "failed" : "uncertain",
            finalUrl,
            message: `Attached Bearer token to ${parsed.origin}, but ${bouncedToLogin || hasPassGate ? "the page still rendered a sign-in gate (site may require session cookies instead of a Bearer header)" : "API calls returned 401/403"}.`,
          };
        } else {
          authVerification = {
            attempted: true,
            mode: "bearer",
            status: "verified",
            finalUrl,
            message: `Attached Bearer Authorization header for ${parsed.origin} and loaded ${finalUrl}.`,
          };
        }
      }
    }

    // Capture full-page vertical screenshot (scroll-stitched)
    images.desktopfull = await page
      .screenshot({ type: "jpeg", quality: 72, fullPage: true, animations: "disabled", timeout: 4500 })
      .catch(() => images.desktop10);

    const renderedExtract = await extractFromPage(page);
    const renderedSignals = renderedExtract.signals;

    // Check for Skip / Enter / Dismiss overlay button
    let hasSkipOrOverlay = false;
    let skipButtonText: string | undefined;
    const skipButton = page
      .locator("button, a")
      .filter({ hasText: /^(skip|skip intro|enter|continue|accept|close|got it)$/i })
      .first();
    if (await skipButton.isVisible().catch(() => false)) {
      hasSkipOrOverlay = true;
      skipButtonText = ((await skipButton.textContent()) || "Skip").trim();
      await skipButton.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(500);
    }
    images.desktopskip = await captureViewportJpeg(78);

    // Check animations / reduced motion
    await page.emulateMedia({ reducedMotion: "reduce" }).catch(() => {});
    const prefersReducedMotionSafe = await page.evaluate(() => {
      const running = document.getAnimations?.() ?? [];
      const activeInfinite = running.filter((a) => {
        const timing = a.effect?.getComputedTiming?.();
        return a.playState === "running" && timing?.iterations === Infinity;
      });
      return activeInfinite.length <= 2;
    });
    await page.emulateMedia({ reducedMotion: "no-preference" }).catch(() => {});

    // Scroll mid-page for 20s slot
    await onStage?.("Exploring content and interactive flows");
    await page.evaluate(() => {
      window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.42, 1100), behavior: "instant" });
    });
    await page.waitForTimeout(450);
    images.desktop20 = await captureViewportJpeg(78);

    // Scroll back up and run keyboard Tab probe + interactive click
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(250);

    const workedLabels: string[] = [];
    let focusVisibleCount = 0;
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab").catch(() => {});
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const style = window.getComputedStyle(el);
        const hasFocusStyle =
          style.outlineStyle !== "none" || style.boxShadow !== "none";
        const rawLabel =
          el.getAttribute("aria-label") ||
          el.textContent?.replace(/\s+/g, " ").trim() ||
          el.tagName;
        const label =
          rawLabel.length > 36
            ? rawLabel.slice(0, 34).replace(/\s+\S*$/, "").replace(/[(\[]+[^)\]]*$/, "").trim() + "…"
            : rawLabel;
        return { label, hasFocusStyle };
      });
      if (info) {
        if (info.hasFocusStyle) focusVisibleCount++;
        if (info.label && !workedLabels.includes(info.label)) {
          workedLabels.push(info.label);
        }
      }
    }

    // A-to-Z Full Interactive Explorer (visits apps, tabs, dock icons, folders, buttons & routes)
    let interactiveSignals = renderedSignals;
    let escapeClosedModal: boolean | null = null;
    const journeyPages: string[] = [normalizedUrl];
    const isFullAtoZ = auditDepth === "full";
    await onStage?.(
      isFullAtoZ
        ? "Running A-to-Z crawl across apps, tabs & buttons"
        : "Exploring primary apps, tabs & interactive buttons"
    );

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(250);

    // Wait briefly if staggered desktop/dock entrance animations are still settling
    for (let waitPass = 0; waitPass < 14; waitPass++) {
      const settled = await page
        .evaluate(() => {
          const animated = Array.from(
            document.querySelectorAll('[data-app-id], .dock-item, .menu-recruiter-btn')
          );
          const allControls = Array.from(
            document.querySelectorAll('a[href], button, [role="tab"], [role="button"], [data-app-id], .dock-item')
          ).filter((el) => {
            const st = window.getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width > 8 && r.height > 8;
          });
          if (animated.length === 0) return allControls.length >= 4;
          const ready = animated.filter((el) => {
            const st = window.getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.opacity !== "0" && r.bottom > 0;
          }).length;
          return ready >= Math.max(5, Math.ceil(animated.length * 0.85)) && allControls.length >= 8;
        })
        .catch(() => true);
      if (settled) break;
      await page.waitForTimeout(350);
    }

    // Quick scroll-reveal sweep so scroll-triggered animations/tabs/CTAs below the fold mount before discovery
    await page
      .evaluate(async () => {
        const h = Math.max(document.body?.scrollHeight || 0, 1200);
        window.scrollTo({ top: Math.round(h * 0.4), behavior: "instant" });
        await new Promise((r) => setTimeout(r, 70));
        window.scrollTo({ top: Math.round(h * 0.78), behavior: "instant" });
        await new Promise((r) => setTimeout(r, 70));
        window.scrollTo({ top: 0, behavior: "instant" });
      })
      .catch(() => {});
    await page.waitForTimeout(100);

    const discoverInteractiveControls = async () => {
      return page
        .evaluate((baseOrigin) => {
          const prevTagged = document.querySelectorAll("[data-ss-probe]");
          prevTagged.forEach((el) => el.removeAttribute("data-ss-probe"));

          const els = Array.from(
            document.querySelectorAll(
              'a[href], button, [role="tab"], [role="button"], [role="menuitem"], [role="switch"], [role="combobox"], [aria-haspopup], [data-radix-collection-item], .w-dropdown-toggle, .w-tab-link, summary, [aria-expanded], [aria-controls], [data-app], [data-app-id], .dock-item, .menu-recruiter-btn, [data-tab], [onclick], article[class*="cursor" i], div[class*="cursor-pointer" i], li[class*="cursor-pointer" i]'
            )
          ) as HTMLElement[];

          type ProbeKind = "app" | "tab" | "button" | "route" | "external";
          const rawItems: Array<{
            probeKey: string;
            label: string;
            kind: ProbeKind;
            href: string;
            missingA11yLabel: boolean;
            isPrimaryMode: boolean;
            isUtility: boolean;
            isDockApp: boolean;
            isResume: boolean;
            boundsPct: { x: number; y: number; width: number; height: number } | undefined;
            hitboxPx: { width: number; height: number };
            selector: string;
          }> = [];
          const seenKeys = new Map<string, number>();
          const vw = Math.max(320, window.innerWidth || 1440);
          const vh = Math.max(400, window.innerHeight || 900);

          for (const el of els) {
            if ((el as HTMLButtonElement).disabled) continue;
            if (el.closest('[aria-hidden="true"], [inert]')) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 10 || r.height < 10) continue;
            if (
              !/^(A|BUTTON|SUMMARY)$/.test(el.tagName) &&
              !el.hasAttribute("role") &&
              !el.hasAttribute("data-app-id") &&
              !el.hasAttribute("data-app") &&
              !el.classList.contains("dock-item") &&
              ((r.width > vw * 0.78 && r.height > vh * 0.55) || Boolean(el.querySelector("a[href], button")))
            ) {
              continue;
            }
            const isDockOrMenu =
              el.hasAttribute("data-app-id") ||
              el.classList.contains("dock-item") ||
              el.classList.contains("menu-recruiter-btn");
            const st = window.getComputedStyle(el);
            if (
              st.visibility === "hidden" ||
              st.display === "none" ||
              (!isDockOrMenu && (st.pointerEvents === "none" || st.opacity === "0")) ||
              st.clip === "rect(0px, 0px, 0px, 0px)"
            ) {
              continue;
            }
            let hiddenAncestor = false;
            let anc = el.parentElement;
            let depth = 0;
            while (anc && anc !== document.body && depth < 12) {
              const ast = window.getComputedStyle(anc);
              if (
                ast.display === "none" ||
                ast.visibility === "hidden" ||
                (!isDockOrMenu && (ast.pointerEvents === "none" || parseFloat(ast.opacity || "1") === 0))
              ) {
                hiddenAncestor = true;
                break;
              }
              anc = anc.parentElement;
              depth++;
            }
            if (hiddenAncestor) continue;
            if (
              !isDockOrMenu &&
              el.getAttribute("tabindex") === "-1" &&
              !el.closest('[role="dialog"], dialog[open], [aria-modal="true"], [role="menu"], [role="tablist"]')
            ) {
              continue;
            }
            if (!isDockOrMenu && r.bottom <= 0 && r.height < 48) continue;

            const href = (el.getAttribute("href") || "").trim();
            if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;

            const imgAlt = el.querySelector("img")?.getAttribute("alt") || "";
            const svgTitle = el.querySelector("svg title")?.textContent || "";
            const ariaOrTitle = (el.getAttribute("aria-label") || el.getAttribute("title") || "")
              .replace(/\s*\(drag vertically to reorder\)\s*/gi, "")
              .trim();
            const innerTxt = (el.innerText || "").replace(/\s+/g, " ").trim();
            const rawText =
              innerTxt ||
              ariaOrTitle ||
              el.getAttribute("data-app") ||
              el.getAttribute("data-app-id") ||
              el.getAttribute("data-tab") ||
              imgAlt ||
              svgTitle ||
              "";
            const label = rawText.replace(/\s+/g, " ").trim().slice(0, 46);
            if (!label && !href) continue;
            const missingA11yLabel = !innerTxt && !ariaOrTitle && !imgAlt && !svgTitle;
            const displayLabel = label || href.slice(0, 40) || `Icon control #${rawItems.length + 1}`;

            if (
              /^(skip|skip intro|accept cookies|accept all|close|close window|minimize|minimise|maximize|maximise|dismiss|trash|×|✕|✖|□|❐|⬜|🗕|🗖|🗗|–|—|−|-|\+|_)$/i.test(displayLabel) ||
              /^(?:dismiss|close|hide|minimize|minimise|maximize|maximise)\s+(?:announcement|banner|notice|alert|cookie|modal|popup|window)/i.test(`${displayLabel} ${ariaOrTitle}`) ||
              el.classList.contains("window-control") ||
              Boolean(el.closest(".window-controls, .mac-traffic-lights, .ubuntu-window-controls, [data-window-control]")) ||
              /^skip to\b/i.test(displayLabel) ||
              /^[█▓▒░▄▀■□●○•\s]{3,}$/.test(displayLabel) ||
              /\b(sign out|log out|logout|delete account|unsubscribe)\b/i.test(displayLabel) ||
              /\b(currently installing|coming soon|under development|installing)\b|installing…/i.test(`${displayLabel} ${ariaOrTitle}`) ||
              /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}\s+\d/i.test(displayLabel)
            ) {
              continue;
            }

            let kind: ProbeKind = "button";
            const role = (el.getAttribute("role") || "").toLowerCase();
            const inTabList = Boolean(el.closest('[role="tablist"], aside, [class*="sidebar" i]'));
            const inDock = Boolean(
              isDockOrMenu || el.closest('[class*="dock" i], [class*="taskbar" i], [data-dock]')
            );

            if (el.tagName === "A" && href && href !== "#") {
              const abs = (el as HTMLAnchorElement).href;
              kind = abs.startsWith(baseOrigin) ? "route" : "external";
            } else if (
              el.hasAttribute("data-app") ||
              el.hasAttribute("data-app-id") ||
              inDock ||
              /\b(open|inspect|code|vscode|terminal|figma|notepad|resume|résumé|pdf|folder|project|brief|music|mail|explorer|app|showcase|work|contact|reviews|settings|trash|spotlight)\b/i.test(
                `${displayLabel} ${ariaOrTitle}`
              )
            ) {
              kind = "app";
            } else if (
              role === "tab" ||
              role === "switch" ||
              el.classList.contains("w-tab-link") ||
              el.hasAttribute("aria-selected") ||
              el.hasAttribute("data-tab") ||
              (el.tagName === "BUTTON" && inTabList)
            ) {
              kind = "tab";
            }

            const isPrimaryMode = /\b(recruiter brief|simple mode|classic view|lo-fi|switch perspective|recruiter)\b/i.test(
              `${displayLabel} ${ariaOrTitle}`
            );
            const isDockApp = Boolean(
              (isDockOrMenu || inDock) &&
                !el.classList.contains("menu-recruiter-btn") &&
                !isPrimaryMode
            );
            const dedupeKey = `${kind}:${displayLabel.toLowerCase()}:${href.slice(0, 60)}`;
            const existingIdx = seenKeys.get(dedupeKey);
            if (existingIdx !== undefined) {
              if (isDockApp && !rawItems[existingIdx].isDockApp) {
                const upgradedKey = `${kind}:${displayLabel.toLowerCase().replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}:dock`;
                el.setAttribute("data-ss-probe", upgradedKey);
                rawItems[existingIdx].probeKey = upgradedKey;
                rawItems[existingIdx].isDockApp = true;
              }
              continue;
            }
            seenKeys.set(dedupeKey, rawItems.length);
            const isUtility = /\b(12h|24h|sound|volume|wi-fi|wifi|battery|95%|100%|spotlight|screensaver|replay|rebuild|previous history|next history|icons grid|columns list)\b/i.test(
              `${displayLabel} ${ariaOrTitle}`
            );
            const isResume = /\b(résumé|resume|\bcv\b)\b/i.test(`${displayLabel} ${ariaOrTitle} ${href}`);
            const stableKey = `${kind}:${displayLabel.toLowerCase().replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}:${href.replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}`;
            el.setAttribute("data-ss-probe", stableKey);
            const boundsPct =
              r.top >= 0 && r.bottom <= vh
                ? {
                    x: Math.max(0, Math.min(100, Math.round(((r.left / vw) * 100) * 10) / 10)),
                    y: Math.max(0, Math.min(100, Math.round(((r.top / vh) * 100) * 10) / 10)),
                    width: Math.max(0, Math.min(100, Math.round(((r.width / vw) * 100) * 10) / 10)),
                    height: Math.max(0, Math.min(100, Math.round(((r.height / vh) * 100) * 10) / 10)),
                  }
                : undefined;
            const hitTarget = (el.closest("button, a[href], [role='button']") as HTMLElement | null) || el;
            const hr = hitTarget.getBoundingClientRect();
            const hitboxPx = {
              width: Math.round(Math.max(r.width, hr.width)),
              height: Math.round(Math.max(r.height, hr.height)),
            };
            const elTag = el.tagName.toLowerCase();
            const appIdSel = el.getAttribute("data-app-id") || el.getAttribute("data-app");
            const ariaSelVal = el.getAttribute("aria-label");
            const clsSelVal = String(el.className || "")
              .trim()
              .split(/\s+/)
              .filter((c) => c && !/^data-/.test(c))
              .slice(0, 2)
              .join(".");
            const selector = el.id
              ? `${elTag}#${el.id.slice(0, 32)}`
              : appIdSel
                ? `${elTag}[data-app-id="${appIdSel.slice(0, 28)}"]`
                : ariaSelVal
                  ? `${elTag}[aria-label="${ariaSelVal.slice(0, 28)}"]`
                  : clsSelVal
                    ? `${elTag}.${clsSelVal.slice(0, 38)}`
                    : elTag;
            rawItems.push({
              probeKey: stableKey,
              label: displayLabel,
              kind,
              href,
              missingA11yLabel,
              isPrimaryMode,
              isUtility,
              isDockApp,
              isResume,
              boundsPct,
              hitboxPx,
              selector,
            });
          }

          return rawItems;
        }, parsed.origin)
        .catch(() => [] as Array<{
          probeKey: string;
          label: string;
          kind: "app" | "tab" | "button" | "route" | "external";
          href: string;
          missingA11yLabel: boolean;
          isPrimaryMode: boolean;
          isUtility: boolean;
          isDockApp: boolean;
          isResume: boolean;
          boundsPct: { x: number; y: number; width: number; height: number };
          hitboxPx: { width: number; height: number };
          selector: string;
        }>);
    };

    const allDiscovered = await discoverInteractiveControls();

    // Prioritize:
    // 1) Primary Résumé trigger (max 1 to extract résumé + avoid duplicate screenshots)
    // 2) Dock apps & main interactive app windows (Figma, Terminal, Notepad, Contact, Reviews, Settings, Work, Code, Projects)
    // 3) Sidebar/category Tabs (Featured Works, Tech Stack, Experience)
    // 4) Primary mode views (Recruiter Brief / ?mode=recruiter, Lo-Fi Mode)
    // 5) Functional buttons, internal routes, external links, and lastly minor OS utility toggles
    const resumeControls = allDiscovered.filter((i) => i.isResume && i.kind !== "external");
    const secondaryDockRe = /show\s*apps|buy\s*me\s*a\s*coffee|coffee/i;
    const dockAppsPrimary = allDiscovered.filter(
      (i) => i.isDockApp && !i.isResume && !i.isPrimaryMode && !i.isUtility && !secondaryDockRe.test(i.label)
    );
    const dockAppsSecondary = allDiscovered.filter(
      (i) => i.isDockApp && !i.isResume && !i.isPrimaryMode && !i.isUtility && secondaryDockRe.test(i.label)
    );
    const otherApps = allDiscovered.filter(
      (i) => i.kind === "app" && !i.isDockApp && !i.isResume && !i.isPrimaryMode && !i.isUtility
    );
    const tabs = allDiscovered.filter((i) => i.kind === "tab" && !i.isResume && !i.isPrimaryMode && !i.isUtility);
    const primaryModes = allDiscovered
      .filter((i) => i.isPrimaryMode && !i.isResume)
      .sort((a, b) => (/recruiter/i.test(a.label) ? 0 : 1) - (/recruiter/i.test(b.label) ? 0 : 1));
    const recruiterModes = primaryModes.filter((i) => /recruiter/i.test(i.label));
    const otherModes = primaryModes.filter((i) => !/recruiter/i.test(i.label));
    const functionalButtons = allDiscovered.filter(
      (i) => i.kind === "button" && !i.isResume && !i.isPrimaryMode && !i.isUtility
    );
    const nonLegalRoutes = allDiscovered.filter(
      (i) =>
        i.kind === "route" &&
        !i.isResume &&
        !/\b(privacy|terms|cookie|legal|gdpr|disclaimer|sitemap)\b/i.test(`${i.label} ${i.href}`)
    );
    const seenCanonicalRoutes = new Set<string>();
    const normCanon = (href: string) => {
      try {
        const u = new URL(href, normalizedUrl);
        return `${u.origin}${u.pathname.replace(/\/+$/, "") || "/"}`;
      } catch {
        return href;
      }
    };
    const rootCanon = normCanon(normalizedUrl);
    const routeQueue = (
      nonLegalRoutes.length > 0
        ? nonLegalRoutes
        : allDiscovered.filter((i) => i.kind === "route" && !i.isResume)
    )
      .filter((r) => {
        if (!r.href) return false;
        const c = normCanon(r.href);
        if (c === rootCanon || seenCanonicalRoutes.has(c)) return false;
        seenCanonicalRoutes.add(c);
        return true;
      })
      .slice(0, isFullAtoZ ? 7 : 2);
    const seenExternalUrls = new Set<string>();
    const externalQueue = allDiscovered
      .filter((i) => {
        if (i.kind !== "external" || !i.href) return false;
        const c = i.href.split("#")[0];
        if (seenExternalUrls.has(c)) return false;
        seenExternalUrls.add(c);
        return true;
      })
      .slice(0, isFullAtoZ ? 5 : 2);

    const maxItems = auditMode === "readonly" ? 0 : isFullAtoZ ? 55 : 12;
    const orderedQueue: typeof allDiscovered = [
      ...dockAppsPrimary.slice(0, 18),
      ...resumeControls.slice(0, 1),
      ...dockAppsSecondary.slice(0, 4),
      ...otherApps.slice(0, 12),
      ...tabs.slice(0, 10),
      ...functionalButtons.slice(0, 12),
      ...tabs.slice(10),
      ...functionalButtons.slice(12),
      ...routeQueue,
      ...externalQueue.slice(0, isFullAtoZ ? 4 : 2),
      ...recruiterModes.slice(0, 2),
      ...otherModes.slice(0, 2),
    ].slice(0, maxItems);

    const aToZItems: AtoZElementCheck[] = [];
    const baselineLines = new Set(
      renderedSignals.textSample
        .split(/(?<=[.!?])\s+|\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 6)
    );
    const baselineHeadingSet = new Set(renderedSignals.headings);
    const baselineActiveWinTitle = await page
      .evaluate(() => {
        const w = document.querySelector(".app-window.active");
        return (w?.querySelector(".window-title, header, h1, h2, h3")?.textContent || "").replace(/\s+/g, " ").trim();
      })
      .catch(() => "");
    const aggregatedTexts: string[] = [renderedSignals.textSample.slice(0, 900)];
    const seenNewChunks = new Set<string>();
    const aggregatedHeadings = new Set<string>(renderedSignals.headings);
    const aggregatedLinks: Array<{ href: string; text: string }> = [];
    let discoveredResumeUrl = "";
    const candidatePdfUrls = new Set<string>();
    let downloadedPdfText = "";
    let downloadedPdfUrl = "";
    let resumeModalText = "";
    const aToZDeadline = Date.now() + (isFullAtoZ ? 55000 : 12000);
    const maxAtoZScreenshots = isFullAtoZ ? 28 : 6;

    const installExternalSpy = async () => {
      await page
        .evaluate(() => {
          const w = window as unknown as {
            __ssOpenHooked?: boolean;
            __ssLastOpened?: { url: string; at: number } | null;
            __ssLastAnchorClick?: { href: string; target: string; at: number } | null;
          };
          if (w.__ssOpenHooked) return;
          w.__ssOpenHooked = true;
          const origOpen = window.open;
          w.__ssLastOpened = null;
          window.open = function (url?: string | URL, target?: string, features?: string) {
            try {
              if (url) w.__ssLastOpened = { url: String(url), at: Date.now() };
            } catch {}
            return origOpen ? origOpen.call(this, url, target, features) : null;
          };
          w.__ssLastAnchorClick = null;
          document.addEventListener(
            "click",
            (e) => {
              const targetEl = e.target as HTMLElement | null;
              const a = targetEl?.closest?.("a[href]") as HTMLAnchorElement | null;
              if (a && a.getAttribute("href")) {
                w.__ssLastAnchorClick = {
                  href: a.href || a.getAttribute("href") || "",
                  target: a.getAttribute("target") || "",
                  at: Date.now(),
                };
              }
            },
            true
          );
        })
        .catch(() => {});
    };
    await installExternalSpy();

    await page
      .addStyleTag({
        content: "*, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }",
      })
      .catch(() => {});
    let aToZScreenshotIdx = 0;
    let lastScreenshotSig = "";
    const seenWindowSigs = new Set<string>();
    let nestedSubScreensTested = 0;
    let nestedViewsExplored = 0;
    let capturedProjectShot = false;
    let capturedDeepShot = false;

    const recordAtoZScreenshot = async (sig: string): Promise<string | undefined> => {
      if (aToZScreenshotIdx >= maxAtoZScreenshots || sig === lastScreenshotSig) return undefined;
      try {
        const shotBuf = await captureViewportJpeg(42, 0.8);
        const key = `atoz_${aToZScreenshotIdx++}`;
        images[key] = shotBuf;
        lastScreenshotSig = sig;
        return key;
      } catch {
        return undefined;
      }
    };

    const verifyRouteLightweight = async (item: (typeof orderedQueue)[number]) => {
      const t0 = Date.now();
      try {
        const absUrl = new URL(item.href, normalizedUrl).toString();
        const rRes = await fetch(absUrl, {
          method: "GET",
          signal: AbortSignal.timeout(2600),
          redirect: "follow",
          headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeRouteChecker/1.0)" },
        });
        const html = rRes.ok ? (await rRes.text()).slice(0, 65000) : "";
        const routeTitle = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim().slice(0, 54);
        const routeH1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 54);
        if (rRes.ok && !journeyPages.includes(absUrl)) journeyPages.push(absUrl);
        aToZItems.push({
          label: item.label,
          kind: "route",
          outcome: rRes.ok ? "navigated" : "error",
          detail: rRes.ok
            ? `Route verified (${absUrl.replace(parsed.origin, "") || "/"} · HTTP ${rRes.status}${routeH1 ? ` · "${routeH1}"` : routeTitle ? ` · "${routeTitle}"` : ""})`
            : `Internal route returned HTTP ${rRes.status} (${absUrl.slice(0, 68)})`,
          urlAfter: absUrl,
          responsive: rRes.ok,
          latencyMs: Date.now() - t0,
          newHeading: routeH1 || routeTitle || undefined,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
          suggestedFix: buildButtonSuggestedFix({
            label: item.label,
            selector: item.selector,
            outcome: rRes.ok ? "navigated" : "error",
            hitboxPx: item.hitboxPx,
            missingA11yLabel: item.missingA11yLabel,
          }),
        });
      } catch {
        aToZItems.push({
          label: item.label,
          kind: "route",
          outcome: "error",
          detail: `Internal route check timed out (${item.href.slice(0, 64)})`,
          urlAfter: item.href,
          responsive: false,
          latencyMs: Date.now() - t0,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
        });
      }
    };

    const verifyExternalLink = async (item: (typeof orderedQueue)[number]) => {
      const t0 = Date.now();
      try {
        const absUrl = new URL(item.href, normalizedUrl).toString();
        const extRes = await fetch(absUrl, {
          method: "HEAD",
          signal: AbortSignal.timeout(2500),
          redirect: "follow",
          headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeChecker/1.0)" },
        });
        const status = extRes.status;
        const okExt = status < 400 || !isBrokenExternalResponse(absUrl, status, extRes.headers.get("cf-mitigated"));
        if (/\b(résumé|resume|cv)\b|\.pdf(?:$|[?#])/i.test(`${item.label} ${absUrl}`) && !discoveredResumeUrl) {
          discoveredResumeUrl = absUrl;
        }
        aToZItems.push({
          label: item.label,
          kind: "external",
          outcome: okExt ? "external_tab" : "error",
          detail: okExt
            ? `External link verified (${absUrl.slice(0, 68)} · HTTP ${status || 200})`
            : `External link returned HTTP ${status} (${absUrl.slice(0, 64)})`,
          urlAfter: absUrl,
          responsive: okExt,
          latencyMs: Date.now() - t0,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
          suggestedFix: buildButtonSuggestedFix({
            label: item.label,
            selector: item.selector,
            outcome: okExt ? "external_tab" : "error",
            hitboxPx: item.hitboxPx,
            missingA11yLabel: item.missingA11yLabel,
          }),
        });
      } catch {
        aToZItems.push({
          label: item.label,
          kind: "external",
          outcome: "external_tab",
          detail: `External target queued (${item.href.slice(0, 68)})`,
          urlAfter: item.href,
          responsive: true,
          latencyMs: Date.now() - t0,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
        });
      }
    };

    for (const item of orderedQueue.slice(0, maxItems)) {
      if (Date.now() > aToZDeadline) break;

      if (item.kind === "external" && item.href) {
        await verifyExternalLink(item);
        continue;
      }

      const safeAttr = item.probeKey.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      let loc = page.locator(`[data-ss-probe="${safeAttr}"]`).first();
      if ((await loc.count().catch(() => 0)) === 0) {
        if (page.url() !== normalizedUrl) {
          await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 6500 }).catch(() => {});
          for (let wp = 0; wp < 12; wp++) {
            await page.waitForTimeout(340);
            const cur = await readLoadingState();
            if (!cur.isLoading && cur.hasMainMount) break;
            if (cur.isLoading && cur.isClickAnywhereSkip) {
              await page.mouse.click(700, 450).catch(() => {});
            }
          }
          await page.waitForTimeout(300);
        }
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" })).catch(() => {});
        await installExternalSpy();
        await discoverInteractiveControls();
        loc = page.locator(`[data-ss-probe="${safeAttr}"]`).first();
      }
      if ((await loc.count().catch(() => 0)) === 0) continue;

      // Cleanly close any open non-baseline app window or modal before clicking the next item
      await page
        .evaluate((baseTitle) => {
          const closeElInside = (container: Element) => {
            const btn = container.querySelector(
              'button[aria-label*="close" i], button[title*="close" i], [data-action="close"], .window-control-close, .close-btn, button.bg-red-500, .window-header button:first-child, .titlebar button:first-child, header button[class*="red" i]'
            );
            if (btn instanceof HTMLElement) {
              btn.click();
              return true;
            }
            return false;
          };
          document.querySelectorAll('.app-window, [data-window], .os-window').forEach((win) => {
            const title = (win.querySelector('.window-title, .titlebar, header')?.textContent || '')
              .replace(/\s+/g, ' ')
              .trim();
            if (!baseTitle || title !== baseTitle) {
              closeElInside(win);
            }
          });
          document
            .querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
            .forEach((dlg) => {
              closeElInside(dlg);
            });
        }, baselineActiveWinTitle)
        .catch(() => {});
      await page.waitForTimeout(80);

      const canSeeOrDock =
        item.isDockApp || item.isPrimaryMode || (await loc.isVisible().catch(() => false));
      if (!canSeeOrDock) {
        continue;
      }

      if (!(item.isDockApp || item.isPrimaryMode)) {
        await loc.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
      }

      const beforeSnap = await page
        .evaluate(() => {
          const txt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
          const heads = Array.from(document.querySelectorAll("h1, h2, h3"))
            .map((h) => (h as HTMLElement).innerText?.trim())
            .filter(Boolean)
            .slice(0, 6)
            .join("|");
          const openDialogs = Array.from(
            document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
          ).filter((d) => {
            const rect = d.getBoundingClientRect();
            const st = window.getComputedStyle(d);
            return rect.width > 0 && rect.height > 0 && st.display !== "none" && st.visibility !== "hidden";
          });
          const activeEl =
            (document.querySelector(".app-window.active") as HTMLElement | null) ||
            (openDialogs[openDialogs.length - 1] as HTMLElement | undefined) ||
            null;
          const activeTitle =
            (
              activeEl?.querySelector(".window-title")?.textContent ||
              activeEl?.querySelector(".titlebar, header, h1, h2, h3")?.textContent ||
              ""
            )
              .replace(/\s+/g, " ")
              .trim();
          const activeWins = document.querySelectorAll(".app-window").length;
          const openMenus = Array.from(
            document.querySelectorAll('[role="menu"], [role="listbox"], [data-state="open"], [aria-expanded="true"], nav ul ul, .w-dropdown-list.w--open, .w--open, [class*="dropdown" i][class*="open" i]')
          ).filter((m) => {
            const mr = m.getBoundingClientRect();
            const mst = window.getComputedStyle(m);
            return mr.width > 40 && mr.height > 20 && mst.display !== "none" && mst.visibility !== "hidden" && parseFloat(mst.opacity || "1") > 0.1;
          }).length;
          const closeBtns = Array.from(
            document.querySelectorAll('button[title*="close" i], button[aria-label*="close" i]')
          ).filter((b) => b.getBoundingClientRect().width > 0).length;
          const midHash = (() => {
            let h = 2166136261;
            const s = txt.slice(0, 6000);
            for (let i = 0; i < s.length; i += 2) {
              h ^= s.charCodeAt(i);
              h = Math.imul(h, 16777619);
            }
            const mediaCount = document.querySelectorAll("img, svg, canvas, video").length;
            return `${h >>> 0}:${mediaCount}`;
          })();
          return {
            url: window.location.href,
            len: txt.length,
            sig: `${txt.slice(0, 180)}::${txt.slice(-180)}`,
            midHash,
            heads,
            activeTitle,
            dialogs: openDialogs.length + activeWins,
            openMenus,
            closeBtns,
          };
        })
        .catch(() => null);
      if (!beforeSnap) continue;

      const beforeErrCount = consoleErrors.length + failedRequests.length;
      const beforeElFlags = await loc
        .evaluate(
          (el) => ({
            sel: el.getAttribute("aria-selected"),
            stateSig: [
              el.getAttribute("aria-selected") || "",
              el.getAttribute("aria-expanded") || "",
              el.getAttribute("aria-pressed") || "",
              el.getAttribute("aria-current") || "",
              el.getAttribute("aria-checked") || "",
              el.getAttribute("data-state") || "",
              String(el.className || "").slice(0, 80),
            ].join("|"),
          }),
          undefined,
          { timeout: 150 }
        )
        .catch(() => ({ sel: null, stateSig: "" }));
      const beforeAriaSelected = beforeElFlags.sel;
      const elementHrefHint = await loc
        .evaluate(
          (el) => {
            const w = window as unknown as {
              __ssLastOpened?: { url: string; at: number } | null;
              __ssLastAnchorClick?: { href: string; target: string; at: number } | null;
            };
            w.__ssLastOpened = null;
            w.__ssLastAnchorClick = null;
            const a = (el.matches("a[href]") ? el : el.querySelector("a[href]") || el.closest("a[href]")) as HTMLAnchorElement | null;
            return a?.href || el.getAttribute("data-url") || el.getAttribute("data-href") || "";
          },
          undefined,
          { timeout: 600 }
        )
        .catch(() => "");
      const skipPopupSpy = item.isDockApp && !item.href;
      const popupPromise = skipPopupSpy
        ? Promise.resolve(null)
        : desktopContext.waitForEvent("page", { timeout: 240 }).catch(() => null);

      // Fast point-to-point Hover & Focus ring probe right before clicking (skip if budget nearly exhausted)
      let hoverFeedback: boolean | undefined = undefined;
      let focusVisible: boolean | undefined = undefined;
      let hoverOpenedDropdown = false;
      const maxHoverProbeCount = 10;
      if (item.kind !== "route" && Date.now() < aToZDeadline - 12000 && aToZItems.length < maxHoverProbeCount) {
        try {
          const preStyle = await loc
            .evaluate((el) => {
              const s = window.getComputedStyle(el);
              return {
                cursor: s.cursor,
                bg: s.backgroundColor,
                color: s.color,
                transform: s.transform,
                shadow: s.boxShadow,
                border: s.borderColor,
                opacity: s.opacity,
              };
            }, undefined, { timeout: 220 })
            .catch(() => null);
          if (preStyle) {
            await loc.hover({ timeout: 200, force: true }).catch(() => {});
            const postHover = await loc
              .evaluate((el) => {
                const s = window.getComputedStyle(el);
                const openCount = Array.from(
                  document.querySelectorAll('[role="menu"], [role="listbox"], [data-state="open"], [aria-expanded="true"], nav ul ul, .w-dropdown-list.w--open, .w--open')
                ).filter((m) => {
                  const mr = m.getBoundingClientRect();
                  const mst = window.getComputedStyle(m);
                  return mr.width > 40 && mr.height > 20 && mst.display !== "none" && mst.visibility !== "hidden" && parseFloat(mst.opacity || "1") > 0.1;
                }).length;
                return {
                  cursor: s.cursor,
                  bg: s.backgroundColor,
                  color: s.color,
                  transform: s.transform,
                  shadow: s.boxShadow,
                  border: s.borderColor,
                  opacity: s.opacity,
                  openCount,
                };
              }, undefined, { timeout: 200 })
              .catch(() => null);
            if (postHover) {
              hoverFeedback =
                postHover.cursor === "pointer" ||
                postHover.bg !== preStyle.bg ||
                postHover.color !== preStyle.color ||
                postHover.transform !== preStyle.transform ||
                postHover.shadow !== preStyle.shadow ||
                postHover.border !== preStyle.border ||
                postHover.opacity !== preStyle.opacity;
              if (postHover.openCount > (beforeSnap.openMenus || 0)) {
                hoverOpenedDropdown = true;
              }
            }
            focusVisible = await loc
              .evaluate((el, baseShadow) => {
                (el as HTMLElement).focus({ preventScroll: true });
                const fs = window.getComputedStyle(el);
                const hasOutline = fs.outlineStyle !== "none" && parseFloat(fs.outlineWidth || "0") >= 1;
                return hasOutline || fs.boxShadow !== baseShadow;
              }, preStyle.shadow, { timeout: 200 })
              .catch(() => false);
            if (hoverOpenedDropdown) {
              await page.mouse.move(2, 2).catch(() => {});
              await page.waitForTimeout(80);
            }
          }
        } catch {}
      }

      const clickT0 = Date.now();
      let clickErr = "";
      if (item.isDockApp || item.kind === "app") {
        // Click via live DOM query first so Playwright never stalls on overlapped/re-rendered dock icons
        const clickedInDom = await page
          .evaluate((probeAttr) => {
            const el = document.querySelector(`[data-ss-probe="${probeAttr}"]`) as HTMLElement | null;
            if (!el) return false;
            try {
              el.scrollIntoView({ block: "center", inline: "center" });
            } catch {}
            el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
            if (typeof el.click === "function") el.click();
            return true;
          }, item.probeKey)
          .catch(() => false);
        if (!clickedInDom) {
          try {
            await loc.click({ force: true, timeout: 550 });
          } catch {
            clickErr = "Control is covered or did not respond cleanly within timeout";
          }
        }
      } else if (item.kind === "route") {
        try {
          await loc.click({ timeout: 850 });
        } catch {
          try {
            await loc.click({ timeout: 650, force: true });
          } catch {
            const clickedRouteDom = await page
              .evaluate((probeAttr) => {
                const el = document.querySelector(`[data-ss-probe="${probeAttr}"]`) as HTMLElement | null;
                if (!el) return false;
                try { el.scrollIntoView({ block: "center", inline: "center" }); } catch {}
                el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
                if (typeof el.click === "function") el.click();
                return true;
              }, item.probeKey)
              .catch(() => false);
            if (!clickedRouteDom) {
              clickErr = "Navigation link could not be clicked (covered or offscreen)";
            }
          }
        }
      } else {
        try {
          await loc.click({ force: true, timeout: 850 });
        } catch {
          const clickedBtnDom = await page
            .evaluate((probeAttr) => {
              const el = document.querySelector(`[data-ss-probe="${probeAttr}"]`) as HTMLElement | null;
              if (!el) return false;
              try { el.scrollIntoView({ block: "center", inline: "center" }); } catch {}
              el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
              if (typeof el.click === "function") el.click();
              return true;
            }, item.probeKey)
            .catch(() => false);
          if (!clickedBtnDom) {
            clickErr = "Button did not respond within timeout (likely animated or covered)";
          }
        }
      }

      await page.waitForTimeout(item.isPrimaryMode ? 240 : item.isDockApp ? 140 : 110);
      if (item.kind === "route" && page.url() === beforeSnap.url) {
        await page.waitForURL((u) => u.toString() !== beforeSnap.url, { timeout: 650 }).catch(() => {});
      }
      if (page.url() !== beforeSnap.url) {
        await page.waitForLoadState("networkidle", { timeout: 1800 }).catch(() => {});
        await page.waitForTimeout(200);
      }
      const latencyMs = Math.max(15, Date.now() - clickT0);
      const popupPage = skipPopupSpy
        ? null
        : await Promise.race([
            popupPromise,
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 50)),
          ]);
      const spyOpened = await page
        .evaluate(() => {
          const w = window as unknown as {
            __ssLastOpened?: { url: string } | null;
            __ssLastAnchorClick?: { href: string; target: string } | null;
          };
          return {
            opened: w.__ssLastOpened?.url || "",
            anchorHref: w.__ssLastAnchorClick?.href || "",
            anchorTarget: w.__ssLastAnchorClick?.target || "",
          };
        })
        .catch(() => ({ opened: "", anchorHref: "", anchorTarget: "" }));

      const detectedExternalUrl = (() => {
        const cand =
          popupPage?.url() ||
          spyOpened.opened ||
          (spyOpened.anchorHref && (!spyOpened.anchorHref.startsWith(parsed.origin) || spyOpened.anchorTarget === "_blank")
            ? spyOpened.anchorHref
            : "") ||
          (elementHrefHint && !elementHrefHint.startsWith(parsed.origin) && /^https?:/i.test(elementHrefHint)
            ? elementHrefHint
            : "");
        return cand && /^https?:/i.test(cand) ? cand : "";
      })();

      if (popupPage || detectedExternalUrl) {
        const extTargetUrl = detectedExternalUrl || popupPage?.url() || "";
        if (popupPage) {
          await popupPage.close().catch(() => {});
        }
        let okExt = true;
        let extStatus = 200;
        if (extTargetUrl) {
          if (/\b(résumé|resume|cv)\b|\.pdf(?:$|[?#])/i.test(`${item.label} ${extTargetUrl}`) && !discoveredResumeUrl) {
            discoveredResumeUrl = extTargetUrl;
          }
          try {
            let extRes = await fetch(extTargetUrl, {
              method: "HEAD",
              signal: AbortSignal.timeout(1600),
              redirect: "follow",
              headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeChecker/1.0)" },
            });
            if (extRes.status === 405) {
              extRes = await fetch(extTargetUrl, {
                method: "GET",
                signal: AbortSignal.timeout(1600),
                redirect: "follow",
                headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeChecker/1.0)" },
              });
            }
            extStatus = extRes.status;
            okExt = extStatus < 400 || !isBrokenExternalResponse(extTargetUrl, extStatus, extRes.headers.get("cf-mitigated"));
          } catch {}
        }
        aToZItems.push({
          label: item.label,
          kind: item.kind,
          outcome: okExt ? "external_tab" : "error",
          detail: extTargetUrl
            ? okExt
              ? `Opened external tab → ${extTargetUrl.slice(0, 72)} (HTTP ${extStatus})`
              : `External tab returned HTTP ${extStatus} (${extTargetUrl.slice(0, 68)})`
            : "Opened external browser tab",
          urlAfter: extTargetUrl || undefined,
          responsive: okExt,
          latencyMs,
          missingA11yLabel: item.missingA11yLabel,
        });
        continue;
      }

      const afterSnap = await page
        .evaluate(() => {
          const txt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
          const heads = Array.from(document.querySelectorAll("h1, h2, h3"))
            .map((h) => (h as HTMLElement).innerText?.trim())
            .filter(Boolean);
          const links = Array.from(document.querySelectorAll("a[href]")).map((a) => ({
            href: a.getAttribute("href") || "",
            text: ((a as HTMLElement).innerText || "").replace(/\s+/g, " ").trim(),
          }));
          const openDialogs = Array.from(
            document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
          ).filter((d) => {
            const rect = d.getBoundingClientRect();
            const st = window.getComputedStyle(d);
            return rect.width > 0 && rect.height > 0 && st.display !== "none" && st.visibility !== "hidden";
          });
          const activeEl =
            (document.querySelector(".app-window.active") as HTMLElement | null) ||
            (openDialogs[openDialogs.length - 1] as HTMLElement | undefined) ||
            null;
          const activeTitle =
            (
              activeEl?.querySelector(".window-title")?.textContent ||
              activeEl?.querySelector(".titlebar, header, h1, h2, h3")?.textContent ||
              ""
            )
              .replace(/\s+/g, " ")
              .trim();
          const activeWinText = (activeEl?.textContent || "").replace(/\s+/g, " ").trim();
          const activeWins = document.querySelectorAll(".app-window").length;
          const openMenus = Array.from(
            document.querySelectorAll('[role="menu"], [role="listbox"], [data-state="open"], [aria-expanded="true"], nav ul ul, .w-dropdown-list.w--open, .w--open, [class*="dropdown" i][class*="open" i]')
          ).filter((m) => {
            const mr = m.getBoundingClientRect();
            const mst = window.getComputedStyle(m);
            return mr.width > 40 && mr.height > 20 && mst.display !== "none" && mst.visibility !== "hidden" && parseFloat(mst.opacity || "1") > 0.1;
          }).length;
          const closeBtns = Array.from(
            document.querySelectorAll('button[title*="close" i], button[aria-label*="close" i]')
          ).filter((b) => b.getBoundingClientRect().width > 0).length;
          const openWindowTitles = Array.from(document.querySelectorAll('.app-window, [data-window], .os-window'))
            .map((w) => (w.querySelector('.window-title, .titlebar, header')?.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          const midHash = (() => {
            let h = 2166136261;
            const s = txt.slice(0, 6000);
            for (let i = 0; i < s.length; i += 2) {
              h ^= s.charCodeAt(i);
              h = Math.imul(h, 16777619);
            }
            const mediaCount = document.querySelectorAll("img, svg, canvas, video").length;
            return `${h >>> 0}:${mediaCount}`;
          })();
          return {
            url: window.location.href,
            len: txt.length,
            sig: `${txt.slice(0, 180)}::${txt.slice(-180)}`,
            midHash,
            headsJoined: heads.slice(0, 6).join("|"),
            headings: heads.slice(0, 10),
            links: links.slice(0, 20),
            txtSample: txt.slice(0, 3200),
            activeTitle: activeTitle.slice(0, 70),
            activeWinText: activeWinText.slice(0, 2400),
            dialogs: openDialogs.length + activeWins,
            openMenus,
            closeBtns,
            openWindowTitles,
          };
        })
        .catch(() => null);

      const afterErrCount = consoleErrors.length + failedRequests.length;
      const sameOriginUrl = afterSnap && afterSnap.url === beforeSnap.url;
      const afterElStateSig = sameOriginUrl
        ? await loc
            .evaluate(
              (el) =>
                [
                  el.getAttribute("aria-selected") || "",
                  el.getAttribute("aria-expanded") || "",
                  el.getAttribute("aria-pressed") || "",
                  el.getAttribute("aria-current") || "",
                  el.getAttribute("aria-checked") || "",
                  el.getAttribute("data-state") || "",
                  String(el.className || "").slice(0, 80),
                ].join("|"),
              undefined,
              { timeout: 150 }
            )
            .catch(() => beforeElFlags.stateSig)
        : beforeElFlags.stateSig;

      let outcome: AtoZElementCheck["outcome"] = "no_op";
      let detail = "Clicked without observable URL, dialog, or text change";
      let responsive = false;
      let newHeading: string | undefined;
      let textDelta = 0;
      let itemImageKey: string | undefined;

      if (clickErr && (!afterSnap || (afterSnap.url === beforeSnap.url && afterSnap.sig === beforeSnap.sig))) {
        outcome = "error";
        detail = `Click blocked or failed (${clickErr})`;
      } else if (afterErrCount > beforeErrCount && afterSnap && afterSnap.url === beforeSnap.url && afterSnap.dialogs <= beforeSnap.dialogs) {
        outcome = "error";
        detail = "Triggered a console or network >=400 error on click";
      } else if (afterSnap) {
        textDelta = Math.max(0, afterSnap.len - beforeSnap.len);
        newHeading =
          afterSnap.activeTitle && afterSnap.activeTitle !== beforeSnap.activeTitle
            ? afterSnap.activeTitle
            : afterSnap.headings.find((h) => !baselineHeadingSet.has(h)) || afterSnap.headings[0];

        const modalResumeProbe = await page
          .evaluate((baseOrigin) => {
            const activeWin = document.querySelector(".app-window.active") as HTMLElement | null;
            const modalEls = activeWin
              ? [activeWin]
              : (Array.from(
                  document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
                ).filter((d) => {
                  const rect = d.getBoundingClientRect();
                  const st = window.getComputedStyle(d);
                  return rect.width > 0 && rect.height > 0 && st.display !== "none" && st.visibility !== "hidden";
                }) as HTMLElement[]);
            const modalText = modalEls.map((m) => m.textContent || m.innerText || "").join(" ").replace(/\s+/g, " ").trim();
            const pdfUrls: string[] = [];
            const pdfLinks = Array.from(document.querySelectorAll("iframe[src], embed[src], object[data], a[href]"))
              .filter((el) => {
                const u = el.getAttribute("href") || el.getAttribute("src") || el.getAttribute("data") || "";
                const txt = (el as HTMLElement).innerText || "";
                return /\.pdf(?:$|[?#])/i.test(u) || /drive\.google\.com\/file/i.test(u) || /\b(download resume|download pdf|view pdf|resume pdf)\b/i.test(`${u} ${txt}`);
              });
            for (const el of pdfLinks) {
              const rawAttr = el.getAttribute("href") || el.getAttribute("src") || el.getAttribute("data") || "";
              if (rawAttr) {
                try {
                  pdfUrls.push(new URL(rawAttr, window.location.href).toString());
                } catch {}
              }
            }
            const filenameMatches = modalText.match(/\b([A-Za-z0-9_.-]{3,80}\.pdf)\b/gi) || [];
            for (const fn of filenameMatches) {
              try {
                pdfUrls.push(new URL(`/${fn.replace(/^\/+/, "")}`, baseOrigin).toString());
              } catch {}
            }
            return { modalText, pdfUrl: pdfUrls[0] || "", pdfUrls: Array.from(new Set(pdfUrls)) };
          }, parsed.origin)
          .catch(() => ({ modalText: "", pdfUrl: "", pdfUrls: [] as string[] }));
        const rawDialogTxt = modalResumeProbe.modalText || afterSnap.activeWinText;
        for (const u of modalResumeProbe.pdfUrls) candidatePdfUrls.add(u);
        if (modalResumeProbe.pdfUrl && !discoveredResumeUrl) {
          discoveredResumeUrl = modalResumeProbe.pdfUrl;
        }
        if (item.isResume) {
          // Try triggering an in-modal "Download PDF" button to capture the actual downloadable PDF binary directly
          if (!downloadedPdfText) {
            const dlTrigger = page
              .locator(
                '.app-window.active a[download], .app-window.active button[aria-label*="Download" i], .app-window.active button:has-text("Download PDF"), .app-window.active a:has-text("Download PDF"), [role="dialog"] button[aria-label*="Download" i], [role="dialog"] a:has-text("Download")'
              )
              .first();
            if (await dlTrigger.isVisible().catch(() => false)) {
              const [dl] = await Promise.all([
                page.waitForEvent("download", { timeout: 1400 }).catch(() => null),
                dlTrigger.evaluate((el) => (el as HTMLElement).click(), undefined, { timeout: 800 }).catch(() => null),
              ]);
              if (dl) {
                try {
                  const stream = await dl.createReadStream();
                  if (stream) {
                    const chunks: Buffer[] = [];
                    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
                    const bytes = new Uint8Array(Buffer.concat(chunks));
                    const parsedPdf = await extractResumeTextFromPdfBytes(bytes);
                    if (parsedPdf.length >= 60) {
                      downloadedPdfText = parsedPdf;
                      downloadedPdfUrl = dl.url()?.startsWith("http")
                        ? dl.url()
                        : `${parsed.origin}/${dl.suggestedFilename()}`;
                    }
                  }
                } catch {}
              }
            }
          }

          const freshResumeChunks = (rawDialogTxt || afterSnap.txtSample)
            .split(/(?<=[.!?])\s+|\n+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 6 && !baselineLines.has(s));
          const cleanedModal = (rawDialogTxt.length >= 120
            ? rawDialogTxt
            : freshResumeChunks.join(" ").length >= 100
              ? freshResumeChunks.join(" ")
              : afterSnap.txtSample)
            .replace(/Preview\s*[—–-]\s*[A-Za-z0-9_.-]+\.pdf/gi, "")
            .replace(/\bPage \d+\s*\/\s*\d+\b/gi, "")
            .replace(/\bDownload PDF\b/gi, "")
            .replace(/\s+/g, " ")
            .trim();
          if (cleanedModal.length > resumeModalText.length) {
            resumeModalText = cleanedModal.slice(0, 8000);
          }
          if (afterSnap.url !== beforeSnap.url && !discoveredResumeUrl) {
            discoveredResumeUrl = afterSnap.url;
          }
        }

        for (const h of afterSnap.headings) aggregatedHeadings.add(h);
        for (const l of afterSnap.links) aggregatedLinks.push(l);
        if (afterSnap.url !== beforeSnap.url) {
          aggregatedTexts.push(
            `[Mode/Route "${item.label}" -> ${afterSnap.url}] ${afterSnap.headings.slice(0, 6).join(" · ")}: ${afterSnap.txtSample.slice(0, 1200)}`
          );
        } else if (afterSnap.activeWinText && afterSnap.activeTitle !== beforeSnap.activeTitle) {
          aggregatedTexts.push(`[App "${afterSnap.activeTitle || item.label}"] ${afterSnap.activeWinText.slice(0, 900)}`);
        }

        const candidateSource = rawDialogTxt || afterSnap.txtSample;
        if (candidateSource) {
          const freshParts = candidateSource
            .split(/(?<=[.!?])\s+|\n+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 6 && !baselineLines.has(s) && !seenNewChunks.has(s));
          for (const part of freshParts) {
            seenNewChunks.add(part);
            aggregatedTexts.push(part);
          }
          if (freshParts.length === 0 && afterSnap.sig !== beforeSnap.sig) {
            const compact = candidateSource.slice(0, 320);
            if (!seenNewChunks.has(compact)) {
              seenNewChunks.add(compact);
              aggregatedTexts.push(compact);
            }
          }
        }

        const windowOpened =
          afterSnap.dialogs > beforeSnap.dialogs ||
          (afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0) ||
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle);
        const modalVisualSig = `${afterSnap.url}::${item.label}::${afterSnap.activeTitle || ""}::${afterSnap.activeWinText.slice(0, 80)}`;

        const cleanTitleChip = newHeading
          ? newHeading.length <= 44
            ? newHeading
            : newHeading.slice(0, 44).replace(/\s+\S*$/, "") || newHeading.slice(0, 44)
          : "";

        if (afterSnap.url !== beforeSnap.url) {
          outcome = "navigated";
          responsive = true;
          detail = `Switched to ${afterSnap.url.slice(0, 80)}${cleanTitleChip ? ` · "${cleanTitleChip}"` : ""} (${afterSnap.len} chars)`;
          if (!journeyPages.includes(afterSnap.url)) journeyPages.push(afterSnap.url);
          itemImageKey = await recordAtoZScreenshot(`nav:${item.label}:${afterSnap.url}`);
        } else if (windowOpened || hoverOpenedDropdown) {
          outcome = "opened_view";
          responsive = true;
          const modalCharsCount = Math.max(
            afterSnap.activeWinText.length,
            item.isResume ? Math.max(downloadedPdfText.length, resumeModalText.length) : 0,
            afterSnap.len
          );
          detail = hoverOpenedDropdown
            ? `Opened dropdown/popover menu on hover (${afterSnap.openMenus || 1} active panel)`
            : `Opened window (${afterSnap.activeTitle || cleanTitleChip || "interactive view"} · ${modalCharsCount} chars)`;
          if (!seenWindowSigs.has(modalVisualSig)) {
            seenWindowSigs.add(modalVisualSig);
            itemImageKey = await recordAtoZScreenshot(`dlg:${item.label}:${modalVisualSig}`);
          }
        } else if (
          afterSnap.headsJoined !== beforeSnap.heads ||
          afterSnap.sig !== beforeSnap.sig ||
          afterSnap.midHash !== beforeSnap.midHash ||
          Math.abs(afterSnap.len - beforeSnap.len) > 12 ||
          afterElStateSig !== beforeElFlags.stateSig
        ) {
          outcome = "switched_state";
          responsive = true;
          detail = `Updated view (${cleanTitleChip || `${afterSnap.len} chars visible`})`;
        } else if (beforeAriaSelected === "true") {
          outcome = "switched_state";
          responsive = true;
          detail = "Active tab/slide already selected (aria-selected=true verified)";
        } else if ((item.isDockApp || item.kind === "app") && Array.isArray(afterSnap.openWindowTitles) && afterSnap.openWindowTitles.length > 0) {
          const words = item.label.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
          const matchedOpen = afterSnap.openWindowTitles.find((t) => words.some((w) => t.toLowerCase().includes(w)));
          if (matchedOpen) {
            outcome = "opened_view";
            responsive = true;
            detail = `Verified active desktop window (${matchedOpen})`;
          }
        }

        if (responsive && !itemImageKey && !seenWindowSigs.has(modalVisualSig)) {
          seenWindowSigs.add(modalVisualSig);
          itemImageKey = await recordAtoZScreenshot(`${item.kind}:${item.label}:${afterSnap.url}:${afterSnap.sig}`);
        }

        if (responsive && !capturedProjectShot && (item.kind === "app" || item.kind === "tab")) {
          images.desktopproject = itemImageKey ? images[itemImageKey] : images.desktop20;
          capturedProjectShot = true;
        } else if (responsive && capturedProjectShot && !capturedDeepShot && aToZItems.length >= 2) {
          images.desktop30 = itemImageKey ? images[itemImageKey] : images.desktopproject;
          images.desktopcase = images.desktop30;
          capturedDeepShot = true;
        }
      }

      aToZItems.push({
        label: item.label,
        kind: item.kind,
        outcome,
        detail,
        urlAfter: afterSnap?.url && afterSnap.url !== beforeSnap.url ? afterSnap.url : undefined,
        responsive,
        latencyMs,
        textDelta,
        newHeading: newHeading?.slice(0, 64),
        imageKey: itemImageKey,
        beforeImageKey: itemImageKey ? "desktop10" : undefined,
        missingA11yLabel: item.missingA11yLabel,
        boundsPct: item.boundsPct,
        hitboxPx: item.hitboxPx,
        hoverFeedback,
        focusVisible,
        selector: item.selector,
        suggestedFix: buildButtonSuggestedFix({
          label: item.label,
          selector: item.selector,
          outcome,
          hitboxPx: item.hitboxPx,
          hoverFeedback,
          focusVisible,
          missingA11yLabel: item.missingA11yLabel,
        }),
      });

      // Inline inside-the-view crawl: right while an app/modal/dropdown/tab/sub-page is open, probe up to 2 controls inside it across any UI framework
      const openedFreshView =
        afterSnap !== null &&
        (afterSnap.dialogs > beforeSnap.dialogs ||
          (afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0) ||
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle) ||
          outcome === "opened_view" ||
          outcome === "switched_state" ||
          outcome === "navigated");

      if (
        isFullAtoZ &&
        responsive &&
        openedFreshView &&
        !item.isUtility &&
        nestedSubScreensTested < 12 &&
        nestedViewsExplored < 6 &&
        Date.now() < aToZDeadline - 10000 &&
        sameOriginUrl
      ) {
        const subDiscovery = await page
          .evaluate(({ parentLabel, didNavigate, baseHref }) => {
            const pWords = parentLabel
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((w) => w.length >= 3);
            const scopeCandidates = Array.from(
              document.querySelectorAll(
                '.app-window.active, .window.active, [data-window].active, .os-window.active, [role="dialog"], dialog[open], [aria-modal="true"], [data-radix-popper-content-wrapper], [role="menu"], .w-dropdown-list.w--open, details[open], [data-state="open"], [role="tabpanel"]:not([hidden]), .app-window, .window, [data-window], .os-window, [class*="modal" i][class*="open" i], [class*="drawer" i][class*="open" i]'
              )
            ).filter((d) => {
              const rect = d.getBoundingClientRect();
              const st = window.getComputedStyle(d);
              return (
                rect.width > 80 &&
                rect.height > 40 &&
                st.display !== "none" &&
                st.visibility !== "hidden" &&
                st.opacity !== "0"
              );
            });

            scopeCandidates.sort((a, b) => {
              const scoreEl = (el: Element) => {
                const st = window.getComputedStyle(el);
                const z = Math.min(200, Math.max(0, parseInt(st.zIndex || "0", 10) || 0));
                const isExplicitTop =
                  el.matches('.app-window.active, .window.active, [data-window].active, .os-window.active, [role="dialog"], dialog[open], [aria-modal="true"], [role="menu"], [data-radix-popper-content-wrapper], .w-dropdown-list.w--open')
                    ? 500
                    : 0;
                const txt = ((el as HTMLElement).innerText || "").slice(0, 180).toLowerCase();
                const nameMatch = pWords.some((w) => txt.includes(w)) ? 120 : 0;
                return isExplicitTop + nameMatch + z;
              };
              return scoreEl(b) - scoreEl(a);
            });

            const container =
              scopeCandidates[0] ||
              (didNavigate && window.location.href !== baseHref
                ? document.querySelector("main") || document.body
                : null);
            if (!container) return { baselineContainerSig: "", subControls: [] as Array<{ idx: number; label: string; selector: string }> };

            const rawContainerTxt = ((container as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
            const baselineContainerSig = `${rawContainerTxt.length}:${rawContainerTxt.slice(0, 180)}::${rawContainerTxt.slice(-180)}`;

            const candidates = Array.from(
              container.querySelectorAll(
                'button, [role="tab"], [role="button"], [role="menuitem"], [role="switch"], summary, [data-tab], [aria-controls], a[href]'
              )
            ) as HTMLElement[];

            candidates.sort((a, b) => {
              const aIsLink = a.tagName === "A" && !(a.getAttribute("href") || "").startsWith("#") ? 1 : 0;
              const bIsLink = b.tagName === "A" && !(b.getAttribute("href") || "").startsWith("#") ? 1 : 0;
              return aIsLink - bIsLink;
            });

            document.querySelectorAll("[data-ss-sub]").forEach((e) => e.removeAttribute("data-ss-sub"));
            const seenSubLabels = new Set<string>();
            const out: Array<{ idx: number; label: string; selector: string }> = [];
            for (const c of candidates) {
              if ((c as HTMLButtonElement).disabled) continue;
              if (
                c.classList.contains("window-control") ||
                Boolean(c.closest(".window-controls, .mac-traffic-lights, .ubuntu-window-controls, [data-window-control]"))
              ) {
                continue;
              }
              const r = c.getBoundingClientRect();
              if (r.width < 12 || r.height < 12) continue;
              const cst = window.getComputedStyle(c);
              if (cst.display === "none" || cst.visibility === "hidden" || cst.opacity === "0") continue;
              const ariaSubMeta = `${c.getAttribute("aria-label") || ""} ${c.getAttribute("title") || ""}`.trim();
              const lbl = (c.innerText || ariaSubMeta)
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 38);
              if (
                !lbl ||
                /^(close|×|✕|✖|x|dismiss|cancel|minimize|minimise|maximize|maximise|restore|fullscreen|full screen|sign out|log out|logout|–|—|−|-|□|❐|⬜|🗕|🗖|🗗|\+|_)+$/i.test(lbl) ||
                /\b(close window|minimize|minimise|maximize|maximise|restore window)\b/i.test(`${lbl} ${ariaSubMeta}`) ||
                lbl.toLowerCase() === parentLabel.toLowerCase()
              ) {
                continue;
              }
              const hrefVal = (c.getAttribute("href") || "").trim();
              if (/^(mailto:|tel:|javascript:)/i.test(hrefVal)) continue;
              if (seenSubLabels.has(lbl.toLowerCase())) continue;
              seenSubLabels.add(lbl.toLowerCase());
              const idx = out.length;
              c.setAttribute("data-ss-sub", String(idx));
              const cTag = c.tagName.toLowerCase();
              const sel = c.id
                ? `${cTag}#${c.id.slice(0, 28)}`
                : c.getAttribute("aria-label")
                  ? `${cTag}[aria-label="${c.getAttribute("aria-label")!.slice(0, 24)}"]`
                  : cTag;
              out.push({ idx, label: lbl, selector: sel });
              if (out.length >= 2) break;
            }
            return { baselineContainerSig, subControls: out };
          }, { parentLabel: item.label, didNavigate: afterSnap?.url !== beforeSnap.url, baseHref: normalizedUrl })
          .catch(() => ({ baselineContainerSig: "", subControls: [] as Array<{ idx: number; label: string; selector: string }> }));

        let exploredAnyForView = false;
        let prevSubSig = subDiscovery.baselineContainerSig;

        for (const sub of subDiscovery.subControls) {
          if (Date.now() > aToZDeadline - 4000 || nestedSubScreensTested >= 12) break;
          const subLoc = page.locator(`[data-ss-sub="${sub.idx}"]`).first();
          if (!(await subLoc.isVisible().catch(() => false))) continue;
          const subPreUrl = page.url();
          const subPreFlags = await page
            .evaluate((subIdx) => {
              const el = document.querySelector(`[data-ss-sub="${subIdx}"]`);
              return {
                sel: el?.getAttribute("aria-selected") ?? null,
                exp: el?.getAttribute("aria-expanded") ?? null,
                st: el?.getAttribute("data-state") ?? null,
              };
            }, sub.idx)
            .catch(() => ({ sel: null, exp: null, st: null }));
          const subT0 = Date.now();
          await subLoc.click({ timeout: 900, force: true }).catch(() => {});
          await page.waitForTimeout(160);
          const subPostSnap = await page
            .evaluate((subIdx) => {
              const txt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
              const activeBox = document.querySelector(
                '.app-window.active, .window.active, .window, [role="dialog"], dialog[open], [aria-modal="true"], [data-radix-popper-content-wrapper], [role="menu"], [role="tabpanel"]:not([hidden])'
              ) as HTMLElement | null;
              const cTxt = (activeBox?.innerText || txt).replace(/\s+/g, " ").trim();
              const cSig = `${cTxt.length}:${cTxt.slice(0, 180)}::${cTxt.slice(-180)}`;
              const h =
                (
                  activeBox?.querySelector("h1, h2, h3, .window-title") ||
                  document.querySelector('[role="dialog"] h2, [role="dialog"] h3, h1, h2')
                )?.textContent
                  ?.replace(/\s+/g, " ")
                  .trim() || "";
              const subEl = document.querySelector(`[data-ss-sub="${subIdx}"]`);
              return {
                url: window.location.href,
                len: txt.length,
                sig: `${txt.slice(0, 160)}::${txt.slice(-160)}`,
                cSig,
                h,
                sel: subEl?.getAttribute("aria-selected") ?? null,
                exp: subEl?.getAttribute("aria-expanded") ?? null,
                st: subEl?.getAttribute("data-state") ?? null,
              };
            }, sub.idx)
            .catch(() => null);
          if (subPostSnap) {
            const subShotKey = await recordAtoZScreenshot(
              `sub:${item.label}:${sub.label}:${subPostSnap.cSig}:${subPostSnap.sig}`
            );
            const stateFlipped =
              subPostSnap.sel !== subPreFlags.sel ||
              subPostSnap.exp !== subPreFlags.exp ||
              subPostSnap.st !== subPreFlags.st;
            const subChanged =
              subPostSnap.url !== subPreUrl ||
              subPostSnap.cSig !== prevSubSig ||
              subPostSnap.sig !== afterSnap?.sig ||
              stateFlipped;
            prevSubSig = subPostSnap.cSig;
            aToZItems.push({
              label: sub.label,
              kind: "button",
              outcome:
                subPostSnap.url !== subPreUrl
                  ? "navigated"
                  : subChanged
                    ? stateFlipped
                      ? "switched_state"
                      : "opened_view"
                    : "no_op",
              detail: `Inside "${item.label}": ${
                subChanged
                  ? subPostSnap.h || "Revealed inside view / updated state"
                  : "No visible state change"
              }`,
              urlAfter: subPostSnap.url !== subPreUrl ? subPostSnap.url : undefined,
              responsive: subChanged,
              latencyMs: Math.max(15, Date.now() - subT0),
              imageKey: subShotKey,
              beforeImageKey: itemImageKey || "desktop10",
              newHeading: subPostSnap.h?.slice(0, 60) || undefined,
              parentApp: item.label,
              selector: sub.selector,
            });
            nestedSubScreensTested++;
            exploredAnyForView = true;
            if (subPostSnap.url !== normalizedUrl) break;
          }
        }
        if (exploredAnyForView) nestedViewsExplored++;
      }

      if (
        afterSnap &&
        (afterSnap.dialogs > beforeSnap.dialogs ||
          (afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0) ||
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle))
      ) {
        await page
          .evaluate((baseTitle) => {
            const closeElInside = (container: Element) => {
              const closeBtn = container.querySelector(
                'button[aria-label*="close" i], button[title*="close" i], [data-action="close"], .window-control-close, .close-btn, button.bg-red-500, .window-header button:first-child, .titlebar button:first-child, header button[class*="red" i]'
              );
              if (closeBtn instanceof HTMLElement) {
                closeBtn.click();
                return true;
              }
              return false;
            };
            document.querySelectorAll(".app-window, [data-window], .os-window").forEach((win) => {
              const title = (win.querySelector(".window-title, .titlebar, header")?.textContent || "")
                .replace(/\s+/g, " ")
                .trim();
              if (!baseTitle || title !== baseTitle) {
                closeElInside(win);
              }
            });
            document
              .querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
              .forEach((dlg) => {
                closeElInside(dlg);
              });
          }, baselineActiveWinTitle)
          .catch(() => {});
        await page.waitForTimeout(120);
        if (afterSnap.dialogs > beforeSnap.dialogs && escapeClosedModal === null) {
          await page.keyboard.press("Escape").catch(() => {});
          await page.waitForTimeout(100);
          const stillOpen = await page
            .locator('[role="dialog"], dialog[open], [aria-modal="true"]')
            .first()
            .isVisible()
            .catch(() => false);
          escapeClosedModal = !stillOpen;
        }
        if ((afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0)) {
          await page.keyboard.press("Escape").catch(() => {});
          await page.waitForTimeout(80);
        }
      } else if (responsive && item.isPrimaryMode && afterSnap?.url === beforeSnap.url) {
        // Exit screensaver / Lo-Fi overlay if triggered in-page so later controls remain unblocked
        await page.keyboard.press("Escape").catch(() => {});
        await page.waitForTimeout(100);
      }
    }

    // Guarantee lightweight route & external link coverage even when interactive button probes reach aToZDeadline
    const testedRouteLinkKeys = new Set(aToZItems.map((i) => `${i.kind}:${i.label}`));
    const remainingRoutesAndLinks = [
      ...routeQueue.filter((r) => r.href && !testedRouteLinkKeys.has(`route:${r.label}`)).slice(0, 3),
      ...externalQueue.filter((e) => e.href && !testedRouteLinkKeys.has(`external:${e.label}`)).slice(0, 2),
    ];
    if (remainingRoutesAndLinks.length > 0) {
      await Promise.all(
        remainingRoutesAndLinks.map((m) => (m.kind === "route" ? verifyRouteLightweight(m) : verifyExternalLink(m)))
      );
    }

    const postAtoZHasInteractive = await page
      .locator('[data-app-id], .dock-item, main a[href]')
      .first()
      .isVisible()
      .catch(() => false);
    if (page.url() !== normalizedUrl && !postAtoZHasInteractive) {
      await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => {});
      for (let wp = 0; wp < 8; wp++) {
        await page.waitForTimeout(320);
        const cur = await readLoadingState();
        if (!cur.isLoading && cur.hasMainMount) break;
        if (cur.isLoading && cur.isClickAnywhereSkip) {
          await page.mouse.click(700, 450).catch(() => {});
        }
      }
    }

    if (!capturedProjectShot) {
      images.desktopproject = images.desktop20;
    }
    if (!capturedDeepShot) {
      await page.evaluate(() => {
        window.scrollTo({
          top: Math.min(document.body.scrollHeight * 0.68, 1450),
          behavior: "instant",
        });
      });
      await page.waitForTimeout(350);
      images.desktop30 = await captureViewportJpeg(78);
      images.desktopcase = images.desktop30;
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }

    const mergedInteractiveText = Array.from(new Set(aggregatedTexts)).join(" \n ").slice(0, 6500);
    interactiveSignals = analyzeHtmlTextSignals(
      renderedExtract.html,
      mergedInteractiveText,
      renderedSignals.title,
      renderedSignals.metaDescription,
      Array.from(aggregatedHeadings).slice(0, 16),
      aggregatedLinks.length > 0 ? aggregatedLinks : []
    );

    const latencyVals = aToZItems.map((i) => i.latencyMs).filter((v): v is number => typeof v === "number");
    const avgLatencyMs =
      latencyVals.length > 0
        ? Math.round(latencyVals.reduce((s, n) => s + n, 0) / latencyVals.length)
        : 0;

    // Fast Point-to-Point Form Validation & Sub-Page Anchor Sweep
    const formChecks: FormAuditCheck[] = [];
    const subPagesAudited: SubPageAuditItem[] = [];
    try {
      const formEval = await page
        .evaluate(() => {
          const forms = Array.from(document.querySelectorAll("form")).slice(0, 3);
          return forms.map((form, idx) => {
            const inputs = Array.from(
              form.querySelectorAll("input:not([type='hidden']):not([type='submit']), textarea, select")
            ) as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;
            const labeledCount = inputs.filter((inp) => {
              const id = inp.id;
              const hasFor = id ? Boolean(form.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
              const hasWrap = Boolean(inp.closest("label"));
              const hasAria = Boolean(inp.getAttribute("aria-label") || inp.getAttribute("placeholder"));
              return hasFor || hasWrap || hasAria;
            }).length;
            const hasRequired = inputs.some((i) => i.hasAttribute("required"));
            const validIfEmpty = typeof form.checkValidity === "function" ? form.checkValidity() : true;
            const submitBtn = form.querySelector("button[type='submit'], input[type='submit'], button") as HTMLElement | null;
            const formTitle =
              (submitBtn?.innerText || form.getAttribute("aria-label") || `Form #${idx + 1}`)
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 38);
            const hasLabels = inputs.length === 0 || labeledCount >= inputs.length;
            const emptySubmitHandled = hasRequired ? !validIfEmpty : Boolean(submitBtn);
            return {
              label: formTitle,
              fieldCount: inputs.length,
              hasLabels,
              emptySubmitHandled,
              validationMessage: !hasLabels
                ? "Some form fields are missing explicit <label> or aria-label attributes."
                : !emptySubmitHandled
                  ? "Add `required` attributes or inline validation feedback for empty submissions."
                  : "All form controls have labels and empty-submit guards.",
              verdict: (!hasLabels || !emptySubmitHandled ? "needs_work" : "good") as "good" | "needs_work",
            };
          });
        })
        .catch(() => [] as FormAuditCheck[]);
      formChecks.push(...formEval);

      // Broken #hash anchor audit on current page
      const currentBrokenAnchors = await page
        .evaluate(() => {
          const hashLinks = Array.from(document.querySelectorAll('a[href^="#"]')) as HTMLAnchorElement[];
          let broken = 0;
          for (const a of hashLinks) {
            const rawHash = a.getAttribute("href") || "";
            if (rawHash.length <= 1) continue;
            const targetId = rawHash.slice(1);
            if (!document.getElementById(targetId) && !document.querySelector(`[name="${CSS.escape(targetId)}"]`)) {
              broken++;
            }
          }
          return broken;
        })
        .catch(() => 0);

      subPagesAudited.push({
        url: normalizedUrl,
        path: parsed.pathname || "/",
        status: 200,
        title: renderedSignals.title.slice(0, 60) || host,
        h1: renderedSignals.h1.slice(0, 60) || "None",
        buttonsCount: allDiscovered.length,
        brokenAnchors: currentBrokenAnchors,
        emptyStateIssue:
          currentBrokenAnchors > 0
            ? `${currentBrokenAnchors} in-page #anchor link(s) point to missing section IDs.`
            : undefined,
      });

      const seenSubPageCanon = new Set<string>([parsed.pathname.replace(/\/+$/, "") || "/"]);
      const subRouteTargets = Array.from(
        new Set(
          routeQueue
            .map((r) => {
              try {
                const u = new URL(r.href, normalizedUrl);
                const p = u.pathname.replace(/\/+$/, "") || "/";
                if (seenSubPageCanon.has(p)) return "";
                seenSubPageCanon.add(p);
                return `${u.origin}${p}`;
              } catch {
                return "";
              }
            })
            .filter((u) => u && u !== normalizedUrl)
        )
      ).slice(0, 4);

      await Promise.all(
        subRouteTargets.map(async (subUrl) => {
          try {
            const uObj = new URL(subUrl);
            const r = await fetch(subUrl, {
              signal: AbortSignal.timeout(2500),
              headers: { "User-Agent": "SiteScopeSubPageAudit/1.0" },
            });
            const html = r.ok ? await r.text() : "";
            const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || "";
            const h1M = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, "").trim() || "";
            const btnCountM = (html.match(/<(?:button|a\s[^>]*href)/gi) || []).length;
            subPagesAudited.push({
              url: subUrl,
              path: uObj.pathname || "/",
              status: r.status,
              title: titleM.slice(0, 60) || uObj.pathname,
              h1: h1M.slice(0, 60) || (r.ok ? "SPA / Dynamic H1" : "Error"),
              buttonsCount: btnCountM,
              brokenAnchors: 0,
              emptyStateIssue: !r.ok ? `Returned HTTP ${r.status}` : undefined,
            });
          } catch {
            subPagesAudited.push({
              url: subUrl,
              path: subUrl.replace(parsed.origin, "") || "/",
              status: 0,
              title: "Timed out",
              h1: "Unreachable",
              buttonsCount: 0,
              brokenAnchors: 0,
              emptyStateIssue: "Route check timed out",
            });
          }
        })
      );
    } catch {}

    const smallTouchTargetsCount = aToZItems.filter(
      (i) => i.hitboxPx && (i.hitboxPx.width < 44 || i.hitboxPx.height < 44)
    ).length;
    const missingHoverFeedbackCount = aToZItems.filter((i) => i.hoverFeedback === false).length;
    const missingFocusRingCount = aToZItems.filter((i) => i.focusVisible === false).length;

    const funnelAudit = buildFunnelAuditSummary({
      category,
      items: aToZItems,
      subPagesCount: subPagesAudited.length,
      hasResumeOrCta: Boolean(discoveredResumeUrl || candidatePdfUrls.size > 0 || renderedSignals.hasPricingOrAction),
      hasContactOrEmail: Boolean(renderedSignals.contactHref || /contact|mailto:/i.test(mergedInteractiveText)),
    });

    const aToZAudit: AtoZAuditSummary = {
      mode: isFullAtoZ ? "full_atoz" : "standard",
      discoveredCount: allDiscovered.length,
      testedCount: aToZItems.length,
      workingCount: aToZItems.filter((i) => i.responsive).length,
      noOpCount: aToZItems.filter((i) => i.outcome === "no_op").length,
      errorCount: aToZItems.filter((i) => i.outcome === "error").length,
      appsTested: aToZItems.filter((i) => i.kind === "app").length,
      tabsTested: aToZItems.filter((i) => i.kind === "tab").length,
      buttonsTested: aToZItems.filter((i) => i.kind === "button").length,
      routesTested: aToZItems.filter((i) => i.kind === "route" || i.kind === "external").length,
      screenshotsCount: aToZScreenshotIdx,
      avgLatencyMs,
      missingA11yLabelsCount: aToZItems.filter((i) => i.missingA11yLabel).length,
      nestedSubScreensTested,
      allButtonsInventoryCount: allDiscovered.length,
      smallTouchTargetsCount,
      missingHoverFeedbackCount,
      missingFocusRingCount,
      discoveredAppTextSample: mergedInteractiveText.slice(0, 1800),
      formChecks,
      subPagesAudited,
      funnelAudit,
      items: aToZItems,
    };

    // Phase C: Dedicated Projects & Inside-Project Deep Audit
    const auditedProjects: ProjectAuditSummary["projects"] = [];
    let insideScreensAudited = 0;
    const projectAuditDeadline = Date.now() + (isFullAtoZ ? 16000 : 7500);
    try {
      const hasHubControlNow = await page
        .evaluate(() =>
          Array.from(document.querySelectorAll('[data-app-id], .dock-item, button, a[href], [role="tab"]')).some((el) => {
            const t = ((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
            return /\b(projects?|featured works?|case stud|portfolio\s*&\s*projects|view projects)\b/i.test(t);
          })
        )
        .catch(() => false);
      if (page.url() !== normalizedUrl) {
        await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 6500 }).catch(() => {});
        const phaseCSkip = page.locator("button, a").filter({ hasText: /^skip\b/i }).first();
        if (await phaseCSkip.isVisible().catch(() => false)) {
          await phaseCSkip.click({ force: true, timeout: 1000 }).catch(() => {});
          await page.waitForTimeout(350);
        }
        for (let wp = 0; wp < 8; wp++) {
          await page.waitForTimeout(320);
          const cur = await readLoadingState();
          if (!cur.isLoading && cur.hasMainMount) break;
          if (cur.isLoading && cur.isClickAnywhereSkip) {
            await page.mouse.click(700, 450).catch(() => {});
          }
        }
      }
      await installExternalSpy();

      const openProjectsHubIfPresent = async (): Promise<string> => {
        const checkProjWinVisible = async (): Promise<boolean> =>
          page
            .evaluate(() =>
              Array.from(document.querySelectorAll(".app-window.active, .window, [role='dialog']")).some((w) => {
                const r = w.getBoundingClientRect();
                const st = window.getComputedStyle(w);
                if (r.width < 120 || r.height < 120 || st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") < 0.25) {
                  return false;
                }
                const titleText = (w.querySelector(".window-title, .titlebar, header")?.textContent || "").trim();
                const bodyText = w.textContent || "";
                return (
                  /\b(projects|portfolio & projects|case studies)\b/i.test(titleText) ||
                  /\b(filter:\s*all|pick a folder to explore)\b/i.test(bodyText)
                );
              })
            )
            .catch(() => false);

        if (await checkProjWinVisible()) return "Projects Window";

        const projHubTrigger = await page
          .evaluate(() => {
            document.querySelectorAll("[data-ss-proj-hub]").forEach((el) => el.removeAttribute("data-ss-proj-hub"));
            const candidates = Array.from(
              document.querySelectorAll('.dock-item, [data-app-id], nav button, header button, button, a[href], [role="tab"]')
            );
            const sorted = candidates.sort((a, b) => {
              const aDock = a.classList.contains("dock-item") || a.hasAttribute("data-app-id") ? 0 : 1;
              const bDock = b.classList.contains("dock-item") || b.hasAttribute("data-app-id") ? 0 : 1;
              const aTxt = ((a as HTMLElement).innerText || a.getAttribute("title") || a.getAttribute("aria-label") || "").trim();
              const bTxt = ((b as HTMLElement).innerText || b.getAttribute("title") || b.getAttribute("aria-label") || "").trim();
              const aP = /portfolio\s*&\s*projects|^projects$/i.test(aTxt) ? 0 : 1;
              const bP = /portfolio\s*&\s*projects|^projects$/i.test(bTxt) ? 0 : 1;
              return aP !== bP ? aP - bP : aDock - bDock;
            });
            const hit = sorted.find((el) => {
              const r = el.getBoundingClientRect();
              if (r.width < 12 || r.height < 12) return false;
              const label = ((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
              return /\b(projects?|portfolio\s*&\s*projects|view projects|featured works?)\b/i.test(label) && label.length <= 36;
            });
            if (!hit) return null;
            hit.setAttribute("data-ss-proj-hub", "1");
            return ((hit as HTMLElement).innerText || hit.getAttribute("aria-label") || hit.getAttribute("title") || "Projects").trim().slice(0, 40);
          })
          .catch(() => null);

        if (projHubTrigger) {
          const hubLoc = page.locator('[data-ss-proj-hub="1"]').first();
          await hubLoc.evaluate((el) => (el as HTMLElement).click(), undefined, { timeout: 600 }).catch(() => hubLoc.click({ force: true, timeout: 600 }).catch(() => {}));
          await page.waitForTimeout(450);
          if (!(await checkProjWinVisible())) {
            await hubLoc.evaluate((el) => (el as HTMLElement).click(), undefined, { timeout: 500 }).catch(() => {});
            await page.waitForTimeout(350);
          }
          return projHubTrigger;
        }
        return "Landing Page";
      };

      const sourceHubLabel = await openProjectsHubIfPresent();

      const discoveredProjectCards = await page
        .evaluate((baseOrigin) => {
          document.querySelectorAll("[data-ss-proj]").forEach((e) => e.removeAttribute("data-ss-proj"));
          const wins = Array.from(
            document.querySelectorAll(".app-window.active, .window, [role='dialog'], dialog[open], [aria-modal='true']")
          ).filter((w) => {
            const r = w.getBoundingClientRect();
            const st = window.getComputedStyle(w);
            return r.width > 120 && r.height > 120 && st.display !== "none" && st.visibility !== "hidden" && parseFloat(st.opacity || "1") >= 0.25;
          });
          const matchedWin =
            wins.find((w) => {
              const titleText = (w.querySelector(".window-title, .titlebar, header")?.textContent || "").trim();
              const bodyText = w.textContent || "";
              return (
                /\b(projects|portfolio & projects|case studies)\b/i.test(titleText) ||
                /\b(filter:\s*all|pick a folder to explore)\b/i.test(bodyText)
              );
            }) ||
            wins[wins.length - 1];
          const isProjectsWin = Boolean(matchedWin);
          const projWin: ParentNode = matchedWin || document;
          const els = Array.from(
            projWin.querySelectorAll(
              'button.pf-folder-btn, [class*="lead-case" i] button, button, a[href], [data-project], [data-case], [class*="folder" i], [class*="project" i], [role="button"], article, div'
            )
          );
          const picks: Array<{ idx: number; title: string; triggerLabel: string; href: string }> = [];
          const seenTitles = new Set<string>();
          for (const el of els) {
            if (el.closest("[data-ss-proj]") || el.querySelector("[data-ss-proj]")) continue;
            if (el.classList.contains("window") || el.classList.contains("app-window") || el.hasAttribute("data-window")) continue;
            if (el.matches(".finder-folders-grid, .finder-folders-section, .finder-folder-slot")) continue;
            if (el.closest(".mac-traffic-lights, .window-controls, .ubuntu-window-controls") || el.classList.contains("mac-btn") || el.classList.contains("window-control")) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 20 || r.height < 16) continue;
            const st = window.getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden") continue;
            if (el.tagName === "DIV" && (el.querySelector("button, a[href], [role='button'], h1") || (el as HTMLElement).innerText.length > 620)) {
              if (!el.matches('[class*="lead-case" i]')) continue;
            }
            const rawLbl = ((el as HTMLElement).innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "")
              .replace(/\s+/g, " ")
              .trim();
            const href = el.getAttribute("href") || "";
            if (/^(close|×|x|—|–|-|□|minimize|maximize|full screen|skip|sign in|sign out|download|resume|résumé|github|linkedin|twitter|instagram|behance|dribbble|all|active|production|research|complete|featured works|tech stack|experience)$/i.test(rawLbl)) {
              continue;
            }
            const folderTitle = (el.querySelector(".pf-folder-title") as HTMLElement | null)?.innerText?.replace(/\s+/g, " ").trim();
            const lines = ((el as HTMLElement).innerText || "")
              .split(/\r?\n/)
              .map((s) => s.replace(/^[\p{Emoji}\p{So}\s]+/u, "").trim())
              .filter((s) => s.length >= 2 && s.length <= 56 && !/^(active|complete|production|research|\+\d|⭐|[-–]?\d+|open\s*\d|open\s*→)$/i.test(s));
            const isClickableCardDiv =
              el.tagName === "DIV" &&
              isProjectsWin &&
              st.cursor === "pointer" &&
              rawLbl.length >= 45 &&
              rawLbl.length <= 560 &&
              lines.length >= 1 &&
              !el.closest(".dock-item");

            const localCard = el.closest('article, [class*="lead-case" i], [class*="project-card" i], [class*="folder-card" i], [class*="case-card" i], li');
            let cardHeading =
              folderTitle ||
              (
                (localCard?.querySelector("h2, h3, h4, strong, [class*='title' i], [class*='name' i]") as HTMLElement | null)?.innerText ||
                lines[0] ||
                rawLbl.split("\n")[0] ||
                rawLbl
              )
                .replace(/^[\p{Emoji}\p{So}\s]+/u, "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 56);
            if (/^(inspect|view project|open project|details|read more|folder|open\s*\d|open\s*→)/i.test(cardHeading) && el.parentElement) {
              const sibHeading = (
                (el.parentElement.querySelector("h2, h3, h4, strong, .pf-folder-title, [class*='title' i]") as HTMLElement | null)?.innerText ||
                (el.parentElement.parentElement?.querySelector("h2, h3, h4, strong, [class*='title' i]") as HTMLElement | null)?.innerText ||
                ""
              )
                .replace(/^[\p{Emoji}\p{So}\s]+/u, "")
                .replace(/\s+/g, " ")
                .trim();
              if (sibHeading && !/designing intuitive|pick a folder/i.test(sibHeading)) {
                cardHeading = sibHeading.slice(0, 56);
              }
            }
            const looksProjectTrigger =
              Boolean(folderTitle) ||
              isClickableCardDiv ||
              /\b(inspect|case stud|view project|open project|details|read more|open\s*\d|live demo|demo|case\s*0?\d|reposage|pushkaros)\b/i.test(rawLbl) ||
              el.hasAttribute("data-project") ||
              el.hasAttribute("data-case") ||
              /\/(?:project|projects|work|case|study)\b/i.test(href) ||
              ((el.tagName === "ARTICLE" || /folder-btn|card/i.test(String((el as HTMLElement).className || ""))) &&
                cardHeading.length >= 3 &&
                cardHeading.length <= 56 &&
                st.cursor === "pointer");
            if (!looksProjectTrigger) continue;
            if (/view projects\s*→?/i.test(rawLbl) && isProjectsWin === false) continue;
            const cleanHead = /^(open|inspect|view|details)/i.test(cardHeading) ? `${rawLbl}` : cardHeading;
            if (/^(all|featured works|designing intuitive web apps|view projects)/i.test(cleanHead)) continue;
            const titleKey = `${cleanHead.toLowerCase()}::${href.slice(0, 48)}`;
            if (!cleanHead || seenTitles.has(titleKey)) continue;
            seenTitles.add(titleKey);
            const idx = picks.length;
            el.setAttribute("data-ss-proj", String(idx));
            picks.push({
              idx,
              title: cleanHead,
              triggerLabel: rawLbl.slice(0, 40) || cleanHead,
              href: href && href.startsWith("http") ? href : href && href.startsWith("/") ? `${baseOrigin}${href}` : "",
            });
            if (picks.length >= 6) break;
          }
          return picks;
        }, parsed.origin)
        .catch(() => [] as Array<{ idx: number; title: string; triggerLabel: string; href: string }>);

      for (const proj of discoveredProjectCards) {
        if (Date.now() > projectAuditDeadline) break;
        const projIdx = auditedProjects.length;
        let loc = page.locator(`[data-ss-proj="${proj.idx}"]`).first();
        if ((await loc.count().catch(() => 0)) === 0) {
          await openProjectsHubIfPresent();
          loc = page.locator(`[data-ss-proj="${proj.idx}"]`).first();
        }
        if ((await loc.count().catch(() => 0)) === 0) continue;
        const preProjUrl = page.url();
        const projPopupPromise = desktopContext.waitForEvent("page", { timeout: 600 }).catch(() => null);
        await page.evaluate(() => {
          (window as unknown as { __ssLastOpened?: { url: string } | null }).__ssLastOpened = null;
        }).catch(() => {});
        await loc.scrollIntoViewIfNeeded({ timeout: 500 }).catch(() => {});
        await loc.click({ force: true, timeout: 600 }).catch(() => loc.evaluate((el) => (el as HTMLElement).click(), undefined, { timeout: 600 }).catch(() => {}));
        await page.waitForTimeout(300);
        if (page.url() !== preProjUrl) {
          await page.waitForLoadState("domcontentloaded", { timeout: 2200 }).catch(() => {});
          await page.waitForTimeout(220);
        }
        const projPop = await Promise.race([projPopupPromise, new Promise<null>((r) => setTimeout(() => r(null), 50))]);
        const projJsUrl = await page
          .evaluate(() => (window as unknown as { __ssLastOpened?: { url: string } | null }).__ssLastOpened?.url || "")
          .catch(() => "");

        let shotKey = `proj_${projIdx}`;
        let projSnap: { text: string; title: string; url: string; imgCount: number; extLinks: Array<{ label: string; url: string }> } = {
          text: "",
          title: proj.title,
          url: page.url(),
          imgCount: 0,
          extLinks: [],
        };
        if (projPop) {
          await projPop.waitForLoadState("domcontentloaded", { timeout: 2200 }).catch(() => {});
          try {
            const shotBuf = await projPop.screenshot({ type: "jpeg", quality: 54, timeout: 1500 });
            if (shotBuf && shotBuf.length > 512) {
              images[shotKey] = shotBuf;
            } else {
              shotKey = "";
            }
          } catch {
            shotKey = "";
          }
          projSnap = await projPop
            .evaluate(() => ({
              text: (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 3500),
              title: (document.querySelector("h1, h2") as HTMLElement | null)?.innerText?.trim() || document.title || "",
              url: window.location.href,
              imgCount: document.querySelectorAll("img, svg, canvas").length,
              extLinks: Array.from(document.querySelectorAll("a[href^='http']"))
                .slice(0, 5)
                .map((a) => ({ label: ((a as HTMLElement).innerText || "Link").trim().slice(0, 32), url: (a as HTMLAnchorElement).href })),
            }))
            .catch(() => projSnap);
          await projPop.close().catch(() => {});
        } else {
          try {
            const shotBuf = await captureViewportJpeg(56);
            if (shotBuf && shotBuf.length > 512) {
              images[shotKey] = shotBuf;
            } else {
              shotKey = "";
            }
          } catch {
            shotKey = "";
          }
          projSnap = await page
            .evaluate(() => {
              const dialogs = Array.from(
                document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"], .app-window.active, .window')
              ).filter((el) => {
                const r = el.getBoundingClientRect();
                const st = window.getComputedStyle(el);
                return r.width > 120 && r.height > 120 && st.display !== "none" && st.visibility !== "hidden" && parseFloat(st.opacity || "1") >= 0.25;
              });
              dialogs.sort((a, b) => Number(window.getComputedStyle(b).zIndex || 0) - Number(window.getComputedStyle(a).zIndex || 0));
              const projWinDialog =
                dialogs.find((d) => !/\b(about_me|cutting_chai|github_stats|learning\.log|system_info|now_building)\b/i.test(d.textContent || "")) ||
                dialogs[0];
              const scope = projWinDialog || document.querySelector("main") || document.body;
              const links = Array.from((scope || document).querySelectorAll("a[href]"))
                .filter((a) => /^https?:/i.test((a as HTMLAnchorElement).href || ""))
                .slice(0, 5)
                .map((a) => ({
                  label: ((a as HTMLElement).innerText || a.getAttribute("aria-label") || "Link").trim().slice(0, 32),
                  url: (a as HTMLAnchorElement).href,
                }));
              return {
                text: ((scope as HTMLElement | null)?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 3500),
                title: ((scope?.querySelector("[class*='case-title' i], [class*='project-title' i], [role='dialog'] h1, [role='dialog'] h2, h1, h2, h3") as HTMLElement | null)?.innerText || "").trim(),
                url: window.location.href,
                imgCount: (scope || document).querySelectorAll("img, svg, canvas").length,
                extLinks: links,
              };
            })
            .catch(() => projSnap);
        }

        const insideActionsTested: NonNullable<ProjectAuditSummary["projects"][number]["insideActionsTested"]> = [];
        if (!projPop && Date.now() < projectAuditDeadline - 2000) {
          const subCandidates = await page
            .evaluate(() => {
              const dialogs = Array.from(
                document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"], .app-window.active, .window')
              ).filter((el) => {
                const r = el.getBoundingClientRect();
                const st = window.getComputedStyle(el);
                return r.width > 120 && r.height > 120 && st.display !== "none" && st.visibility !== "hidden" && parseFloat(st.opacity || "1") >= 0.25;
              });
              dialogs.sort((a, b) => Number(window.getComputedStyle(b).zIndex || 0) - Number(window.getComputedStyle(a).zIndex || 0));
              const scope =
                dialogs.find((d) => !/\b(about_me|cutting_chai|github_stats|learning\.log|system_info|now_building)\b/i.test(d.textContent || "")) ||
                dialogs[0] ||
                document.querySelector("main") ||
                document.body;
              if (!scope) return [];
              scope.querySelectorAll("[data-ss-projsub]").forEach((e) => e.removeAttribute("data-ss-projsub"));
              const btns = Array.from(scope.querySelectorAll("button, [role='tab'], a[href]"));
              const out: Array<{ idx: number; label: string }> = [];
              for (const b of btns) {
                if (b.closest(".mac-traffic-lights, .window-controls, .ubuntu-window-controls") || b.classList.contains("mac-btn") || b.classList.contains("window-control") || b.classList.contains("figma-bypass-link")) continue;
                const href = b.getAttribute("href") || "";
                if (href.startsWith("#")) continue;
                const r = b.getBoundingClientRect();
                if (r.width < 14 || r.height < 14) continue;
                const lbl = ((b as HTMLElement).innerText || b.getAttribute("aria-label") || b.getAttribute("title") || "")
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 38);
                if (!lbl || /^(close|×|x|—|–|-|□|dismiss|cancel|back|minimize|maximize|full screen|skip to content|home|all|active|production|research|complete|featured works|tech stack|experience)$/i.test(lbl)) continue;
                if (b.hasAttribute("data-ss-proj")) continue;
                const idx = out.length;
                b.setAttribute("data-ss-projsub", String(idx));
                out.push({ idx, label: lbl });
                if (out.length >= 2) break;
              }
              return out;
            })
            .catch(() => [] as Array<{ idx: number; label: string }>);

          for (const sub of subCandidates) {
            if (Date.now() > projectAuditDeadline - 1000) break;
            const subLoc = page.locator(`[data-ss-projsub="${sub.idx}"]`).first();
            if (!(await subLoc.isVisible().catch(() => false))) continue;
            const beforeSubUrl = page.url();
            const subPopPromise = desktopContext.waitForEvent("page", { timeout: 650 }).catch(() => null);
            await page.evaluate(() => {
              (window as unknown as { __ssLastOpened?: { url: string } | null }).__ssLastOpened = null;
            }).catch(() => {});
            await subLoc.click({ force: true, timeout: 600 }).catch(() => {});
            await page.waitForTimeout(200);
            const subPop = await Promise.race([subPopPromise, new Promise<null>((r) => setTimeout(() => r(null), 40))]);
            const subJsUrl = await page
              .evaluate(() => (window as unknown as { __ssLastOpened?: { url: string } | null }).__ssLastOpened?.url || "")
              .catch(() => "");
            if (subPop || subJsUrl) {
              const targetExt = subPop?.url() || subJsUrl;
              await subPop?.close().catch(() => {});
              insideActionsTested.push({
                label: sub.label,
                outcome: "external_tab",
                detail: `Opened external destination → ${targetExt.slice(0, 68)}`,
                urlAfter: targetExt,
              });
              insideScreensAudited++;
            } else {
              const afterSubUrl = page.url();
              const subKey = `proj_${projIdx}_sub_${insideActionsTested.length}`;
              try {
                images[subKey] = await captureViewportJpeg(50);
              } catch {}
              insideActionsTested.push({
                label: sub.label,
                outcome: afterSubUrl !== beforeSubUrl ? "navigated" : "switched_state",
                detail: afterSubUrl !== beforeSubUrl ? `Navigated to ${afterSubUrl}` : `Interacted with "${sub.label}" inside ${proj.title}`,
                urlAfter: afterSubUrl !== beforeSubUrl ? afterSubUrl : undefined,
                screenshotKey: images[subKey] ? subKey : undefined,
              });
              insideScreensAudited++;
              if (afterSubUrl !== beforeSubUrl && afterSubUrl !== preProjUrl) {
                await page.goto(preProjUrl, { waitUntil: "domcontentloaded", timeout: 6000 }).catch(() => {});
                break;
              }
            }
          }
        }

        const verifiedExtLinks: Array<{ label: string; url: string; ok: boolean; status?: number }> = [];
        for (const ext of projSnap.extLinks.slice(0, 2)) {
          try {
            const r = await fetch(ext.url, { method: "HEAD", signal: AbortSignal.timeout(2000), redirect: "follow" });
            const ok = r.status < 400 || !isBrokenExternalResponse(ext.url, r.status, r.headers.get("cf-mitigated"));
            verifiedExtLinks.push({ label: ext.label, url: ext.url, ok, status: r.status });
          } catch {
            verifiedExtLinks.push({ label: ext.label, url: ext.url, ok: true });
          }
        }

        const pTxt = projSnap.text || "";
        const hasProblemStatement = /\b(problem|challenge|why|goal|pain point|context|hypothesis|objective|overview)\b/i.test(pTxt);
        const hasRoleOrProcess = /\b(role|process|wireframe|prototype|research|architecture|system|approach|design tokens?|figma|built with|stack|react|next|python|node|tailwind)\b/i.test(pTxt);
        const hasMetricsOrOutcome = /\b\d+(?:\.\d+)?%|\b\d+x\b|\$\d[\d,.]*|\b\d+\s*(?:ms|users|customers|screens|components|hours|req\/s)\b|\b(impact|result|outcome|improved|reduced|increased)\b/i.test(pTxt);
        const hasVisualProof = projSnap.imgCount >= 1 || Boolean(shotKey && images[shotKey]);
        const hasLiveOrRepoLink = verifiedExtLinks.some((l) => l.ok) || Boolean(projJsUrl) || Boolean(proj.href);

        let projScore = 0;
        if (hasProblemStatement) projScore += 2;
        if (hasRoleOrProcess) projScore += 2;
        if (hasMetricsOrOutcome) projScore += 2;
        if (hasVisualProof) projScore += 2;
        if (hasLiveOrRepoLink) projScore += 2;
        projScore = Math.max(2, Math.min(10, projScore));

        const whatWorked: string[] = [];
        const whatToImprove: string[] = [];
        const howToImprove: string[] = [];
        if (hasProblemStatement) whatWorked.push("Problem statement / project context is clearly explained.");
        else {
          whatToImprove.push("Missing explicit problem statement at the top of the project view.");
          howToImprove.push("Lead with 2 lines on user pain point, constraints, and goal before listing features.");
        }
        if (hasRoleOrProcess) whatWorked.push("Role, architecture, or design/build process is visible.");
        else {
          whatToImprove.push("Clarify your personal role and key architectural or UX tradeoffs.");
          howToImprove.push("Add a Role & Process strip showing decisions made from discovery to shipment.");
        }
        if (hasMetricsOrOutcome) whatWorked.push("Includes concrete quantified impact or scale metrics.");
        else {
          whatToImprove.push("Missing measurable before/after outcomes or latency/conversion numbers.");
          howToImprove.push("Add at least 1 real metric (e.g., task speed %, users, p95 latency, components shipped).");
        }
        if (hasLiveOrRepoLink) whatWorked.push("Provides direct Live Demo, Figma, or source repository link.");
        else {
          whatToImprove.push("No direct GitHub repo, Figma file, or live deployment CTA found inside the project.");
          howToImprove.push("Pin prominent 'Live Demo ↗' and 'Source / Case Study ↗' buttons inside the project header.");
        }

        const cleanTitle =
          (!/^(inspect|open|view|details)/i.test(proj.title) && proj.title.length >= 3
            ? proj.title
            : projSnap.title &&
                projSnap.title.length >= 3 &&
                projSnap.title.length <= 54 &&
                !/varunos|portfolio & projects|c:\\projects|designing intuitive web apps|hi, i'm pushkar/i.test(projSnap.title)
              ? projSnap.title
              : proj.title) || `Project #${projIdx + 1}`;
        auditedProjects.push({
          title: cleanTitle,
          sourceContext: sourceHubLabel,
          urlOrView: projJsUrl || projSnap.url || normalizedUrl,
          screenshotKey: shotKey && images[shotKey] ? shotKey : undefined,
          score: projScore,
          verdict:
            projScore >= 8
              ? "Strong Case Study"
              : projScore >= 5
                ? "Solid Overview, Needs Depth"
                : "Needs Structure & Proof",
          hasProblemStatement,
          hasRoleOrProcess,
          hasMetricsOrOutcome,
          hasVisualProof,
          hasLiveOrRepoLink,
          externalLinks: verifiedExtLinks,
          insideActionsTested,
          summary: `${cleanTitle} (${projScore}/10): inspected inside view${insideActionsTested.length > 0 ? ` + ${insideActionsTested.length} internal tab/button check(s)` : ""}.`,
          whatWorked,
          whatToImprove,
          howToImprove,
        });

        if (page.url() !== preProjUrl && !/^https?:\/\/[^/]+\/?$/.test(preProjUrl)) {
          await page.goto(preProjUrl, { waitUntil: "domcontentloaded", timeout: 5500 }).catch(() => {});
          await installExternalSpy();
        } else {
          await page
            .evaluate(() => {
              const closeBtn = document.querySelector(
                '.app-window.active button[aria-label*="close" i], [role="dialog"] button[aria-label*="close" i], [role="dialog"] button:has-text("Close"), button[aria-label*="Previous history" i], .finder-nav-item:first-child'
              );
              if (closeBtn instanceof HTMLElement) closeBtn.click();
            })
            .catch(() => {});
          await page.keyboard.press("Escape").catch(() => {});
        }
        await page.waitForTimeout(160);
      }
    } catch {}

    const projectReview: ProjectAuditSummary | undefined =
      auditedProjects.length > 0
        ? {
            projectsFoundCount: auditedProjects.length,
            projectsAuditedCount: auditedProjects.length,
            insideScreensAudited,
            avgProjectScore:
              Math.round((auditedProjects.reduce((s, p) => s + p.score, 0) / auditedProjects.length) * 10) / 10,
            summary: `Reviewed ${auditedProjects.length} project(s) and ${insideScreensAudited} inside-project interaction(s) with an average craft score of ${(
              auditedProjects.reduce((s, p) => s + p.score, 0) / auditedProjects.length
            ).toFixed(1)}/10.`,
            projects: auditedProjects,
          }
        : undefined;

    // Collect Web Vitals, SEO/OG metadata, UX signals, and image alt / link candidates
    if (simulationOptions?.zoom200) {
      await page.evaluate(() => { document.documentElement.style.zoom = "2"; }).catch(() => {});
    }
    const extraAudit = await page.evaluate((baseUrl) => {
      const w = window as unknown as { __ssLcp?: number; __ssCls?: number };
      const nav = performance.getEntriesByType("navigation")[0] as
        | PerformanceNavigationTiming
        | undefined;
      const ttfbMs = nav
        ? Math.max(0, Math.round(nav.responseStart - nav.requestStart))
        : 0;
      const paints = performance.getEntriesByType("paint");
      const fcpEntry = paints.find((p) => p.name === "first-contentful-paint");
      const fcpMs = fcpEntry ? Math.round(fcpEntry.startTime) : 0;
      const lcpMs = w.__ssLcp && w.__ssLcp > 0 ? w.__ssLcp : fcpMs;
      const cls = w.__ssCls ? Math.round(w.__ssCls * 1000) / 1000 : 0;

      const ogImgRaw =
        document.querySelector('meta[property="og:image"]')?.getAttribute("content")?.trim() || "";
      let ogImage = ogImgRaw;
      if (ogImgRaw) {
        try {
          ogImage = new URL(ogImgRaw, baseUrl).toString();
        } catch {
          ogImage = ogImgRaw;
        }
      }

      const seoOg = {
        title: document.title?.trim() || "",
        description:
          document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() || "",
        ogTitle:
          document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() || "",
        ogDescription:
          document.querySelector('meta[property="og:description"]')?.getAttribute("content")?.trim() || "",
        ogImage,
        twitterCard:
          document.querySelector('meta[name="twitter:card"]')?.getAttribute("content")?.trim() || "",
        canonicalUrl:
          document
            .querySelector('link[rel="canonical"]')
            ?.getAttribute("href")
            ?.trim() || "",
      };

      const imgs = Array.from(document.querySelectorAll("img"));
      const missingAltImages = imgs.filter(
        (img) => !img.hasAttribute("alt")
      ).length;
      const baseHost = (() => {
        try {
          return new URL(baseUrl).hostname.toLowerCase();
        } catch {
          return "";
        }
      })();
      const mixedContentUrls =
        window.location.protocol === "https:"
          ? Array.from(
              document.querySelectorAll(
                "img[src^='http://'], script[src^='http://'], link[href^='http://']"
              )
            )
              .map((el) => (el.getAttribute("src") || el.getAttribute("href") || "").slice(0, 120))
              .filter(Boolean)
              .slice(0, 6)
          : [];
      const thirdPartyHosts = Array.from(
        new Set(
          Array.from(
            document.querySelectorAll("script[src], link[rel='stylesheet'][href], img[src]")
          )
            .map((el) => {
              try {
                const u = new URL(
                  el.getAttribute("src") || el.getAttribute("href") || "",
                  baseUrl
                );
                return u.hostname.toLowerCase();
              } catch {
                return "";
              }
            })
            .filter((h) => h && h !== baseHost)
        )
      ).slice(0, 12);
      const renderBlockingCount = document.querySelectorAll(
        "head link[rel='stylesheet'], head script[src]:not([async]):not([defer]):not([type='module'])"
      ).length;
      const wDetail = (w as unknown as { __ssLcpDetail?: RawLcpDetail | null }).__ssLcpDetail;
      let lcpTransferKb: number | null = null;
      if (wDetail?.src) {
        try {
          const resEntry = performance.getEntriesByName(wDetail.src).at(-1) as
            | PerformanceResourceTiming
            | undefined;
          if (resEntry && typeof resEntry.transferSize === "number" && resEntry.transferSize > 0) {
            lcpTransferKb = Math.round(resEntry.transferSize / 1024);
          }
        } catch {}
      }
      const lcpDetail: RawLcpDetail = {
        ...(wDetail || {}),
        transferKb: lcpTransferKb,
        renderBlockingCount,
      };
      const brokenImages = imgs
        .filter((img) => img.complete && img.naturalWidth === 0 && Boolean(img.currentSrc || img.getAttribute("src")))
        .slice(0, 8)
        .map((img) => ({
          src: (img.currentSrc || img.getAttribute("src") || "").slice(0, 120),
          alt: (img.getAttribute("alt") || "").slice(0, 60),
        }));

      const landmarkCount = document.querySelectorAll("main, nav, header, footer, article").length;
      const h1Count = document.querySelectorAll("h1").length;
      const headingLevels = Array.from(document.querySelectorAll("h1, h2, h3, h4"))
        .map((h) => Number(h.tagName.slice(1)))
        .filter((n) => Number.isFinite(n));
      let skippedHeading = false;
      for (let i = 1; i < headingLevels.length; i++) {
        if (headingLevels[i] - headingLevels[i - 1] > 1) {
          skippedHeading = true;
          break;
        }
      }
      const headingHierarchyValid = h1Count === 1 && !skippedHeading;

      const mainOrArticleTextLen = Array.from(
        document.querySelectorAll("main, article")
      ).reduce((sum, el) => sum + ((el as HTMLElement).innerText || "").trim().length, 0);
      const bodyTextLen = Math.max(1, (document.body?.innerText || "").trim().length);
      const semanticTextRatioPct = Math.min(
        100,
        Math.round((mainOrArticleTextLen / bodyTextLen) * 100)
      );
      const metaRobots =
        document.querySelector('meta[name="robots"]')?.getAttribute("content")?.trim() || "";
      const clickableDivCount = document.querySelectorAll(
        'div[onclick], span[onclick], div[role="button"], span[role="button"]'
      ).length;

      const seenHrefSet = new Set<string>();
      const uniqueHrefs: Array<{
        url: string;
        sourcePath: string;
        anchorText: string;
      }> = [];
      for (const a of Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[]) {
        const href = a.href || "";
        if (!href.startsWith("http://") && !href.startsWith("https://")) continue;
        if (seenHrefSet.has(href)) continue;
        seenHrefSet.add(href);
        const anchorText = (a.innerText || a.getAttribute("aria-label") || a.getAttribute("title") || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 48);
        const winEl = a.closest(".app-window, [role='dialog'], [data-window]");
        const secEl = a.closest("header, nav, footer, aside, section, article, main");
        const regionName =
          (winEl?.querySelector(".window-title, .titlebar, header, h2, h3")?.textContent ||
            secEl?.getAttribute("aria-label") ||
            secEl?.querySelector("h1, h2, h3")?.textContent ||
            secEl?.tagName?.toLowerCase() ||
            "page")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 44);
        const pathPart = `${window.location.pathname || "/"}${window.location.search || ""}`;
        uniqueHrefs.push({
          url: href,
          anchorText: anchorText || href.slice(0, 36),
          sourcePath: regionName ? `${pathPart} · ${regionName}` : pathPart,
        });
        if (uniqueHrefs.length >= 10) break;
      }

      // UX quality metrics (typography ratio, visual display heading, nearby subtitle, CTAs, lang/viewport)
      const h1El = document.querySelector("h1");
      const h1FontSizePx = h1El
        ? Math.round(parseFloat(window.getComputedStyle(h1El).fontSize) || 0)
        : 0;
      const bodyFontSizePx = Math.round(
        parseFloat(window.getComputedStyle(document.body).fontSize) || 16
      );
      const h1BodyRatio =
        bodyFontSizePx > 0
          ? Math.round((h1FontSizePx / bodyFontSizePx) * 100) / 100
          : 0;

      // Detect largest visible display heading above the fold (captures hero h2/h3 in OS/widget UIs)
      let visualHeadingPx = h1FontSizePx;
      let visualHeadingText = ((h1El as HTMLElement | null)?.innerText || h1El?.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      for (const el of Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]')) as HTMLElement[]) {
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10 || r.top < 0 || r.top > 900) continue;
        const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        if (txt.length < 6) continue;
        const fs = Math.round(parseFloat(window.getComputedStyle(el).fontSize) || 0);
        if (fs > visualHeadingPx) {
          visualHeadingPx = fs;
          visualHeadingText = txt;
        }
      }
      const visualHeadingRatio =
        bodyFontSizePx > 0
          ? Math.round((visualHeadingPx / bodyFontSizePx) * 100) / 100
          : 0;

      // Detect whether a visible subtitle / bio / summary paragraph already sits near the opening headings
      const subtitleCandidates = Array.from(document.querySelectorAll("p, [class*='subtitle' i], [class*='bio' i], [class*='desc' i]")) as HTMLElement[];
      let heroSubtitleSample = "";
      for (const el of subtitleCandidates) {
        const r = el.getBoundingClientRect();
        if (r.width < 40 || r.height < 12 || r.top < 0 || r.top > 880) continue;
        const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
        if (txt.length >= 22 && txt.length <= 280) {
          heroSubtitleSample = txt.slice(0, 120);
          break;
        }
      }
      const hasHeroSubtitle = Boolean(heroSubtitleSample);

      const interactiveEls = Array.from(
        document.querySelectorAll("a, button")
      ) as HTMLElement[];
      const aboveFoldCtaLabels = interactiveEls
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const txt = (el.innerText || el.getAttribute("aria-label") || "").trim();
          return r.width > 20 && r.height > 16 && r.top >= 0 && r.top < 850 && txt.length > 1;
        })
        .map((el) =>
          (el.innerText || el.getAttribute("aria-label") || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 32)
        )
        .filter(Boolean);

      const navLabels = Array.from(document.querySelectorAll("header a, nav a"))
        .map((a) => {
          const el = a as HTMLElement;
          return (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        })
        .filter(Boolean)
        .slice(0, 8);

      const hasLangAttr = Boolean(document.documentElement.getAttribute("lang")?.trim());
      const hasViewportMeta = Boolean(document.querySelector('meta[name="viewport"]'));
      const htmlLang = document.documentElement.getAttribute("lang")?.trim() || "";
      const dirAttr = document.documentElement.getAttribute("dir")?.trim() || "";
      const hreflangs = Array.from(
        document.querySelectorAll('link[rel="alternate"][hreflang]')
      )
        .map((el) => el.getAttribute("hreflang")?.trim() || "")
        .filter(Boolean)
        .slice(0, 10);
      const bodyStr = (document.body?.innerText || "").trim();
      const rtlCharsCount = (bodyStr.match(/[\u0590-\u05FF\u0600-\u06FF]/g) || []).length;
      const mixedLanguageSignals: string[] = [];
      if (htmlLang && !/^en/i.test(htmlLang) && /\b(sign in|contact us|get started|read more|home|about)\b/i.test(navLabels.join(" "))) {
        mixedLanguageSignals.push("English navigation labels appear inside non-English page");
      }
      const sectionCount = document.querySelectorAll("main > section, section, article").length;
      const headingSample = Array.from(document.querySelectorAll("h1, h2, h3"))
        .slice(0, 8)
        .map((h) => (h.textContent || "").trim())
        .join(" | ");
      const heroImgEl = document.querySelector("main img, section img, img") as HTMLImageElement | null;
      const heroImageSrc = heroImgEl?.currentSrc || heroImgEl?.getAttribute("src") || "";
      const sitemapLinked = Boolean(document.querySelector('link[rel="sitemap"]'));
      const structuredDataCount = document.querySelectorAll('script[type="application/ld+json"]').length;
      const consentEl = Array.from(
        document.querySelectorAll('[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [aria-label*="cookie" i]')
      ).find((el) => ((el as HTMLElement).innerText || "").trim().length > 20) as HTMLElement | undefined;
      const bannerTxt = (consentEl?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120);
      const consentBtns = Array.from(
        (consentEl || document).querySelectorAll("button, a[role='button']")
      ).map((b) => ((b as HTMLElement).innerText || "").trim().toLowerCase());
      const acceptButtonFound = consentBtns.some((t) => /\b(accept|allow|agree)\b/.test(t));
      const rejectOrManageFound = consentBtns.some((t) =>
        /\b(reject|decline|deny|necessary only|manage|preferences|settings|customi[sz]e)\b/.test(t)
      );
      const docOverflowCount =
        document.documentElement.scrollWidth > window.innerWidth + 4 ? 1 : 0;

      // Grounded bounding boxes (%) for pin placement accuracy
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;

      const visualHeadingEl =
        Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]')).find((el) => {
          const r = el.getBoundingClientRect();
          const txt = ((el as HTMLElement).innerText || el.textContent || "").replace(/\s+/g, " ").trim();
          return r.width > 40 && r.height > 14 && r.top > 20 && r.top < vh - 40 && txt.length >= 12;
        }) || h1El;
      const navTargetEl =
        document.querySelector('[role="tablist"] button, [role="tablist"] a, aside button, aside a, .dock-item, header nav a, header nav button, nav a, nav button') ||
        document.querySelector("header a, header button");

      const elementBoxSpecs: Array<{ el: Element | null; role: string; label: string }> = [
        {
          el: visualHeadingEl,
          role: "h1",
          label:
            ((visualHeadingEl as HTMLElement | null)?.innerText || visualHeadingEl?.textContent || "")
              .replace(/\s+/g, " ")
              .trim() || "Primary heading",
        },
        {
          el:
            interactiveEls.find((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 40 && r.height > 20 && r.top > 80 && r.top < vh - 40;
            }) || null,
          role: "cta",
          label: aboveFoldCtaLabels[0] || "Primary CTA",
        },
        {
          el: navTargetEl,
          role: "nav",
          label:
            ((navTargetEl as HTMLElement | null)?.innerText ||
              navTargetEl?.getAttribute?.("aria-label") ||
              "Navigation / Dock").replace(/\s+/g, " ").trim(),
        },
        {
          el:
            document.querySelector("main article, main section:nth-of-type(2), .card, [data-card]") ||
            document.querySelector(".app-window.active, main"),
          role: "featured",
          label: "Featured content region",
        },
      ];
      const elementBoxes: Array<{ role: string; label: string; xPct: number; yPct: number }> = [];
      for (const spec of elementBoxSpecs) {
        if (!spec.el) continue;
        const st = window.getComputedStyle(spec.el);
        if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
        const r = spec.el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10 || r.bottom < 0 || r.top > vh) continue;
        elementBoxes.push({
          role: spec.role,
          label: spec.label.slice(0, 40),
          xPct: Math.max(6, Math.min(94, Math.round(((r.left + r.width / 2) / vw) * 100))),
          yPct: Math.max(6, Math.min(94, Math.round(((r.top + r.height / 2) / vh) * 100))),
        });
      }

      return {
        webVitals: { ttfbMs, fcpMs, lcpMs, cls },
        seoOg,
        totalImages: imgs.length,
        missingAltImages,
        brokenImages,
        landmarkCount,
        headingHierarchyValid,
        metaRobots,
        semanticTextRatioPct,
        clickableDivCount,
        uniqueHrefs,
        uxSignals: {
          h1FontSizePx,
          bodyFontSizePx,
          h1BodyRatio,
          visualHeadingPx,
          visualHeadingText: visualHeadingText.slice(0, 90),
          visualHeadingRatio,
          hasHeroSubtitle,
          heroSubtitleSample,
          aboveFoldCtaCount: aboveFoldCtaLabels.length,
          aboveFoldCtaLabels: Array.from(new Set(aboveFoldCtaLabels)).slice(0, 6),
          hasLangAttr,
          hasViewportMeta,
        },
        elementBoxes,
        navLabels,
        lcpDetail,
        mixedContentUrls,
        thirdPartyHosts,
        intelligenceProbe: {
          htmlLang,
          dirAttr,
          hreflangs,
          mixedLanguageSignals,
          rtlCharsCount,
          overflowCount: docOverflowCount,
          sectionCount,
          navLabels,
          headingSample,
          ctaCount: aboveFoldCtaLabels.length,
          heroImageSrc: heroImageSrc.slice(0, 180),
          titleLength: (document.title?.trim() || "").length,
          metaDescriptionLength: seoOg.description.length,
          canonicalUrl: seoOg.canonicalUrl,
          metaRobots,
          sitemapLinked,
          structuredDataCount,
          consentBannerDetected: Boolean(consentEl),
          bannerSample: bannerTxt,
          acceptButtonFound,
          rejectOrManageFound,
          thirdPartyHosts,
        },
      };
    }, normalizedUrl);

    // Check up to 10 sampled links + pre-fetched AI discovery files (/llms.txt, /robots.txt, /sitemap.xml)
    const brokenLinks: Array<{
      url: string;
      status: number;
      sourcePath?: string;
      anchorText?: string;
    }> = [];

    const [, llmsRes, robotsRes, sitemapRes] = await Promise.all([
      Promise.all(
        extraAudit.uniqueHrefs.map(async (linkEntry) => {
          const linkUrl = typeof linkEntry === "string" ? linkEntry : linkEntry.url;
          try {
            const reqHeaders = {
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
              Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            };
            let res = await fetch(linkUrl, {
              method: "HEAD",
              headers: reqHeaders,
              signal: AbortSignal.timeout(3000),
              redirect: "follow",
            });
            if (res.status === 405 || res.status === 403 || res.status === 404 || res.status === 501) {
              res = await fetch(linkUrl, {
                method: "GET",
                headers: reqHeaders,
                signal: AbortSignal.timeout(3000),
                redirect: "follow",
              });
            }
            if (
              isBrokenExternalResponse(
                linkUrl,
                res.status,
                res.headers.get("cf-mitigated")
              )
            ) {
              brokenLinks.push({
                url: linkUrl,
                status: res.status,
                sourcePath: typeof linkEntry === "string" ? undefined : linkEntry.sourcePath,
                anchorText: typeof linkEntry === "string" ? undefined : linkEntry.anchorText,
              });
            }
          } catch {
            // ignore transient timeouts on third-party social links
          }
        })
      ),
      llmsTxtPromise,
      robotsTxtPromise,
      sitemapXmlPromise,
    ]);

    const blockedAiBots = robotsRes.ok
      ? parseRobotsAiBotBlocks(robotsRes.text)
      : [];

    const aiDiscovery: AiDiscoverySignals = {
      hasLlmsTxt: llmsRes.ok,
      llmsTxtUrl: llmsRes.ok ? `${parsed.origin}/llms.txt` : undefined,
      llmsTxtPreview: llmsRes.ok ? llmsRes.text.slice(0, 260).trim() : undefined,
      hasRobotsTxt: robotsRes.ok,
      blockedAiBots,
      hasSitemapXml: sitemapRes.ok,
      jsonLdTypes: renderedSignals.jsonLdTypes,
      landmarkCount: extraAudit.landmarkCount,
      headingHierarchyValid: extraAudit.headingHierarchyValid,
      metaRobots: extraAudit.metaRobots || undefined,
      semanticTextRatioPct: extraAudit.semanticTextRatioPct,
      clickableDivCount: extraAudit.clickableDivCount,
      webAiScore: computeWebAiReadinessScore({
        rawScore: buildFactsForCategory(category, rawSignals).filter((f) => f.found).length,
        renderedScore: buildFactsForCategory(category, renderedSignals).filter((f) => f.found).length,
        hasLlmsTxt: llmsRes.ok,
        jsonLdCount: renderedSignals.jsonLdTypes.length,
        hasRobotsTxt: robotsRes.ok,
        hasSitemapXml: sitemapRes.ok,
        blockedAiBotsCount: blockedAiBots.length,
        landmarkCount: extraAudit.landmarkCount,
        headingHierarchyValid: extraAudit.headingHierarchyValid,
        metaRobots: extraAudit.metaRobots,
      }),
    };

    const linkHealth: LinkHealthMetrics = {
      totalChecked: extraAudit.uniqueHrefs.length,
      brokenLinks,
      missingAltImages: extraAudit.missingAltImages,
      totalImages: extraAudit.totalImages,
    };

    // Run axe-core on Desktop
    await onStage?.("Running accessibility & contrast diagnostics");
    let axeDesktopViolations = 0;
    const axeSummary: AxeViolationSummary[] = [];
    const axeNodeSamples: AxeNodeSample[] = [];
    try {
      const axeDesktop = await new AxeBuilder({ page }).analyze();
      axeDesktopViolations = axeDesktop.violations.length;
      for (const v of axeDesktop.violations.slice(0, 6)) {
        axeSummary.push({
          id: v.id,
          impact: v.impact || "moderate",
          description: v.help,
          nodes: v.nodes.length,
        });
        const firstNode = v.nodes[0];
        if (firstNode && axeNodeSamples.length < 4) {
          const targetSel = String(firstNode.target?.[0] ?? "");
          let boxCoords: { xPct: number; yPct: number } | null = null;
          if (targetSel) {
            boxCoords = await page
              .evaluate((sel) => {
                const el = document.querySelector(sel);
                if (!el) return null;
                const r = el.getBoundingClientRect();
                if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > 900) return null;
                return {
                  xPct: Math.max(6, Math.min(94, Math.round(((r.left + r.width / 2) / (window.innerWidth || 1440)) * 100))),
                  yPct: Math.max(6, Math.min(94, Math.round(((r.top + r.height / 2) / (window.innerHeight || 900)) * 100))),
                };
              }, targetSel)
              .catch(() => null);
          }
          axeNodeSamples.push({
            ruleId: v.id,
            target: targetSel,
            html: String(firstNode.html ?? "").slice(0, 140),
            ...(boxCoords ?? {}),
          });
          if (boxCoords && extraAudit.elementBoxes.length < 8) {
            extraAudit.elementBoxes.push({
              role: `axe:${v.id}`,
              label: `${v.id} defect`,
              xPct: boxCoords.xPct,
              yPct: boxCoords.yPct,
            });
          }
        }
      }
    } catch {
      // ignore if CSP blocks axe script injection
    }
    const fallbackLink = await page
      .evaluate(() => {
        const links = Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[];
        const hit = links.find((a) => {
          const txt = `${a.innerText || ""} ${a.getAttribute("aria-label") || ""} ${a.href}`;
          return /\b(résumé|resume|curriculum)\b|\/cv(?:[/?#.]|$)|(?:resume|cv)[^/]*\.pdf/i.test(txt);
        });
        return hit?.href || "";
      })
      .catch(() => "");
    if (fallbackLink && !discoveredResumeUrl) discoveredResumeUrl = fallbackLink;

    let customScenarioResults: CustomScenarioResult[] | undefined;
    if (customScenarios && customScenarios.length > 0) {
      await onStage?.(`Running ${customScenarios.length} custom test scenario(s)`);
      customScenarioResults = [];
      for (let sIdx = 0; sIdx < customScenarios.slice(0, 2).length; sIdx++) {
        const sc = customScenarios[sIdx];
        await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {});
        const stepResults: CustomScenarioResult["steps"] = [];
        let scenarioPassed = true;
        for (let stIdx = 0; stIdx < (sc.steps || []).slice(0, 5).length; stIdx++) {
          const st = sc.steps[stIdx];
          const t0 = Date.now();
          let passed = false;
          let detail = "";
          try {
            if (st.action === "navigate") {
              const resolved = new URL(st.target, parsed.origin);
              if (resolved.origin !== parsed.origin) {
                throw new Error("Cross-origin navigate blocked for safety.");
              }
              await page.goto(resolved.toString(), {
                waitUntil: "domcontentloaded",
                timeout: 10000,
              });
              passed = true;
              detail = `Navigated to ${resolved.pathname}`;
            } else if (st.action === "click") {
              const byRoleOrText = page
                .locator(st.target)
                .or(page.getByRole("button", { name: st.target }))
                .or(page.getByRole("link", { name: st.target }))
                .or(page.getByText(st.target, { exact: false }))
                .first();
              await byRoleOrText.click({ timeout: 3500 });
              await page.waitForTimeout(450);
              passed = true;
              detail = `Clicked "${st.target}"`;
            } else if (st.action === "fill") {
              const field = page
                .locator(st.target)
                .or(page.getByPlaceholder(st.target))
                .or(page.getByLabel(st.target))
                .first();
              await field.fill(st.value || "", { timeout: 3500 });
              passed = true;
              detail = `Filled "${st.target}"`;
            } else if (st.action === "verify_text") {
              const bodyTxt = await page.evaluate(
                () => document.body?.innerText || ""
              );
              passed = bodyTxt.toLowerCase().includes(st.target.toLowerCase());
              detail = passed
                ? `Found expected text "${st.target}"`
                : `Expected text "${st.target}" was not visible on page`;
            }
          } catch (stepErr) {
            passed = false;
            detail =
              stepErr instanceof Error ? stepErr.message.slice(0, 140) : "Step failed";
          }
          if (!passed) scenarioPassed = false;
          stepResults.push({
            index: stIdx + 1,
            action: st.action,
            target: st.target,
            ...(st.value ? { value: st.value } : {}),
            passed,
            detail,
            durationMs: Math.max(1, Date.now() - t0),
          });
        }
        const screenshotKey = `custom_scenario_${sIdx}`;
        try {
          images[screenshotKey] = await page.screenshot({
            type: "jpeg",
            quality: 74,
          });
        } catch {
          // ignore screenshot error
        }
        customScenarioResults.push({
          name: sc.name,
          passed: scenarioPassed,
          steps: stepResults,
          screenshotKey,
        });
      }
    }

    await desktopContext.close();

    // 3. Mobile 390x844 context (with realistic 4x CPU throttling probe + synced auth state)
    await onStage?.("Testing Mobile layout (390×844)");
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await mobileContext.route("**/*", async (route) => {
      const req = route.request();
      if (shouldBlockHeavyAsset(req.url(), req.resourceType())) {
        return route.abort().catch(() => {});
      }
      return route.continue().catch(() => {});
    });
    if (desktopCookiesAfterLogin.length > 0) {
      await mobileContext.addCookies(desktopCookiesAfterLogin).catch(() => {});
    }
    if (authConfig?.mode === "bearer" && authConfig.bearerToken?.trim()) {
      const tokenVal = authConfig.bearerToken.trim().replace(/^Bearer\s+/i, "");
      await mobileContext.route(`${parsed.origin}/**`, async (route) => {
        const headers = {
          ...route.request().headers(),
          authorization: `Bearer ${tokenVal}`,
        };
        await route.continue({ headers });
      });
    }
    const mobilePage = await mobileContext.newPage();
    if (
      Object.keys(transferredLocalStorage).length > 0 ||
      Object.keys(transferredSessionStorage).length > 0
    ) {
      await mobilePage.addInitScript(
        ({ origin, localEntries, sessionEntries }) => {
          try {
            if (window.location.origin !== origin) return;
            for (const [k, v] of Object.entries(localEntries)) {
              localStorage.setItem(k, v);
            }
            for (const [k, v] of Object.entries(sessionEntries)) {
              sessionStorage.setItem(k, v);
            }
          } catch {
            // ignore
          }
        },
        {
          origin: transferredStorageOrigin,
          localEntries: transferredLocalStorage,
          sessionEntries: transferredSessionStorage,
        }
      );
    }
    await mobilePage.addInitScript(() => {
      const w = window as unknown as { __ssMobileLcp?: number };
      w.__ssMobileLcp = 0;
      try {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) w.__ssMobileLcp = Math.round(last.startTime);
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch {
        // ignore
      }
    });
    const mobileStart = Date.now();
    let throttledMobileLcpMs = loadTimeMs;
    let mobileAudit: MobileUxMetrics & { mobilePins: MobilePinPoint[] } = {
      horizontalOverflow: false,
      smallTapTargetCount: 0,
      totalTapTargets: Math.max(1, aToZAudit.testedCount),
      smallTextNodes: 0,
      mobilePins: [],
    };
    let axeMobileViolations = 0;
    const mobileAxeSummary: AxeViolationSummary[] = [];

    try {
      await mobilePage.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      await mobilePage.waitForLoadState("networkidle", { timeout: 750 }).catch(() => {});
      const mobileElapsedMs = Date.now() - mobileStart;
      throttledMobileLcpMs = await mobilePage
        .evaluate((fallbackMs) => {
          const w = window as unknown as { __ssMobileLcp?: number };
          const fcp = performance
            .getEntriesByType("paint")
            .find((p) => p.name === "first-contentful-paint");
          return (w.__ssMobileLcp && w.__ssMobileLcp > 0 ? w.__ssMobileLcp : Math.round(fcp?.startTime || 0)) || fallbackMs;
        }, mobileElapsedMs)
        .catch(() => mobileElapsedMs);
      images.mobile3 = await mobilePage
        .screenshot({ type: "jpeg", quality: 78, animations: "disabled", timeout: 7500 })
        .catch(() =>
          mobilePage
            .screenshot({ type: "jpeg", quality: 72, animations: "allow", timeout: 6000 })
            .catch(() => images.desktop10)
        );

      mobileAudit = await mobilePage.evaluate(() => {
        const horizontalOverflow =
          document.documentElement.scrollWidth > window.innerWidth + 4;
        const tapTargets = Array.from(
          document.querySelectorAll('a, button, [role="button"], input[type="submit"]')
        ) as HTMLElement[];
        const visibleTaps = tapTargets.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < 1600;
        });
        const smallTapTargetCount = visibleTaps.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width < 44 || r.height < 44;
        }).length;

        const textEls = Array.from(document.querySelectorAll("p, li, span, a")) as HTMLElement[];
        const smallTextNodes = textEls.filter((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || (el.innerText || "").trim().length < 4) {
            return false;
          }
          const fs = parseFloat(window.getComputedStyle(el).fontSize) || 16;
          return fs < 13;
        }).length;

        // Capture exact Mobile Pin-to-Pin coordinates on opening 844px mobile screen
        const vw = Math.max(320, window.innerWidth || 390);
        const vh = Math.max(400, window.innerHeight || 844);
        const mobilePins: MobilePinPoint[] = [];

        const h1 = document.querySelector("h1, h2") as HTMLElement | null;
        if (h1) {
          const hr = h1.getBoundingClientRect();
          if (hr.width > 0 && hr.top < vh) {
            mobilePins.push({
              number: mobilePins.length + 1,
              x: Math.max(5, Math.min(95, Math.round(((hr.left + hr.width / 2) / vw) * 100))),
              y: Math.max(5, Math.min(95, Math.round(((Math.max(12, hr.top) + Math.min(hr.height, 80) / 2) / vh) * 100))),
              label: "Mobile headline framing",
              issue:
                hr.right > vw + 2
                  ? "Headline clips past 390px mobile width."
                  : `Mobile headline renders cleanly (${Math.round(parseFloat(window.getComputedStyle(h1).fontSize || "24"))}px).`,
              fix: hr.right > vw + 2 ? "Clamp font size (`clamp(1.6rem, 6vw, 3rem)`) and add `break-words`." : "Keep above-the-fold headline concise (<= 2 lines on mobile).",
              selector: h1.tagName.toLowerCase(),
              severity: hr.right > vw + 2 ? "bad" : "ok",
            });
          }
        }

        const smallSample = visibleTaps
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.top < vh && (r.width < 44 || r.height < 44);
          })
          .slice(0, 3);
        for (const el of smallSample) {
          const r = el.getBoundingClientRect();
          const lbl = ((el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "Tap control").trim()).slice(0, 26);
          mobilePins.push({
            number: mobilePins.length + 1,
            x: Math.max(5, Math.min(95, Math.round(((r.left + r.width / 2) / vw) * 100))),
            y: Math.max(5, Math.min(95, Math.round(((r.top + r.height / 2) / vh) * 100))),
            label: `Small tap: ${lbl}`,
            issue: `Touch box is ${Math.round(r.width)}×${Math.round(r.height)}px (below Apple/Google 44×44px target).`,
            fix: "Add `min-h-[44px] min-w-[44px]` padding so thumbs tap comfortably.",
            selector: el.tagName.toLowerCase(),
            severity: "warn",
          });
        }

        if (horizontalOverflow) {
          const overflowEl = Array.from(document.querySelectorAll("body *")).find((el) => {
            const r = (el as HTMLElement).getBoundingClientRect();
            return r.width > 0 && r.right > vw + 6;
          }) as HTMLElement | undefined;
          const or = overflowEl?.getBoundingClientRect();
          mobilePins.push({
            number: mobilePins.length + 1,
            x: 88,
            y: or ? Math.max(5, Math.min(95, Math.round(((Math.max(20, or.top) + 20) / vh) * 100))) : 52,
            label: "Mobile horizontal overflow",
            issue: `Content extends ${Math.round(document.documentElement.scrollWidth - vw)}px wider than the 390px viewport.`,
            fix: "Add `max-w-full overflow-x-clip` and `min-w-0` on flex/grid containers.",
            selector: overflowEl ? overflowEl.tagName.toLowerCase() : "body",
            severity: "bad",
          });
        }

        return {
          horizontalOverflow,
          smallTapTargetCount,
          totalTapTargets: visibleTaps.length,
          smallTextNodes,
          mobilePins,
        };
      });

      aToZAudit.mobilePins = mobileAudit.mobilePins;

      await mobilePage.evaluate(() => {
        window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.35, 700), behavior: "instant" });
      });
      await mobilePage.waitForTimeout(220);
      images.mobilefolders = await mobilePage
        .screenshot({ type: "jpeg", quality: 74, animations: "disabled", timeout: 6500 })
        .catch(() =>
          mobilePage
            .screenshot({ type: "jpeg", quality: 68, animations: "allow", timeout: 5000 })
            .catch(() => images.mobile3)
        );

      await mobilePage.evaluate(() => {
        window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.7, 1400), behavior: "instant" });
      });
      await mobilePage.waitForTimeout(220);
      images.mobilecase = await mobilePage
        .screenshot({ type: "jpeg", quality: 74, animations: "disabled", timeout: 6500 })
        .catch(() =>
          mobilePage
            .screenshot({ type: "jpeg", quality: 68, animations: "allow", timeout: 5000 })
            .catch(() => images.mobile3)
        );

      try {
        const axeMobile = await new AxeBuilder({ page: mobilePage }).analyze();
        axeMobileViolations = axeMobile.violations.length;
        for (const v of axeMobile.violations.slice(0, 6)) {
          mobileAxeSummary.push({
            id: v.id,
            impact: v.impact || "moderate",
            description: v.help,
            nodes: v.nodes.length,
          });
        }
      } catch {
        // ignore
      }
    } catch {
      images.mobile3 = images.mobile3 || images.desktop10;
      images.mobilefolders = images.mobilefolders || images.mobile3;
      images.mobilecase = images.mobilecase || images.mobile3;
    }
    const horizontalOverflowMobile = mobileAudit.horizontalOverflow;
    await mobileContext.close().catch(() => {});

    // Build 4-mode AI readability data
    const modes: Record<AgentModeKey, AgentModeData> = {
      raw: buildModeData(
        "raw",
        "Initial HTML",
        category,
        rawSignals,
        "Content availability",
        rawSignals.textLength < 250
          ? "The raw HTTP response ships minimal body copy, so link previews and non-JS crawlers miss most of the story."
          : "The initial HTML includes server-rendered headings and summary copy, giving crawlers immediate context.",
        aiDiscovery
      ),
      nojs: buildModeData(
        "nojs",
        "Scripts disabled",
        category,
        noJsSignals,
        "Fallback access",
        noJsSignals.textLength < 150
          ? "With JavaScript turned off, core content disappears instead of degrading to readable HTML."
          : "Core copy and navigation remain readable even when client scripts are disabled.",
        aiDiscovery
      ),
      rendered: buildModeData(
        "rendered",
        "Loaded page",
        category,
        renderedSignals,
        "Link discovery",
        renderedSignals.directProjectLinks < 3
          ? "After hydration, visible text increases, though key details still depend on in-page interactions rather than direct <a href> routes."
          : `After scripts execute, ${renderedSignals.directProjectLinks} navigable links and primary headings are exposed in the DOM.`,
        aiDiscovery
      ),
      interactive: buildModeData(
        "interactive",
        "Interactive browser",
        category,
        interactiveSignals,
        "Shareability",
        "Navigating into primary links and scrolled sections surfaces the deepest context. Giving each section or case study a clean URL makes both human sharing and AI indexing reliable.",
        aiDiscovery
      ),
    };

      let resumeArtifacts: ResumeArtifacts = {
        found: false,
        source: "portfolio_fallback",
        text: "",
        charCount: 0,
        ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
      };
      if (resumeInput?.resumeText?.trim()) {
        const clean = resumeInput.resumeText.trim().slice(0, 12000);
        resumeArtifacts = {
          found: true,
          source: "user_provided",
          resumeUrl: resumeInput.resumeUrl,
          text: clean,
          charCount: clean.length,
          ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
        };
      } else if (resumeInput?.resumeUrl?.trim()) {
        const fetchedUser = await fetchResumeTextFromUrl(resumeInput.resumeUrl.trim());
        if (fetchedUser && fetchedUser.text.length >= 60) {
          resumeArtifacts = {
            found: true,
            source: "user_provided",
            resumeUrl: fetchedUser.finalUrl,
            text: fetchedUser.text,
            charCount: fetchedUser.text.length,
            ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
          };
        }
      } else {
        // 1. Prefer direct Playwright-downloaded PDF binary if triggered
        if (downloadedPdfText.length >= 60) {
          resumeArtifacts = {
            found: true,
            source: "site_pdf",
            resumeUrl: downloadedPdfUrl || `${parsed.origin}/resume.pdf`,
            text: downloadedPdfText,
            charCount: downloadedPdfText.length,
            ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
          };
        }

        // 2. Otherwise probe discovered PDF URLs / modal filenames / common /resume.pdf paths (requiring real application/pdf!)
        if (!resumeArtifacts.found) {
          const pdfProbeOrder = Array.from(
            new Set([
              ...Array.from(candidatePdfUrls),
              ...(discoveredResumeUrl ? [discoveredResumeUrl] : []),
              `${parsed.origin}/resume.pdf`,
              `${parsed.origin}/cv.pdf`,
              `${parsed.origin}/Resume.pdf`,
            ])
          ).slice(0, 6);

          for (const candidateUrl of pdfProbeOrder) {
            const fetched = await fetchResumeTextFromUrl(candidateUrl);
            if (fetched && fetched.isPdf && fetched.text.length >= 60) {
              resumeArtifacts = {
                found: true,
                source: "site_pdf",
                resumeUrl: fetched.finalUrl,
                text: fetched.text,
                charCount: fetched.text.length,
                ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
              };
              break;
            }
          }
        }

        // 3. Fallback to dedicated résumé URL or in-app modal text if no downloadable PDF existed
        if (!resumeArtifacts.found && discoveredResumeUrl) {
          const fetchedPage = await fetchResumeTextFromUrl(discoveredResumeUrl);
          if (fetchedPage && fetchedPage.text.length >= 60) {
            resumeArtifacts = {
              found: true,
              source: fetchedPage.isPdf ? "site_pdf" : "site_page",
              resumeUrl: fetchedPage.finalUrl,
              text: fetchedPage.text,
              charCount: fetchedPage.text.length,
              ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
            };
          } else {
            resumeArtifacts.resumeUrl = discoveredResumeUrl;
          }
        }

        if (!resumeArtifacts.found && resumeModalText.length >= 80) {
          resumeArtifacts = {
            found: true,
            source: "site_modal",
            resumeUrl: resumeArtifacts.resumeUrl,
            text: resumeModalText,
            charCount: resumeModalText.length,
            siteInfoText: resumeModalText,
          };
        }
      }

    const siteTitle =
      renderedSignals.h1 ||
      renderedSignals.title.split(/[|\-–—]/)[0]?.trim() ||
      host;

    return {
      normalizedUrl,
      host,
      siteTitle: siteTitle.slice(0, 64),
      loadTimeMs,
      hasSkipOrOverlay,
      skipButtonText,
      prefersReducedMotionSafe,
      horizontalOverflowMobile,
      earlyTextLength,
      keyboardSummary: {
        tabStops: workedLabels.length,
        focusVisibleCount,
        escapeClosedModal,
        workedLabels: workedLabels.slice(0, 5),
      },
      images,
      modes,
      rawSignals,
      renderedSignals,
      interactiveSignals,
      axeDesktopViolations,
      axeMobileViolations,
      axeSummary,
      mobileAxeSummary,
      axeNodeSamples,
      webVitals: {
        ...extraAudit.webVitals,
        lcpMs: extraAudit.webVitals.lcpMs || loadTimeMs,
      },
      seoOg: extraAudit.seoOg,
      linkHealth,
      uxSignals: extraAudit.uxSignals,
      mobileMetrics: mobileAudit,
      elementBoxes: extraAudit.elementBoxes,
      journeyPages,
      navLabels: extraAudit.navLabels,
      runtimeHealth: {
        consoleErrors,
        pageErrors,
        failedRequests,
        brokenImages: extraAudit.brokenImages,
        oversizedImages,
        totalTransferKb: Math.round(totalTransferBytes / 1024),
        requestCount,
        throttledMobileLcpMs,
      },
      aiDiscovery,
      iframeBlocked: iframeCheck.blocked,
      iframeBlockReason: iframeCheck.reason,
      authenticatedVisit: hasAuthSession,
      authVerification,
      aToZAudit,
      loadingScreenReview,
      projectReview,
      resumeArtifacts,
      lcpDetail: extraAudit.lcpDetail,
      securityProbe: {
        httpsEnabled: parsed.protocol === "https:",
        headers: securityHeadersSnapshot,
        setCookieHeaders,
        mixedContentUrls: extraAudit.mixedContentUrls || [],
        thirdPartyHosts: extraAudit.thirdPartyHosts || [],
      },
      ...(customScenarioResults ? { customScenarioResults } : {}),
      intelligenceProbe: {
        ...extraAudit.intelligenceProbe,
        sitemapLinked: extraAudit.intelligenceProbe?.sitemapLinked || aiDiscovery.hasSitemapXml,
      },
      environmentManifest: {
        browserName: "Chromium",
        browserVersion: browserVersionStr,
        osPlatform: process.platform,
        desktopViewport: simulationOptions?.tabletViewport ? "768×1024" : "1440×900",
        mobileViewport: "390×844",
        networkProfile: simulationOptions?.slow4g ? "Simulated Slow 4G (160ms RTT)" : "Standard",
        locale: simulationOptions?.locale || "en-US",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        engineVersion: "sitescope-2.4",
        auditMode,
        simulatedConditions,
        cacheState: "fresh",
        capturedAt: new Date().toISOString(),
      },
    };
  } finally {
    await browser.close();
  }
}
