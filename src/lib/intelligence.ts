import type {
  AtoZAuditSummary,
  AuditCoverageSummary,
  AuditEnvironmentManifest,
  AuditSkippedTarget,
  AxeViolationSummary,
  ChangeDeltaSummary,
  CookiePrivacyAuditResult,
  GroupedRootCause,
  LinkHealthMetrics,
  LocalizationAuditResult,
  TechnicalSeoAuditResult,
  WebsiteChangeSnapshot,
} from "@/types/review";

export interface RawIntelligenceProbe {
  htmlLang?: string;
  dirAttr?: string;
  hreflangs?: string[];
  mixedLanguageSignals?: string[];
  rtlCharsCount?: number;
  overflowCount?: number;
  sectionCount?: number;
  navLabels?: string[];
  headingSample?: string;
  ctaCount?: number;
  heroImageSrc?: string;
  titleLength?: number;
  metaDescriptionLength?: number;
  canonicalUrl?: string;
  metaRobots?: string;
  sitemapLinked?: boolean;
  structuredDataCount?: number;
  consentBannerDetected?: boolean;
  bannerSample?: string;
  acceptButtonFound?: boolean;
  rejectOrManageFound?: boolean;
  thirdPartyHosts?: string[];
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function buildWebsiteChangeSnapshot(
  probe?: RawIntelligenceProbe
): WebsiteChangeSnapshot {
  const navLabels = (probe?.navLabels ?? [])
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 16);
  const headingSample = (probe?.headingSample || "").trim().slice(0, 600);
  return {
    sectionCount: probe?.sectionCount ?? 0,
    navLabels,
    navHash: stableHash(navLabels.join("|").toLowerCase()),
    headingHash: stableHash(headingSample.toLowerCase()),
    ctaCount: probe?.ctaCount ?? 0,
    ...(probe?.heroImageSrc ? { heroImageSrc: probe.heroImageSrc } : {}),
    capturedAt: new Date().toISOString(),
  };
}

export function detectWebsiteChangeDelta(
  prev?: WebsiteChangeSnapshot | null,
  curr?: WebsiteChangeSnapshot | null
): ChangeDeltaSummary {
  if (!prev || !curr) {
    return {
      hasChanges: false,
      changes: [],
      summary: "Baseline DOM snapshot recorded for future change detection.",
    };
  }
  const changes: string[] = [];
  if (prev.navHash !== curr.navHash) {
    changes.push(
      `Navigation links changed (${prev.navLabels.length} -> ${curr.navLabels.length} items)`
    );
  }
  if (prev.headingHash !== curr.headingHash) {
    changes.push("Primary headings or hero/pricing copy modified");
  }
  if (Math.abs(prev.sectionCount - curr.sectionCount) >= 1) {
    changes.push(`Page section structure changed (${prev.sectionCount} -> ${curr.sectionCount} sections)`);
  }
  if ((prev.heroImageSrc || "") !== (curr.heroImageSrc || "")) {
    changes.push("Hero / primary visual asset updated");
  }
  if (Math.abs(prev.ctaCount - curr.ctaCount) >= 2) {
    changes.push(`Actionable CTA count shifted (${prev.ctaCount} -> ${curr.ctaCount})`);
  }

  return {
    hasChanges: changes.length > 0,
    changes,
    summary:
      changes.length > 0
        ? `${changes.length} structural/content change(s) detected: ${changes.join(" · ")}`
        : "No structural navigation, heading, or hero asset changes detected.",
  };
}

