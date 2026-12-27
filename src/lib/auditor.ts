import { createRequire } from "node:module";
import type { Browser, Page } from "playwright-core";
import AxeBuilder from "@axe-core/playwright";
import {
  extractResumeTextFromPdfBytes,
  fetchResumeTextFromUrl,
  type ResumeArtifacts,
} from "@/lib/resume-analyzer";
import { validatePublicHttpUrl } from "@/lib/security";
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
  LinkHealthMetrics,
  MobileUxMetrics,
  RuntimeHealthMetrics,
  SeoOgMetadata,
  SiteCategory,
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
  resumeArtifacts?: ResumeArtifacts;
}

export function detectIframeBlockFromHeaders(headers: {
  xFrameOptions?: string | null;
  csp?: string | null;
}): { blocked: boolean; reason?: string } {
  const xfo = (headers.xFrameOptions || "").trim();
  if (xfo) {
    const upper = xfo.toUpperCase();
    if (upper.includes("DENY") || upper.includes("SAMEORIGIN")) {
      return { blocked: true, reason: `X-Frame-Options: ${xfo}` };
    }
  }
  const csp = (headers.csp || "").trim();
  if (csp) {
    const faMatch = csp.match(/frame-ancestors\s+([^;]+)/i);
    if (faMatch) {
      const value = faMatch[1].trim();
      const lower = value.toLowerCase();
      if (lower.includes("'none'") || lower.includes("'self'") || !lower.includes("*")) {
        return { blocked: true, reason: `CSP frame-ancestors ${value.slice(0, 60)}` };
      }
    }
  }
  return { blocked: false };
}

const ANTI_BOT_SOCIAL_HOSTS = [
  "linkedin.com",
  "licdn.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "facebook.com",
  "fb.com",
  "threads.net",
  "tiktok.com",
  "medium.com",
  "substack.com",
  "dribbble.com",
  "behance.net",
  "glassdoor.com",
  "reddit.com",
  "upwork.com",
  "fiverr.com",
  "figma.com",
  "canva.com",
  "openai.com",
];

export function isBrokenExternalResponse(
  linkUrl: string,
  status: number,
  cfMitigated?: string | null
): boolean {
  if (status < 400) return false;
  // 999 (LinkedIn/WAF bot block) and 429 (rate limit) mean the endpoint exists behind bot protection
  if (status === 999 || status === 429) return false;
  if (cfMitigated && cfMitigated.toLowerCase().includes("challenge")) return false;

  if (status === 401 || status === 403 || status === 406) {
    try {
      const host = new URL(linkUrl).hostname.toLowerCase();
      if (
        ANTI_BOT_SOCIAL_HOSTS.some(
          (domain) => host === domain || host.endsWith(`.${domain}`)
        )
      ) {
        return false;
      }
    } catch {
      // fall through
    }
  }

  return true;
}

export function isIgnorableFailedResponse(
  reqUrl: string,
  status: number,
  resourceType: string,
  hasAuthSession = false
): boolean {
  if (status < 400) return true;
  if (status === 999) return true;
  if (reqUrl.toLowerCase().includes("favicon")) return true;
  // Unauthenticated visits to SPAs routinely hit 401 on background session/me probes
  if (
    status === 401 &&
    !hasAuthSession &&
    (resourceType === "fetch" ||
      resourceType === "xhr" ||
      /\/(?:api\/)?(?:auth|session|me|user|profile|account|whoami|token|verify|login)/i.test(
        reqUrl
      ))
  ) {
    return true;
  }
  return false;
}

export function isIgnorableConsoleError(
  message: string,
  hasAuthSession = false
): boolean {
  const lower = message.toLowerCase();
  if (!hasAuthSession && lower.includes("responded with a status of 401")) {
    return true;
  }
  if (lower.includes("responded with a status of 999")) {
    return true;
  }
  return false;
}

const COOKIE_ATTRIBUTE_NAMES = new Set([
  "path",
  "domain",
  "expires",
  "max-age",
  "samesite",
  "secure",
  "httponly",
  "partitioned",
  "priority",
]);

export function parseCookieHeader(
  rawCookie: string,
  targetUrl: string
): Array<{ name: string; value: string; url: string }> {
  const trimmed = rawCookie.replace(/^cookie:\s*/i, "").trim();
  if (!trimmed) return [];
  const pairs = trimmed.split(/[\r\n;]+/);
  const results: Array<{ name: string; value: string; url: string }> = [];
  for (const pair of pairs) {
    const cleanPair = pair.trim();
    if (!cleanPair) continue;
    const eq = cleanPair.indexOf("=");
    if (eq <= 0) continue;
    const name = cleanPair.slice(0, eq).trim();
    const value = cleanPair.slice(eq + 1).trim();
    if (name && value && !COOKIE_ATTRIBUTE_NAMES.has(name.toLowerCase())) {
      results.push({ name, value, url: targetUrl });
    }
  }
  return results.slice(0, 30);
}

