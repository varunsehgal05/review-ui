import crypto from "node:crypto";
import { after, NextResponse } from "next/server";
import { validateTargetUrl } from "@/lib/auditor";
import { enforceRequestNotBanned } from "@/lib/bans";
import { checkSafeFields } from "@/lib/moderation";
import { dispatchAsyncWorkerAudit, runReviewPipeline } from "@/lib/pipeline";
import { getAuditQueueLane, isDistributedQueueConfigured } from "@/lib/queue";
import {
  assertResolvedPublicHost,
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import {
  countRecentGuestTrialsByIpHash,
  generateId,
  saveGuestTrial,
  saveRequest,
} from "@/lib/storage";
import type { ReviewRequestRecord } from "@/types/review";

export const maxDuration = 300;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const ban = await enforceRequestNotBanned(request);
  if (ban.blocked) {
    return NextResponse.json({ error: ban.reason }, { status: 403 });
  }

  const ip = getClientIp(request);
  const ipHash = crypto.createHash("sha256").update(ip).digest("hex").slice(0, 24);
  const allowed = await checkDistributedRateLimit({
    key: `guest-trial:${ipHash}`,
    limit: 3,
    windowMs: 3600_000,
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Guest trial rate limit reached. Sign in to unlock up to 5 saved audits!" },
      { status: 429 }
    );
  }

  const recentCount = await countRecentGuestTrialsByIpHash(ipHash, 24);
  if (recentCount >= 2) {
    return NextResponse.json(
      { error: "Daily guest preview limit reached (2/day). Sign in with Google or Email to continue." },
      { status: 429 }
    );
  }

  let body: { url?: string; focusQuestion?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  let normalizedUrl: string;
  try {
    normalizedUrl = validateTargetUrl(body.url || "");
    await assertResolvedPublicHost(normalizedUrl);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Valid public website URL required." },
      { status: 400 }
    );
  }

  const focusQuestion =
    (body.focusQuestion || "").trim().slice(0, 220) ||
    "Quick first-impression UX, mobile layout, SEO & AI discoverability check.";
  const mod = checkSafeFields([{ label: "focus question", value: focusQuestion }]);
  if (!mod.safe) {
    return NextResponse.json({ error: mod.reason }, { status: 400 });
  }

  const trialId = `trl_${generateId(5)}`;
  const requestId = generateId(4);
  const now = new Date().toISOString();

  await saveGuestTrial({
    id: trialId,
    ipHash,
    url: normalizedUrl,
    requestId,
    createdAt: now,
  });

  const record: ReviewRequestRecord = {
    id: requestId,
    ownerEmail: "guest@sitescope.local",
    url: normalizedUrl,
    siteCategory: "landing",
    reviewLevel: "intermediate",
    auditDepth: "standard",
    auditMode: "interactive",
    queueLane: getAuditQueueLane("standard"),
    queueBackend: isDistributedQueueConfigured() ? "bullmq" : "worker-fifo",
    dispatchStatus: "pending",
    guestTrialId: trialId,
    targetRole: "First-Time Visitor",
    focusQuestion,
    status: "New",
    progressStage: "Starting guest quick preview audit...",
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

  return NextResponse.json({ request: record, trialId }, { status: 202 });
}
