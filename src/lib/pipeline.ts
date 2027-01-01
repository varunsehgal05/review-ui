import { runPlaywrightAudit, type AuditArtifacts } from "@/lib/auditor";
import {
  enrichSavedReportWithLlm,
  generateReportFromAudit,
  hasConfiguredLlmProvider,
} from "@/lib/llm-critic";
import { explainAuditFailure } from "@/lib/error-explainer";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import { isMongoConfigured } from "@/lib/mongo";
import { computeCategoryBenchmark } from "@/lib/benchmarking";
import {
  buildChangeInboxEntriesFromRun,
  evaluateReleaseGuardianRun,
} from "@/lib/guardian";
import { detectWebsiteChangeDelta } from "@/lib/intelligence";
import { verifyIssuesAcrossVersions } from "@/lib/point-to-point";
import {
  generateId,
  getJourneyMonitorById,
  getReleaseGuardianRunByRequestId,
  getReportBySlug,
  getRequest,
  saveChangeInboxItem,
  saveJourneyMonitor,
  saveReleaseGuardianRun,
  saveReport,
  saveReportImage,
  slugifyReportName,
  updateRequest,
} from "@/lib/storage";
import { dispatchUserWebhooksForEvent } from "@/lib/user-webhooks";
import type { AuditAuthConfig, ReportData, ReviewRequestRecord } from "@/types/review";

async function tryRenderWorkerAudit(
  record: ReviewRequestRecord,
  advanceStage: (stage: string) => Promise<void>,
  authConfig?: AuditAuthConfig,
  resumeInput?: { resumeUrl?: string; resumeText?: string }
): Promise<AuditArtifacts | null> {
  const workerUrl = process.env.RENDER_WORKER_URL?.trim().replace(/\/$/, "");
  if (!workerUrl) return null;

  let workerFatalError: string | null = null;
  try {
    await advanceStage("Dispatching browser audit to Render worker");
    const secret = process.env.RENDER_WORKER_SECRET?.trim() || "";
    const reqInit: RequestInit = {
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
        ...(record.auditMode ? { auditMode: record.auditMode } : {}),
        ...(record.simulationOptions ? { simulationOptions: record.simulationOptions } : {}),
        ...(authConfig ? { authConfig } : {}),
        ...(record.customScenarios && record.customScenarios.length > 0
          ? { customScenarios: record.customScenarios }
          : {}),
        ...(resumeInput?.resumeUrl || resumeInput?.resumeText ? { resumeInput } : {}),
      }),
      signal: AbortSignal.timeout(210000),
    };
    let res: Response;
    try {
      res = await fetch(`${workerUrl}/audit`, reqInit);
    } catch {
      await new Promise((r) => setTimeout(r, 7000));
      res = await fetch(`${workerUrl}/audit`, {
        ...reqInit,
        signal: AbortSignal.timeout(210000),
      });
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      await new Promise((r) => setTimeout(r, 7500));
      res = await fetch(`${workerUrl}/audit`, {
        ...reqInit,
        signal: AbortSignal.timeout(210000),
      });
    }
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { error?: string };
      if (
        errJson.error &&
        /cloudflare|captcha|bot protection|err_name_not_resolved|enotfound|not allowed/i.test(errJson.error)
      ) {
        workerFatalError = errJson.error;
      }
      return null;
    }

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
  } finally {
    if (workerFatalError) {
      throw new Error(workerFatalError);
    }
  }
}

export async function sendAuditCancellationToWorker(requestId: string) {
  const workerUrl = process.env.RENDER_WORKER_URL?.trim().replace(/\/$/, "");
  const secret = process.env.RENDER_WORKER_SECRET?.trim() || "";
  if (!workerUrl) return;
  await fetch(`${workerUrl}/cancel-async`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(secret ? { "x-worker-secret": secret } : {}),
    },
    body: JSON.stringify({ requestId }),
    signal: AbortSignal.timeout(4000),
  }).catch(() => {});
}

