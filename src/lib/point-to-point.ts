import type {
  AtoZElementCheck,
  AtoZAuditSummary,
  AuditIssue,
  DesignNote,
  FunnelPathAudit,
  IssueVerificationSummary,
  ReportData,
  VerifiedIssueDelta,
} from "@/types/review";

export type PinCategory = "all" | "buttons" | "layout" | "accessibility" | "performance";

export function classifyPinCategory(text: string): Exclude<PinCategory, "all"> {
  const low = (text || "").toLowerCase();
  if (/\b(axe|wcag|contrast|aria|focus|keyboard|alt|label|screen reader)\b/.test(low)) {
    return "accessibility";
  }
  if (/\b(cta|button|click|tab|hover|hitbox|tap target|dock|nav|link|no-op|menu)\b/.test(low)) {
    return "buttons";
  }
  if (/\b(lcp|cls|speed|load|slow|weight|render|raw html|og|llms|schema|seo)\b/.test(low)) {
    return "performance";
  }
  return "layout";
}

export function buildButtonSuggestedFix(params: {
  label: string;
  selector?: string;
  outcome: AtoZElementCheck["outcome"];
  hitboxPx?: { width: number; height: number };
  hoverFeedback?: boolean;
  focusVisible?: boolean;
  missingA11yLabel?: boolean;
}): string | undefined {
  const {
    label,
    selector = "button",
    outcome,
    hitboxPx,
    hoverFeedback,
    focusVisible,
    missingA11yLabel,
  } = params;
  const snippets: string[] = [];
  if (outcome === "no_op") {
    snippets.push(`/* Wire click handler or real route on "${label}" */\n${selector} { cursor: pointer; }`);
  }
  if (hitboxPx && (hitboxPx.width < 44 || hitboxPx.height < 44)) {
    snippets.push(
      `/* Expand touch hitbox from ${hitboxPx.width}×${hitboxPx.height}px to >= 44×44px */\n${selector} { min-width: 44px; min-height: 44px; }`
    );
  }
  if (hoverFeedback === false) {
    snippets.push(
      `/* Add clear hover state */\n${selector}:hover { transform: translateY(-1px); opacity: 0.92; transition: all 150ms ease; }`
    );
  }
  if (focusVisible === false) {
    snippets.push(
      `/* Add keyboard focus ring */\n${selector}:focus-visible { outline: 2px solid #394982; outline-offset: 2px; }`
    );
  }
  if (missingA11yLabel) {
    snippets.push(`<button aria-label="${label || "Action button"}">...</button>`);
  }
  return snippets.length > 0 ? snippets.join("\n\n") : undefined;
}

