import { validatePublicHttpUrl } from "@/lib/security";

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

const AI_BOT_NAMES = [
  "GPTBot",
  "ClaudeBot",
  "PerplexityBot",
  "Google-Extended",
  "CCBot",
  "anthropic-ai",
  "OAI-SearchBot",
];

/** Detect whether response security headers forbid embedding the audited site in an iframe. */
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

/** Return true when an external link HTTP response represents a real broken destination rather than bot protection. */
export function isBrokenExternalResponse(
  linkUrl: string,
  status: number,
  cfMitigated?: string | null
): boolean {
  if (status < 400) return false;
  if (status === 999 || status === 429) return false;
  if (cfMitigated && cfMitigated.toLowerCase().includes("challenge")) return false;

  if (status === 401 || status === 403 || status === 405 || status === 406) {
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

/** Filter out expected unauthenticated session checks and favicons from runtime failed requests. */
export function isIgnorableFailedResponse(
  reqUrl: string,
  status: number,
  resourceType: string,
  hasAuthSession = false
): boolean {
  if (status < 400) return true;
  if (status === 999) return true;
  if (reqUrl.toLowerCase().includes("favicon")) return true;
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

/** Ignore expected anonymous 401/999 console errors during public crawls. */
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

/** Parse a pasted Cookie request header into Playwright cookie objects scoped to targetUrl. */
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

/** Normalize __Host- cookie URLs to the origin root so Playwright accepts them cleanly. */
export function prepareContextCookies<
  T extends { name: string; value: string; url?: string },
>(cookies: T[]): T[] {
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

/** Extract blocked AI crawler user-agents from a site's robots.txt contents. */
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

/** Compute composite 0–100 Web AI readiness score from structured discovery signals. */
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

/** Validate and normalize a public HTTP/HTTPS audit URL. */
export function validateTargetUrl(rawUrl: string): string {
  return validatePublicHttpUrl(rawUrl);
}