export async function dispatchAsyncWorkerAudit(
  record: ReviewRequestRecord,
  authConfig?: AuditAuthConfig,
  resumeInput?: { resumeUrl?: string; resumeText?: string; jobDescription?: string },
  timeoutMs = 8500,
  requestOrigin?: string | null
): Promise<{
  dispatched: boolean;
  fatalError?: string;
  queuePosition?: number;
  queueLane?: "quick" | "full";
  queueBackend?: "bullmq" | "worker-fifo";
  overloaded?: boolean;
}> {
  const workerUrl = process.env.RENDER_WORKER_URL?.trim().replace(/\/$/, "");
  const secret = process.env.RENDER_WORKER_SECRET?.trim() || "";
  const webhookUrl = `${getPublicAppUrl(requestOrigin)}/api/webhooks/worker`;
  const workerIsRemote = workerUrl
    ? !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(workerUrl)
    : false;
  const webhookIsLocal = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/i.test(webhookUrl);
  if (workerIsRemote && webhookIsLocal) {
    return { dispatched: false };
  }

  const payload = {
    requestId: record.id,
    url: record.url,
    category: record.siteCategory,
    focusQuestion: record.focusQuestion,
    auditDepth: record.auditDepth ?? "full",
    ...(record.auditMode ? { auditMode: record.auditMode } : {}),
    ...(record.simulationOptions ? { simulationOptions: record.simulationOptions } : {}),
    webhookUrl,
    callbackMeta: {
      startedAt: new Date(record.createdAt).getTime() || Date.now(),
      ...(resumeInput?.jobDescription ? { jobDescription: resumeInput.jobDescription } : {}),
    },
    ...(authConfig ? { authConfig } : {}),
    ...(record.customScenarios && record.customScenarios.length > 0
      ? { customScenarios: record.customScenarios }
      : {}),
    ...(resumeInput?.resumeUrl || resumeInput?.resumeText
      ? {
          resumeInput: {
            ...(resumeInput.resumeUrl ? { resumeUrl: resumeInput.resumeUrl } : {}),
            ...(resumeInput.resumeText ? { resumeText: resumeInput.resumeText } : {}),
          },
        }
      : {}),
  };

  // Prefer shared Redis + BullMQ distributed queue when configured
  try {
    const { isDistributedQueueConfigured, enqueueDistributedAuditJob } = await import(
      "@/lib/queue"
    );
    if (isDistributedQueueConfigured()) {
      const bullRes = await enqueueDistributedAuditJob(payload);
      if (bullRes.enqueued) {
        // Wake a scaled-to-zero Render Free worker immediately without blocking BullMQ enqueue latency
        if (workerUrl) {
          void fetch(`${workerUrl}/health`, {
            signal: AbortSignal.timeout(4500),
          }).catch(() => {});
        }
        return {
          dispatched: true,
          queuePosition: bullRes.queuePosition,
          queueLane: bullRes.lane,
          queueBackend: "bullmq",
        };
      }
    }
  } catch {
    // Fall through cleanly to direct HTTP worker dispatch if Redis temporarily unreachable
  }

  if (!workerUrl) return { dispatched: false };

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`${workerUrl}/audit-async`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(secret ? { "x-worker-secret": secret } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 202 || res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          queuePosition?: number;
          queueLane?: "quick" | "full";
        };
        return {
          dispatched: true,
          queuePosition: body.queuePosition,
          queueLane: body.queueLane,
          queueBackend: "worker-fifo",
        };
      }
      if (res.status === 503) {
        return { dispatched: false, overloaded: true };
      }
      if (res.status >= 400 && res.status < 500 && res.status !== 404) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        return {
          dispatched: false,
          fatalError: errJson.error || `Worker rejected audit request (HTTP ${res.status}).`,
        };
      }
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }

  return { dispatched: false };
}

