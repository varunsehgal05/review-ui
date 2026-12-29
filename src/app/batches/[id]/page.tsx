import Link from "next/link";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  getBatchAudit,
  getReportBySlug,
  getRequestsByIds,
} from "@/lib/storage";
import { BatchDetailClient } from "@/components/BatchDetailClient";

export const dynamic = "force-dynamic";

export default async function BatchDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  const email = session?.user?.email ?? null;
  const { id } = await params;

  const batch = await getBatchAudit(id);
  if (!batch) {
    return (
      <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center p-6">
        <div className="max-w-md space-y-4">
          <h1 className="editorial-h1 text-[36px]">Batch not found</h1>
          <Link href="/submit" className="text-[#394982] underline">
            Back to Review desk →
          </Link>
        </div>
      </div>
    );
  }

  if (
    !email ||
    (batch.ownerEmail.toLowerCase() !== email.toLowerCase() && !isAdminEmail(email))
  ) {
    return (
      <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center p-6">
        <div className="max-w-md space-y-4">
          <h1 className="editorial-h1 text-[36px]">Sign in required</h1>
          <Link
            href={`/submit?callbackUrl=${encodeURIComponent(`/batches/${id}`)}`}
            className="inline-block rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px]"
          >
            Sign in to view batch ↗
          </Link>
        </div>
      </div>
    );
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

  const summary = {
    total: requests.length,
    completed: requests.filter((r) => r.status === "Completed").length,
    active: requests.filter((r) => r.status === "New" || r.status === "Reviewing").length,
    failed: requests.filter((r) => r.status === "Failed").length,
    cancelled: requests.filter((r) => r.status === "Declined").length,
  };

  return (
    <BatchDetailClient
      initialBatch={batch}
      initialSummary={summary}
      initialItems={items}
    />
  );
}
