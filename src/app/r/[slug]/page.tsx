import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { getWeeklyPostEligibility } from "@/lib/leaderboard";
import { SAMPLE_REPORT, SAMPLE_REPORT_SLUG } from "@/lib/seed-sample";
import {
  ensureUserProfile,
  getLastLeaderboardPostAtForUser,
  getLeaderboardEntryBySlug,
  getReportBySlug,
  listCommentsBySlug,
} from "@/lib/storage";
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
  const userName = session?.user?.name ?? null;
  const adminAccess = isAdminEmail(userEmail);

  if (slug === SAMPLE_REPORT_SLUG) {
    const [sampleComments, ownerProfile, existingLeaderboard] = await Promise.all([
      listCommentsBySlug(SAMPLE_REPORT_SLUG),
      ensureUserProfile(SAMPLE_REPORT.ownerEmail, "Varun Sehgal").catch(() => null),
      getLeaderboardEntryBySlug(SAMPLE_REPORT_SLUG),
    ]);
    return (
      <ReportView
        report={SAMPLE_REPORT}
        userEmail={userEmail}
        userName={userName}
        isOwner={false}
        isAdmin={adminAccess}
        initialComments={sampleComments}
        previousReport={null}
        ownerHandle={ownerProfile?.handle}
        initialLeaderboardEntry={existingLeaderboard}
      />
    );
  }

  const report = await getReportBySlug(slug);
  if (!report) {
    notFound();
  }

  const visibility = report.visibility ?? "private";
  const normalizedUser = userEmail?.toLowerCase() ?? null;
  const isOwner = Boolean(
    normalizedUser && normalizedUser === report.ownerEmail.toLowerCase()
  );
  const isInvited = Boolean(
    normalizedUser &&
      (report.sharedWith ?? [])
        .map((e) => e.toLowerCase())
        .includes(normalizedUser)
  );

  const authorized =
    visibility === "public" ||
    (visibility === "authenticated" && Boolean(normalizedUser)) ||
    isOwner ||
    isInvited ||
    adminAccess;

  if (!authorized) {
    const callbackUrl = `/r/${slug}`;
    return (
      <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center px-6">
        <div className="max-w-[460px] w-full border-t-2 border-[#141b33] pt-6 space-y-5">
          <p className="font-eyebrow text-[#394982]">
            {visibility === "authenticated" ? "SIGN IN REQUIRED" : "SHARED REVIEW"}
          </p>
          <h1 className="editorial-h1 text-[38px] text-[#141b33]">
            {userEmail
              ? "This account can’t open this review."
              : "Sign in to view this review."}
          </h1>
          <p className="text-[15px] text-[#4a5572]">
            {userEmail
              ? `Signed in as ${userEmail}. Ask ${report.ownerEmail} to invite your email or switch to an authorized account.`
              : "This review is private or shared with invited accounts. Sign in or create an account with the invited email to unlock it."}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href={`/submit?callbackUrl=${encodeURIComponent(callbackUrl)}`}
              className="rounded-full bg-[#141b33] text-[#faf9f4] px-6 py-3 text-[14px] font-medium hover:bg-[#1f2a4d]"
            >
              {userEmail ? "Switch account ↗" : "Sign in to open ↗"}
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

  const [
    initialComments,
    previousReport,
    ownerProfile,
    existingLeaderboard,
    lastPostAt,
  ] = await Promise.all([
    listCommentsBySlug(slug),
    report.previousReportSlug ? getReportBySlug(report.previousReportSlug) : null,
    ensureUserProfile(report.ownerEmail, report.siteNameFirst).catch(() => null),
    getLeaderboardEntryBySlug(slug),
    isOwner || adminAccess
      ? getLastLeaderboardPostAtForUser(report.ownerEmail)
      : Promise.resolve(null),
  ]);

  return (
    <ReportView
      report={report}
      userEmail={userEmail}
      userName={userName}
      isOwner={isOwner}
      isAdmin={adminAccess}
      initialComments={initialComments}
      previousReport={previousReport}
      ownerHandle={ownerProfile?.handle}
      ownerLinkedinUrl={ownerProfile?.linkedinUrl}
      ownerGithubUrl={ownerProfile?.githubUrl}
      initialLeaderboardEntry={existingLeaderboard}
      initialWeeklyEligibility={
        isOwner || adminAccess ? getWeeklyPostEligibility(lastPostAt) : undefined
      }
    />
  );
}
