import { detectWebsiteChangeDelta } from "@/lib/intelligence";
import { verifyIssuesAcrossVersions } from "@/lib/point-to-point";
import type { ChangeInboxItem, ReleaseGuardianRun, ReportData } from "@/types/review";

export function evaluateReleaseGuardianRun(params: {
  id: string;
  ownerEmail: string;
  repo: string;
  branch: string;
  prNumber?: number;
  commitSha?: string;
  previewUrl: string;
  requestId?: string;
  previousReport: ReportData | null;
  currentReport: ReportData;
  appOrigin: string;
  createdAt?: string;
}): ReleaseGuardianRun {
  const { previousReport, currentReport } = params;
  const mobileScore = currentReport.diagnostics.scores?.mobileScore ?? 0;
  const prevMobile = previousReport?.diagnostics.scores?.mobileScore ?? mobileScore;
  const mobileRegressed =
    mobileScore < 6 || (previousReport ? prevMobile - mobileScore >= 2 : false);

  const brokenNavCount =
    (currentReport.diagnostics.aToZAudit?.errorCount ?? 0) +
    (currentReport.diagnostics.linkHealth?.brokenLinks.length ?? 0);
  const navRegressed =
    brokenNavCount >= 2 ||
    Boolean(
      currentReport.diagnostics.aToZAudit?.funnelAudit &&
        currentReport.diagnostics.aToZAudit.funnelAudit.deadEnds > 0
    );

  const axeTotal =
    currentReport.diagnostics.axeDesktopViolations +
    currentReport.diagnostics.axeMobileViolations;
  const prevAxe = previousReport
    ? previousReport.diagnostics.axeDesktopViolations +
      previousReport.diagnostics.axeMobileViolations
    : axeTotal;
  const a11yWarn = axeTotal >= 5 || (previousReport ? axeTotal - prevAxe >= 2 : false);

  const changeDelta = detectWebsiteChangeDelta(
    previousReport?.diagnostics.changeSnapshot,
    currentReport.diagnostics.changeSnapshot
  );
  const verification = previousReport
    ? verifyIssuesAcrossVersions(previousReport, currentReport)
    : null;
  const regressionsCount = verification?.regressionCount ?? 0;

  const reviewRequired =
    mobileRegressed || navRegressed || regressionsCount > 0 || a11yWarn;

  const mobileStatus: ReleaseGuardianRun["mobileStatus"] = mobileRegressed
    ? "regression"
    : "passed";
  const navStatus: ReleaseGuardianRun["navStatus"] = navRegressed
    ? "regression"
    : "passed";
  const a11yStatus: ReleaseGuardianRun["a11yStatus"] = a11yWarn
    ? "warning"
    : "passed";

  const status: ReleaseGuardianRun["status"] = reviewRequired
    ? "review_required"
    : "passed";

  const issuesSummary: string[] = [];
  if (mobileRegressed) issuesSummary.push(`Mobile UX dropped to ${mobileScore}/10`);
  if (navRegressed) {
    issuesSummary.push(`${brokenNavCount} broken nav/link check(s) detected`);
  }
  if (regressionsCount > 0) {
    issuesSummary.push(`${regressionsCount} regression(s) compared to baseline`);
  }
  if (a11yWarn) {
    issuesSummary.push(`${axeTotal} accessibility violations flagged`);
  }

  const summary =
    issuesSummary.length > 0
      ? issuesSummary.join(" · ")
      : `All Release Guardian gates passed (Grade ${currentReport.diagnostics.scores?.grade ?? "B"}, Mobile ${mobileScore}/10).`;

  const markdownComment = [
    `### SiteScope · Release Guardian`,
    `**${params.prNumber ? `Pull Request #${params.prNumber}` : `Branch \`${params.branch}\``}** · **${status === "passed" ? "Passed ✓" : "Review Required ⚠"}**`,
    ``,
    `| Check | Status |`,
    `| :--- | :--- |`,
    `| Mobile layout | ${mobileStatus === "passed" ? `Passed (${mobileScore}/10)` : `Regression (${mobileScore}/10)`} |`,
    `| Navigation & links | ${navStatus === "passed" ? "Passed" : "Regression"} |`,
    `| Accessibility | ${a11yStatus === "passed" ? "Passed" : `Warning (${axeTotal} issues)`} |`,
    `| Visual / DOM comparison | ${changeDelta.hasChanges ? "Changed" : "Stable"} |`,
    ``,
    issuesSummary.length > 0
      ? `**New / flagged findings:** ${issuesSummary.join("; ")}\n\n**Recommendation:** Review the annotated report before merging.`
      : `**Summary:** ${summary}`,
    ``,
    `- [Open SiteScope Interactive Report ↗](${params.appOrigin}/r/${currentReport.slug})`,
    `- [View Shareable Quality Card](${params.appOrigin}/card/${currentReport.slug})`,
  ].join("\n");

  const now = new Date().toISOString();
  return {
    id: params.id,
    ownerEmail: params.ownerEmail,
    repo: params.repo,
    branch: params.branch,
    ...(typeof params.prNumber === "number" ? { prNumber: params.prNumber } : {}),
    ...(params.commitSha ? { commitSha: params.commitSha } : {}),
    previewUrl: params.previewUrl,
    ...(params.requestId ? { requestId: params.requestId } : {}),
    ...(previousReport?.slug ? { baselineReportSlug: previousReport.slug } : {}),
    reportSlug: currentReport.slug,
    status,
    mobileStatus,
    navStatus,
    a11yStatus,
    visualChanged: changeDelta.hasChanges,
    summary,
    markdownComment,
    createdAt: params.createdAt ?? now,
    updatedAt: now,
  };
}

