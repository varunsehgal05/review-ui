import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { SAMPLE_REPORT, SAMPLE_REPORT_SLUG } from "@/lib/seed-sample";
import { getReportBySlug } from "@/lib/storage";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const report =
    slug === SAMPLE_REPORT_SLUG ? SAMPLE_REPORT : await getReportBySlug(slug);
  if (!report) {
    return new NextResponse("Not found", { status: 404 });
  }

  const visibility = report.visibility ?? "private";
  const isPublic = slug === SAMPLE_REPORT_SLUG || visibility === "public";
  if (!isPublic) {
    const session = await auth();
    const userEmail = session?.user?.email?.trim().toLowerCase() ?? null;
    const isOwner = Boolean(
      userEmail && userEmail === report.ownerEmail.toLowerCase()
    );
    const isInvited = Boolean(
      userEmail &&
        (report.sharedWith ?? []).map((e) => e.toLowerCase()).includes(userEmail)
    );
    const allowed =
      (visibility === "authenticated" && Boolean(userEmail)) ||
      isOwner ||
      isInvited ||
      isAdminEmail(userEmail);
    if (!allowed) {
      return new NextResponse("Not found", { status: 404 });
    }
  }

  const d = report.diagnostics.scores?.desktopScore ?? 7;
  const m = report.diagnostics.scores?.mobileScore ?? 7;
  const ai = report.diagnostics.scores?.aiScore ?? 6;
  const grade = report.diagnostics.scores?.grade ?? "B";
  const pct = Math.min(100, Math.round(((d + m + (ai / 9) * 10) / 30) * 100));
  const dateStr = new Date(report.createdAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const leftText = `SiteScope · ${report.siteHost.slice(0, 26)}`;
  const rightText = `Grade ${grade} (${pct}/100) · ${dateStr}`;
  const leftWidth = Math.max(135, leftText.length * 7 + 20);
  const rightWidth = Math.max(150, rightText.length * 7 + 20);
  const totalWidth = leftWidth + rightWidth;
  const rightColor =
    pct >= 80 ? "#245c4b" : pct >= 60 ? "#394982" : "#963c29";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="28" role="img" aria-label="${escapeXml(leftText)}: ${escapeXml(rightText)}">
  <rect width="${leftWidth}" height="28" rx="6" fill="#141b33"/>
  <rect x="${leftWidth - 4}" width="${rightWidth + 4}" height="28" rx="6" fill="${rightColor}"/>
  <rect x="${leftWidth - 4}" width="8" height="28" fill="${rightColor}"/>
  <g fill="#faf9f4" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11" font-weight="600">
    <text x="${Math.round(leftWidth / 2)}" y="18" text-anchor="middle">${escapeXml(leftText)}</text>
    <text x="${leftWidth + Math.round(rightWidth / 2)}" y="18" text-anchor="middle" fill="#f5d565">${escapeXml(rightText)}</text>
  </g>
</svg>`;

  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": isPublic ? "public, max-age=300" : "private, no-store",
    },
  });
}
