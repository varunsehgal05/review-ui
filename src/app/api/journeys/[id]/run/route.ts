import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { dispatchAsyncWorkerAudit, runReviewPipeline } from "@/lib/pipeline";
import { checkUserReviewQuota } from "@/lib/quotas";
import { getAuditQueueLane, isDistributedQueueConfigured } from "@/lib/queue";
import { verifySameOrigin } from "@/lib/security";
import {
  generateId,
  getJourneyMonitorById,
  listReportsByEmail,
  saveRequest,
} from "@/lib/storage";
import type { ReviewRequestRecord } from "@/types/review";

export const maxDuration = 300;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const journey = await getJourneyMonitorById(id);
  if (!journey || journey.ownerEmail.toLowerCase() !== email.toLowerCase()) {
    return NextResponse.json({ error: "Journey monitor not found." }, { status: 404 });
  }

  if (!isAdminEmail(email)) {
    const quota = await checkUserReviewQuota(email, 1);
    if (!quota.allowed) {
      return NextResponse.json({ error: quota.error }, { status: 403 });
    }
  }

  const prevReports = await listReportsByEmail(email);
  const host = new URL(journey.url).hostname.replace(/^www\./, "");
  const matchingPrev = prevReports
    .filter((r) => r.siteHost === host)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];

  const now = new Date().toISOString();
  const record: ReviewRequestRecord = {
    id: generateId(4),
    ownerEmail: email.toLowerCase(),
    url: journey.url,
    siteCategory: journey.siteCategory,
    reviewLevel: "senior",
    auditDepth: "standard",
    auditMode: "interactive",
    queueLane: getAuditQueueLane("standard"),
    queueBackend: isDistributedQueueConfigured() ? "bullmq" : "worker-fifo",
    dispatchStatus: "pending",
    customScenarios: [{ name: journey.name, steps: journey.steps }],
    journeyMonitorId: journey.id,
    targetRole: "End-to-End Customer Journey",
    focusQuestion: `Verify critical visitor journey: ${journey.name} (${journey.steps.length} steps)`,
    status: "New",
    progressStage: `Queued Journey Monitor: ${journey.name}`,
    version: matchingPrev ? matchingPrev.version + 1 : 1,
    previousReportSlug: matchingPrev?.slug ?? journey.lastReportSlug,
    createdAt: now,
    updatedAt: now,
  };

  await saveRequest(record);
  const dispatched = await dispatchAsyncWorkerAudit(record, undefined);
  if (!dispatched.dispatched) {
    after(async () => {
      await runReviewPipeline(record);
    });
  }

  return NextResponse.json({ request: record, journeyId: journey.id }, { status: 202 });
}
