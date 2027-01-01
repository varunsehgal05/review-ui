import {
  getPublicAppUrl,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import { buildChangeInboxEntriesFromRun } from "@/lib/guardian";
import { ensureUserProfile, generateId, saveChangeInboxItem } from "@/lib/storage";
import { dispatchUserWebhooksForEvent } from "@/lib/user-webhooks";
import type { ReportData, ScheduledMonitor } from "@/types/review";

export interface MonitorRegressionResult {
  regressed: boolean;
  reasons: string[];
  summary: string;
  desktopDelta: number;
  mobileDelta: number;
  lcpDeltaMs: number;
  axeDelta: number;
}

/**
 * Compare a scheduled monitor's previous and latest reports to detect
 * meaningful UX, performance, accessibility, or security regressions.
 */
export function evaluateMonitorRegression(
  previousReport: ReportData | null | undefined,
  currentReport: ReportData
): MonitorRegressionResult {
  if (!previousReport) {
    return {
      regressed: false,
      reasons: [],
      summary: "",
      desktopDelta: 0,
      mobileDelta: 0,
      lcpDeltaMs: 0,
      axeDelta: 0,
    };
  }

  const prevDesktop = previousReport.diagnostics.scores?.desktopScore ?? 0;
  const currDesktop = currentReport.diagnostics.scores?.desktopScore ?? 0;
  const desktopDelta = currDesktop - prevDesktop;

  const prevMobile = previousReport.diagnostics.scores?.mobileScore ?? 0;
  const currMobile = currentReport.diagnostics.scores?.mobileScore ?? 0;
  const mobileDelta = currMobile - prevMobile;

  const prevLcp = previousReport.diagnostics.webVitals?.lcpMs ?? 0;
  const currLcp = currentReport.diagnostics.webVitals?.lcpMs ?? 0;
  const lcpDeltaMs = prevLcp > 0 && currLcp > 0 ? currLcp - prevLcp : 0;

  const prevAxe =
    previousReport.diagnostics.axeDesktopViolations +
    previousReport.diagnostics.axeMobileViolations;
  const currAxe =
    currentReport.diagnostics.axeDesktopViolations +
    currentReport.diagnostics.axeMobileViolations;
  const axeDelta = currAxe - prevAxe;

  const prevSec = previousReport.diagnostics.securityAudit?.score;
  const currSec = currentReport.diagnostics.securityAudit?.score;

  const reasons: string[] = [];
  if (desktopDelta <= -1) {
    reasons.push(`Desktop UX score dropped (${prevDesktop}/10 -> ${currDesktop}/10)`);
  }
  if (mobileDelta <= -1) {
    reasons.push(`Mobile UX score dropped (${prevMobile}/10 -> ${currMobile}/10)`);
  }
  if (lcpDeltaMs >= 800) {
    reasons.push(
      `LCP slowed down by +${(lcpDeltaMs / 1000).toFixed(2)}s (${prevLcp}ms -> ${currLcp}ms)`
    );
  }
  if (axeDelta >= 2) {
    reasons.push(`Accessibility violations increased by +${axeDelta} (${prevAxe} -> ${currAxe})`);
  }
  if (typeof prevSec === "number" && typeof currSec === "number" && currSec - prevSec <= -15) {
    reasons.push(`Security hygiene score fell (${prevSec}/100 -> ${currSec}/100)`);
  }

  return {
    regressed: reasons.length > 0,
    reasons,
    summary: reasons.join(" · "),
    desktopDelta,
    mobileDelta,
    lcpDeltaMs,
    axeDelta,
  };
}

/**
 * Send email + `audit.regression` webhook alerts when a scheduled monitor detects
 * a regression compared to its prior report.
 */
export async function notifyMonitorRegressionIfDetected(params: {
  monitor: ScheduledMonitor;
  previousReport: ReportData | null;
  currentReport: ReportData;
}): Promise<MonitorRegressionResult> {
  const result = evaluateMonitorRegression(
    params.previousReport,
    params.currentReport
  );
  if (!result.regressed) return result;

  const appUrl = getPublicAppUrl();
  const reportUrl = `${appUrl}/r/${encodeURIComponent(params.currentReport.slug)}`;
  const compareUrl = params.previousReport
    ? `${appUrl}/compare?a=${encodeURIComponent(params.previousReport.slug)}&b=${encodeURIComponent(params.currentReport.slug)}`
    : reportUrl;

  const inboxItems = buildChangeInboxEntriesFromRun({
    idFactory: () => `chg_${generateId(5)}`,
    ownerEmail: params.monitor.ownerEmail,
    previousReport: params.previousReport,
    currentReport: params.currentReport,
    regressionReasons: result.reasons,
  });
  for (const item of inboxItems) {
    await saveChangeInboxItem(item).catch(() => {});
  }

  await dispatchUserWebhooksForEvent(params.monitor.ownerEmail, "audit.regression", {
    monitorId: params.monitor.id,
    url: params.monitor.url,
    previousSlug: params.previousReport?.slug,
    currentSlug: params.currentReport.slug,
    reportUrl,
    compareUrl,
    grade: params.currentReport.diagnostics.scores?.grade ?? "C",
    desktopScore: params.currentReport.diagnostics.scores?.desktopScore ?? 0,
    mobileScore: params.currentReport.diagnostics.scores?.mobileScore ?? 0,
    reasons: result.reasons,
    summary: result.summary,
  }).catch(() => {});

  const profile = await ensureUserProfile(params.monitor.ownerEmail).catch(() => null);
  const settings = profile?.settings;
  if (!settings || settings.emailOnAuditDone !== false) {
    const html = renderSiteScopeEmailHtml({
      eyebrow: `Scheduled ${params.monitor.frequency} monitor alert`,
      title: `Regression detected on ${params.currentReport.siteHost}`,
      paragraphs: [
        `SiteScope's automated ${params.monitor.frequency} monitor found ${result.reasons.length} regression(s) compared with the previous baseline.`,
      ],
      highlightBox: result.reasons.map((reason, idx) => ({
        label: `Regression #${idx + 1}`,
        value: reason,
      })),
      ctaLabel: "Inspect Side-by-Side Diff",
      ctaUrl: compareUrl,
      footerNote: `Full report: ${reportUrl}`,
    });

    const gradeLabel = params.currentReport.diagnostics.scores?.grade ?? "C";
    await sendNotificationEmail({
      to: params.monitor.ownerEmail,
      subject: `[SiteScope Alert] Regression on ${params.currentReport.siteHost} (${gradeLabel})`,
      text: `Regression detected on ${params.monitor.url}:\n- ${result.reasons.join("\n- ")}\n\nCompare: ${compareUrl}\nReport: ${reportUrl}`,
      html,
    }).catch(() => {});
  }

  return result;
}
