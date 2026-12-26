import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { SAMPLE_REPORT, SAMPLE_REPORT_SLUG } from "@/lib/seed-sample";
import { getReportBySlug } from "@/lib/storage";
import { ReportView } from "@/components/ReportView";

export const dynamic = "force-dynamic";

export default async function ReportPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await auth();
  const userEmail = session?.user?.email ?? null;

  if (slug === SAMPLE_REPORT_SLUG) {
    return <ReportView report={SAMPLE_REPORT} userEmail={userEmail} />;
  }

  const report = await getReportBySlug(slug);
  if (!report) {
    notFound();
  }

  const authorized =
    userEmail &&
    userEmail.toLowerCase() === report.ownerEmail.toLowerCase();

  if (!authorized) {
    return (
      <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center px-6">
        <div className="max-w-[440px] w-full border-t-2 border-[#141b33] pt-6 space-y-5">
          <p className="font-eyebrow text-[#394982]">PRIVATE REVIEW</p>
          <h1 className="editorial-h1 text-[38px] text-[#141b33]">
            This account can’t open this review.
          </h1>
          <p className="text-[15px] text-[#4a5572]">
            {userEmail
              ? `Signed in as ${userEmail}, which does not match the account that submitted this report.`
              : "Sign in with the account that submitted this review to unlock the report."}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/submit"
              className="rounded-full bg-[#141b33] text-[#faf9f4] px-6 py-3 text-[14px] font-medium hover:bg-[#1f2a4d]"
            >
              Sign in or switch account ↗
            </Link>
            <Link
              href="/r/portfolio-review-varun-sehgal#review"
              className="rounded-full border border-[#cbd0de] px-5 py-3 text-[14px] text-[#141b33] hover:bg-[#eef1f8]"
            >
              View sample report
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <ReportView report={report} userEmail={userEmail} />;
}
