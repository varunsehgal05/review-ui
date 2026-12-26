import { runPlaywrightAudit } from "@/lib/auditor";
import { generateReportFromAudit } from "@/lib/llm-critic";
import {
  saveReport,
  saveReportImage,
  slugifyReportName,
  updateRequest,
} from "@/lib/storage";
import type { ReviewRequestRecord } from "@/types/review";

export async function runReviewPipeline(record: ReviewRequestRecord): Promise<void> {
  try {
    await updateRequest(record.id, {
      status: "Reviewing",
      progressStage: "Launching headless browser",
    });

    const artifacts = await runPlaywrightAudit(
      record.url,
      record.siteCategory,
      async (stage) => {
        await updateRequest(record.id, {
          status: "Reviewing",
          progressStage: stage,
        });
      }
    );

    await updateRequest(record.id, {
      status: "Reviewing",
      progressStage: "Saving captured screenshots",
    });

    const imageUrls: Record<string, string> = {};
    for (const [key, buffer] of Object.entries(artifacts.images)) {
      imageUrls[key] = await saveReportImage(record.id, key, buffer);
    }

    await updateRequest(record.id, {
      status: "Reviewing",
      progressStage: "Synthesizing UX & AI readability critique",
    });

    const slug = slugifyReportName(artifacts.normalizedUrl, record.version);

    const report = await generateReportFromAudit({
      id: record.id,
      slug,
      ownerEmail: record.ownerEmail,
      category: record.siteCategory,
      targetRole: record.targetRole,
      focusQuestion: record.focusQuestion,
      version: record.version,
      previousReportSlug: record.previousReportSlug,
      artifacts,
      imageUrls,
    });

    await saveReport(report);

    await updateRequest(record.id, {
      status: "Completed",
      progressStage: "Review complete",
      reportSlug: report.slug,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to inspect the submitted site.";
    await updateRequest(record.id, {
      status: "Failed",
      progressStage: "Review failed",
      errorMessage: message,
    });
  }
}
