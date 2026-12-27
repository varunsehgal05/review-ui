import { NextResponse } from "next/server";
import { runReviewPipeline } from "@/lib/pipeline";
import { runWeeklyLeaderboardRankDigest } from "@/lib/rank-digest";
import { timingSafeCompare } from "@/lib/security";
import {
  generateId,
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

  const executed: Array<{ id: string; url: string; reportSlug?: string }> = [];

  // Process up to 3 due monitors per cron run to stay comfortably within serverless timeout
  for (const m of due.slice(0, 3)) {
    const now = new Date().toISOString();
    const record: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: m.ownerEmail,
      url: m.url,
      siteCategory: m.siteCategory,
      targetRole: m.targetRole,
      focusQuestion: `Automated ${m.frequency} regression check`,
      status: "New",
      progressStage: "Scheduled monitor running",
      version: m.lastReportSlug ? 2 : 1,
      previousReportSlug: m.lastReportSlug,
      createdAt: now,
      updatedAt: now,
    };
    await saveRequest(record);
    const report = await runReviewPipeline(record);
    if (report) {
      await saveMonitor({
        ...m,
        lastRunAt: new Date().toISOString(),
        lastReportSlug: report.slug,
        lastAxeCount: report.diagnostics.axeDesktopViolations,
      });
      executed.push({ id: m.id, url: m.url, reportSlug: report.slug });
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
    digestSummary,
  });
}