export function compareEnvironmentManifests(
  left?: AuditEnvironmentManifest | null,
  right?: AuditEnvironmentManifest | null
): string[] {
  if (!left || !right) return [];
  const diffs: string[] = [];
  if (left.browserVersion !== right.browserVersion) {
    diffs.push(`Browser version differed (${left.browserVersion} vs ${right.browserVersion})`);
  }
  if (left.networkProfile !== right.networkProfile) {
    diffs.push(`Network profile differed (${left.networkProfile} vs ${right.networkProfile})`);
  }
  if (left.desktopViewport !== right.desktopViewport) {
    diffs.push(`Desktop viewport differed (${left.desktopViewport} vs ${right.desktopViewport})`);
  }
  if (left.locale !== right.locale) {
    diffs.push(`Locale differed (${left.locale} vs ${right.locale})`);
  }
  if (left.auditMode !== right.auditMode) {
    diffs.push(`Audit permission mode differed (${left.auditMode} vs ${right.auditMode})`);
  }
  const leftSim = left.simulatedConditions.slice().sort().join(",");
  const rightSim = right.simulatedConditions.slice().sort().join(",");
  if (leftSim !== rightSim) {
    diffs.push(
      `Simulation modes differed (${leftSim || "none"} vs ${rightSim || "none"})`
    );
  }
  return diffs;
}

export function buildAuditCoverageMap(params: {
  auditMode?: "interactive" | "readonly" | "verified_owner";
  aToZAudit?: AtoZAuditSummary;
  subPagesAuditedCount?: number;
  discoveredPagesCount?: number;
  linkHealth?: LinkHealthMetrics;
  authRequiredBlocked?: boolean;
}): AuditCoverageSummary {
  const mode = params.auditMode ?? "interactive";
  const aToZ = params.aToZAudit;
  const subAudited = params.subPagesAuditedCount ?? 1;
  const pagesDiscovered = Math.max(
    subAudited,
    params.discoveredPagesCount ?? subAudited
  );
  const pagesTested = Math.min(pagesDiscovered, Math.max(1, subAudited));
  const pagesSkipped = Math.max(0, pagesDiscovered - pagesTested);

  const controlsDiscovered = aToZ?.discoveredCount ?? 0;
  const controlsTested =
    mode === "readonly" ? 0 : Math.min(controlsDiscovered, aToZ?.testedCount ?? 0);
  const controlsSkipped = Math.max(0, controlsDiscovered - controlsTested);

  const skippedItems: AuditSkippedTarget[] = [];
  if (params.authRequiredBlocked) {
    skippedItems.push({
      target: "Protected routes / workspace",
      reason: "auth_required",
      detail: "Login wall blocked unauthenticated crawling — enable Post-login or Verified Owner mode.",
    });
  }
  if (mode === "readonly" && controlsDiscovered > 0) {
    skippedItems.push({
      target: `${controlsDiscovered} interactive control(s)`,
      reason: "readonly_mode",
      detail: "Public Read-Only mode inspected layout & links without clicking buttons or submitting forms.",
    });
  } else if (controlsSkipped > 0) {
    skippedItems.push({
      target: `${controlsSkipped} lower-priority controls`,
      reason: controlsTested < controlsDiscovered ? "safety_limit" : "duplicate_route",
      detail:
        controlsTested < controlsDiscovered
          ? "Focused on distinct interactive controls within the crawl budget."
          : "Skipped duplicate sibling controls cleanly.",
    });
  }
  const extLinks =
    params.linkHealth?.brokenLinks.filter((b) => b.status === 403 || b.status === 429) ??
    [];
  if (extLinks.length > 0) {
    skippedItems.push({
      target: `${extLinks.length} external link(s)`,
      reason: "external_blocked",
      detail: "External hosts returned HTTP 403/429 bot protection to automated HEAD checks.",
    });
  }
  if (pagesSkipped > 0) {
    skippedItems.push({
      target: `${pagesSkipped} secondary route(s)`,
      reason: "safety_limit",
      detail: "Standard route sweep caps deep sub-page visits to keep audits responsive.",
    });
  }

  const totalTargets = Math.max(1, pagesDiscovered + controlsDiscovered);
  const totalTested = pagesTested + controlsTested;
  const coveragePct = Math.max(
    15,
    Math.min(100, Math.round((totalTested / totalTargets) * 100))
  );

  return {
    coveragePct,
    pagesDiscovered,
    pagesTested,
    pagesSkipped,
    controlsDiscovered,
    controlsTested,
    controlsSkipped,
    skippedItems,
    summary: `Verified ${pagesTested}/${pagesDiscovered} route(s) and ${controlsTested}/${controlsDiscovered} interactive control(s) (${coveragePct}% audit coverage).`,
  };
}

