import Link from "next/link";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { getCloudStackStatus } from "@/lib/cloud-status";
import {
  listAllMonitors,
  listAllReports,
  listAllRequests,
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
              ? `Signed in as ${email}, which is not listed as an admin account.`
              : "Sign in with an authorized admin email to manage reviews, edit reports in Studio, and inspect users."}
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

  const [requests, reports, users, monitors, cloudStatus] = await Promise.all([
    listAllRequests(150),
    listAllReports(150),
    listAllUsers(150),
    listAllMonitors(),
    getCloudStackStatus(true),
  ]);

  return (
    <AdminClient
      adminEmail={email}
      initialRequests={requests}
      initialReports={reports}
      initialUsers={users}
      initialMonitors={monitors}
      cloudStatus={cloudStatus}
    />
  );
}
