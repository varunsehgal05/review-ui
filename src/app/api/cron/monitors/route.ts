import { NextResponse } from "next/server";
import { notifyMonitorRegressionIfDetected } from "@/lib/monitor-alerts";
import { runReviewPipeline } from "@/lib/pipeline";
import { runWeeklyLeaderboardRankDigest } from "@/lib/rank-digest";
import { timingSafeCompare } from "@/lib/security";
import {
  generateId,
  getReportBySlug,
  listAllJourneyMonitors,
  listAllMonitors,
  saveMonitor,
  saveRequest,
} from "@/lib/storage";
import type { ReviewRequestRecord } from "@/types/review";

export const maxDuration = 300;

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get("authorization") || "";
  if (!cronSecret) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json({ error: "Cron secret not configured." }, { status: 503 });
    }
  } else if (!timingSafeCompare(authHeader, `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const monitors = await listAllMonitors();
  const nowMs = Date.now();
  const due = monitors.filter((m) => {
    if (!m.enabled) return false;
    if (!m.lastRunAt) return true;
    const elapsedMs = nowMs - new Date(m.lastRunAt).getTime();
    const intervalMs =
      m.frequency === "daily" ? 1000 * 60 * 60 * 22 : 1000 * 60 * 60 * 24 * 6.5;
    return elapsedMs >= intervalMs;
  });

  const executed: Array<{
    id: string;
    url: string;
    reportSlug?: string;
    regressionDetected?: boolean;
    regressionReasons?: string[];
  }> = [];

  // Process up to 3 due monitors per cron run to stay comfortably within serverless timeout
  for (const m of due.slice(0, 3)) {
    const previousReport = m.lastReportSlug
      ? await getReportBySlug(m.lastReportSlug).catch(() => null)
      : null;

    const now = new Date().toISOString();
    const record: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: m.ownerEmail,
      url: m.url,
      siteCategory: m.siteCategory,
      reviewLevel: m.reviewLevel,
      authenticatedVisit: m.authenticatedVisit,
      targetRole: m.targetRole,
      focusQuestion: `Automated ${m.frequency} regression check`,
      status: "New",
      progressStage: "Scheduled monitor running",
      version: previousReport ? 2 : 1,
      previousReportSlug: previousReport?.slug ?? m.lastReportSlug,
      createdAt: now,
      updatedAt: now,
    };
    await saveRequest(record);
    const report = await runReviewPipeline(record);
    if (report) {
      const regression = await notifyMonitorRegressionIfDetected({
        monitor: m,
        previousReport,
        currentReport: report,
      });
      await saveMonitor({
        ...m,
        lastRunAt: new Date().toISOString(),
        lastReportSlug: report.slug,
        lastAxeCount: report.diagnostics.axeDesktopViolations,
        ...(regression.regressed
          ? {
              lastRegressionAt: new Date().toISOString(),
              lastRegressionSummary: regression.summary,
            }
          : {}),
      });
      executed.push({
        id: m.id,
        url: m.url,
        reportSlug: report.slug,
        regressionDetected: regression.regressed,
        regressionReasons: regression.reasons,
      });
    }
  }

  // Also execute up to 2 due Journey Monitors safely within serverless timeout
  const allJourneys = await listAllJourneyMonitors();
  const dueJourneys = allJourneys.filter((j) => {
    if (!j.enabled) return false;
    if (!j.lastRunAt) return true;
    const elapsedMs = nowMs - new Date(j.lastRunAt).getTime();
    const intervalMs =
      j.frequency === "every_6h"
        ? 1000 * 60 * 60 * 5.5
        : j.frequency === "daily"
          ? 1000 * 60 * 60 * 22
          : 1000 * 60 * 60 * 24 * 6.5;
    return elapsedMs >= intervalMs;
  });

  const executedJourneys: Array<{
    id: string;
    name: string;
    reportSlug?: string;
    passed?: boolean;
  }> = [];

  for (const j of dueJourneys.slice(0, 2)) {
    const prevRep = j.lastReportSlug
      ? await getReportBySlug(j.lastReportSlug).catch(() => null)
      : null;
    const now = new Date().toISOString();
    const rec: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: j.ownerEmail,
      url: j.url,
      siteCategory: j.siteCategory,
      reviewLevel: "senior",
      auditDepth: "standard",
      auditMode: "interactive",
      customScenarios: [{ name: j.name, steps: j.steps }],
      journeyMonitorId: j.id,
      targetRole: "Customer Journey Monitor",
      focusQuestion: `Scheduled journey verification: ${j.name}`,
      status: "New",
      progressStage: `Scheduled journey: ${j.name}`,
      version: prevRep ? 2 : 1,
      previousReportSlug: prevRep?.slug,
      createdAt: now,
      updatedAt: now,
    };
    await saveRequest(rec);
    const rep = await runReviewPipeline(rec);
    if (rep) {
      const scRes = rep.diagnostics.customScenarioResults?.[0];
      executedJourneys.push({
        id: j.id,
        name: j.name,
        reportSlug: rep.slug,
        passed: scRes?.passed,
      });
    }
  }

  let digestSummary: { checkedCreators: number; sentCount: number } | null = null;
  try {
    const digest = await runWeeklyLeaderboardRankDigest();
    digestSummary = {
      checkedCreators: digest.checkedCreators,
      sentCount: digest.sentCount,
    };
  } catch (err) {
    console.warn("Weekly rank digest failed in cron:", err);
  }

  return NextResponse.json({
    ok: true,
    checked: monitors.length,
    due: due.length,
    executed,
    journeysChecked: allJourneys.length,
    journeysDue: dueJourneys.length,
    executedJourneys,
    digestSummary,
  });
}
