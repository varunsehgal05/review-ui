import type {
  AccessibilityScorecard,
  AxeViolationSummary,
  LcpAdvisorResult,
  SecurityAuditResult,
  SecurityHeaderCheck,
} from "@/types/review";

export interface RawSecurityProbe {
  httpsEnabled: boolean;
  headers: Record<string, string>;
  setCookieHeaders: string[];
  mixedContentUrls: string[];
  thirdPartyHosts: string[];
}

export interface RawLcpDetail {
  time?: number;
  tagName?: string | null;
  src?: string | null;
  loading?: string | null;
  fetchPriority?: string | null;
  width?: number | null;
  height?: number | null;
  naturalWidth?: number | null;
  naturalHeight?: number | null;
  transferKb?: number | null;
  renderBlockingCount?: number;
}

function gradeFromScore(score: number): "A" | "B" | "C" | "D" {
  if (score >= 85) return "A";
  if (score >= 68) return "B";
  if (score >= 48) return "C";
  return "D";
}

export function buildSecurityAudit(probe?: RawSecurityProbe): SecurityAuditResult {
  const httpsEnabled = probe?.httpsEnabled ?? true;
  const h = probe?.headers ?? {};
  const mixedUrls = probe?.mixedContentUrls ?? [];
  const thirdPartyHosts = (probe?.thirdPartyHosts ?? []).slice(0, 12);
  const cookies = probe?.setCookieHeaders ?? [];

  const hsts = h["strict-transport-security"] || "";
  const csp = h["content-security-policy"] || "";
  const xcto = h["x-content-type-options"] || "";
  const refPol = h["referrer-policy"] || "";
  const permPol = h["permissions-policy"] || "";
  const xfo = h["x-frame-options"] || "";

  const cookieIssues: string[] = [];
  for (const rawCookie of cookies) {
    const cookieName = rawCookie.split("=")[0]?.trim() || "session";
    if (!/;\s*httponly\b/i.test(rawCookie)) {
      cookieIssues.push(`Set-Cookie "${cookieName}" is missing HttpOnly flag.`);
    }
    if (httpsEnabled && !/;\s*secure\b/i.test(rawCookie)) {
      cookieIssues.push(`Set-Cookie "${cookieName}" is missing Secure flag over HTTPS.`);
    }
    if (!/;\s*samesite=(lax|strict|none)/i.test(rawCookie)) {
      cookieIssues.push(`Set-Cookie "${cookieName}" does not specify SameSite attribute.`);
    }
  }

  const checks: SecurityHeaderCheck[] = [
    {
      key: "https",
      label: "HTTPS Transport",
      status: httpsEnabled ? "pass" : "missing",
      valuePreview: httpsEnabled ? "Active (https://)" : "Unencrypted http://",
      whyItMatters: "Encrypts visitor traffic and prevents active man-in-the-middle tampering.",
      recommendedFix: httpsEnabled ? undefined : "Enforce HTTPS redirect at CDN or reverse proxy.",
    },
    {
      key: "hsts",
      label: "Strict-Transport-Security (HSTS)",
      status: hsts ? "pass" : "missing",
      valuePreview: hsts ? hsts.slice(0, 64) : undefined,
      whyItMatters: "Tells browsers to connect strictly over HTTPS and prevents SSL-strip downgrades.",
      recommendedFix: "max-age=31536000; includeSubDomains",
    },
    {
      key: "csp",
      label: "Content-Security-Policy (CSP)",
      status: csp ? "pass" : "warn",
      valuePreview: csp ? `${csp.slice(0, 64)}${csp.length > 64 ? "…" : ""}` : undefined,
      whyItMatters: "Limits where scripts, styles, and frames can load from to reduce XSS risk.",
      recommendedFix: thirdPartyHosts.length
        ? `Tailor script-src/img-src allowlists to verified hosts (${thirdPartyHosts.slice(0, 3).join(", ")}) before enforcing.`
        : "Configure script-src 'self' and object-src 'none' without breaking inline frameworks.",
    },
    {
      key: "x-content-type-options",
      label: "X-Content-Type-Options",
      status: /nosniff/i.test(xcto) ? "pass" : "missing",
      valuePreview: xcto || undefined,
      whyItMatters: "Prevents browsers from MIME-sniffing files into executable scripts.",
      recommendedFix: "nosniff",
    },
    {
      key: "referrer-policy",
      label: "Referrer-Policy",
      status: refPol ? "pass" : "warn",
      valuePreview: refPol || undefined,
      whyItMatters: "Avoids leaking sensitive URL paths or query parameters to third-party sites.",
      recommendedFix: "strict-origin-when-cross-origin",
    },
    {
      key: "frame-protection",
      label: "Clickjacking Protection (X-Frame / frame-ancestors)",
      status: xfo || /frame-ancestors/i.test(csp) ? "pass" : "warn",
      valuePreview: xfo || (csp.match(/frame-ancestors[^;]+/i)?.[0] ?? undefined),
      whyItMatters: "Controls whether malicious sites can embed yours inside hidden iframes.",
      recommendedFix: "X-Frame-Options: SAMEORIGIN (or CSP frame-ancestors 'self')",
    },
    {
      key: "permissions-policy",
      label: "Permissions-Policy",
      status: permPol ? "pass" : "warn",
      valuePreview: permPol ? permPol.slice(0, 64) : undefined,
      whyItMatters: "Restricts powerful browser APIs (camera, microphone, geolocation) unless needed.",
      recommendedFix: "camera=(), microphone=(), geolocation=()",
    },
    {
      key: "mixed-content",
      label: "Mixed Content (HTTP assets on HTTPS)",
      status: mixedUrls.length === 0 ? "pass" : "missing",
      valuePreview:
        mixedUrls.length === 0
          ? "0 insecure http:// subresources"
          : `${mixedUrls.length} insecure subresource(s) detected`,
      whyItMatters: "Insecure images or scripts on an HTTPS page trigger browser warnings or breaks.",
      recommendedFix:
        mixedUrls.length > 0 ? `Upgrade URLs starting with http:// (e.g. ${mixedUrls[0]}) to https://.` : undefined,
    },
  ];

  let score = 100;
  for (const c of checks) {
    if (c.status === "missing") score -= 16;
    else if (c.status === "warn") score -= 8;
  }
  score -= Math.min(18, cookieIssues.length * 6);
  score = Math.max(10, Math.min(100, score));

  const imgHostsHint = thirdPartyHosts.slice(0, 4).map((d) => `https://${d}`).join(" ");
  const suggestedNextConfig = `// next.config.ts — starter security headers tailored to ${thirdPartyHosts.length} detected external host(s)
const nextConfig = {
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // Verify external hosts (${imgHostsHint || "'self'"}) before enforcing strict CSP:
          { key: "Content-Security-Policy-Report-Only", value: "default-src 'self' ${imgHostsHint}; object-src 'none';" },
        ],
      },
    ];
  },
};
export default nextConfig;`;

  return {
    score,
    grade: gradeFromScore(score),
    httpsEnabled,
    mixedContentCount: mixedUrls.length,
    mixedContentUrls: mixedUrls.slice(0, 5),
    thirdPartyHosts,
    cookiesCheckedCount: cookies.length,
    cookieIssues: cookieIssues.slice(0, 6),
    checks,
    suggestedNextConfig,
    disclaimer:
      "Lightweight passive HTTP response header, Set-Cookie, and DOM asset check — not a full penetration test or authorization audit.",
  };
}

