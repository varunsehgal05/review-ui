import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import { getReportBySlug, updateReportSharing } from "@/lib/storage";
import type { ReportVisibility } from "@/types/review";

const VALID_VISIBILITY: ReportVisibility[] = ["private", "authenticated", "public"];

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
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
    if (hasDangerousObjectKey(body)) {
      return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
    }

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
    if (body.addEmail && hasEmailDelivery()) {
      const invitedEmail = body.addEmail.trim().toLowerCase();
      const origin = getPublicAppUrl(request.headers.get("origin"));
      const reportUrl = `${origin}/r/${updated.slug}`;
      const result = await sendNotificationEmail({
        to: invitedEmail,
        subject: `${email} shared a SiteScope review with you: ${updated.siteTitle}`,
        text: `${email} invited you to view the SiteScope review for ${updated.siteTitle} (${updated.targetUrl}).\n\nOpen report: ${reportUrl}`,
        html: renderSiteScopeEmailHtml({
          eyebrow: "SHARED REVIEW INVITATION",
          title: `${updated.siteTitle} was shared with you`,
          paragraphs: [
            `${email} invited you to inspect their SiteScope UX and AI readability review.`,
          ],
          highlightBox: [
            { label: "Website", value: updated.targetUrl },
            { label: "Shared by", value: email },
          ],
          ctaLabel: "Open shared report →",
          ctaUrl: reportUrl,
        }),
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
