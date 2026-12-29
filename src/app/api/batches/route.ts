import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { enforceRequestNotBanned } from "@/lib/bans";
import { checkSafeFields } from "@/lib/moderation";
import { dispatchAsyncWorkerAudit, runReviewPipeline } from "@/lib/pipeline";
import { checkUserReviewQuota } from "@/lib/quotas";
import {
  buildQueueProgressText,
  computeDynamicAuditEtaSec,
  getAuditQueueLane,
  isDistributedQueueConfigured,
} from "@/lib/queue";
import {
  hasDangerousObjectKey,
  verifyLiveWebsiteReachable,
  verifySameOrigin,
} from "@/lib/security";
import {
  generateId,
  listBatchesByEmail,
  saveBatchAudit,
  saveRequest,
  updateRequest,
} from "@/lib/storage";
import type {
  BatchAuditRecord,
  ReviewLevel,
  ReviewRequestRecord,
  SiteCategory,
} from "@/types/review";

export const maxDuration = 300;
const MAX_URLS_PER_BATCH = 5;
const VALID_CATEGORIES: SiteCategory[] = ["portfolio", "saas", "landing", "webapp", "other"];
const VALID_LEVELS: ReviewLevel[] = ["beginner", "intermediate", "senior", "flagship"];

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const batches = await listBatchesByEmail(email);
  return NextResponse.json({ batches });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const banCheck = await enforceRequestNotBanned(request, email);
  if (banCheck.blocked) {
    return NextResponse.json({ error: banCheck.reason }, { status: 403 });
  }

  let body: {
    title?: string;
    urls?: string[];
    urlsText?: string;
    siteCategory?: SiteCategory;
    reviewLevel?: ReviewLevel;
    auditDepth?: "standard" | "full";
    targetRole?: string;
    projectId?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const rawList: string[] = Array.isArray(body.urls)
    ? body.urls
    : String(body.urlsText || "")
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);

  const uniqueNormalized: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    try {
      const normalized = validateTargetUrl(item);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        uniqueNormalized.push(normalized);
      }
    } catch {
      return NextResponse.json(
        { error: `Invalid website URL in batch: "${item}"` },
        { status: 400 }
      );
    }
  }

  if (uniqueNormalized.length === 0) {
    return NextResponse.json(
      { error: "Enter at least 1 website URL (one per line or comma-separated)." },
      { status: 400 }
    );
  }
  if (uniqueNormalized.length > MAX_URLS_PER_BATCH && !isAdminEmail(email)) {
    return NextResponse.json(
      { error: `Max ${MAX_URLS_PER_BATCH} URLs per batch on this tier to keep queue latency fast.` },
      { status: 400 }
    );
  }
  const cappedUrls = uniqueNormalized.slice(0, isAdminEmail(email) ? 10 : MAX_URLS_PER_BATCH);

  const quota = await checkUserReviewQuota(email, cappedUrls.length);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: quota.error || "Free account limit reached (max 5 site reviews)." },
      { status: 429 }
    );
  }

  // Verify live reachability cleanly before queuing
  const reachResults = await Promise.all(
    cappedUrls.map(async (u) => ({ url: u, res: await verifyLiveWebsiteReachable(u) }))
  );
  const badLink = reachResults.find((r) => !r.res.valid);
  if (badLink) {
    return NextResponse.json(
      { error: `${badLink.url}: ${badLink.res.error || "Could not be reached online."}` },
      { status: 400 }
    );
  }

  const title = (body.title || "").trim().slice(0, 80) || `Batch audit (${cappedUrls.length} sites)`;
  const targetRole = (body.targetRole || "").trim().slice(0, 80) || "General visitor";
  const mod = checkSafeFields([
    { label: "batch title", value: title },
    { label: "target role", value: targetRole },
  ]);
  if (!mod.safe) {
    return NextResponse.json({ error: mod.reason }, { status: 400 });
  }

  const siteCategory: SiteCategory = VALID_CATEGORIES.includes(body.siteCategory as SiteCategory)
    ? (body.siteCategory as SiteCategory)
    : "landing";
  const reviewLevel: ReviewLevel = VALID_LEVELS.includes(body.reviewLevel as ReviewLevel)
    ? (body.reviewLevel as ReviewLevel)
    : "intermediate";
  const auditDepth: "standard" | "full" = body.auditDepth === "full" ? "full" : "standard";
  const batchId = `batch_${generateId(5)}`;
  const now = new Date().toISOString();
  const queueLane = getAuditQueueLane(auditDepth);

  const createdRequests: ReviewRequestRecord[] = [];
  for (let i = 0; i < cappedUrls.length; i += 1) {
    const queuePosition = i + 1;
    const reqRec: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: email.toLowerCase(),
      url: cappedUrls[i],
      siteCategory,
      reviewLevel,
      auditDepth,
      estimatedDurationSec: computeDynamicAuditEtaSec({
        auditDepth,
        queuePosition,
        workerCount: Number(process.env.WORKER_INSTANCE_COUNT || 1),
      }),
      queuePosition,
      queueLane,
      queueBackend: isDistributedQueueConfigured()
        ? "bullmq"
        : process.env.RENDER_WORKER_URL?.trim()
          ? "worker-fifo"
          : "direct",
      dispatchStatus: "pending",
      batchId,
      ...(body.projectId?.trim() ? { projectId: body.projectId.trim().slice(0, 64) } : {}),
      targetRole,
      focusQuestion: "",
      status: "New",
      progressStage: buildQueueProgressText({
        status: "New",
        queuePosition,
        queueLane,
      }),
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await saveRequest(reqRec);
    createdRequests.push(reqRec);
  }

  const batchRecord: BatchAuditRecord = {
    id: batchId,
    ownerEmail: email.toLowerCase(),
    title,
    ...(body.projectId?.trim() ? { projectId: body.projectId.trim().slice(0, 64) } : {}),
    siteCategory,
    reviewLevel,
    auditDepth,
    targetRole,
    requestIds: createdRequests.map((r) => r.id),
    urls: cappedUrls,
    createdAt: now,
    updatedAt: now,
  };
  await saveBatchAudit(batchRecord);

  const reqOrigin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return undefined;
    }
  })();

  // Enqueue jobs to BullMQ/Render cleanly in background after returning 201 quickly
  after(async () => {
    for (const rec of createdRequests) {
      const dispatch = await dispatchAsyncWorkerAudit(rec, undefined, undefined, 8000, reqOrigin);
      if (dispatch.dispatched) {
        await updateRequest(rec.id, {
          status: "Reviewing",
          dispatchStatus: "queued",
          queuePosition: dispatch.queuePosition ?? rec.queuePosition,
          progressStage: buildQueueProgressText({
            status: "Reviewing",
            queuePosition: dispatch.queuePosition ?? rec.queuePosition,
            queueLane,
          }),
        }).catch(() => {});
      } else {
        await updateRequest(rec.id, { dispatchStatus: "direct" }).catch(() => {});
        await runReviewPipeline(rec);
      }
    }
  });

  return NextResponse.json(
    { batch: batchRecord, requests: createdRequests },
    { status: 201 }
  );
}