export async function sendReportCompletionNotifications(
  report: ReportData,
  record: ReviewRequestRecord
): Promise<void> {
  const latest = await getRequest(record.id).catch(() => null);
  const alreadyEmailed = Boolean(latest?.completionEmailSentAt);
  const isGuestTrial = record.ownerEmail === "guest@sitescope.local";

  if (hasEmailDelivery() && !alreadyEmailed && !isGuestTrial) {
    const baseUrl = getPublicAppUrl();
    const reportUrl = `${baseUrl}/r/${report.slug}`;
    const s = report.diagnostics.scores;
    const highlightBox = [
      { label: "Website", value: report.targetUrl },
      { label: "Site type", value: report.siteCategory.toUpperCase() },
      ...(s
        ? [
            {
              label: "Scores",
              value: `Grade ${s.grade} · Desktop ${s.desktopScore}/10 · Mobile ${s.mobileScore}/10 · AI ${s.aiScore}/9`,
            },
          ]
        : []),
    ];

    const emailPayload = {
      to: record.ownerEmail,
      subject: `SiteScope review ready: ${report.siteTitle}${s ? ` (Grade ${s.grade})` : ""}`,
      text: `Your dual-lens review for ${report.targetUrl} is complete.\n${s ? `Scores: Grade ${s.grade} · Desktop ${s.desktopScore}/10 · Mobile ${s.mobileScore}/10 · AI ${s.aiScore}/9\n` : ""}\nOpen report: ${reportUrl}`,
      html: renderSiteScopeEmailHtml({
        eyebrow: `REVIEW COMPLETE · v${report.version}`,
        title: `${report.siteTitle} is ready to review`,
        paragraphs: [
          report.hero.lead,
          "Your interactive dual-lens human UX, accessibility, and AI readability report is ready.",
        ],
        highlightBox,
        ctaLabel: "Open full report →",
        ctaUrl: reportUrl,
      }),
    };

    const firstAttempt = await sendNotificationEmail(emailPayload).catch(() => ({
      sent: false,
    }));
    let delivered = firstAttempt.sent;
    if (!firstAttempt.sent) {
      await new Promise((r) => setTimeout(r, 1200));
      const secondAttempt = await sendNotificationEmail(emailPayload).catch(() => ({
        sent: false,
      }));
      delivered = Boolean(secondAttempt.sent);
    }
    if (delivered) {
      await updateRequest(record.id, {
        completionEmailSentAt: new Date().toISOString(),
      }).catch(() => {});
    }
  }

  // Dispatch Custom User Webhooks ("audit.completed" & optional "audit.regression")
  const baseUrl = getPublicAppUrl();
  const s = report.diagnostics.scores;
  await dispatchUserWebhooksForEvent(record.ownerEmail, "audit.completed", {
    requestId: record.id,
    reportSlug: report.slug,
    reportUrl: `${baseUrl}/r/${report.slug}`,
    targetUrl: report.targetUrl,
    version: report.version,
    projectId: report.projectId,
    scores: s,
  }).catch(() => {});

  const prevReport = report.previousReportSlug
    ? await getReportBySlug(report.previousReportSlug).catch(() => null)
    : null;

  if (prevReport) {
    const diff = verifyIssuesAcrossVersions(prevReport, report);
    if (diff.regressionCount > 0) {
      await dispatchUserWebhooksForEvent(record.ownerEmail, "audit.regression", {
        requestId: record.id,
        reportSlug: report.slug,
        reportUrl: `${baseUrl}/r/${report.slug}`,
        targetUrl: report.targetUrl,
        previousVersion: prevReport.version,
        currentVersion: report.version,
        regressionCount: diff.regressionCount,
        fixedCount: diff.fixedCount,
        unresolvedCount: diff.unresolvedCount,
      }).catch(() => {});
    }
  }

  // Evaluate Journey Monitor step status & Change Inbox items cleanly
  let journeyFailedStep:
    | { index: number; label: string; name: string }
    | undefined;
  if (record.journeyMonitorId) {
    const journey = await getJourneyMonitorById(record.journeyMonitorId).catch(
      () => null
    );
    if (journey) {
      const scenarioRes = report.diagnostics.customScenarioResults?.[0];
      const failedStep = scenarioRes?.steps.find((st) => !st.passed);
      const passed = Boolean(scenarioRes?.passed && !failedStep);
      if (failedStep) {
        journeyFailedStep = {
          index: failedStep.index,
          label: failedStep.target || failedStep.action,
          name: journey.name,
        };
      }
      await saveJourneyMonitor({
        ...journey,
        lastRunAt: new Date().toISOString(),
        lastReportSlug: report.slug,
        lastPassed: passed,
        lastFailedStepIndex: failedStep ? failedStep.index : undefined,
        lastFailedStepLabel: failedStep
          ? `${failedStep.action}: ${failedStep.target}`
          : undefined,
        lastSummary: failedStep
          ? `Failed Step ${failedStep.index + 1}: ${failedStep.detail}`
          : `All ${scenarioRes?.steps.length ?? journey.steps.length} steps passed (${report.diagnostics.scores?.grade ?? "B"})`,
      }).catch(() => {});
    }
  }

  if (!isGuestTrial) {
    const inboxEntries = buildChangeInboxEntriesFromRun({
      idFactory: () => generateId(5),
      ownerEmail: record.ownerEmail,
      previousReport: prevReport,
      currentReport: report,
      journeyFailedStep,
    });
    for (const entry of inboxEntries) {
      await saveChangeInboxItem(entry).catch(() => {});
    }
  }

  // Finalize linked Release Guardian run if initiated from PR / Deployment webhook
  const existingGuardian =
    record.guardianRunId
      ? await getReleaseGuardianRunByRequestId(record.id).catch(() => null)
      : null;
  if (existingGuardian) {
    const evaluated = evaluateReleaseGuardianRun({
      id: existingGuardian.id,
      ownerEmail: existingGuardian.ownerEmail,
      repo: existingGuardian.repo,
      branch: existingGuardian.branch,
      prNumber: existingGuardian.prNumber,
      commitSha: existingGuardian.commitSha,
      previewUrl: existingGuardian.previewUrl,
      requestId: record.id,
      previousReport: prevReport,
      currentReport: report,
      appOrigin: baseUrl,
      createdAt: existingGuardian.createdAt,
    });
    await saveReleaseGuardianRun(evaluated).catch(() => {});
  }
}

