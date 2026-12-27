import { runPlaywrightAudit, type AuditArtifacts } from "@/lib/auditor";
import { generateReportFromAudit } from "@/lib/llm-critic";
import { isEmailDeliveryConfigured, sendNotificationEmail } from "@/lib/mailer";
import { isMongoConfigured } from "@/lib/mongo";
import {
  saveReport,
  saveReportImage,
  slugifyReportName,
  updateRequest,
} from "@/lib/storage";
import type { AuditAuthConfig, ReportData, ReviewRequestRecord } from "@/types/review";

async function tryRenderWorkerAudit(
  record: ReviewRequestRecord,
  advanceStage: (stage: string) => Promise<void>,
  authConfig?: AuditAuthConfig,
  resumeInput?: { resumeUrl?: string; resumeText?: string }
): Promise<AuditArtifacts | null> {
  const workerUrl = process.env.RENDER_WORKER_URL?.trim().replace(/\/$/, "");
  if (!workerUrl) return null;

  try {
    await advanceStage("Dispatching browser audit to Render worker");
    const secret = process.env.RENDER_WORKER_SECRET?.trim() || "";
    const res = await fetch(`${workerUrl}/audit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret ? { "x-worker-secret": secret } : {}),
      },
      body: JSON.stringify({
        url: record.url,
        category: record.siteCategory,
        focusQuestion: record.focusQuestion,
        auditDepth: record.auditDepth ?? "full",
        ...(authConfig ? { authConfig } : {}),
        ...(resumeInput?.resumeUrl || resumeInput?.resumeText ? { resumeInput } : {}),
      }),
      signal: AbortSignal.timeout(150000),
    });
    if (!res.ok) return null;

    const payload = (await res.json()) as {
      artifacts?: Omit<AuditArtifacts, "images">;
      imagesBase64?: Record<string, string>;
    };
    if (!payload.artifacts || !payload.imagesBase64?.desktop10) return null;

    const images: Record<string, Buffer> = {};
    for (const [k, b64] of Object.entries(payload.imagesBase64)) {
      if (typeof b64 === "string" && b64.length > 0) {
        images[k] = Buffer.from(b64, "base64");
      }
    }

    return {
      ...payload.artifacts,
      images,
    };
  } catch {
    return null;
  }
}

export async function runReviewPipeline(
  record: ReviewRequestRecord,
  authConfig?: AuditAuthConfig,
  resumeInput?: { resumeUrl?: string; resumeText?: string }
): Promise<ReportData | null> {
  const completedStages: string[] = [];
  let currentStage = "Launching headless browser";

  async function advanceStage(nextStage: string) {
    if (currentStage && !completedStages.includes(currentStage)) {
      completedStages.push(currentStage);
    }
    currentStage = nextStage;
    await updateRequest(record.id, {
      status: "Reviewing",
      progressStage: nextStage,
      completedStages: [...completedStages],
    });
  }

  try {
    await updateRequest(record.id, {
      status: "Reviewing",
      progressStage: currentStage,
      completedStages: [],
    });

    let earlyHeroUrl: string | undefined;
    let workerOrigin: "render" | "vercel" = "vercel";

    let artifacts = await tryRenderWorkerAudit(record, advanceStage, authConfig, resumeInput);
    if (artifacts) {
      workerOrigin = "render";
      if (artifacts.images.desktop10) {
        earlyHeroUrl = await saveReportImage(
          record.id,
          "desktop10",
          artifacts.images.desktop10
        ).catch(() => undefined);
        if (earlyHeroUrl) {
          await updateRequest(record.id, { previewImageUrl: earlyHeroUrl });
        }
      }
    } else {
      artifacts = await runPlaywrightAudit(
        record.url,
        record.siteCategory,
        advanceStage,
        record.focusQuestion,
        async (heroBuf) => {
          earlyHeroUrl = await saveReportImage(record.id, "desktop10", heroBuf).catch(
            () => undefined
          );
          if (earlyHeroUrl) {
            await updateRequest(record.id, {
              previewImageUrl: earlyHeroUrl,
            });
          }
        },
        authConfig,
        record.auditDepth ?? "full",
        resumeInput
      );
    }

    await advanceStage("Saving captured screenshots");

    const imageUrls: Record<string, string> = {};
    const imageEntries = Object.entries(artifacts.images);
    for (let i = 0; i < imageEntries.length; i += 5) {
      const batch = imageEntries.slice(i, i + 5);
      await Promise.all(
        batch.map(async ([key, buffer]) => {
          if (key === "desktop10" && earlyHeroUrl) {
            imageUrls[key] = earlyHeroUrl;
          } else {
            imageUrls[key] = await saveReportImage(record.id, key, buffer);
          }
        })
      );
    }

    await advanceStage("Synthesizing UX & AI readability critique");

    const slug = slugifyReportName(artifacts.normalizedUrl, record.version);

    const report = await generateReportFromAudit({
      id: record.id,
      slug,
      ownerEmail: record.ownerEmail,
      category: record.siteCategory,
      reviewLevel: record.reviewLevel,
      targetRole: record.targetRole,
      focusQuestion: record.focusQuestion,
      version: record.version,
      previousReportSlug: record.previousReportSlug,
      artifacts,
      imageUrls,
    });

    report.diagnostics.workerOrigin = workerOrigin;
    report.diagnostics.storageBackend = isMongoConfigured()
      ? "mongodb"
      : process.env.DATABASE_URL || process.env.POSTGRES_URL
        ? "postgres"
        : "local";

    await saveReport(report);

    if (currentStage && !completedStages.includes(currentStage)) {
      completedStages.push(currentStage);
    }

    await updateRequest(record.id, {
      status: "Completed",
      progressStage: "Review complete",
      completedStages,
      previewImageUrl: imageUrls.desktop10,
      reportSlug: report.slug,
    });

    if (isEmailDeliveryConfigured) {
      const baseUrl =
        process.env.AUTH_URL ||
        (process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : "http://localhost:3000");
      await sendNotificationEmail({
        to: record.ownerEmail,
        subject: `SiteScope review ready: ${report.siteTitle}`,
        text: `Your dual-lens review for ${report.targetUrl} is complete.\n\nOpen report: ${baseUrl}/r/${report.slug}`,
      }).catch(() => {});
    }

    return report;
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to inspect the submitted site.";
    await updateRequest(record.id, {
      status: "Failed",
      progressStage: "Review failed",
      completedStages,
      errorMessage: message,
    });
    return null;
  }
}