/**
 * Derive noise-filtered Website Change Inbox entries whenever a scheduled monitor
 * or journey discovers meaningful regressions, broken links, or DOM structural changes.
 */
export function buildChangeInboxEntriesFromRun(params: {
  idFactory: () => string;
  ownerEmail: string;
  previousReport: ReportData | null;
  currentReport: ReportData;
  regressionReasons?: string[];
  journeyFailedStep?: { index: number; label: string; name: string };
}): ChangeInboxItem[] {
  const { ownerEmail, previousReport, currentReport } = params;
  const entries: ChangeInboxItem[] = [];
  const now = new Date().toISOString();

  if (params.journeyFailedStep) {
    entries.push({
      id: params.idFactory(),
      ownerEmail,
      host: currentReport.siteHost,
      url: currentReport.targetUrl,
      reportSlug: currentReport.slug,
      ...(previousReport?.slug ? { previousReportSlug: previousReport.slug } : {}),
      severity: "high",
      category: "journey",
      title: `Journey failed at Step ${params.journeyFailedStep.index + 1}: ${params.journeyFailedStep.label}`,
      summary: `"${params.journeyFailedStep.name}" broke during automated verification.`,
      afterImage: currentReport.hero.heroImage,
      acknowledged: false,
      createdAt: now,
    });
  }

  if (params.regressionReasons && params.regressionReasons.length > 0) {
    entries.push({
      id: params.idFactory(),
      ownerEmail,
      host: currentReport.siteHost,
      url: currentReport.targetUrl,
      reportSlug: currentReport.slug,
      ...(previousReport?.slug ? { previousReportSlug: previousReport.slug } : {}),
      severity: "high",
      category: "regression",
      title: `UX / Performance regression detected on ${currentReport.siteHost}`,
      summary: params.regressionReasons.join(" · "),
      beforeImage: previousReport?.hero.heroImage,
      afterImage: currentReport.hero.heroImage,
      acknowledged: false,
      createdAt: now,
    });
  }

  const brokenCount = currentReport.diagnostics.linkHealth?.brokenLinks.length ?? 0;
  const prevBrokenCount =
    previousReport?.diagnostics.linkHealth?.brokenLinks.length ?? 0;
  if (brokenCount >= 2 && brokenCount > prevBrokenCount) {
    entries.push({
      id: params.idFactory(),
      ownerEmail,
      host: currentReport.siteHost,
      url: currentReport.targetUrl,
      reportSlug: currentReport.slug,
      ...(previousReport?.slug ? { previousReportSlug: previousReport.slug } : {}),
      severity: "medium",
      category: "links",
      title: `${brokenCount} broken link(s) detected on ${currentReport.siteHost}`,
      summary: `Broken navigation or outbound anchor count rose from ${prevBrokenCount} to ${brokenCount}.`,
      acknowledged: false,
      createdAt: now,
    });
  }

  const domDelta = detectWebsiteChangeDelta(
    previousReport?.diagnostics.changeSnapshot,
    currentReport.diagnostics.changeSnapshot
  );
  if (domDelta.hasChanges && previousReport) {
    entries.push({
      id: params.idFactory(),
      ownerEmail,
      host: currentReport.siteHost,
      url: currentReport.targetUrl,
      reportSlug: currentReport.slug,
      previousReportSlug: previousReport.slug,
      severity: "info",
      category: "dom",
      title: `Visual or DOM layout updated on ${currentReport.siteHost}`,
      summary: domDelta.summary,
      beforeImage: previousReport.hero.heroImage,
      afterImage: currentReport.hero.heroImage,
      acknowledged: false,
      createdAt: now,
    });
  }

  return entries;
}