export function buildFunnelAuditSummary(params: {
  category: string;
  items: AtoZElementCheck[];
  subPagesCount: number;
  hasResumeOrCta: boolean;
  hasContactOrEmail: boolean;
}): FunnelPathAudit {
  const { category, items, subPagesCount, hasResumeOrCta, hasContactOrEmail } = params;
  const meaningfulOpened = items
    .filter(
      (i) =>
        i.responsive &&
        (i.kind === "app" || i.kind === "tab" || i.kind === "button") &&
        !/\b(dismiss|cookie|banner|accept all)\b/i.test(i.label)
    )
    .slice(0, 2);
  const routes = items.filter((i) => i.responsive && (i.kind === "route" || i.kind === "external")).slice(0, 2);
  const noOps = items.filter((i) => i.outcome === "no_op" || i.outcome === "error");

  const trail: string[] = ["1. Hero arrival"];
  if (meaningfulOpened[0]) trail.push(`2. Opened "${meaningfulOpened[0].label}"`);
  else if (routes[0]) trail.push(`2. Visited "${routes[0].label}"`);
  if (hasResumeOrCta) {
    trail.push(
      category === "portfolio"
        ? `${trail.length + 1}. Found Résumé / Work proof`
        : category === "other"
          ? `${trail.length + 1}. Found Primary Reference Link`
          : `${trail.length + 1}. Found Primary CTA / Pricing`
    );
  }
  if (hasContactOrEmail) trail.push(`${trail.length + 1}. Reached Contact / Action`);

  const deadEnds = noOps.length;
  const maxClicksToGoal = hasResumeOrCta || trail.length >= 2 ? Math.min(4, Math.max(2, trail.length)) : 5;
  const verdict: FunnelPathAudit["verdict"] =
    deadEnds <= 1 && trail.length >= 2
      ? "smooth"
      : deadEnds <= 4 && trail.length >= 2
        ? "moderate_friction"
        : "high_friction";

  const summary =
    verdict === "smooth"
      ? `Smooth ${trail.length}-step journey (${subPagesCount} sub-routes verified, ${deadEnds} dead end(s)). First-time visitors can convert in ${maxClicksToGoal} clicks.`
      : `Visitors hit ${deadEnds} dead-end or unresponsive button(s) while navigating key proof & CTA screens.`;

  return {
    goal:
      category === "portfolio"
        ? "Hero → Work / Project → Résumé → Contact"
        : category === "other"
          ? "Hero → Core Information → Reference Link"
          : "Hero → Value / Demo → Pricing → Sign Up / CTA",
    stepsCount: trail.length,
    deadEnds,
    maxClicksToGoal,
    verdict,
    trail,
    summary,
  };
}

export interface InteractiveFixChecklistItem {
  id: string;
  label: string;
  category: Exclude<PinCategory, "all">;
  estimatedPointGain: number;
  selectorOrTarget?: string;
  whereLabel: string;
  whatToDo: string;
  codeSnippet?: string;
  jumpSection?: "review" | "atoz" | "agents";
  jumpNoteIndex?: number;
  jumpMobilePins?: boolean;
}