export function buildSmartIssueGroups(params: {
  aToZAudit?: AtoZAuditSummary;
  axeSummary?: AxeViolationSummary[];
  linkHealth?: LinkHealthMetrics;
}): GroupedRootCause[] {
  const groups: GroupedRootCause[] = [];
  const items = params.aToZAudit?.items ?? [];

  const smallTapItems = items.filter(
    (it) => it.hitboxPx && (it.hitboxPx.width < 44 || it.hitboxPx.height < 44)
  );
  if (smallTapItems.length >= 2) {
    const sel =
      smallTapItems.find((i) => i.selector)?.selector || "button, nav a";
    groups.push({
      id: "root-small-tap",
      title: `Undersized mobile touch targets (<44×44px)`,
      category: "mobile_tap",
      severity: "high",
      sharedSelector: sel,
      affectedCount: smallTapItems.length,
      affectedLabels: smallTapItems.slice(0, 6).map((i) => i.label),
      affectedRoutes: Array.from(
        new Set(smallTapItems.map((i) => i.parentApp || "/"))
      ).slice(0, 5),
      fixSummary: `Update the shared button/link component padding instead of fixing ${smallTapItems.length} controls individually.`,
      suggestedCode: `button, nav a { min-width: 44px; min-height: 44px; padding: 10px 14px; }`,
    });
  }

  const noFocusItems = items.filter((it) => it.focusVisible === false);
  if (noFocusItems.length >= 2) {
    groups.push({
      id: "root-focus-ring",
      title: `Missing keyboard :focus-visible outline`,
      category: "focus_a11y",
      severity: "high",
      sharedSelector: noFocusItems.find((i) => i.selector)?.selector || ":focus-visible",
      affectedCount: noFocusItems.length,
      affectedLabels: noFocusItems.slice(0, 6).map((i) => i.label),
      affectedRoutes: Array.from(
        new Set(noFocusItems.map((i) => i.parentApp || "/"))
      ).slice(0, 5),
      fixSummary: `Restore one global :focus-visible ring token across interactive UI components.`,
      suggestedCode: `*:focus-visible { outline: 2px solid #394982; outline-offset: 2px; }`,
    });
  }

  const deadItems = items.filter(
    (it) => it.outcome === "no_op" || it.outcome === "error"
  );
  if (deadItems.length >= 2) {
    groups.push({
      id: "root-dead-controls",
      title: `Unresponsive or blocked interactive controls`,
      category: "dead_control",
      severity: "medium",
      sharedSelector: deadItems.find((i) => i.selector)?.selector || "button",
      affectedCount: deadItems.length,
      affectedLabels: deadItems.slice(0, 6).map((i) => i.label),
      affectedRoutes: Array.from(
        new Set(deadItems.map((i) => i.parentApp || "/"))
      ).slice(0, 5),
      fixSummary: `Wire disabled states or valid click handlers/links across ${deadItems.length} shared controls.`,
    });
  }

  for (const ax of params.axeSummary ?? []) {
    if (ax.nodes >= 2) {
      groups.push({
        id: `root-axe-${ax.id}`,
        title: `Repeated WCAG rule: ${ax.id}`,
        category: "axe_rule",
        severity: ax.impact === "critical" || ax.impact === "serious" ? "high" : "medium",
        sharedSelector: ax.id,
        affectedCount: ax.nodes,
        affectedLabels: [ax.description],
        affectedRoutes: ["/"],
        fixSummary: `Resolving "${ax.id}" in the shared template fixes all ${ax.nodes} affected DOM nodes at once.`,
      });
    }
  }

  if ((params.linkHealth?.brokenLinks.length ?? 0) >= 2) {
    const broken = params.linkHealth!.brokenLinks;
    groups.push({
      id: "root-broken-links",
      title: `Broken outbound/navigation URLs`,
      category: "broken_link",
      severity: "medium",
      sharedSelector: "a[href]",
      affectedCount: broken.length,
      affectedLabels: broken.slice(0, 5).map((b) => b.anchorText || b.url),
      affectedRoutes: Array.from(
        new Set(broken.map((b) => b.sourcePath || "/"))
      ).slice(0, 5),
      fixSummary: `Update footer/nav links returning 404/network errors across ${broken.length} targets.`,
    });
  }

  return groups;
}

