import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isEmailDeliveryConfigured, sendNotificationEmail } from "@/lib/mailer";
import { getReportBySlug, updateReportSharing } from "@/lib/storage";
import type { ReportVisibility } from "@/types/review";

const VALID_VISIBILITY: ReportVisibility[] = ["private", "authenticated", "public"];

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { slug } = await context.params;
  const existing = await getReportBySlug(slug);
  if (!existing) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }

  if (existing.ownerEmail.toLowerCase() !== email.toLowerCase()) {
    return NextResponse.json(
      { error: "Only the report owner can change sharing settings." },
      { status: 403 }
    );
  }

  try {
    const body = (await request.json()) as {
      visibility?: ReportVisibility;
      addEmail?: string;
      removeEmail?: string;
    };

    let nextShared = [...(existing.sharedWith ?? [])];

    if (body.addEmail) {
      const candidate = body.addEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
        return NextResponse.json(
          { error: "Please enter a valid email address to invite." },
          { status: 400 }
        );
      }
      if (candidate === existing.ownerEmail.toLowerCase()) {
        return NextResponse.json(
          { error: "You already own this report." },
          { status: 400 }
        );
      }
      if (!nextShared.includes(candidate)) {
        nextShared.push(candidate);
      }
    }

    if (body.removeEmail) {
      const toRemove = body.removeEmail.trim().toLowerCase();
      nextShared = nextShared.filter((e) => e.toLowerCase() !== toRemove);
    }

    const nextVisibility: ReportVisibility =
      body.visibility && VALID_VISIBILITY.includes(body.visibility)
        ? body.visibility
        : (existing.visibility ?? "private");

    const updated = await updateReportSharing({
      slug,
      ownerEmail: email,
      visibility: nextVisibility,
      sharedWith: nextShared,
    });

    if (!updated) {
      return NextResponse.json({ error: "Could not update sharing." }, { status: 500 });
    }

    let emailSent = false;
    if (body.addEmail && isEmailDeliveryConfigured) {
      const origin =
        request.headers.get("origin") ||
        process.env.AUTH_URL ||
        "http://localhost:3000";
      const result = await sendNotificationEmail({
        to: body.addEmail.trim().toLowerCase(),
        subject: `${email} shared a SiteScope review with you`,
        text: `${email} invited you to view the SiteScope review for ${updated.siteTitle} (${updated.targetUrl}).\n\nOpen report: ${origin}/r/${updated.slug}`,
      });
      emailSent = result.sent;
    }

    return NextResponse.json({
      slug: updated.slug,
      visibility: updated.visibility ?? "private",
      sharedWith: updated.sharedWith ?? [],
      emailSent,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to update sharing settings." },
      { status: 500 }
    );
  }
}