export function extractFixChecklistItems(report: ReportData): InteractiveFixChecklistItem[] {
  const out: InteractiveFixChecklistItem[] = [];
  const notes: DesignNote[] = report.review?.notes || [];

  notes.slice(0, 5).forEach((note, idx) => {
    const firstPin = note.pins?.[0];
    const pinCoords =
      firstPin && typeof firstPin.x === "number" && typeof firstPin.y === "number"
        ? `at x:${Math.round(firstPin.x)}%, y:${Math.round(firstPin.y)}%`
        : "";
    const figLoc = note.figureLabel ? `${note.figureLabel}` : `Note ${note.index}`;
    const whereLabel = firstPin?.label
      ? `${figLoc} · ${firstPin.label}${pinCoords ? ` (${pinCoords})` : ""}`
      : `${figLoc} · ${note.title}`;

    out.push({
      id: `note-${note.index}`,
      label: `${note.index}. ${note.title}`,
      category: classifyPinCategory(`${note.title} ${note.recommendation}`),
      estimatedPointGain: idx < 2 ? 22 : 14,
      selectorOrTarget: firstPin?.label || note.figureLabel,
      whereLabel,
      whatToDo: note.recommendation || note.body,
      codeSnippet: note.codeFix || note.rewriteAfter,
      jumpSection: "review",
      jumpNoteIndex: idx,
    });
  });

  const aToZ: AtoZAuditSummary | undefined = report.diagnostics?.aToZAudit;
  if (aToZ) {
    const deadBtns = aToZ.items.filter((i) => !i.responsive || i.outcome === "no_op").slice(0, 3);
    deadBtns.forEach((btn, i) => {
      const boxCoords =
        btn.boundsPct && typeof btn.boundsPct.x === "number"
          ? ` at x:${Math.round(btn.boundsPct.x)}%, y:${Math.round(btn.boundsPct.y)}%`
          : "";
      out.push({
        id: `atoz-dead-${i}`,
        label: `Fix dead/unresponsive "${btn.label}" (${btn.kind})`,
        category: "buttons",
        estimatedPointGain: 15,
        selectorOrTarget: btn.selector || btn.label,
        whereLabel: `${btn.parentApp ? `Inside "${btn.parentApp}" → ` : "Main page → "}${btn.selector ? `${btn.selector}` : btn.kind}${boxCoords}`,
        whatToDo:
          btn.aiInsight ||
          btn.detail ||
          `Attach a working click handler, valid route, or accessible feedback state to "${btn.label}".`,
        codeSnippet: btn.suggestedFix,
        jumpSection: "atoz",
      });
    });

    const smallTapItems = aToZ.items.filter(
      (i) => i.hitboxPx && (i.hitboxPx.width < 44 || i.hitboxPx.height < 44)
    );
    const smallTapCount = aToZ.smallTouchTargetsCount ?? smallTapItems.length;
    if (smallTapCount > 0) {
      const sampleNames = smallTapItems
        .slice(0, 4)
        .map(
          (t) =>
            `"${t.label}" (${t.hitboxPx?.width ?? "?"}×${t.hitboxPx?.height ?? "?"}px${t.selector ? ` · ${t.selector}` : ""})`
        )
        .join(", ");
      const firstSmall = smallTapItems[0];
      out.push({
        id: "atoz-touch-targets",
        label: `Enlarge ${smallTapCount} button/link touch target(s) to >= 44×44px`,
        category: "buttons",
        estimatedPointGain: Math.min(28, smallTapCount * 7),
        selectorOrTarget: sampleNames || "Header / dock / inline buttons (<44px)",
        whereLabel: sampleNames
          ? `Interactive controls: ${sampleNames}${smallTapItems.length > 4 ? ` (+${smallTapItems.length - 4} more)` : ""}`
          : "Compact nav/icon controls inspected during A–Z crawl",
        whatToDo:
          "Increase padding or min-width/min-height to at least 44×44px so touch & mouse users can tap reliably without misclicks.",
        codeSnippet:
          firstSmall?.suggestedFix ||
          `${firstSmall?.selector || "button, a" } {\n  min-width: 44px;\n  min-height: 44px;\n}`,
        jumpSection: "atoz",
      });
    }

    const brokenForms = (aToZ.formChecks || []).filter((f) => f.verdict !== "good");
    if (brokenForms.length > 0) {
      out.push({
        id: "atoz-forms",
        label: `Add accessible labels & validation on "${brokenForms[0].label}" form`,
        category: "accessibility",
        estimatedPointGain: 18,
        selectorOrTarget: `Form "${brokenForms[0].label}" (${brokenForms[0].fieldCount} fields)`,
        whereLabel: `On-page <form> "${brokenForms[0].label}" (${brokenForms[0].fieldCount} input field(s))`,
        whatToDo:
          brokenForms[0].validationMessage ||
          "Add explicit <label for=...> or aria-label attributes and required validation feedback.",
        jumpSection: "atoz",
      });
    }

    const badMobilePins = (aToZ.mobilePins || []).filter((p) => p.severity !== "ok").slice(0, 2);
    badMobilePins.forEach((mp, idx) => {
      out.push({
        id: `mob-pin-${idx}`,
        label: `Mobile Pin #${mp.number}: ${mp.label}`,
        category: "layout",
        estimatedPointGain: 14,
        selectorOrTarget: mp.selector || `Mobile x:${Math.round(mp.x)}% y:${Math.round(mp.y)}%`,
        whereLabel: `Mobile 390×844 viewport · Pin #${mp.number} (${mp.selector || "control"} at x:${Math.round(mp.x)}%, y:${Math.round(mp.y)}%)`,
        whatToDo: `${mp.issue} — ${mp.fix}`,
        jumpSection: "review",
        jumpMobilePins: true,
      });
    });
  }

  return out;
}