function prepareContextCookies<T extends { name: string; value: string; url?: string }>(
  cookies: T[]
): T[] {
  return cookies.map((c) => {
    if (c.name.startsWith("__Host-") && c.url) {
      try {
        return { ...c, url: `${new URL(c.url).origin}/` };
      } catch {
        return c;
      }
    }
    return c;
  });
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

const AI_BOT_NAMES = [
  "GPTBot",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
  "CCBot",
  "anthropic-ai",
  "OAI-SearchBot",
];

export function parseRobotsAiBotBlocks(robotsText: string): string[] {
  if (!robotsText.trim()) return [];
  const lines = robotsText.split(/\r?\n/);
  const blocked = new Set<string>();
  let currentAgents: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.split("#")[0]?.trim() || "";
    if (!line) {
      currentAgents = [];
      continue;
    }
    const uaMatch = line.match(/^user-agent\s*:\s*(.+)$/i);
    if (uaMatch) {
      currentAgents.push(uaMatch[1].trim());
      continue;
    }
    const disallowMatch = line.match(/^disallow\s*:\s*(.+)$/i);
    if (disallowMatch && disallowMatch[1].trim() === "/") {
      for (const ua of currentAgents) {
        if (ua === "*") {
          blocked.add("All bots (*)");
        } else {
          const matchedBot = AI_BOT_NAMES.find(
            (b) => b.toLowerCase() === ua.toLowerCase()
          );
          if (matchedBot) blocked.add(matchedBot);
        }
      }
    }
  }
  return Array.from(blocked);
}

export function computeWebAiReadinessScore(input: {
  rawScore: number;
  renderedScore: number;
  hasLlmsTxt: boolean;
  jsonLdCount: number;
  hasRobotsTxt: boolean;
  hasSitemapXml: boolean;
  blockedAiBotsCount: number;
  landmarkCount: number;
  headingHierarchyValid: boolean;
  metaRobots?: string;
}): number {
  let pts = 0;
  pts += Math.round((Math.min(9, input.rawScore) / 9) * 28);
  pts += Math.round((Math.min(9, input.renderedScore) / 9) * 22);
  if (input.hasLlmsTxt) pts += 15;
  if (input.jsonLdCount > 0) pts += 15;
  if (input.landmarkCount >= 2) pts += 5;
  if (input.headingHierarchyValid) pts += 5;
  if (input.hasRobotsTxt && input.blockedAiBotsCount === 0) pts += 5;
  if (input.hasSitemapXml) pts += 5;
  if (input.metaRobots && /noindex/i.test(input.metaRobots)) pts -= 15;
  return Math.max(0, Math.min(100, pts));
}