export function buildLocalizationAudit(
  probe?: RawIntelligenceProbe
): LocalizationAuditResult {
  const htmlLang = (probe?.htmlLang || "").trim();
  const dirAttr = (probe?.dirAttr || "").trim().toLowerCase();
  const rtlChars = probe?.rtlCharsCount ?? 0;
  const detectedScriptDirection: "ltr" | "rtl" = rtlChars >= 20 ? "rtl" : "ltr";
  const directionMismatch =
    (detectedScriptDirection === "rtl" && dirAttr !== "rtl") ||
    (dirAttr === "rtl" && detectedScriptDirection === "ltr" && rtlChars === 0);
  const hreflangs = probe?.hreflangs ?? [];
  const mixed = probe?.mixedLanguageSignals ?? [];
  const overflowIssuesCount = probe?.overflowCount ?? 0;

  let verdict: LocalizationAuditResult["verdict"] = "pass";
  if (!htmlLang || directionMismatch) {
    verdict = "fail";
  } else if (mixed.length > 0 || overflowIssuesCount > 0) {
    verdict = "warn";
  }

  const notes: string[] = [];
  if (!htmlLang) notes.push("Missing <html lang='...'> attribute");
  if (directionMismatch) notes.push(`Script direction (${detectedScriptDirection.toUpperCase()}) mismatches HTML dir attribute`);
  if (mixed.length > 0) notes.push(`${mixed.length} mixed-language UI cue(s) detected`);
  if (hreflangs.length === 0) notes.push("No alternate hreflang locale tags declared");

  return {
    ...(htmlLang ? { htmlLang } : {}),
    ...(dirAttr ? { dirAttr } : {}),
    detectedScriptDirection,
    directionMismatch,
    hreflangCount: hreflangs.length,
    hreflangs: hreflangs.slice(0, 10),
    mixedLanguageSignals: mixed.slice(0, 5),
    overflowIssuesCount,
    verdict,
    summary:
      notes.length > 0
        ? notes.join(" · ")
        : `Declared lang="${htmlLang}" with clean directionality (${hreflangs.length} hreflang tag(s)).`,
  };
}