export function buildLcpAdvisor(params: {
  lcpMs: number;
  detail?: RawLcpDetail;
}): LcpAdvisorResult {
  const { lcpMs, detail } = params;
  const verdict: LcpAdvisorResult["verdict"] =
    lcpMs <= 2500 ? "good" : lcpMs <= 4000 ? "needs_improvement" : "poor";

  const reasons: string[] = [];
  const recommendations: string[] = [];

  const renderedW = detail?.width ? Math.round(detail.width) : undefined;
  const renderedH = detail?.height ? Math.round(detail.height) : undefined;
  const natW = detail?.naturalWidth ? Math.round(detail.naturalWidth) : undefined;
  const natH = detail?.naturalHeight ? Math.round(detail.naturalHeight) : undefined;
  const renderBlockingCount = detail?.renderBlockingCount ?? 0;

  let oversizedRatio: number | undefined;
  if (renderedW && natW && renderedW > 0 && natW > renderedW * 1.6) {
    oversizedRatio = Math.round((natW / renderedW) * 10) / 10;
    reasons.push(
      `Hero image is ${natW}×${natH}px natural resolution but rendered at ${renderedW}×${renderedH}px (${oversizedRatio}× oversized).`
    );
    recommendations.push(
      `Serve responsive WebP/AVIF srcset resized close to ${renderedW * 2}px width instead of shipping full ${natW}px pixels.`
    );
  }

  if (detail?.loading === "lazy") {
    reasons.push(`Main LCP element has loading="lazy", delaying browser fetch until layout finishes.`);
    recommendations.push(
      `Remove loading="lazy" from the above-the-fold LCP image and add fetchPriority="high" (or Next.js <Image priority />).`
    );
  } else if (
    detail?.tagName === "IMG" &&
    detail.fetchPriority !== "high" &&
    verdict !== "good"
  ) {
    recommendations.push(
      `Add fetchPriority="high" (and <link rel="preload" as="image">) on the main hero image so it wins download priority.`
    );
  }

  if (renderBlockingCount >= 3) {
    reasons.push(`${renderBlockingCount} synchronous stylesheet/script tags in <head> block initial hero painting.`);
    recommendations.push(
      `Defer non-critical third-party scripts and inline critical hero CSS so first paint finishes earlier.`
    );
  }

  if (verdict !== "good" && reasons.length === 0) {
    reasons.push(
      `Largest visible element (${detail?.tagName || "hero block"}) finished painting at ${(lcpMs / 1000).toFixed(2)}s (target <= 2.5s).`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      verdict === "good"
        ? "LCP is within the Good (<= 2.5s) Core Web Vitals budget — keep above-the-fold media light."
        : "Preconnect to font/image CDNs and minimize hero bundle JavaScript before first paint."
    );
  }

  const suggestedSnippet =
    detail?.tagName === "IMG" && detail.src
      ? `<!-- Optimize hero LCP image priority -->
<link rel="preload" as="image" href="${detail.src}" fetchpriority="high" />
<img
  src="${detail.src}"
  ${renderedW && renderedH ? `width="${renderedW}" height="${renderedH}"` : ""}
  fetchpriority="high"
  decoding="async"
  alt="Hero preview"
/>`
      : undefined;

  return {
    lcpMs,
    verdict,
    elementTag: detail?.tagName ?? undefined,
    elementSrc: detail?.src ?? undefined,
    loadingAttr: detail?.loading ?? null,
    fetchPriority: detail?.fetchPriority ?? null,
    renderedSize:
      renderedW && renderedH ? { width: renderedW, height: renderedH } : undefined,
    naturalSize: natW && natH ? { width: natW, height: natH } : undefined,
    oversizedRatio,
    transferKb: detail?.transferKb ?? undefined,
    renderBlockingCount,
    reasons,
    recommendations,
    suggestedSnippet,
  };
}

