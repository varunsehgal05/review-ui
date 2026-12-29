import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { validateTargetUrl } from "@/lib/auditor";
import { checkSafeFields } from "@/lib/moderation";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import {
  generateId,
  listBatchesByEmail,
  listProjectsByEmail,
  listReportsByEmail,
  saveProject,
} from "@/lib/storage";
import type { AuditProjectRecord, SiteCategory } from "@/types/review";

const VALID_CATEGORIES: SiteCategory[] = ["portfolio", "saas", "landing", "webapp", "other"];

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [projects, reports, batches] = await Promise.all([
    listProjectsByEmail(email),
    listReportsByEmail(email),
    listBatchesByEmail(email),
  ]);

  const enriched = projects.map((proj) => {
    const matchingReports = reports.filter((r) => {
      if (r.projectId === proj.id) return true;
      if (proj.primaryDomain) {
        return r.siteHost.toLowerCase() === proj.primaryDomain.toLowerCase();
      }
      return false;
    });
    const scores = matchingReports
      .map((r) => r.diagnostics.scores)
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const avgDesktop = scores.length
      ? Number((scores.reduce((s, x) => s + x.desktopScore, 0) / scores.length).toFixed(1))
      : null;
    const avgMobile = scores.length
      ? Number((scores.reduce((s, x) => s + x.mobileScore, 0) / scores.length).toFixed(1))
      : null;
    const avgAi = scores.length
      ? Number((scores.reduce((s, x) => s + x.aiScore, 0) / scores.length).toFixed(1))
      : null;
    return {
      ...proj,
      reportsCount: matchingReports.length,
      batchesCount: batches.filter((b) => b.projectId === proj.id).length,
      avgDesktop,
      avgMobile,
      avgAi,
      latestReportSlug: matchingReports[0]?.slug,
    };
  });

  return NextResponse.json({ projects: enriched });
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

  let body: {
    name?: string;
    description?: string;
    primaryDomain?: string;
    siteCategory?: SiteCategory;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const name = (body.name || "").trim().slice(0, 80);
  if (name.length < 2) {
    return NextResponse.json(
      { error: "Project name must be at least 2 characters." },
      { status: 400 }
    );
  }
  const description = (body.description || "").trim().slice(0, 300);
  const mod = checkSafeFields([
    { label: "project name", value: name },
    { label: "description", value: description },
  ]);
  if (!mod.safe) {
    return NextResponse.json({ error: mod.reason }, { status: 400 });
  }

  let primaryDomain: string | undefined;
  if (body.primaryDomain?.trim()) {
    try {
      const normalized = validateTargetUrl(body.primaryDomain);
      primaryDomain = new URL(normalized).hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      return NextResponse.json(
        { error: "Primary domain must be a valid website URL or hostname." },
        { status: 400 }
      );
    }
  }

  const now = new Date().toISOString();
  const project: AuditProjectRecord = {
    id: `proj_${generateId(5)}`,
    ownerEmail: email.toLowerCase(),
    name,
    description: description || undefined,
    primaryDomain,
    siteCategory: VALID_CATEGORIES.includes(body.siteCategory as SiteCategory)
      ? (body.siteCategory as SiteCategory)
      : "portfolio",
    createdAt: now,
    updatedAt: now,
  };

  await saveProject(project);
  return NextResponse.json({ project }, { status: 201 });
}
