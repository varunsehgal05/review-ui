import { after, NextResponse } from "next/server";
import type { AuditArtifacts } from "@/lib/auditor";
import {
  failReviewWithEmail,
  finalizeReportFromArtifacts,
  runDeferredPostBrowserTasks,
} from "@/lib/pipeline";
import { getRequest, saveReportImage, updateRequest } from "@/lib/storage";
import { verifyWebhookSignature } from "@/lib/worker-auth";

export const maxDuration = 60;

type WorkerWebhookBody = {
  event?: "progress" | "completed_audit" | "failed";
  requestId?: string;
  progressStage?: string;
  completedStages?: string[];
  earlyHeroBase64?: string;
  callbackMeta?: {
    startedAt?: number;
    jobDescription?: string;
  };
  artifacts?: Omit<AuditArtifacts, "images">;
  imagesBase64?: Record<string, string>;
  error?: string;
};

export async function POST(request: Request) {
  const rawBody = await request.text();
  const sig = request.headers.get("x-worker-signature");
  const secretHeader = request.headers.get("x-worker-secret");

  if (!verifyWebhookSignature(rawBody, sig, secretHeader)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let body: WorkerWebhookBody;
  try {
    body = JSON.parse(rawBody) as WorkerWebhookBody;
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload." }, { status: 400 });
  }

  const requestId = body.requestId?.trim();
  if (!requestId) {
    return NextResponse.json({ error: "Missing requestId." }, { status: 400 });
  }

  const record = await getRequest(requestId);
  if (!record) {
    return NextResponse.json({ error: "Request not found." }, { status: 404 });
  }
  if (record.status === "Declined" || record.cancelledAt) {
    return NextResponse.json({ ok: true, cancelled: true });
  }

  if (body.event === "progress") {
    let previewImageUrl = record.previewImageUrl;
    if (body.earlyHeroBase64 && !previewImageUrl) {
      try {
        const buf = Buffer.from(body.earlyHeroBase64, "base64");
        if (buf.length > 256) {
          previewImageUrl = await saveReportImage(record.id, "desktop10", buf);
        }
      } catch {
        // non-fatal
      }
    }

    await updateRequest(record.id, {
      status: "Reviewing",
      progressStage: body.progressStage || record.progressStage,
      completedStages: Array.isArray(body.completedStages)
        ? body.completedStages
        : record.completedStages,
      ...(previewImageUrl ? { previewImageUrl } : {}),
    });

    return NextResponse.json({ ok: true, previewImageUrl });
  }

  if (body.event === "completed_audit") {
    if (!body.artifacts || !body.imagesBase64) {
      return NextResponse.json(
        { error: "Missing artifacts or screenshots." },
        { status: 400 }
      );
    }

    if (record.status === "Completed" && record.reportSlug) {
      return NextResponse.json({
        ok: true,
        reportSlug: record.reportSlug,
        previewImageUrl: record.previewImageUrl,
      });
    }

    const images: Record<string, Buffer> = {};
    for (const [k, b64] of Object.entries(body.imagesBase64)) {
      if (typeof b64 === "string" && b64.length > 0) {
        images[k] = Buffer.from(b64, "base64");
      }
    }

    const pipelineStart =
      Number(body.callbackMeta?.startedAt) ||
      new Date(record.createdAt).getTime() ||
      Date.now();

    const { report, updatedRequest } = await finalizeReportFromArtifacts({
      record,
      artifacts: {
        ...body.artifacts,
        images,
      },
      workerOrigin: "render",
      pipelineStart,
      completedStages: Array.isArray(body.completedStages)
        ? body.completedStages
        : record.completedStages ?? [],
      jobDescription: body.callbackMeta?.jobDescription,
      earlyHeroUrl: record.previewImageUrl,
      deferNotificationsAndEnrichment: true,
    });

    // Free Render Chromium immediately while AI enrichment, completion email, and custom webhooks run in Stage 2
    if (report?.slug) {
      after(async () => {
        await runDeferredPostBrowserTasks(report.slug, record.id);
      });
    }

    return NextResponse.json({
      ok: true,
      reportSlug: report.slug,
      previewImageUrl: updatedRequest?.previewImageUrl || record.previewImageUrl,
    });
  }

  if (body.event === "failed") {
    const failInfo = await failReviewWithEmail({
      record,
      message: body.error || "Browser worker failed to complete audit.",
      completedStages: Array.isArray(body.completedStages)
        ? body.completedStages
        : record.completedStages ?? [],
    });
    return NextResponse.json({ ok: true, ...failInfo });
  }

  return NextResponse.json({ error: "Unsupported webhook event." }, { status: 400 });
}
