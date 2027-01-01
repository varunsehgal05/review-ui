import Link from "next/link";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { computeProductAnalyticsSnapshot } from "@/lib/analytics";
import { getCloudStackStatus } from "@/lib/cloud-status";
import {
  listAllBans,
  listAllComments,
  listAllFeedback,
  listAllJourneyMonitors,
  listAllMonitors,
  listAllReleaseGuardianRuns,
  listAllReports,
  listAllRequests,
  listAllTelemetry,
  listAllUsers,
} from "@/lib/storage";
import { AdminClient } from "@/components/AdminClient";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await auth();
  const email = session?.user?.email ?? null;

  if (!email || !isAdminEmail(email)) {
    return (
      <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center px-6">
        <div className="max-w-[460px] w-full border-t-2 border-[#141b33] pt-6 space-y-5">
          <p className="font-eyebrow text-[#394982]">ADMIN DESK</p>
          <h1 className="editorial-h1 text-[40px] text-[#141b33]">
            Admin access <em className="editorial-em">required.</em>
          </h1>
          <p className="text-[15px] text-[#4a5572]">
            {email
              ? `Signed in as ${email}. Only varun.sehgal02@gmail.com can access the Admin Desk.`
              : "Sign in with Google or email & password as varun.sehgal02@gmail.com to open Admin Desk."}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/submit?callbackUrl=/admin"
              className="rounded-full bg-[#141b33] text-[#faf9f4] px-6 py-3 text-[14px] font-medium hover:bg-[#1f2a4d]"
            >
              {email ? "Switch account ↗" : "Sign in to Admin Desk ↗"}
            </Link>
            <Link
              href="/"
              className="rounded-full border border-[#cbd0de] px-5 py-3 text-[14px] text-[#141b33] hover:bg-[#eef1f8]"
            >
              Back home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const [requests, reports, users, monitors, journeys, guardianRuns, feedback, comments, cloudStatus, bans, telemetry] =
    await Promise.all([
      listAllRequests(250),
      listAllReports(250),
      listAllUsers(250),
      listAllMonitors(),
      listAllJourneyMonitors(),
      listAllReleaseGuardianRuns(),
      listAllFeedback(200),
      listAllComments(200),
      getCloudStackStatus(true),
      listAllBans(300),
      listAllTelemetry(400),
    ]);

  const productAnalytics = computeProductAnalyticsSnapshot({
    totalUsers: users.length,
    requests,
    reports,
    monitors,
    journeys,
    guardianRuns,
  });

  return (
    <AdminClient
      adminEmail={email}
      initialRequests={requests}
      initialReports={reports}
      initialUsers={users}
      initialMonitors={monitors}
      initialFeedback={feedback}
      initialComments={comments}
      initialBans={bans}
      initialTelemetry={telemetry}
      cloudStatus={cloudStatus}
      productAnalytics={productAnalytics}
    />
  );
}
