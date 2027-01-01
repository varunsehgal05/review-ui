import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { dispatchAsyncWorkerAudit, runReviewPipeline } from "@/lib/pipeline";
import { checkUserReviewQuota } from "@/lib/quotas";
import { getAuditQueueLane, isDistributedQueueConfigured } from "@/lib/queue";
import { assertResolvedPublicHost, hasDangerousObjectKey } from "@/lib/security";
import {
  generateId,
  listReleaseGuardianRunsByEmail,
  listReportsByEmail,
  saveReleaseGuardianRun,
  saveRequest,
  verifyApiKey,
} from "@/lib/storage";
import type { ReleaseGuardianRun, ReviewRequestRecord, SiteCategory } from "@/types/review";

export const maxDuration = 300;

function extractBearer(request: Request): string | null {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim();
}

export async function GET(request: Request) {
  const rawKey = extractBearer(request);
  let ownerEmail: string | null = null;
  if (rawKey) {
    const keyRecord = await verifyApiKey(rawKey);
    ownerEmail = keyRecord?.ownerEmail ?? null;
  } else {
    const session = await auth();
    ownerEmail = session?.user?.email ?? null;
  }
  if (!ownerEmail) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const runs = await listReleaseGuardianRunsByEmail(ownerEmail);
  return NextResponse.json({ runs });
}

/**
 * Trigger a Release Guardian PR/Deployment preview check via API key OR active session.
 * Accepts direct JSON (`{ repo, branch, prNumber, commitSha, previewUrl }`) OR
 * GitHub `deployment_status` / `pull_request` style webhook payloads.
 */
export async function POST(request: Request) {
  const rawKey = extractBearer(request);
  let ownerEmail: string | null = null;
  if (rawKey) {
    const keyRecord = await verifyApiKey(rawKey);
    ownerEmail = keyRecord?.ownerEmail ?? null;
  } else {
    const session = await auth();
    ownerEmail = session?.user?.email ?? null;
  }
  if (!ownerEmail) {
    return NextResponse.json(
      { error: "Provide a Bearer SiteScope API key or sign in." },
      { status: 401 }
    );
  }

  let body: {
    repo?: string;
    branch?: string;
    prNumber?: number;
    commitSha?: string;
    previewUrl?: string;
    category?: SiteCategory;
    // GitHub webhook convenience shapes
    repository?: { full_name?: string };
    deployment?: { ref?: string; sha?: string };
    deployment_status?: { target_url?: string; environment_url?: string };
    pull_request?: { number?: number; head?: { ref?: string; sha?: string } };
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const rawUrl =
    body.previewUrl ||
    body.deployment_status?.environment_url ||
    body.deployment_status?.target_url ||
    "";
  let normalizedUrl: string;
  try {
    normalizedUrl = validateTargetUrl(rawUrl);
    await assertResolvedPublicHost(normalizedUrl);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Valid public previewUrl required." },
      { status: 400 }
    );
  }

  if (!isAdminEmail(ownerEmail)) {
    const quota = await checkUserReviewQuota(ownerEmail, 1);
    if (!quota.allowed) {
      return NextResponse.json({ error: quota.error }, { status: 403 });
    }
  }

  const repo = (
    body.repo ||
    body.repository?.full_name ||
    new URL(normalizedUrl).hostname
  )
    .trim()
    .slice(0, 100);
  const branch = (
    body.branch ||
    body.pull_request?.head?.ref ||
    body.deployment?.ref ||
    "preview"
  )
    .trim()
    .slice(0, 80);
  const prNumber =
    typeof body.prNumber === "number"
      ? body.prNumber
      : typeof body.pull_request?.number === "number"
        ? body.pull_request.number
        : undefined;
  const commitSha = (
    body.commitSha ||
    body.pull_request?.head?.sha ||
    body.deployment?.sha ||
    ""
  )
    .trim()
    .slice(0, 40) || undefined;

  const existingReports = await listReportsByEmail(ownerEmail);
  const host = new URL(normalizedUrl).hostname.replace(/^www\./, "");
  const baseline = existingReports
    .filter((r) => r.siteHost === host || r.siteTitle.toLowerCase().includes(repo.toLowerCase()))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];

  const requestId = generateId(4);
  const guardianId = `grd_${generateId(5)}`;
  const now = new Date().toISOString();

  const run: ReleaseGuardianRun = {
    id: guardianId,
    ownerEmail: ownerEmail.toLowerCase(),
    repo,
    branch,
    ...(typeof prNumber === "number" ? { prNumber } : {}),
    ...(commitSha ? { commitSha } : {}),
    previewUrl: normalizedUrl,
    requestId,
    ...(baseline?.slug ? { baselineReportSlug: baseline.slug } : {}),
    status: "running",
    mobileStatus: "pending",
    navStatus: "pending",
    a11yStatus: "pending",
    visualChanged: false,
    summary: `Auditing deployment preview for ${repo} (${branch})...`,
    markdownComment: "",
    createdAt: now,
    updatedAt: now,
  };
  await saveReleaseGuardianRun(run);

  const record: ReviewRequestRecord = {
    id: requestId,
    ownerEmail: ownerEmail.toLowerCase(),
    url: normalizedUrl,
    siteCategory: body.category || "saas",
    reviewLevel: "senior",
    auditDepth: "standard",
    auditMode: "interactive",
    queueLane: getAuditQueueLane("standard"),
    queueBackend: isDistributedQueueConfigured() ? "bullmq" : "worker-fifo",
    dispatchStatus: "pending",
    guardianRunId: guardianId,
    targetRole: "Release Guardian Deployment Gate",
    focusQuestion: `Check deployment preview (${repo} · ${branch}${prNumber ? ` · PR #${prNumber}` : ""}) for mobile layout overlaps, navigation regressions, visual changes, and accessibility issues.`,
    status: "New",
    progressStage: `Release Guardian auditing ${branch}`,
    version: baseline ? baseline.version + 1 : 1,
    previousReportSlug: baseline?.slug,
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

  return NextResponse.json(
    {
      guardianRun: run,
      requestId,
      pollUrl: `/api/v1/audit?id=${requestId}`,
    },
    { status: 202 }
  );
}
