import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { enforceRequestNotBanned } from "@/lib/bans";
import { dispatchAsyncWorkerAudit, runReviewPipeline } from "@/lib/pipeline";
import { checkSafeFields } from "@/lib/moderation";
import { checkUserReviewQuota } from "@/lib/quotas";
import {
  hasDangerousObjectKey,
  verifyLiveWebsiteReachable,
  verifySameOrigin,
} from "@/lib/security";
import {
  countActiveRequestsByEmail,
  countActiveRequestsByHost,
  countRecentRequestsByEmail,
  findActiveDuplicateRequest,
  generateId,
  getQueueMetricsSummary,
  getReportBySlug,
  isDomainVerifiedForUser,
  listReportsByEmail,
  listRequestsByEmail,
  listSharedReportsForEmail,
  saveRequest,
  updateRequest,
} from "@/lib/storage";
import {
  buildQueueProgressText,
  computeDynamicAuditEtaSec,
  getAuditQueueLane,
  isDistributedQueueConfigured,
  MAX_CONCURRENT_AUDITS_PER_DOMAIN,
  MAX_CONCURRENT_AUDITS_PER_USER,
} from "@/lib/queue";
import { getWorkerWsUrl } from "@/lib/worker-auth";
import { sanitizeCustomScenarios } from "@/lib/scenarios";
import type {
  AuditAuthConfig,
  ReviewLevel,
  ReviewRequestRecord,
  SiteCategory,
} from "@/types/review";

export const maxDuration = 300;

