import { after, NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { checkSafeFields } from "@/lib/moderation";
import { dispatchAsyncWorkerAudit, runReviewPipeline } from "@/lib/pipeline";
import { checkUserReviewQuota } from "@/lib/quotas";
import { getAuditQueueLane, isDistributedQueueConfigured } from "@/lib/queue";
import { assertResolvedPublicHost, hasDangerousObjectKey } from "@/lib/security";
import {
  generateId,
  saveChangeInboxItem,
  saveRequest,
  verifyApiKey,
} from "@/lib/storage";
import type { ReviewRequestRecord } from "@/types/review";

export const maxDuration = 300;

function extractBearer(request: Request): string | null {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim();
}

export async function POST(request: Request) {
  const rawKey = extractBearer(request);
  const keyRecord = rawKey ? await verifyApiKey(rawKey) : null;
  if (!keyRecord) {
    return NextResponse.json(
      { error: "Valid Bearer SiteScope API key required." },
      { status: 401 }
    );
  }

  let body: {
    url?: string;
    title?: string;
    note?: string;
    selector?: string;
    projectId?: string;
    screenshotDataUrl?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  let normalizedUrl: string;
  let host: string;
  try {
    normalizedUrl = validateTargetUrl(body.url || "");
    await assertResolvedPublicHost(normalizedUrl);
    host = new URL(normalizedUrl).hostname.replace(/^www\./, "");
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid public URL." },
      { status: 400 }
    );
  }

  const note = (body.note || "").trim().slice(0, 300) || "Reported via Browser Companion";
  const mod = checkSafeFields([{ label: "issue note", value: note }]);
  if (!mod.safe) {
    return NextResponse.json({ error: mod.reason }, { status: 400 });
  }

  const ownerEmail = keyRecord.ownerEmail.toLowerCase();
  if (!isAdminEmail(ownerEmail)) {
    const quota = await checkUserReviewQuota(ownerEmail, 1);
    if (!quota.allowed) {
      return NextResponse.json({ error: quota.error }, { status: 403 });
    }
  }

  const safeScreenshot =
    typeof body.screenshotDataUrl === "string" &&
    body.screenshotDataUrl.startsWith("data:image/png;base64,") &&
    body.screenshotDataUrl.length < 350_000
      ? body.screenshotDataUrl
      : undefined;

  const requestId = generateId(4);
  const now = new Date().toISOString();

  await saveChangeInboxItem({
    id: `chg_${generateId(5)}`,
    ownerEmail,
    host,
    url: normalizedUrl,
    reportSlug: `pending-${requestId}`,
    severity: "medium",
    category: "visual",
    title: `Browser Companion Capture: ${host}`,
    summary: body.selector ? `${note} (Selector: ${body.selector.slice(0, 80)})` : note,
    ...(safeScreenshot ? { afterImage: safeScreenshot } : {}),
    acknowledged: false,
    createdAt: now,
  });

  const record: ReviewRequestRecord = {
    id: requestId,
    ownerEmail,
    url: normalizedUrl,
    siteCategory: "webapp",
    reviewLevel: "senior",
    auditDepth: "standard",
    auditMode: "interactive",
    queueLane: getAuditQueueLane("standard"),
    queueBackend: isDistributedQueueConfigured() ? "bullmq" : "worker-fifo",
    dispatchStatus: "pending",
    ...(body.projectId ? { projectId: body.projectId } : {}),
    targetRole: "Bug / Visual Issue Report",
    focusQuestion: `Investigate visual/functional issue flagged from Browser Companion: ${note}`,
    status: "New",
    progressStage: "Queued from Browser Companion",
    version: 1,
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

  const origin =
    process.env.AUTH_URL?.trim() || "https://sitescope.runs-on.dev";

  return NextResponse.json(
    {
      ok: true,
      requestId,
      trackUrl: `${origin}/fleet?tab=inbox`,
    },
    { status: 202 }
  );
}