function slugIssuePart(raw: string): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Extracts deterministic normalized AuditIssue records from a completed ReportData
 * so subsequent versions (v1 -> v2) can verify individual fixes cleanly.
 */
export function extractNormalizedIssues(report: ReportData): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const seenKeys = new Set<string>();
  const pushUnique = (issue: AuditIssue) => {
    if (!issue.issueKey || seenKeys.has(issue.issueKey)) return;
    seenKeys.add(issue.issueKey);
    issues.push(issue);
  };

  // 1. Desktop & Mobile Accessibility violations (axe / DOM checks)
  const axeAll = [
    ...(report.diagnostics.axeSummary ?? []).map((v) => ({ v, viewport: "desktop" as const })),
    ...(report.diagnostics.mobileAxeSummary ?? []).map((v) => ({ v, viewport: "mobile" as const })),
  ];
  for (const { v, viewport } of axeAll) {
    const key = `axe:${slugIssuePart(v.id)}`;
    pushUnique({
      issueKey: key,
      category: "accessibility",
      title: `Accessibility: ${v.id} (${v.nodes} node${v.nodes === 1 ? "" : "s"})`,
      description: v.description || `Accessibility rule "${v.id}" triggered on ${v.nodes} element(s).`,
      severity: v.impact === "critical" || v.impact === "serious" ? "high" : "medium",
      pageUrl: report.targetUrl,
      viewport,
      evidence: {
        metricValue: `${v.nodes} node${v.nodes === 1 ? "" : "s"} (${v.impact})`,
      },
    });
  }

  // 2. Rubric tasks rated Missing (0) or Friction (1)
  for (const row of report.review.tasks ?? []) {
    const dFail = row.desktopGrade === 0 || row.desktopGrade === 1;
    const mFail = row.mobileGrade === 0 || row.mobileGrade === 1;
    if (!dFail && !mFail) continue;
    const isCritical = row.desktopGrade === 0 || row.mobileGrade === 0;
    const viewport = dFail && mFail ? "both" : dFail ? "desktop" : "mobile";
    pushUnique({
      issueKey: `rubric:${slugIssuePart(row.task)}`,
      category: viewport === "mobile" ? "mobile" : "ux",
      title: row.task,
      description: (mFail ? row.mobileNote : row.desktopNote) || row.desktopNote || row.task,
      severity: isCritical ? "high" : "medium",
      pageUrl: report.targetUrl,
      viewport,
      evidence: {
        metricValue: isCritical ? "Grade: Missing (0/2)" : "Grade: Friction (1/2)",
      },
    });
  }

  // 3. Interactive A–Z button/app failures
  const atozItems = report.diagnostics.aToZAudit?.items ?? [];
  for (const item of atozItems) {
    if (item.outcome === "error" || item.outcome === "no_op") {
      pushUnique({
        issueKey: `atoz:${slugIssuePart(item.label || item.selector || "control")}`,
        category: "interactive",
        title: `Interactive control "${item.label}" (${item.outcome === "no_op" ? "no visible response" : "failed click"})`,
        description: item.detail,
        severity: item.outcome === "error" ? "high" : "medium",
        pageUrl: report.targetUrl,
        viewport: "desktop",
        evidence: {
          selector: item.selector,
          screenshot: item.image || item.beforeImage,
          metricValue: item.outcome,
        },
        fixSnippet: item.suggestedFix,
      });
    }
  }
  const smallHitboxes = atozItems.filter(
    (i) => i.hitboxPx && (i.hitboxPx.width < 44 || i.hitboxPx.height < 44)
  ).length;
  if (smallHitboxes >= 2) {
    pushUnique({
      issueKey: "atoz:small-hitboxes",
      category: "accessibility",
      title: `${smallHitboxes} interactive controls smaller than 44×44px`,
      description: `Expand tap/click targets to at least 44×44px for touch and motor accessibility.`,
      severity: "medium",
      pageUrl: report.targetUrl,
      viewport: "both",
      evidence: { metricValue: `${smallHitboxes} small controls` },
    });
  }

  // 4. Broken links & missing alt
  const linkHealth = report.diagnostics.linkHealth;
  if (linkHealth) {
    for (const b of linkHealth.brokenLinks ?? []) {
      pushUnique({
        issueKey: `link:${slugIssuePart(b.sourcePath || b.url)}`,
        category: "links",
        title: `Broken link: ${b.anchorText || b.url} (HTTP ${b.status})`,
        description: `${b.url} returned HTTP ${b.status}${b.sourcePath ? ` on ${b.sourcePath}` : ""}.`,
        severity: "high",
        pageUrl: b.sourcePath || report.targetUrl,
        viewport: "both",
        evidence: { metricValue: `HTTP ${b.status}` },
      });
    }
    if ((linkHealth.missingAltImages ?? 0) > 0) {
      pushUnique({
        issueKey: "media:missing-alt",
        category: "accessibility",
        title: `${linkHealth.missingAltImages} image(s) missing alt attributes`,
        description: `Descriptive alt attributes help screen readers and search/AI indexing.`,
        severity: "medium",
        pageUrl: report.targetUrl,
        viewport: "both",
        evidence: { metricValue: `${linkHealth.missingAltImages} of ${linkHealth.totalImages}` },
      });
    }
  }

  // 5. Runtime errors & broken images
  const rt = report.diagnostics.runtimeHealth;
  if (rt) {
    if ((rt.brokenImages?.length ?? 0) > 0) {
      pushUnique({
        issueKey: "media:broken-images",
        category: "links",
        title: `${rt.brokenImages.length} broken image asset(s)`,
        description: `Images failed to finish decoding or returned empty naturalWidth.`,
        severity: "high",
        pageUrl: report.targetUrl,
        viewport: "desktop",
        evidence: { metricValue: `${rt.brokenImages.length} broken` },
      });
    }
    const errCount = (rt.consoleErrors?.length ?? 0) + (rt.pageErrors?.length ?? 0);
    if (errCount > 0) {
      pushUnique({
        issueKey: "runtime:js-errors",
        category: "ux",
        title: `${errCount} runtime console/page error(s)`,
        description: rt.pageErrors[0] || rt.consoleErrors[0] || "Uncaught runtime console error during load.",
        severity: "medium",
        pageUrl: report.targetUrl,
        viewport: "desktop",
        evidence: { metricValue: `${errCount} error(s)` },
      });
    }
  }

  // 6. Performance (LCP / CLS)
  const vitals = report.diagnostics.webVitals;
  if (vitals) {
    if (vitals.lcpMs > 2500) {
      pushUnique({
        issueKey: "perf:slow-lcp",
        category: "performance",
        title: `Slow Largest Contentful Paint (${(vitals.lcpMs / 1000).toFixed(1)}s)`,
        description: `LCP exceeds the 2.5s Good threshold; hero assets or render-blocking scripts delayed main paint.`,
        severity: vitals.lcpMs > 4000 ? "high" : "medium",
        pageUrl: report.targetUrl,
        viewport: "desktop",
        evidence: { metricValue: `${(vitals.lcpMs / 1000).toFixed(2)}s` },
      });
    }
    if (vitals.cls > 0.1) {
      pushUnique({
        issueKey: "perf:layout-shift",
        category: "performance",
        title: `Cumulative Layout Shift above 0.1 (${vitals.cls})`,
        description: `Visible elements shifted position while fonts or images loaded.`,
        severity: vitals.cls > 0.25 ? "high" : "medium",
        pageUrl: report.targetUrl,
        viewport: "desktop",
        evidence: { metricValue: `CLS ${vitals.cls}` },
      });
    }
  }

  // 7. Mobile overflow & tap targets
  const mob = report.diagnostics.mobileMetrics;
  if (mob?.horizontalOverflow) {
    pushUnique({
      issueKey: "mobile:horizontal-overflow",
      category: "mobile",
      title: `Horizontal overflow on 390px mobile viewport`,
      description: `Page content extends past 390px viewport width, creating unwanted sideways scrolling.`,
      severity: "high",
      pageUrl: report.targetUrl,
      viewport: "mobile",
      evidence: { metricValue: "scrollWidth > 390px" },
    });
  }
  if ((mob?.smallTapTargetCount ?? 0) > 2) {
    pushUnique({
      issueKey: "mobile:small-tap-targets",
      category: "mobile",
      title: `${mob?.smallTapTargetCount} small mobile tap targets`,
      description: `Buttons or links below 44×44px are easy to mis-tap on phones.`,
      severity: "medium",
      pageUrl: report.targetUrl,
      viewport: "mobile",
      evidence: { metricValue: `${mob?.smallTapTargetCount} targets < 44px` },
    });
  }

  // 8. Loading screen blocker
  const loader = report.diagnostics.loadingScreenReview;
  if (loader?.detected && (loader.stuckBlocked || loader.verdict === "bad")) {
    pushUnique({
      issueKey: "loading:blocking-loader",
      category: "loading",
      title: `Blocking or slow loading splash screen (${(loader.durationMs / 1000).toFixed(1)}s)`,
      description: loader.summary,
      severity: loader.stuckBlocked ? "high" : "medium",
      pageUrl: report.targetUrl,
      viewport: "desktop",
      evidence: { metricValue: `${(loader.durationMs / 1000).toFixed(1)}s` },
    });
  }

  // 9. AI Readability / Raw HTML & llms.txt
  const rawScore = report.agents?.modes?.raw?.score ?? 9;
  if (rawScore <= 4) {
    pushUnique({
      issueKey: "ai:low-raw-html-score",
      category: "ai-readability",
      title: `Low raw-HTML AI readability (${rawScore}/9)`,
      description: `Without executing JavaScript, AI crawlers see incomplete core copy or links.`,
      severity: "medium",
      pageUrl: report.targetUrl,
      viewport: "both",
      evidence: { metricValue: `${rawScore}/9` },
    });
  }

  return issues;
}