const VALID_CATEGORIES: SiteCategory[] = ["portfolio", "saas", "landing", "webapp", "other"];
const VALID_LEVELS: ReviewLevel[] = ["beginner", "intermediate", "senior", "flagship"];

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [requests, rawReports, sharedReports] = await Promise.all([
    listRequestsByEmail(email),
    listReportsByEmail(email),
    listSharedReportsForEmail(email),
  ]);

  const activeIds = new Set(requests.map((r) => r.id));
  const activeSlugs = new Set(requests.map((r) => r.reportSlug).filter(Boolean));
  const reports = rawReports.filter(
    (rep) => activeIds.has(rep.id) || activeSlugs.has(rep.slug)
  );

  return NextResponse.json({ requests, reports, sharedReports });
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

  if (!isAdminEmail(email)) {
    const quota = await checkUserReviewQuota(email, 1);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.error || "Free account limit reached (max 5 site reviews)." },
        { status: 429 }
      );
    }
    const recentCount = await countRecentRequestsByEmail(email, 60);
    if (recentCount >= 12) {
      return NextResponse.json(
        { error: "Rate limit reached (max 12 reviews per hour). Please wait a bit before running another audit." },
        { status: 429 }
      );
    }
  }

  try {
    const body = (await request.json()) as {
      url?: string;
      siteCategory?: SiteCategory;
      reviewLevel?: ReviewLevel;
      auditDepth?: "standard" | "full";
      targetRole?: string;
      focusQuestion?: string;
      previousReportSlug?: string;
      projectId?: string;
      resumeUrl?: string;
      resumeText?: string;
      jobDescription?: string;
      authConfig?: AuditAuthConfig;
      customScenarios?: unknown;
      auditMode?: "interactive" | "readonly" | "verified_owner";
      simulationOptions?: {
        slow4g?: boolean;
        zoom200?: boolean;
        darkMode?: boolean;
        reducedMotion?: boolean;
        tabletViewport?: boolean;
        locale?: string;
      };
    };
    if (hasDangerousObjectKey(body)) {
      return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
    }

    const normalizedUrl = validateTargetUrl(body.url || "");
    const reachability = await verifyLiveWebsiteReachable(normalizedUrl);
    if (!reachability.valid) {
      return NextResponse.json(
        { error: reachability.error || "Website link could not be reached online." },
        { status: 400 }
      );
    }
    const resumeUrl = body.resumeUrl?.trim() ? validateTargetUrl(body.resumeUrl) : undefined;
    const resumeText = body.resumeText?.trim() ? body.resumeText.trim().slice(0, 12000) : undefined;
    const jobDescription = body.jobDescription?.trim()
      ? body.jobDescription.trim().slice(0, 10000)
      : undefined;
    const siteCategory: SiteCategory = VALID_CATEGORIES.includes(body.siteCategory as SiteCategory)
      ? (body.siteCategory as SiteCategory)
      : "portfolio";
    const reviewLevel: ReviewLevel = VALID_LEVELS.includes(body.reviewLevel as ReviewLevel)
      ? (body.reviewLevel as ReviewLevel)
      : "intermediate";
    const auditDepth: "standard" | "full" = body.auditDepth === "standard" ? "standard" : "full";
    const requestedAuditMode: "interactive" | "readonly" | "verified_owner" =
      body.auditMode === "readonly" || body.auditMode === "verified_owner"
        ? body.auditMode
        : "interactive";
    if (requestedAuditMode === "verified_owner") {
      const verified = await isDomainVerifiedForUser(email, normalizedUrl);
      if (!verified) {
        return NextResponse.json(
          {
            error:
              "Verified Owner mode requires verifying this domain via DNS TXT or .well-known/sitescope-verify.txt first.",
          },
          { status: 403 }
        );
      }
    }
    const simRaw = body.simulationOptions;
    const simulationOptions =
      simRaw && typeof simRaw === "object"
        ? {
            ...(simRaw.slow4g ? { slow4g: true } : {}),
            ...(simRaw.zoom200 ? { zoom200: true } : {}),
            ...(simRaw.darkMode ? { darkMode: true } : {}),
            ...(simRaw.reducedMotion ? { reducedMotion: true } : {}),
            ...(simRaw.tabletViewport ? { tabletViewport: true } : {}),
            ...(typeof simRaw.locale === "string" &&
            /^[a-z]{2}(?:-[A-Za-z0-9]{2,4})?$/.test(simRaw.locale.trim())
              ? { locale: simRaw.locale.trim() }
              : {}),
          }
        : undefined;

    // Prevent duplicate concurrent submissions for the exact same site/depth by the same user
    const existingActive = await findActiveDuplicateRequest(email, normalizedUrl, auditDepth);
    if (existingActive) {
      const wsUrlExisting = getWorkerWsUrl(existingActive.id);
      return NextResponse.json(
        {
          request: existingActive,
          deduplicated: true,
          liveTransport: {
            mode: wsUrlExisting ? "websocket" : "sse",
            wsUrl: wsUrlExisting,
            streamUrl: `/api/reviews/${existingActive.id}/stream`,
          },
        },
        { status: 200 }
      );
    }

    // Per-user concurrent audit quota prevents one user from monopolizing all workers
    if (!isAdminEmail(email)) {
      const [activeByUser, activeForDomain] = await Promise.all([
        countActiveRequestsByEmail(email),
        countActiveRequestsByHost(normalizedUrl),
      ]);
      if (activeByUser >= MAX_CONCURRENT_AUDITS_PER_USER) {
        return NextResponse.json(
          {
            error: `You already have ${activeByUser} active audits running (max ${MAX_CONCURRENT_AUDITS_PER_USER} simultaneous audits per account). Wait for one to finish first.`,
          },
          { status: 429 }
        );
      }
      if (activeForDomain >= MAX_CONCURRENT_AUDITS_PER_DOMAIN) {
        return NextResponse.json(
          {
            error: `${activeForDomain} audits are already running against this domain right now. Please wait ~30 seconds so we don't overload the target site.`,
          },
          { status: 429, headers: { "Retry-After": "30" } }
        );
      }
    }
    const targetRole = (body.targetRole || "").trim().slice(0, 80);
    const focusQuestion = (body.focusQuestion || "").trim().slice(0, 500);
    const customScenarios = sanitizeCustomScenarios(
      body.customScenarios,
      normalizedUrl
    );
    const modCheck = checkSafeFields([
      { label: "target role", value: targetRole },
      { label: "focus question", value: focusQuestion },
      ...customScenarios.flatMap((sc) => [
        { label: "scenario name", value: sc.name },
        ...sc.steps.map((st) => ({
          label: "scenario step",
          value: `${st.target} ${st.value || ""}`,
        })),
      ]),
    ]);
    if (!modCheck.safe) {
      return NextResponse.json({ error: modCheck.reason }, { status: 400 });
    }

    let sanitizedAuth: AuditAuthConfig | undefined;
    if (body.authConfig && typeof body.authConfig === "object") {
      const mode = body.authConfig.mode;
      if (mode === "cookie") {
        const cookieHeader = body.authConfig.cookieHeader?.trim();
        if (!cookieHeader) {
          return NextResponse.json(
            { error: "Post-login Session Cookie mode requires a Cookie header value." },
            { status: 400 }
          );
        }
        sanitizedAuth = {
          mode: "cookie",
          cookieHeader: cookieHeader.slice(0, 4000),
        };
      } else if (mode === "bearer") {
        const bearerToken = body.authConfig.bearerToken?.trim();
        if (!bearerToken) {
          return NextResponse.json(
            { error: "Post-login Bearer Token mode requires a token value." },
            { status: 400 }
          );
        }
        sanitizedAuth = {
          mode: "bearer",
          bearerToken: bearerToken.slice(0, 2000),
        };
      } else if (mode === "form") {
        const loginEmail = body.authConfig.loginEmail?.trim();
        const loginPassword = body.authConfig.loginPassword
          ? String(body.authConfig.loginPassword)
          : "";
        if (!loginEmail || !loginPassword) {
          return NextResponse.json(
            { error: "Post-login Test Account mode requires both email/username and password." },
            { status: 400 }
          );
        }
        sanitizedAuth = {
          mode: "form",
          loginUrl: body.authConfig.loginUrl?.trim()
            ? validateTargetUrl(body.authConfig.loginUrl)
            : normalizedUrl,
          loginEmail: loginEmail.slice(0, 160),
          loginPassword: loginPassword.slice(0, 200),
        };
      } else {
        return NextResponse.json(
          { error: "Unsupported post-login authentication mode." },
          { status: 400 }
        );
      }
    }

    let version = 1;
    let previousReportSlug: string | undefined;
    if (body.previousReportSlug) {
      const prev = await getReportBySlug(body.previousReportSlug);
      if (prev && prev.ownerEmail.toLowerCase() === email.toLowerCase()) {
        version = (prev.version || 1) + 1;
        previousReportSlug = prev.slug;
      }
    }

    const queueMetrics = await getQueueMetricsSummary().catch(() => ({
      activeCount: 0,
      queuedCount: 0,
      quickWaitingCount: 0,
      fullWaitingCount: 0,
      avgDurationSec: null,
      p95DurationSec: null,
      recentFailedCount: 0,
    }));
    const queueLane = getAuditQueueLane(auditDepth);
    const initialQueuePosition = Math.max(
      1,
      (queueLane === "quick"
        ? queueMetrics.quickWaitingCount
        : queueMetrics.activeCount) + 1
    );
    const estimatedDurationSec = computeDynamicAuditEtaSec({
      auditDepth,
      queuePosition: initialQueuePosition,
      avgFullSec: queueMetrics.avgDurationSec,
      workerCount: Number(process.env.WORKER_INSTANCE_COUNT || 1),
    });

    const now = new Date().toISOString();
    const record: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: email.toLowerCase(),
      url: normalizedUrl,
      siteCategory,
      reviewLevel,
      auditDepth,
      estimatedDurationSec,
      queuePosition: initialQueuePosition,
      queueLane,
      queueBackend: isDistributedQueueConfigured()
        ? "bullmq"
        : process.env.RENDER_WORKER_URL?.trim()
          ? "worker-fifo"
          : "direct",
      dispatchStatus: "pending",
      ...(body.projectId?.trim() ? { projectId: body.projectId.trim().slice(0, 64) } : {}),
      resumeUrl,
      authenticatedVisit: Boolean(sanitizedAuth),
      auditMode: requestedAuditMode,
      ...(simulationOptions ? { simulationOptions } : {}),
      ...(customScenarios.length > 0 ? { customScenarios } : {}),
      targetRole: targetRole || "General visitor",
      focusQuestion,
      status: "New",
      progressStage: buildQueueProgressText({
        status: "New",
        queuePosition: initialQueuePosition,
        queueLane,
      }),
      version,
      previousReportSlug,
      createdAt: now,
      updatedAt: now,
    };

    await saveRequest(record);

    const hasRemoteWorker =
      Boolean(process.env.RENDER_WORKER_URL?.trim()) || isDistributedQueueConfigured();
    const resumePayload = {
      ...(resumeUrl ? { resumeUrl } : {}),
      ...(resumeText ? { resumeText } : {}),
      ...(jobDescription ? { jobDescription } : {}),
    };

    const reqOrigin = (() => {
      try {
        return new URL(request.url).origin;
      } catch {
        return undefined;
      }
    })();
    const isLocalReqOrigin = Boolean(
      reqOrigin && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(reqOrigin)
    );
    const workerUrl = process.env.RENDER_WORKER_URL?.trim() || "";
    const isRemoteWorker = Boolean(
      workerUrl && !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/i.test(workerUrl)
    );
    const useAsyncWebhook = hasRemoteWorker && !(isRemoteWorker && isLocalReqOrigin);

    if (useAsyncWebhook) {
      // Dispatch to Render async webhook queue (202 Accepted) instead of blocking Vercel lambda for 210s
      const quickDispatch = await dispatchAsyncWorkerAudit(
        record,
        sanitizedAuth,
        resumePayload,
        4500,
        reqOrigin
      );

      if (quickDispatch.fatalError) {
        await updateRequest(record.id, {
          status: "Failed",
          progressStage: "Review failed",
          errorMessage: quickDispatch.fatalError,
        });
        return NextResponse.json(
          { error: quickDispatch.fatalError },
          { status: 400 }
        );
      }

      if (quickDispatch.overloaded) {
        await updateRequest(record.id, {
          status: "Failed",
          progressStage: "Worker capacity full",
          errorMessage:
            "Browser workers are currently at maximum capacity. Please retry in 30 seconds.",
        });
        return NextResponse.json(
          { error: "Workers are at capacity right now. Please retry in 30 seconds." },
          { status: 503, headers: { "Retry-After": "30" } }
        );
      }

      if (quickDispatch.dispatched) {
        const nextPos = quickDispatch.queuePosition ?? record.queuePosition;
        const nextStage =
          quickDispatch.queueBackend === "bullmq"
            ? buildQueueProgressText({
                status: "Reviewing",
                queuePosition: nextPos,
                queueLane: quickDispatch.queueLane ?? record.queueLane,
              })
            : "Queued on remote browser worker";
        record.status = "Reviewing";
        record.progressStage = nextStage;
        record.queuePosition = nextPos;
        record.dispatchStatus = "queued";
        if (quickDispatch.queueBackend) record.queueBackend = quickDispatch.queueBackend;
        await updateRequest(record.id, {
          status: "Reviewing",
          progressStage: nextStage,
          queuePosition: nextPos,
          queueBackend: record.queueBackend,
          dispatchStatus: "queued",
        });
      } else {
        // Outbox recovery fallback: keep dispatchStatus='pending' until re-queued or direct pipeline runs
        after(async () => {
          const retry = await dispatchAsyncWorkerAudit(
            record,
            sanitizedAuth,
            resumePayload,
            18000,
            reqOrigin
          );
          if (retry.dispatched) {
            await updateRequest(record.id, {
              status: "Reviewing",
              dispatchStatus: "queued",
              progressStage: "Queued on remote browser worker",
            }).catch(() => {});
          } else {
            await updateRequest(record.id, {
              dispatchStatus: "direct",
            }).catch(() => {});
            await runReviewPipeline(record, sanitizedAuth, resumePayload);
          }
        });
      }
    } else {
      after(async () => {
        await updateRequest(record.id, { dispatchStatus: "direct" }).catch(() => {});
        await runReviewPipeline(record, sanitizedAuth, resumePayload);
      });
    }

    const wsUrl = useAsyncWebhook ? getWorkerWsUrl(record.id) : null;
    return NextResponse.json(
      {
        request: record,
        liveTransport: {
          mode: wsUrl ? "websocket" : "sse",
          wsUrl,
          streamUrl: `/api/reviews/${record.id}/stream`,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