export function buildTechnicalSeoAudit(params: {
  probe?: RawIntelligenceProbe;
  linkHealth?: LinkHealthMetrics;
  hasRobotsTxt?: boolean;
}): TechnicalSeoAuditResult {
  const p = params.probe ?? {};
  const titleLen = p.titleLength ?? 0;
  const metaDescLen = p.metaDescriptionLength ?? 0;
  const metaDescriptionPresent = metaDescLen > 0;
  const noindexDetected = /noindex/i.test(p.metaRobots || "");
  const structuredDataCount = p.structuredDataCount ?? 0;
  const brokenInternalCount =
    params.linkHealth?.brokenLinks.filter((b) => (b.sourcePath || "").startsWith("/")).length ?? 0;

  const checks: TechnicalSeoAuditResult["checks"] = [
    {
      label: "Title Tag Length (15–65 chars)",
      status: titleLen >= 15 && titleLen <= 65 ? "pass" : titleLen > 0 ? "warn" : "fail",
      detail: titleLen > 0 ? `${titleLen} characters` : "Missing <title> tag",
    },
    {
      label: "Meta Description (50–160 chars)",
      status: metaDescLen >= 50 && metaDescLen <= 165 ? "pass" : metaDescriptionPresent ? "warn" : "fail",
      detail: metaDescriptionPresent ? `${metaDescLen} characters` : "Missing meta description",
    },
    {
      label: "Canonical URL & Indexability",
      status: noindexDetected ? "warn" : p.canonicalUrl ? "pass" : "warn",
      detail: noindexDetected
        ? `noindex active (${p.metaRobots})`
        : p.canonicalUrl
          ? `Canonical set: ${p.canonicalUrl.slice(0, 80)}`
          : "Missing rel='canonical' link tag",
    },
    {
      label: "Sitemap & Robots.txt Linkage",
      status: p.sitemapLinked || params.hasRobotsTxt ? "pass" : "warn",
      detail:
        p.sitemapLinked
          ? "Sitemap linked in robots.txt/head"
          : params.hasRobotsTxt
            ? "robots.txt found (link sitemap explicitly)"
            : "No sitemap.xml or robots.txt reference detected",
    },
    {
      label: "Schema.org JSON-LD Structured Data",
      status: structuredDataCount > 0 ? "pass" : "warn",
      detail:
        structuredDataCount > 0
          ? `${structuredDataCount} JSON-LD schema block(s) detected`
          : "Add JSON-LD schema markup for search & AI snippets",
    },
  ];

  const passPts = checks.filter((c) => c.status === "pass").length * 20;
  const warnPts = checks.filter((c) => c.status === "warn").length * 10;
  const score = Math.max(0, Math.min(100, passPts + warnPts - brokenInternalCount * 8));
  const grade: TechnicalSeoAuditResult["grade"] =
    score >= 85 ? "A" : score >= 70 ? "B" : score >= 50 ? "C" : "D";

  return {
    titleLength: titleLen,
    metaDescriptionPresent,
    metaDescriptionLength: metaDescLen,
    ...(p.canonicalUrl ? { canonicalUrl: p.canonicalUrl } : {}),
    ...(p.metaRobots ? { metaRobots: p.metaRobots } : {}),
    noindexDetected,
    sitemapLinked: Boolean(p.sitemapLinked),
    structuredDataCount,
    brokenInternalCount,
    score,
    grade,
    checks,
  };
}

export function buildCookiePrivacyAudit(
  probe?: RawIntelligenceProbe
): CookiePrivacyAuditResult {
  const banner = Boolean(probe?.consentBannerDetected);
  const acceptFound = Boolean(probe?.acceptButtonFound);
  const rejectFound = Boolean(probe?.rejectOrManageFound);
  const hosts = probe?.thirdPartyHosts ?? [];
  const trackingLike = hosts.filter((h) =>
    /analytics|gtag|googletagmanager|segment|mixpanel|posthog|hotjar|clarity|doubleclick|facebook|pixel|plausible/i.test(
      h
    )
  );

  const needsReview =
    (trackingLike.length > 0 && !banner) || (banner && !rejectFound);

  return {
    consentBannerDetected: banner,
    ...(probe?.bannerSample ? { bannerSample: probe.bannerSample } : {}),
    acceptButtonFound: acceptFound,
    rejectOrManageFound: rejectFound,
    preConsentThirdPartyCount: trackingLike.length,
    thirdPartyHostsSample: trackingLike.slice(0, 6),
    verdict: needsReview ? "review_needed" : "good",
    summary: banner
      ? rejectFound
        ? "Cookie consent UI offers both accept and reject/preference controls."
        : "Consent banner detected, but no explicit 'Reject optional' or 'Manage preferences' button was identified."
      : trackingLike.length > 0
        ? `Detected ${trackingLike.length} third-party analytics host(s) firing immediately on first load without a visible consent prompt.`
        : "No third-party tracking beacons or blocking cookie banners detected on initial load.",
    disclaimer:
      "Automated UI & network observation only — not legal advice or GDPR/CCPA compliance certification.",
  };
}