export async function runDeferredPostBrowserTasks(
  reportSlug: string,
  requestId: string
): Promise<void> {
  const [report, record] = await Promise.all([
    getReportBySlug(reportSlug).catch(() => null),
    getRequest(requestId).catch(() => null),
  ]);
  if (!report || !record) return;
  if (record.status === "Declined" || record.cancelledAt) return;

  let finalReport = report;
  if (report.diagnostics.enrichmentStatus === "enriching") {
    try {
      finalReport = await enrichSavedReportWithLlm(report);
      await saveReport(finalReport);
    } catch {
      finalReport = {
        ...report,
        diagnostics: { ...report.diagnostics, enrichmentStatus: "complete" },
      };
      await saveReport(finalReport).catch(() => {});
    }
  }

  await sendReportCompletionNotifications(finalReport, record);
}

export async function finalizeReportFromArtifacts(params: {
  record: ReviewRequestRecord;
  artifacts: AuditArtifacts;
  workerOrigin: "render" | "vercel";
  pipelineStart: number;
  completedStages: string[];
  jobDescription?: string;
  earlyHeroUrl?: string;
  deferNotificationsAndEnrichment?: boolean;
}): Promise<{ report: ReportData; updatedRequest: ReviewRequestRecord | null }> {
  const {
    record,
    artifacts,
    workerOrigin,
    pipelineStart,
    completedStages,
    jobDescription,
    earlyHeroUrl,
    deferNotificationsAndEnrichment = false,
  } = params;

  const imageUrls: Record<string, string> = {};
  const imageEntries = Object.entries(artifacts.images).filter(
    ([, buf]) => Buffer.isBuffer(buf) && buf.length > 256
  );
  const uploadImagesPromise = (async (): Promise<Record<string, string>> => {
    for (let i = 0; i < imageEntries.length; i += 16) {
      const batch = imageEntries.slice(i, i + 16);
      await Promise.all(
        batch.map(async ([key, buffer]) => {
          if (key === "desktop10" && earlyHeroUrl) {
            imageUrls[key] = earlyHeroUrl;
            return;
          }
          try {
            imageUrls[key] = await saveReportImage(record.id, key, buffer);
          } catch {
            try {
              imageUrls[key] = await saveReportImage(record.id, key, buffer);
            } catch {
              // non-fatal: ReportView handles missing URL cleanly
            }
          }
        })
      );
    }
    return imageUrls;
  })();

  const slug = slugifyReportName(artifacts.normalizedUrl, record.version);
  const skipLlm = deferNotificationsAndEnrichment && hasConfiguredLlmProvider();

  const report = await generateReportFromAudit({
    id: record.id,
    slug,
    ownerEmail: record.ownerEmail,
    category: record.siteCategory,
    reviewLevel: record.reviewLevel,
    targetRole: record.targetRole,
    focusQuestion: record.focusQuestion,
    jobDescription,
    version: record.version,
    previousReportSlug: record.previousReportSlug,
    artifacts,
    imageUrls,
    imageUrlsPromise: uploadImagesPromise,
    skipLlm,
  });

  report.diagnostics.workerOrigin = workerOrigin;
  report.diagnostics.auditDurationMs = Math.max(1000, Date.now() - pipelineStart);
  if (record.projectId) {
    report.projectId = record.projectId;
  }
  report.diagnostics.storageBackend = isMongoConfigured()
    ? "mongodb"
    : process.env.DATABASE_URL || process.env.POSTGRES_URL
      ? "postgres"
      : "local";

  if (report.diagnostics.scores) {
    report.diagnostics.benchmarking = await computeCategoryBenchmark({
      category: report.siteCategory,
      desktopScore: report.diagnostics.scores.desktopScore,
      mobileScore: report.diagnostics.scores.mobileScore,
      aiScore: report.diagnostics.scores.aiScore,
      lcpMs: report.diagnostics.webVitals?.lcpMs ?? report.diagnostics.loadTimeMs,
    }).catch(() => undefined);
  }

  if (record.previousReportSlug && report.diagnostics.changeSnapshot) {
    const prevRep = await getReportBySlug(record.previousReportSlug).catch(() => null);
    if (prevRep?.diagnostics.changeSnapshot) {
      report.diagnostics.changeDelta = detectWebsiteChangeDelta(
        prevRep.diagnostics.changeSnapshot,
        report.diagnostics.changeSnapshot
      );
    }
  }

  const latestBeforeSave = await getRequest(record.id).catch(() => null);
  if (latestBeforeSave?.status === "Declined" || latestBeforeSave?.cancelledAt) {
    return { report: undefined as unknown as ReportData, updatedRequest: latestBeforeSave };
  }

  await saveReport(report);

  const finalStages = Array.from(
    new Set([...completedStages, "Uploading screenshots & synthesizing AI critique"])
  );

  const updatedRequest = await updateRequest(record.id, {
    status: "Completed",
    progressStage: "Review complete",
    completedStages: finalStages,
    dispatchStatus: "dispatched",
    previewImageUrl: imageUrls.desktop10 || earlyHeroUrl,
    reportSlug: report.slug,
  });

  if (!deferNotificationsAndEnrichment) {
    await sendReportCompletionNotifications(report, record);
  }

  return { report, updatedRequest };
}

