import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  getBatchAudit,
  getReportBySlug,
  getRequestsByIds,
} from "@/lib/storage";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const batch = await getBatchAudit(id);
  if (!batch) {
    return NextResponse.json({ error: "Batch audit not found." }, { status: 404 });
  }
  if (
    batch.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const requests = await getRequestsByIds(batch.requestIds);
  const completedReports = await Promise.all(
    requests
      .filter((r) => r.status === "Completed" && r.reportSlug)
      .map((r) => getReportBySlug(r.reportSlug!))
  );
  const reportsBySlug = new Map(
    completedReports.filter((rep): rep is NonNullable<typeof rep> => Boolean(rep)).map((rep) => [rep.slug, rep])
  );

  const items = requests.map((r) => {
    const rep = r.reportSlug ? reportsBySlug.get(r.reportSlug) : undefined;
    return {
      requestId: r.id,
      url: r.url,
      status: r.status,
      progressStage: r.progressStage,
      queuePosition: r.queuePosition,
      reportSlug: r.reportSlug,
      grade: rep?.diagnostics.scores?.grade,
      desktopScore: rep?.diagnostics.scores?.desktopScore,
      mobileScore: rep?.diagnostics.scores?.mobileScore,
      aiScore: rep?.diagnostics.scores?.aiScore,
      errorMessage: r.errorMessage,
    };
  });

  return NextResponse.json({
    batch,
    summary: {
      total: requests.length,
      completed: requests.filter((r) => r.status === "Completed").length,
      active: requests.filter((r) => r.status === "New" || r.status === "Reviewing").length,
      failed: requests.filter((r) => r.status === "Failed").length,
      cancelled: requests.filter((r) => r.status === "Declined").length,
    },
    items,
  });
}
