import { after, NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { runReviewPipeline } from "@/lib/pipeline";
import { checkUserReviewQuota } from "@/lib/quotas";
import {
  countRecentRequestsByEmail,
  generateId,
  getReportBySlug,
  getRequest,
  saveReport,
  saveRequest,
  verifyApiKey,
} from "@/lib/storage";
import type {
  ReportData,
  ReportVisibility,
  ReviewRequestRecord,
  SiteCategory,
} from "@/types/review";

export const maxDuration = 300;

const VALID_CATEGORIES: SiteCategory[] = ["portfolio", "saas", "landing", "webapp", "other"];

function extractBearer(request: Request): string | null {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim();
}

function buildPrMarkdown(report: ReportData, origin: string): string {
  const scores = report.diagnostics.scores;
  const vitals = report.diagnostics.webVitals;
  const rh = report.diagnostics.runtimeHealth;
  const ai = report.diagnostics.aiDiscovery;
  return [
    `### SiteScope Dual-Lens Audit — **${report.siteTitle}**`,
    `- **Grade:** \`${scores?.grade ?? "B"}\` | **Desktop UX:** \`${scores?.desktopScore ?? 0}/10\` | **Mobile UX:** \`${scores?.mobileScore ?? 0}/10\` | **AI Readability:** \`${scores?.aiScore ?? 0}/9\``,
    vitals
      ? `- **Web Vitals:** LCP \`${vitals.lcpMs}ms\` · FCP \`${vitals.fcpMs}ms\` · CLS \`${vitals.cls}\`${rh ? ` · Transfer \`${rh.totalTransferKb}KB\`` : ""}`
      : "",
    `- **Axe-core:** \`${report.diagnostics.axeDesktopViolations}\` desktop / \`${report.diagnostics.axeMobileViolations}\` mobile issues${rh ? ` · **Broken images:** \`${rh.brokenImages.length}\` · **Runtime errors:** \`${rh.consoleErrors.length + rh.pageErrors.length}\`` : ""}`,
    ai ? `- **AI Crawler Readiness:** \`/llms.txt\` ${ai.hasLlmsTxt ? "✓" : "missing"} · \`robots.txt\` ${ai.hasRobotsTxt ? "✓" : "—"} · JSON-LD ${ai.jsonLdTypes.length > 0 ? ai.jsonLdTypes.join(", ") : "none"}` : "",
    `- **Full Interactive Report:** ${origin}/r/${report.slug}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function GET(request: Request) {
  const rawKey = extractBearer(request);
  const keyRecord = rawKey ? await verifyApiKey(rawKey) : null;
  if (!keyRecord) {
    return NextResponse.json({ error: "Invalid or missing API key." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") || "";
  if (!id) {
    return NextResponse.json({ error: "Missing ?id= parameter." }, { status: 400 });
  }

  const record = await getRequest(id);
  if (!record || record.ownerEmail.toLowerCase() !== keyRecord.ownerEmail.toLowerCase()) {
    return NextResponse.json({ error: "Audit not found." }, { status: 404 });
  }

  const report =
    record.status === "Completed" && record.reportSlug
      ? await getReportBySlug(record.reportSlug)
      : null;

  const origin =
    request.headers.get("origin") ||
    process.env.AUTH_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://sitescope.runs-on.dev");

  return NextResponse.json({
    id: record.id,
    status: record.status,
    progressStage: record.progressStage,
    reportUrl: report ? `${origin}/r/${report.slug}` : undefined,
    scorecard: report?.diagnostics.scores,
    webVitals: report?.diagnostics.webVitals,
    axe: report
      ? {
          desktop: report.diagnostics.axeDesktopViolations,
          mobile: report.diagnostics.axeMobileViolations,
        }
      : undefined,
    markdownSummary: report ? buildPrMarkdown(report, origin) : undefined,
  });
}

export async function POST(request: Request) {
  const rawKey = extractBearer(request);
  const keyRecord = rawKey ? await verifyApiKey(rawKey) : null;
  if (!keyRecord) {
    return NextResponse.json({ error: "Invalid or missing API key." }, { status: 401 });
  }

  if (!isAdminEmail(keyRecord.ownerEmail)) {
    const quota = await checkUserReviewQuota(keyRecord.ownerEmail, 1);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.error || "Free account limit reached (max 5 site reviews)." },
        { status: 429 }
      );
    }
  }

  const recentCount = await countRecentRequestsByEmail(keyRecord.ownerEmail, 60);
  if (!isAdminEmail(keyRecord.ownerEmail) && recentCount >= 20) {
    return NextResponse.json(
      { error: "API rate limit reached (20 audits/hour)." },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      url?: string;
      siteCategory?: SiteCategory;
      reviewLevel?: "beginner" | "intermediate" | "senior" | "flagship";
      targetRole?: string;
      focusQuestion?: string;
      visibility?: ReportVisibility;
      waitForResult?: boolean;
    };

    const normalizedUrl = validateTargetUrl(body.url || "");
    const siteCategory: SiteCategory = VALID_CATEGORIES.includes(body.siteCategory as SiteCategory)
      ? (body.siteCategory as SiteCategory)
      : "webapp";
    const reviewLevel = ["beginner", "intermediate", "senior", "flagship"].includes(
      String(body.reviewLevel)
    )
      ? (body.reviewLevel as "beginner" | "intermediate" | "senior" | "flagship")
      : "intermediate";

    const now = new Date().toISOString();
    const record: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: keyRecord.ownerEmail.toLowerCase(),
      url: normalizedUrl,
      siteCategory,
      reviewLevel,
      targetRole: (body.targetRole || "").trim().slice(0, 80) || "PR Preview Reviewer",
      focusQuestion: (body.focusQuestion || "").trim().slice(0, 500),
      status: "New",
      progressStage: "Queued via v1 API",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await saveRequest(record);

    const origin =
      request.headers.get("origin") ||
      process.env.AUTH_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://sitescope.runs-on.dev");

    if (body.waitForResult) {
      const report = await runReviewPipeline(record);
      if (!report) {
        return NextResponse.json(
          { id: record.id, status: "Failed", error: "Audit execution failed." },
          { status: 500 }
        );
      }
      if (body.visibility && ["private", "authenticated", "public"].includes(body.visibility)) {
        await saveReport({ ...report, visibility: body.visibility });
      }
      return NextResponse.json(
        {
          id: record.id,
          status: "Completed",
          slug: report.slug,
          reportUrl: `${origin}/r/${report.slug}`,
          scorecard: report.diagnostics.scores,
          webVitals: report.diagnostics.webVitals,
          axe: {
            desktop: report.diagnostics.axeDesktopViolations,
            mobile: report.diagnostics.axeMobileViolations,
          },
          markdownSummary: buildPrMarkdown(report, origin),
        },
        { status: 201 }
      );
    }

    after(async () => {
      const report = await runReviewPipeline(record);
      if (
        report &&
        body.visibility &&
        ["private", "authenticated", "public"].includes(body.visibility)
      ) {
        await saveReport({ ...report, visibility: body.visibility });
      }
    });

    return NextResponse.json(
      {
        id: record.id,
        status: "New",
        statusUrl: `${origin}/api/v1/audit?id=${record.id}`,
      },
      { status: 202 }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
