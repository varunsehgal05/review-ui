import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { validateTargetUrl } from "@/lib/auditor";
import { dispatchAsyncWorkerAudit, runReviewPipeline } from "@/lib/pipeline";
import { verifySameOrigin } from "@/lib/security";
import {
  deleteMonitorById,
  generateId,
  listAllMonitors,
  listMonitorsByEmail,
  saveMonitor,
  saveRequest,
} from "@/lib/storage";
import type {
  ReviewLevel,
  ReviewRequestRecord,
  ScheduledMonitor,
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

  const monitors = isAdminEmail(email)
    ? await listAllMonitors()
    : await listMonitorsByEmail(email);

  return NextResponse.json({ monitors });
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

  try {
    const body = (await request.json()) as {
      url?: string;
      siteCategory?: SiteCategory;
      reviewLevel?: ReviewLevel;
      targetRole?: string;
      frequency?: "daily" | "weekly";
    };

    const normalizedUrl = validateTargetUrl(body.url || "");
    const siteCategory: SiteCategory = VALID_CATEGORIES.includes(body.siteCategory as SiteCategory)
      ? (body.siteCategory as SiteCategory)
      : "portfolio";
    const reviewLevel: ReviewLevel = VALID_LEVELS.includes(body.reviewLevel as ReviewLevel)
      ? (body.reviewLevel as ReviewLevel)
      : "intermediate";
    const frequency = body.frequency === "daily" ? "daily" : "weekly";

    const monitor: ScheduledMonitor = {
      id: generateId(4),
      ownerEmail: email.toLowerCase(),
      url: normalizedUrl,
      siteCategory,
      reviewLevel,
      targetRole: (body.targetRole || "").trim().slice(0, 80) || "General visitor",
      frequency,
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    await saveMonitor(monitor);
    return NextResponse.json({ monitor }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid monitor URL";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      id?: string;
      enabled?: boolean;
      runNow?: boolean;
    };
    const monitors = isAdminEmail(email)
      ? await listAllMonitors()
      : await listMonitorsByEmail(email);
    const target = monitors.find((m) => m.id === body.id);
    if (!target) {
      return NextResponse.json({ error: "Monitor not found." }, { status: 404 });
    }

    if (typeof body.enabled === "boolean") {
      const updated: ScheduledMonitor = { ...target, enabled: body.enabled };
      await saveMonitor(updated);
      return NextResponse.json({ monitor: updated });
    }

    if (body.runNow) {
      const now = new Date().toISOString();
      const record: ReviewRequestRecord = {
        id: generateId(4),
        ownerEmail: target.ownerEmail,
        url: target.url,
        siteCategory: target.siteCategory,
        reviewLevel: target.reviewLevel ?? "intermediate",
        targetRole: target.targetRole,
        focusQuestion: `Scheduled ${target.frequency} monitor check`,
        status: "New",
        progressStage: "Queued from monitor",
        version: target.lastReportSlug ? 2 : 1,
        previousReportSlug: target.lastReportSlug,
        createdAt: now,
        updatedAt: now,
      };
      await saveRequest(record);

      const reqOrigin = (() => {
        try {
          return new URL(request.url).origin;
        } catch {
          return undefined;
        }
      })();
      after(async () => {
        const remote = await dispatchAsyncWorkerAudit(
          record,
          undefined,
          undefined,
          12000,
          reqOrigin
        );
        if (remote.dispatched) return;
        const report = await runReviewPipeline(record);
        if (report) {
          await saveMonitor({
            ...target,
            lastRunAt: new Date().toISOString(),
            lastReportSlug: report.slug,
            lastAxeCount: report.diagnostics.axeDesktopViolations,
          });
        }
      });

      return NextResponse.json({ request: record, monitor: target });
    }

    return NextResponse.json({ monitor: target });
  } catch {
    return NextResponse.json({ error: "Failed to update monitor." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") || "";
  const monitors = isAdminEmail(email)
    ? await listAllMonitors()
    : await listMonitorsByEmail(email);
  const target = monitors.find((m) => m.id === id);
  if (!target) {
    return NextResponse.json({ error: "Monitor not found." }, { status: 404 });
  }

  await deleteMonitorById(id);
  return NextResponse.json({ ok: true });
}
