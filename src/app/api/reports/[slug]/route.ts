import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { getReportBySlug } from "@/lib/storage";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const report = await getReportBySlug(slug);
  if (!report) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const session = await auth();
  const userEmail = session?.user?.email?.toLowerCase() ?? null;
  const visibility = report.visibility ?? "private";
  const isOwner = Boolean(userEmail && userEmail === report.ownerEmail.toLowerCase());
  const isInvited = Boolean(
    userEmail &&
      (report.sharedWith ?? []).map((e) => e.toLowerCase()).includes(userEmail)
  );
  const authorized =
    visibility === "public" ||
    (visibility === "authenticated" && Boolean(userEmail)) ||
    isOwner ||
    isInvited ||
    isAdminEmail(userEmail);

  if (!authorized) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json({
    enrichmentStatus: report.diagnostics.enrichmentStatus ?? "complete",
    analysisEngine: report.diagnostics.analysisEngine,
    report,
  });
}
