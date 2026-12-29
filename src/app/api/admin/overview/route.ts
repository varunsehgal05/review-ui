import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { getCloudStackStatus } from "@/lib/cloud-status";
import { runReviewPipeline } from "@/lib/pipeline";
import {
  generateId,
  getQueueMetricsSummary,
  listAllBans,
  listAllComments,
  listAllFeedback,
  listAllMonitors,
  listAllReports,
  listAllRequests,
  listAllTelemetry,
  listAllUsers,
  saveRequest,
} from "@/lib/storage";
import type { ReviewRequestRecord, SiteCategory } from "@/types/review";

export const maxDuration = 300;

const VALID_CATEGORIES: SiteCategory[] = ["portfolio", "saas", "landing", "webapp", "other"];

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const [requests, reports, users, monitors, feedback, comments, bans, telemetry, cloudStatus, queueMetrics] =
    await Promise.all([
      listAllRequests(250),
      listAllReports(250),
      listAllUsers(250),
      listAllMonitors(),
      listAllFeedback(200),
      listAllComments(200),
      listAllBans(300),
      listAllTelemetry(400),
      getCloudStackStatus(true),
      getQueueMetricsSummary(),
    ]);

  return NextResponse.json({
    adminEmail: email,
    requests,
    reports,
    users,
    monitors,
    feedback,
    comments,
    bans,
    telemetry,
    cloudStatus,
    queueMetrics,
  });
}

export async function POST(request: Request) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      url?: string;
      ownerEmail?: string;
      siteCategory?: SiteCategory;
      targetRole?: string;
      focusQuestion?: string;
    };

    const normalizedUrl = validateTargetUrl(body.url || "");
    const assignedOwner =
      body.ownerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.ownerEmail.trim())
        ? body.ownerEmail.trim().toLowerCase()
        : email.toLowerCase();
    const siteCategory: SiteCategory = VALID_CATEGORIES.includes(body.siteCategory as SiteCategory)
      ? (body.siteCategory as SiteCategory)
      : "portfolio";

    const now = new Date().toISOString();
    const record: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: assignedOwner,
      url: normalizedUrl,
      siteCategory,
      targetRole: (body.targetRole || "").trim().slice(0, 80) || "General visitor",
      focusQuestion: (body.focusQuestion || "").trim().slice(0, 500),
      status: "New",
      progressStage: "Queued from Admin Desk",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await saveRequest(record);

    after(async () => {
      await runReviewPipeline(record);
    });

    return NextResponse.json({ request: record }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