export async function failReviewWithEmail(params: {
  record: ReviewRequestRecord;
  message: string;
  completedStages: string[];
}): Promise<{ errorMessage: string; errorEasySummary: string }> {
  const { record, message, completedStages } = params;
  const explained = explainAuditFailure(message, record.url);
  const errorMessage = `${explained.headline}: ${explained.easyReason}`;
  const errorEasySummary = `${explained.easyReason} ${explained.whatToDo}`;

  await updateRequest(record.id, {
    status: "Failed",
    progressStage: "Review failed",
    completedStages,
    errorMessage,
    errorEasySummary,
  });

  if (hasEmailDelivery()) {
    const baseUrl = getPublicAppUrl();
    const failPayload = {
      to: record.ownerEmail,
      subject: `SiteScope review failed: ${record.url} (${explained.headline})`,
      text: `We couldn't finish auditing ${record.url}.\n\nIn Easy Words: ${explained.easyReason}\nWhat to do next: ${explained.whatToDo}\n\nRetry on Submit Desk: ${baseUrl}/submit`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "REVIEW FAILED · EXPLAINED IN EASY WORDS",
        title: explained.headline,
        paragraphs: [
          explained.easyReason,
          `What you can do: ${explained.whatToDo}`,
        ],
        highlightBox: [
          { label: "Target URL", value: record.url },
          { label: "What happened", value: explained.headline },
          { label: "Technical detail", value: explained.technicalDetail.slice(0, 180) },
        ],
        ctaLabel: "Retry on Submit Desk →",
        ctaUrl: `${baseUrl}/submit`,
      }),
    };
    const firstAttempt = await sendNotificationEmail(failPayload).catch(() => ({
      sent: false,
    }));
    if (!firstAttempt.sent) {
      await new Promise((r) => setTimeout(r, 1200));
      await sendNotificationEmail(failPayload).catch(() => {});
    }
  }

  await dispatchUserWebhooksForEvent(record.ownerEmail, "audit.failed", {
    requestId: record.id,
    targetUrl: record.url,
    version: record.version,
    projectId: record.projectId,
    headline: explained.headline,
    easyReason: explained.easyReason,
  }).catch(() => {});

  return { errorMessage, errorEasySummary };
}

export async function runReviewPipeline(
  record: ReviewRequestRecord,
  authConfig?: AuditAuthConfig,
  resumeInput?: { resumeUrl?: string; resumeText?: string; jobDescription?: string }
): Promise<ReportData | null> {
  const pipelineStart = Date.now();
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
        resumeInput,
        record.customScenarios,
        record.auditMode,
        record.simulationOptions
      );
    }

    await advanceStage("Saving screenshots & synthesizing AI critique");
    if (currentStage && !completedStages.includes(currentStage)) {
      completedStages.push(currentStage);
    }

    const { report } = await finalizeReportFromArtifacts({
      record,
      artifacts,
      workerOrigin,
      pipelineStart,
      completedStages,
      jobDescription: resumeInput?.jobDescription,
      earlyHeroUrl,
    });
    return report;
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to inspect the submitted site.";
    await failReviewWithEmail({ record, message, completedStages });
    return null;
  }
}