export function buildAccessibilityScorecard(params: {
  axeDesktop: AxeViolationSummary[];
  axeMobile: AxeViolationSummary[];
  missingAltImages: number;
  unlabeledButtonsCount: number;
  smallTapTargetCount: number;
  headingHierarchyValid: boolean;
  keyboardTabStops: number;
  isLightweightScan?: boolean;
}): AccessibilityScorecard {
  const {
    axeDesktop,
    axeMobile,
    missingAltImages,
    unlabeledButtonsCount,
    smallTapTargetCount,
    headingHierarchyValid,
    keyboardTabStops,
    isLightweightScan = false,
  } = params;

  const mergedMap = new Map<string, AxeViolationSummary>();
  for (const v of [...axeDesktop, ...axeMobile]) {
    const existing = mergedMap.get(v.id);
    if (!existing || v.nodes > existing.nodes) {
      mergedMap.set(v.id, v);
    }
  }
  const topIssues = Array.from(mergedMap.values()).slice(0, 6);

  let score = 100;
  for (const v of topIssues) {
    const weight = v.impact === "critical" ? 12 : v.impact === "serious" ? 9 : 5;
    score -= Math.min(20, weight + Math.min(4, v.nodes));
  }
  score -= Math.min(18, missingAltImages * 4);
  score -= Math.min(16, unlabeledButtonsCount * 4);
  score -= Math.min(12, smallTapTargetCount * 2);
  if (!headingHierarchyValid) score -= 7;
  if (keyboardTabStops === 0) score -= 12;
  score = Math.max(15, Math.min(100, score));

  return {
    score,
    grade: gradeFromScore(score),
    missingAltImages,
    unlabeledButtonsCount,
    smallTapTargetCount,
    headingHierarchyValid,
    keyboardTabStops,
    axeViolationsCount: topIssues.length,
    topIssues,
    coverageNote: isLightweightScan
      ? "Evaluated using lightweight DOM accessibility checks (alt text, button labels, form labels, landmarks, headings, keyboard focus & 44px touch targets) — full color contrast & screen-reader testing require manual verification."
      : "Evaluated with axe-core WCAG rules + keyboard Tab/Escape traversal + mobile 44px tap targets — manual screen-reader testing still recommended for custom ARIA widgets.",
  };
}
