import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { runReviewPipeline } from "@/lib/pipeline";
import {
  countRecentRequestsByEmail,
  generateId,
  getReportBySlug,
  listReportsByEmail,
  listRequestsByEmail,
  listSharedReportsForEmail,
  saveRequest,
} from "@/lib/storage";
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

  const [requests, reports, sharedReports] = await Promise.all([
    listRequestsByEmail(email),
    listReportsByEmail(email),
    listSharedReportsForEmail(email),
  ]);

  return NextResponse.json({ requests, reports, sharedReports });
}

export async function POST(request: Request) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  if (!isAdminEmail(email)) {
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
      targetRole?: string;
      focusQuestion?: string;
      previousReportSlug?: string;
      authConfig?: AuditAuthConfig;
    };

    const normalizedUrl = validateTargetUrl(body.url || "");
    const siteCategory: SiteCategory = VALID_CATEGORIES.includes(body.siteCategory as SiteCategory)
      ? (body.siteCategory as SiteCategory)
      : "portfolio";
    const reviewLevel: ReviewLevel = VALID_LEVELS.includes(body.reviewLevel as ReviewLevel)
      ? (body.reviewLevel as ReviewLevel)
      : "intermediate";
    const targetRole = (body.targetRole || "").trim().slice(0, 80);
    const focusQuestion = (body.focusQuestion || "").trim().slice(0, 500);

    let sanitizedAuth: AuditAuthConfig | undefined;
    if (body.authConfig && typeof body.authConfig === "object") {
      if (body.authConfig.mode === "cookie" && body.authConfig.cookieHeader?.trim()) {
        sanitizedAuth = {
          mode: "cookie",
          cookieHeader: body.authConfig.cookieHeader.trim().slice(0, 4000),
        };
      } else if (body.authConfig.mode === "bearer" && body.authConfig.bearerToken?.trim()) {
        sanitizedAuth = {
          mode: "bearer",
          bearerToken: body.authConfig.bearerToken.trim().slice(0, 2000),
        };
      } else if (
        body.authConfig.mode === "form" &&
        body.authConfig.loginEmail?.trim() &&
        body.authConfig.loginPassword
      ) {
        sanitizedAuth = {
          mode: "form",
          loginUrl: body.authConfig.loginUrl?.trim()
            ? validateTargetUrl(body.authConfig.loginUrl)
            : normalizedUrl,
          loginEmail: body.authConfig.loginEmail.trim().slice(0, 160),
          loginPassword: String(body.authConfig.loginPassword).slice(0, 200),
        };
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

    const now = new Date().toISOString();
    const record: ReviewRequestRecord = {
      id: generateId(4),
      ownerEmail: email.toLowerCase(),
      url: normalizedUrl,
      siteCategory,
      reviewLevel,
      authenticatedVisit: Boolean(sanitizedAuth),
      targetRole: targetRole || "General visitor",
      focusQuestion,
      status: "New",
      progressStage: "Queued for browser audit",
      version,
      previousReportSlug,
      createdAt: now,
      updatedAt: now,
    };

    await saveRequest(record);

    // Keep serverless container alive on Vercel Fluid Compute until Playwright + AI audit finishes
    // Pass sanitizedAuth purely in memory so credentials are never saved to MongoDB/Postgres
    after(async () => {
      await runReviewPipeline(record, sanitizedAuth);
    });

    return NextResponse.json({ request: record }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