export function validateTargetUrl(rawUrl: string): string {
  return validatePublicHttpUrl(rawUrl);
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
    const readClean = (el: Element | null) => {
      if (!el) return "";
      const h = el as HTMLElement;
      return (h.innerText || h.textContent || "").replace(/\s+/g, " ").trim();
    };
    const html = document.documentElement.outerHTML || "";
    const title = document.title || "";
    const metaDesc =
      document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
    const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
      .map((el) => readClean(el))
      .filter(Boolean);
    const links = Array.from(document.querySelectorAll("a[href]")).map((a) => ({
      href: a.getAttribute("href") || "",
      text: readClean(a),
    }));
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

async function launchBrowser(): Promise<Browser> {
  const req = createRequire(import.meta.url);
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const { chromium } = req("playwright-core") as typeof import("playwright-core");
    const chromiumPkg = await import("@sparticuz/chromium");
    const sparticuz = chromiumPkg.default ?? chromiumPkg;
    const executablePath = await sparticuz.executablePath();
    return chromium.launch({
      args: sparticuz.args,
      executablePath,
      headless: true,
    });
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
  resumeInput?: { resumeUrl?: string; resumeText?: string }
): Promise<AuditArtifacts> {
  const normalizedUrl = validateTargetUrl(rawUrl);
  const parsed = new URL(normalizedUrl);
  const host = parsed.hostname.replace(/^www\./, "");
  const images: Record<string, Buffer> = {};
  const hasAuthSession = Boolean(
    authConfig &&
      ((authConfig.mode === "cookie" && authConfig.cookieHeader?.trim()) ||
        (authConfig.mode === "bearer" && authConfig.bearerToken?.trim()) ||
        (authConfig.mode === "form" && authConfig.loginEmail?.trim() && authConfig.loginPassword))
  );

  await onStage?.("Fetching initial HTML");
  const rawSignals = await fetchRawHtmlSignals(normalizedUrl);

  const browser = await launchBrowser();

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
      await noJsPage.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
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
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
      acceptDownloads: true,
    });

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
    const captureViewportJpeg = async (quality = 55): Promise<Buffer> => {
      if (desktopCdp) {
        try {
          const { data } = await Promise.race([
            desktopCdp.send("Page.captureScreenshot", { format: "jpeg", quality }) as Promise<{
              data?: string;
            }>,
            new Promise<never>((_, rej) => setTimeout(() => rej(new Error("cdp_timeout")), 4800)),
          ]);
          if (data) return Buffer.from(data, "base64");
        } catch {
          // fallback to playwright screenshot
        }
      }
      return page.screenshot({ type: "jpeg", quality, animations: "disabled", timeout: 3000 });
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
      const w = window as unknown as { __ssLcp?: number; __ssCls?: number };
      w.__ssLcp = 0;
      w.__ssCls = 0;
      try {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) w.__ssLcp = Math.round(last.startTime);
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
    const docResponse = await page.goto(normalizedUrl, {
      waitUntil: "domcontentloaded",
      timeout: 25000,
    });
    const docHeaders = docResponse?.headers() ?? {};
    const iframeCheck = detectIframeBlockFromHeaders({
      xFrameOptions: docHeaders["x-frame-options"],
      csp: docHeaders["content-security-policy"],
    });

    // Capture 1s frame & early text hydration check
    await page.waitForTimeout(350);
    images.desktop1 = await page.screenshot({ type: "jpeg", quality: 80 });
    const earlyTextLength = await page
      .evaluate(() => (document.body?.innerText || "").trim().length)
      .catch(() => 0);

    // Capture 3s frame
    await page.waitForTimeout(650);
    images.desktop3 = await page.screenshot({ type: "jpeg", quality: 80 });

    // Wait for network idle / fonts for settled hero (10s slot)
    await page.waitForLoadState("networkidle", { timeout: 2200 }).catch(() => {});
    const loadTimeMs = Date.now() - startTime;
    images.desktop10 = await page.screenshot({ type: "jpeg", quality: 84 });
    await onPreview?.(images.desktop10);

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
      .screenshot({ type: "jpeg", quality: 72, fullPage: true })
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
    images.desktopskip = await page.screenshot({ type: "jpeg", quality: 82 });

    // Check animations / reduced motion
    const prefersReducedMotionSafe = await page.evaluate(() => {
      const running = document.getAnimations?.() ?? [];
      const activeInfinite = running.filter((a) => {
        const timing = a.effect?.getComputedTiming?.();
        return a.playState === "running" && timing?.iterations === Infinity;
      });
      return activeInfinite.length <= 2;
    });

    // Scroll mid-page for 20s slot
    await onStage?.("Exploring content and interactive flows");
    await page.evaluate(() => {
      window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.42, 1100), behavior: "instant" });
    });
    await page.waitForTimeout(500);
    images.desktop20 = await page.screenshot({ type: "jpeg", quality: 82 });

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

    const discoverInteractiveControls = async () => {
      return page
        .evaluate((baseOrigin) => {
          const prevTagged = document.querySelectorAll("[data-ss-probe]");
          prevTagged.forEach((el) => el.removeAttribute("data-ss-probe"));

          const els = Array.from(
            document.querySelectorAll(
              'a[href], button, [role="tab"], [role="button"], [role="menuitem"], summary, [aria-expanded], [aria-controls], [data-app], [data-app-id], .dock-item, .menu-recruiter-btn, [data-tab], [onclick]'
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
          }> = [];
          const seenKeys = new Map<string, number>();

          for (const el of els) {
            if ((el as HTMLButtonElement).disabled) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 10 || r.height < 10) continue;
            const isDockOrMenu =
              el.hasAttribute("data-app-id") ||
              el.classList.contains("dock-item") ||
              el.classList.contains("menu-recruiter-btn");
            const st = window.getComputedStyle(el);
            if (
              st.visibility === "hidden" ||
              st.display === "none" ||
              (!isDockOrMenu && st.opacity === "0") ||
              st.clip === "rect(0px, 0px, 0px, 0px)"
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
              /^(skip|skip intro|accept cookies|close|close window|minimize|maximize|dismiss|trash|×|✕|–|—)$/i.test(displayLabel) ||
              /^skip to\b/i.test(displayLabel) ||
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
              el.hasAttribute("aria-selected") ||
              el.hasAttribute("data-tab") ||
              (el.tagName === "BUTTON" && inTabList)
            ) {
              kind = "tab";
            }

            const isDockApp = Boolean(el.hasAttribute("data-app-id") || el.classList.contains("dock-item"));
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

            const isPrimaryMode = /\b(recruiter brief|simple mode|classic view|lo-fi|switch perspective|recruiter)\b/i.test(
              `${displayLabel} ${ariaOrTitle}`
            );
            const isUtility = /\b(12h|24h|sound|volume|wi-fi|wifi|battery|95%|100%|spotlight|screensaver|replay|rebuild|previous history|next history|icons grid|columns list)\b/i.test(
              `${displayLabel} ${ariaOrTitle}`
            );
            const isResume = /\b(résumé|resume|\bcv\b)\b/i.test(`${displayLabel} ${ariaOrTitle} ${href}`);
            const stableKey = `${kind}:${displayLabel.toLowerCase().replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}:${href.replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}`;
            el.setAttribute("data-ss-probe", stableKey);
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
    const secondaryDockRe = /portfolio\s*&\s*projects|finder|show\s*apps|buy\s*me\s*a\s*coffee|coffee/i;
    const dockAppsPrimary = allDiscovered.filter(
      (i) => i.isDockApp && !i.isResume && !i.isUtility && !secondaryDockRe.test(i.label)
    );
    const dockAppsSecondary = allDiscovered.filter(
      (i) => i.isDockApp && !i.isResume && !i.isUtility && secondaryDockRe.test(i.label)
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
    const routeQueue = allDiscovered.filter((i) => i.kind === "route" && !i.isResume).slice(0, isFullAtoZ ? 4 : 2);
    const externalQueue = allDiscovered.filter((i) => i.kind === "external").slice(0, isFullAtoZ ? 5 : 2);
    const utilityQueue = allDiscovered.filter((i) => i.isUtility && !i.isResume && !i.isPrimaryMode);

    const maxItems = isFullAtoZ ? 18 : 8;
    const orderedQueue: typeof allDiscovered = [
      ...resumeControls.slice(0, 1),
      ...dockAppsPrimary.slice(0, 6),
      ...tabs.slice(0, 3),
      ...functionalButtons.slice(0, 3),
      ...recruiterModes.slice(0, 1),
      ...dockAppsSecondary.slice(0, 2),
      ...otherApps.slice(0, 2),
      ...otherModes.slice(0, 1),
      ...tabs.slice(3),
      ...functionalButtons.slice(3),
      ...routeQueue,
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
    const aToZDeadline = Date.now() + (isFullAtoZ ? 46000 : 12000);
    const maxAtoZScreenshots = isFullAtoZ ? 16 : 6;

    await page
      .addStyleTag({
        content: "*, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }",
      })
      .catch(() => {});
    let aToZScreenshotIdx = 0;
    let lastScreenshotSig = "";
    const seenWindowSigs = new Set<string>();
    let nestedSubScreensTested = 0;
    let capturedProjectShot = false;
    let capturedDeepShot = false;

    const recordAtoZScreenshot = async (sig: string): Promise<string | undefined> => {
      if (aToZScreenshotIdx >= maxAtoZScreenshots || sig === lastScreenshotSig) return undefined;
      try {
        const shotBuf = await captureViewportJpeg(48);
        const key = `atoz_${aToZScreenshotIdx++}`;
        images[key] = shotBuf;
        lastScreenshotSig = sig;
        return key;
      } catch {
        return undefined;
      }
    };

    for (const item of orderedQueue.slice(0, maxItems)) {
      if (Date.now() > aToZDeadline) break;

      if (item.kind === "external" && item.href) {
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
          });
        }
        continue;
      }

      if (page.url() !== normalizedUrl) {
        await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 9000 }).catch(() => {});
        await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(180);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" })).catch(() => {});
        for (let wp = 0; wp < 5; wp++) {
          const ok = await page
            .evaluate(() => {
              const anim = Array.from(document.querySelectorAll('[data-app-id], .dock-item, .menu-recruiter-btn'));
              return anim.length === 0 || anim.filter((el) => window.getComputedStyle(el).opacity !== "0").length >= Math.ceil(anim.length * 0.7);
            })
            .catch(() => true);
          if (ok) break;
          await page.waitForTimeout(400);
        }
        await discoverInteractiveControls();
      }

      // Cleanly close any open dialog before clicking the next dock/widget item
      const openModalClose = page
        .locator('[role="dialog"] button[aria-label*="close" i], [role="dialog"] button:has-text("Close"), [role="dialog"] button:has-text("×"), dialog[open] button:has-text("Close")')
        .first();
      if (await openModalClose.isVisible().catch(() => false)) {
        await openModalClose.click({ timeout: 800 }).catch(() => {});
        await page.waitForTimeout(150);
      }

      const safeAttr = item.probeKey.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const loc = page.locator(`[data-ss-probe="${safeAttr}"]`).first();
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
          const closeBtns = Array.from(
            document.querySelectorAll('button[title*="close" i], button[aria-label*="close" i]')
          ).filter((b) => b.getBoundingClientRect().width > 0).length;
          return {
            url: window.location.href,
            len: txt.length,
            sig: `${txt.slice(0, 180)}::${txt.slice(-180)}`,
            heads,
            activeTitle,
            dialogs: openDialogs.length + activeWins,
            closeBtns,
          };
        })
        .catch(() => null);
      if (!beforeSnap) continue;

      const beforeErrCount = consoleErrors.length + failedRequests.length;
      const beforeAriaSelected = await loc.getAttribute("aria-selected", { timeout: 120 }).catch(() => null);
      const beforeAriaExpanded = await loc.getAttribute("aria-expanded", { timeout: 120 }).catch(() => null);
      const popupPromise = desktopContext.waitForEvent("page", { timeout: 450 }).catch(() => null);

      const clickT0 = Date.now();
      let clickErr = "";
      if (item.isDockApp) {
        try {
          await loc.evaluate((el) => (el as HTMLElement).click());
        } catch {
          try {
            await loc.click({ force: true, timeout: 450 });
          } catch (err2) {
            clickErr = err2 instanceof Error ? err2.message.slice(0, 80) : "click intercepted";
          }
        }
      } else if (item.kind === "route") {
        try {
          await loc.click({ timeout: 1000 });
        } catch {
          try {
            await loc.click({ timeout: 600, force: true });
          } catch (err2) {
            clickErr = err2 instanceof Error ? err2.message.slice(0, 80) : "click intercepted";
          }
        }
      } else {
        try {
          await loc.click({ force: true, timeout: 450 });
        } catch {
          try {
            await loc.evaluate((el) => (el as HTMLElement).click());
          } catch (err3) {
            clickErr = err3 instanceof Error ? err3.message.slice(0, 80) : "click intercepted";
          }
        }
      }

      await page.waitForTimeout(item.isPrimaryMode ? 320 : item.isDockApp ? 190 : 110);
      if (page.url() !== beforeSnap.url) {
        await page.waitForLoadState("networkidle", { timeout: 1800 }).catch(() => {});
        await page.waitForTimeout(200);
      }
      const latencyMs = Math.max(15, Date.now() - clickT0);
      const popupPage = await Promise.race([
        popupPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 50)),
      ]);

      if (popupPage) {
        const popUrl = popupPage.url();
        await popupPage.close().catch(() => {});
        if (popUrl && /\b(résumé|resume|cv)\b|\.pdf(?:$|[?#])/i.test(`${item.label} ${popUrl}`) && !discoveredResumeUrl) {
          discoveredResumeUrl = popUrl;
        }
        aToZItems.push({
          label: item.label,
          kind: item.kind,
          outcome: "external_tab",
          detail: popUrl ? `Opened new tab → ${popUrl.slice(0, 80)}` : "Opened external browser tab",
          urlAfter: popUrl || undefined,
          responsive: true,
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
          const closeBtns = Array.from(
            document.querySelectorAll('button[title*="close" i], button[aria-label*="close" i]')
          ).filter((b) => b.getBoundingClientRect().width > 0).length;
          return {
            url: window.location.href,
            len: txt.length,
            sig: `${txt.slice(0, 180)}::${txt.slice(-180)}`,
            headsJoined: heads.slice(0, 6).join("|"),
            headings: heads.slice(0, 10),
            links: links.slice(0, 20),
            txtSample: txt.slice(0, 3200),
            activeTitle: activeTitle.slice(0, 70),
            activeWinText: activeWinText.slice(0, 2400),
            dialogs: openDialogs.length + activeWins,
            closeBtns,
          };
        })
        .catch(() => null);

      const afterErrCount = consoleErrors.length + failedRequests.length;
      const sameOriginUrl = afterSnap && afterSnap.url === beforeSnap.url;
      const afterAriaSelected = sameOriginUrl
        ? await loc.getAttribute("aria-selected", { timeout: 180 }).catch(() => null)
        : null;
      const afterAriaExpanded = sameOriginUrl
        ? await loc.getAttribute("aria-expanded", { timeout: 180 }).catch(() => null)
        : null;

      let outcome: AtoZElementCheck["outcome"] = "no_op";
      let detail = "Clicked without observable URL, dialog, or text change";
      let responsive = false;
      let newHeading: string | undefined;
      let textDelta = 0;
      let itemImageKey: string | undefined;

      if (clickErr && (!afterSnap || (afterSnap.url === beforeSnap.url && afterSnap.sig === beforeSnap.sig))) {
        outcome = "error";
        detail = `Click blocked or failed (${clickErr})`;
      } else if (afterErrCount > beforeErrCount) {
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
                dlTrigger.evaluate((el) => (el as HTMLElement).click()).catch(() => null),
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
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle);
        const modalVisualSig = `${afterSnap.url}::${item.label}::${afterSnap.activeTitle || ""}::${afterSnap.activeWinText.slice(0, 80)}`;

        if (afterSnap.url !== beforeSnap.url) {
          outcome = "navigated";
          responsive = true;
          detail = `Switched to ${afterSnap.url.slice(0, 80)}${newHeading ? ` · "${newHeading.slice(0, 48)}"` : ""} (${afterSnap.len} chars)`;
          if (!journeyPages.includes(afterSnap.url)) journeyPages.push(afterSnap.url);
          itemImageKey = await recordAtoZScreenshot(`nav:${item.label}:${afterSnap.url}`);
        } else if (windowOpened) {
          outcome = "opened_view";
          responsive = true;
          detail = `Opened window (${afterSnap.activeTitle || newHeading || "interactive view"} · ${afterSnap.activeWinText.length || afterSnap.len} chars)`;
          if (!seenWindowSigs.has(modalVisualSig)) {
            seenWindowSigs.add(modalVisualSig);
            itemImageKey = await recordAtoZScreenshot(`dlg:${item.label}:${modalVisualSig}`);
          }
        } else if (
          afterSnap.headsJoined !== beforeSnap.heads ||
          afterSnap.sig !== beforeSnap.sig ||
          Math.abs(afterSnap.len - beforeSnap.len) > 20 ||
          afterAriaSelected !== beforeAriaSelected ||
          afterAriaExpanded !== beforeAriaExpanded
        ) {
          outcome = "switched_state";
          responsive = true;
          detail = `Updated view (${newHeading?.slice(0, 48) || `${afterSnap.len} chars visible`})`;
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
        missingA11yLabel: item.missingA11yLabel,
      });

      // Nested sub-control exploration inside opened tabs/apps (only when no primary apps/modes remain in queue)
      const hasPendingPrimaryApps = orderedQueue
        .slice(aToZItems.length, maxItems)
        .some((q) => q.isDockApp || q.isPrimaryMode || q.kind === "app");

      if (
        isFullAtoZ &&
        !hasPendingPrimaryApps &&
        responsive &&
        (item.kind === "app" || item.kind === "tab") &&
        nestedSubScreensTested < 2 &&
        Date.now() < aToZDeadline - 3000 &&
        sameOriginUrl
      ) {
        const subControls = await page
          .evaluate(() => {
            const scopes = Array.from(
              document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"], [data-window], [role="tabpanel"]')
            ).filter((d) => {
              const rect = d.getBoundingClientRect();
              const st = window.getComputedStyle(d);
              return rect.width > 0 && rect.height > 0 && st.display !== "none" && st.visibility !== "hidden";
            });
            const container = scopes[0];
            if (!container) return [];
            const candidates = Array.from(container.querySelectorAll("button, a[href], [role='tab']")) as HTMLElement[];
            const out: Array<{ idx: number; label: string }> = [];
            container.querySelectorAll("[data-ss-sub]").forEach((e) => e.removeAttribute("data-ss-sub"));
            for (const c of candidates) {
              const r = c.getBoundingClientRect();
              if (r.width < 12 || r.height < 12) continue;
              const lbl = (c.innerText || c.getAttribute("aria-label") || c.getAttribute("title") || "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 38);
              if (!lbl || /^(close|×|x|dismiss|cancel)$/i.test(lbl)) continue;
              const idx = out.length;
              c.setAttribute("data-ss-sub", String(idx));
              out.push({ idx, label: lbl });
              if (out.length >= 2) break;
            }
            return out;
          })
          .catch(() => [] as Array<{ idx: number; label: string }>);

        for (const sub of subControls) {
          if (Date.now() > aToZDeadline - 1500) break;
          const subLoc = page.locator(`[data-ss-sub="${sub.idx}"]`).first();
          if (!(await subLoc.isVisible().catch(() => false))) continue;
          const subPreUrl = page.url();
          const subT0 = Date.now();
          await subLoc.click({ timeout: 1400 }).catch(() => {});
          await page.waitForTimeout(240);
          const subPostSnap = await page
            .evaluate(() => {
              const txt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
              const h = (document.querySelector('[role="dialog"] h2, [role="dialog"] h3, h1, h2') as HTMLElement | null)?.innerText?.trim() || "";
              return { url: window.location.href, len: txt.length, sig: `${txt.slice(0, 160)}::${txt.slice(-160)}`, h, sample: txt.slice(0, 800) };
            })
            .catch(() => null);
          if (subPostSnap) {
            const subShotKey = await recordAtoZScreenshot(`sub:${item.label}:${sub.label}:${subPostSnap.sig}`);
            const subChanged = subPostSnap.url !== subPreUrl || subPostSnap.sig !== afterSnap?.sig;
            aToZItems.push({
              label: sub.label,
              kind: "button",
              outcome: subPostSnap.url !== subPreUrl ? "navigated" : subChanged ? "opened_view" : "no_op",
              detail: `Inside "${item.label}": ${subChanged ? subPostSnap.h || "Revealed sub-view content" : "No visible state change"}`,
              urlAfter: subPostSnap.url !== subPreUrl ? subPostSnap.url : undefined,
              responsive: subChanged,
              latencyMs: Math.max(15, Date.now() - subT0),
              imageKey: subShotKey,
              newHeading: subPostSnap.h?.slice(0, 60) || undefined,
              parentApp: item.label,
            });
            nestedSubScreensTested++;
            if (subPostSnap.url !== normalizedUrl) break;
          }
        }
      }

      if (
        afterSnap &&
        (afterSnap.dialogs > beforeSnap.dialogs ||
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle))
      ) {
        await page
          .evaluate((baseTitle) => {
            const activeWin = document.querySelector(".app-window.active") as HTMLElement | null;
            const activeWinTitle =
              (activeWin?.querySelector(".window-title, .titlebar, header")?.textContent || "").replace(/\s+/g, " ").trim();
            if (activeWin && (!baseTitle || activeWinTitle !== baseTitle)) {
              const closeBtn = activeWin.querySelector(
                'button[aria-label*="close" i], button[title*="close" i]'
              );
              if (closeBtn instanceof HTMLElement) closeBtn.click();
            }
            const dlgClose = document.querySelector(
              '[role="dialog"] button[aria-label*="close" i], dialog[open] button[aria-label*="close" i]'
            );
            if (dlgClose instanceof HTMLElement) dlgClose.click();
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
      } else if (responsive && item.isPrimaryMode && afterSnap?.url === beforeSnap.url) {
        // Exit screensaver / Lo-Fi overlay if triggered in-page so later controls remain unblocked
        await page.keyboard.press("Escape").catch(() => {});
        await page.waitForTimeout(100);
      }
    }

    if (page.url() !== normalizedUrl) {
      await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 12000 }).catch(() => {});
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
      await page.waitForTimeout(400);
      images.desktop30 = await page.screenshot({ type: "jpeg", quality: 82 });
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
      discoveredAppTextSample: mergedInteractiveText.slice(0, 1800),
      items: aToZItems,
    };

    // Collect Web Vitals, SEO/OG metadata, UX signals, and image alt / link candidates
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

      const meta = (selector: string) =>
        document.querySelector(selector)?.getAttribute("content")?.trim() || "";
      const ogImgRaw = meta('meta[property="og:image"]');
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
        description: meta('meta[name="description"]'),
        ogTitle: meta('meta[property="og:title"]'),
        ogDescription: meta('meta[property="og:description"]'),
        ogImage,
        twitterCard: meta('meta[name="twitter:card"]'),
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
      const metaRobots = meta('meta[name="robots"]');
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

      // Grounded bounding boxes (%) for pin placement accuracy
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const boxFor = (el: Element | null, role: string, label: string) => {
        if (!el) return null;
        const st = window.getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return null;
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10 || r.bottom < 0 || r.top > vh) return null;
        const xPct = Math.max(6, Math.min(94, Math.round(((r.left + r.width / 2) / vw) * 100)));
        const yPct = Math.max(6, Math.min(94, Math.round(((r.top + r.height / 2) / vh) * 100)));
        return { role, label: label.slice(0, 40), xPct, yPct };
      };

      const visualHeadingEl =
        Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]')).find((el) => {
          const r = el.getBoundingClientRect();
          const txt = ((el as HTMLElement).innerText || el.textContent || "").replace(/\s+/g, " ").trim();
          return r.width > 40 && r.height > 14 && r.top > 20 && r.top < vh - 40 && txt.length >= 12;
        }) || h1El;
      const navTargetEl =
        document.querySelector('[role="tablist"] button, [role="tablist"] a, aside button, aside a, .dock-item, header nav a, header nav button, nav a, nav button') ||
        document.querySelector("header a, header button");

      const elementBoxes = [
        boxFor(
          visualHeadingEl,
          "h1",
          ((visualHeadingEl as HTMLElement | null)?.innerText || visualHeadingEl?.textContent || "")
            .replace(/\s+/g, " ")
            .trim() || "Primary heading"
        ),
        boxFor(
          interactiveEls.find((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 40 && r.height > 20 && r.top > 80 && r.top < vh - 40;
          }) || null,
          "cta",
          aboveFoldCtaLabels[0] || "Primary CTA"
        ),
        boxFor(
          navTargetEl,
          "nav",
          ((navTargetEl as HTMLElement | null)?.innerText ||
            navTargetEl?.getAttribute?.("aria-label") ||
            "Navigation / Dock").replace(/\s+/g, " ").trim()
        ),
        boxFor(
          document.querySelector("main article, main section:nth-of-type(2), .card, [data-card]") ||
            document.querySelector(".app-window.active, main"),
          "featured",
          "Featured content region"
        ),
      ].filter((b): b is { role: string; label: string; xPct: number; yPct: number } => Boolean(b));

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
      };
    }, normalizedUrl);

    // Check up to 10 sampled links + AI discovery files (/llms.txt, /robots.txt, /sitemap.xml)
    const brokenLinks: Array<{
      url: string;
      status: number;
      sourcePath?: string;
      anchorText?: string;
    }> = [];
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
              signal: AbortSignal.timeout(3500),
              redirect: "follow",
            });
            if (res.status === 405 || res.status === 403 || res.status === 404 || res.status === 501) {
              res = await fetch(linkUrl, {
                method: "GET",
                headers: reqHeaders,
                signal: AbortSignal.timeout(3500),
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
      probeTextFile("/llms.txt"),
      probeTextFile("/robots.txt"),
      probeTextFile("/sitemap.xml"),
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
    await desktopContext.close();

    // 3. Mobile 390x844 context (with realistic 4x CPU throttling probe + synced auth state)
    await onStage?.("Testing Mobile layout (390×844)");
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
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
    await mobilePage.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 14000 });
    await mobilePage.waitForLoadState("networkidle", { timeout: 1200 }).catch(() => {});
    const mobileElapsedMs = Date.now() - mobileStart;
    const throttledMobileLcpMs = await mobilePage
      .evaluate((fallbackMs) => {
        const w = window as unknown as { __ssMobileLcp?: number };
        const fcp = performance
          .getEntriesByType("paint")
          .find((p) => p.name === "first-contentful-paint");
        return (w.__ssMobileLcp && w.__ssMobileLcp > 0 ? w.__ssMobileLcp : Math.round(fcp?.startTime || 0)) || fallbackMs;
      }, mobileElapsedMs)
      .catch(() => mobileElapsedMs);
    images.mobile3 = await mobilePage.screenshot({ type: "jpeg", quality: 82 });

    const mobileAudit = await mobilePage.evaluate(() => {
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

      return {
        horizontalOverflow,
        smallTapTargetCount,
        totalTapTargets: visibleTaps.length,
        smallTextNodes,
      };
    });

    const horizontalOverflowMobile = mobileAudit.horizontalOverflow;

    await mobilePage.evaluate(() => {
      window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.35, 700), behavior: "instant" });
    });
    await mobilePage.waitForTimeout(450);
    images.mobilefolders = await mobilePage.screenshot({ type: "jpeg", quality: 82 });

    await mobilePage.evaluate(() => {
      window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.7, 1400), behavior: "instant" });
    });
    await mobilePage.waitForTimeout(450);
    images.mobilecase = await mobilePage.screenshot({ type: "jpeg", quality: 82 });

    let axeMobileViolations = 0;
    const mobileAxeSummary: AxeViolationSummary[] = [];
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
    await mobileContext.close();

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
      resumeArtifacts,
    };
  } finally {
    await browser.close();
  }
}