/**
 * Compares normalized issues between previousReport (v1) and currentReport (v2)
 * using coverage checks so untested checks report "inconclusive" instead of false "fixed".
 */
export function verifyIssuesAcrossVersions(
  previousReport: ReportData,
  currentReport: ReportData
): IssueVerificationSummary {
  const prevIssues = extractNormalizedIssues(previousReport);
  const currIssues = extractNormalizedIssues(currentReport);

  const prevMap = new Map(prevIssues.map((i) => [i.issueKey, i]));
  const currMap = new Map(currIssues.map((i) => [i.issueKey, i]));

  const prevAtoZCount = previousReport.diagnostics.aToZAudit?.testedCount ?? 0;
  const currAtoZCount = currentReport.diagnostics.aToZAudit?.testedCount ?? 0;
  const sameCategory = previousReport.siteCategory === currentReport.siteCategory;
  const sameHost = previousReport.siteHost === currentReport.siteHost;
  const aToZCoverageDropped = prevAtoZCount >= 4 && currAtoZCount < Math.ceil(prevAtoZCount * 0.5);
  const aToZNewlyAdded = prevAtoZCount === 0 && currAtoZCount >= 3;

  const comparableConditions = sameCategory && sameHost && !aToZCoverageDropped;
  const conditionReasons: string[] = [];
  if (!sameHost) conditionReasons.push(`host changed (${previousReport.siteHost} → ${currentReport.siteHost})`);
  if (!sameCategory) conditionReasons.push(`category changed (${previousReport.siteCategory} → ${currentReport.siteCategory})`);
  if (aToZCoverageDropped) conditionReasons.push(`A–Z interaction coverage dropped (${prevAtoZCount} → ${currAtoZCount})`);
  if (aToZNewlyAdded) conditionReasons.push(`Full A–Z testing expanded (0 → ${currAtoZCount} controls)`);

  const conditionNote =
    conditionReasons.length > 0
      ? `Audit condition note: ${conditionReasons.join("; ")}. Affected controls are marked Inconclusive.`
      : `Audited on the same host (${currentReport.siteHost}) and ${currentReport.siteCategory} rubric with matching coverage.`;

  const deltas: VerifiedIssueDelta[] = [];

  for (const prev of prevIssues) {
    const curr = currMap.get(prev.issueKey);
    if (!curr) {
      if (prev.category === "interactive" && aToZCoverageDropped) {
        deltas.push({
          issueKey: prev.issueKey,
          category: prev.category,
          title: prev.title,
          severity: prev.severity,
          status: "inconclusive",
          previousDetail: prev.evidence?.metricValue || prev.description,
          explanation: `Inconclusive — A–Z tested ${currAtoZCount} controls in v${currentReport.version} vs ${prevAtoZCount} in v${previousReport.version}. Re-run Full A–Z to confirm.`,
          fixSnippet: prev.fixSnippet,
        });
      } else {
        deltas.push({
          issueKey: prev.issueKey,
          category: prev.category,
          title: prev.title,
          severity: prev.severity,
          status: "fixed",
          previousDetail: prev.evidence?.metricValue || prev.description,
          currentDetail: "Passing",
          explanation: `Previously flagged in v${previousReport.version} (${prev.evidence?.metricValue || "failing"}); clean in v${currentReport.version}.`,
        });
      }
    } else {
      deltas.push({
        issueKey: curr.issueKey,
        category: curr.category,
        title: curr.title,
        severity: curr.severity,
        status: "unresolved",
        previousDetail: prev.evidence?.metricValue || prev.description,
        currentDetail: curr.evidence?.metricValue || curr.description,
        explanation: `Still present in v${currentReport.version}${curr.evidence?.metricValue ? ` (${curr.evidence.metricValue})` : ""}.`,
        fixSnippet: curr.fixSnippet || prev.fixSnippet,
      });
    }
  }

  for (const curr of currIssues) {
    if (prevMap.has(curr.issueKey)) continue;
    if (curr.category === "interactive" && aToZNewlyAdded) {
      deltas.push({
        issueKey: curr.issueKey,
        category: curr.category,
        title: curr.title,
        severity: curr.severity,
        status: "inconclusive",
        currentDetail: curr.evidence?.metricValue || curr.description,
        explanation: `Newly covered by Full A–Z exploration in v${currentReport.version} (not tested in v${previousReport.version}).`,
        fixSnippet: curr.fixSnippet,
      });
    } else {
      deltas.push({
        issueKey: curr.issueKey,
        category: curr.category,
        title: curr.title,
        severity: curr.severity,
        status: "regression",
        previousDetail: "Passing",
        currentDetail: curr.evidence?.metricValue || curr.description,
        explanation: `Previously passing in v${previousReport.version}; new failure detected in v${currentReport.version}.`,
        fixSnippet: curr.fixSnippet,
      });
    }
  }

  const orderRank: Record<VerifiedIssueDelta["status"], number> = {
    regression: 0,
    unresolved: 1,
    fixed: 2,
    inconclusive: 3,
  };
  deltas.sort((a, b) => orderRank[a.status] - orderRank[b.status]);

  return {
    previousVersion: previousReport.version,
    currentVersion: currentReport.version,
    comparableConditions,
    conditionNote,
    fixedCount: deltas.filter((d) => d.status === "fixed").length,
    unresolvedCount: deltas.filter((d) => d.status === "unresolved").length,
    regressionCount: deltas.filter((d) => d.status === "regression").length,
    inconclusiveCount: deltas.filter((d) => d.status === "inconclusive").length,
    items: deltas,
  };
}
