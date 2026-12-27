import Link from "next/link";
import { headers } from "next/headers";
import { ShieldAlert } from "lucide-react";
import { auth } from "@/lib/auth";
import { checkAccessBan, deriveWifiSubnet } from "@/lib/bans";

export const dynamic = "force-dynamic";

export default async function BannedPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; reason?: string }>;
}) {
  const [{ id, reason }, session, hdrs] = await Promise.all([
    searchParams,
    auth(),
    headers(),
  ]);

  const email = session?.user?.email?.trim().toLowerCase() ?? null;
  const xff = hdrs.get("x-forwarded-for");
  const ip = xff ? xff.split(",")[0]?.trim() || null : hdrs.get("x-real-ip");
  const cookieHeader = hdrs.get("cookie") || "";
  const parseCookie = (name: string) => {
    const m = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]).trim() : null;
  };

  const banCheck = await checkAccessBan({
    email,
    ip,
    wifiSubnet: deriveWifiSubnet(ip),
    systemFingerprint: parseCookie("ss_fp"),
    deviceTokenId: parseCookie("ss_sys_id"),
  });

  const activeBan = banCheck.ban;

  return (
    <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center px-6 py-12">
      <div className="max-w-[560px] w-full rounded-[20px] border-2 border-[#963c29] bg-[#fffefa] p-7 sm:p-9 shadow-lg space-y-5">
        <div className="inline-flex items-center gap-2 rounded-full bg-[#fce8e6] border border-[#e6beb7] text-[#963c29] px-3.5 py-1 font-mono-meta text-[11px] uppercase font-semibold">
          <ShieldAlert className="w-4 h-4" aria-hidden="true" />
          <span>ACCESS RESTRICTED · SECURITY BAN ACTIVE</span>
        </div>

        <h1 className="editorial-h1 text-[34px] sm:text-[42px] text-[#141b33]">
          Your system or network is banned from SiteScope.
        </h1>

        <p className="text-[15px] leading-[1.6] text-[#4a5572]">
          {activeBan?.reason ||
            reason ||
            "An administrator has suspended access across this account, IP address, WiFi subnet, and device fingerprint."}
        </p>

        <div className="rounded-[12px] border border-[#d4d8e4] bg-[#faf9f4] p-4 space-y-1.5 font-mono-meta text-[12px] text-[#141b33]">
          <div>
            <strong>Ban Reference ID:</strong> {activeBan?.id || id || "ACTIVE"}
          </div>
          {activeBan?.scopes && (
            <div>
              <strong>Enforcement Scope:</strong>{" "}
              {activeBan.scopes.join(", ").toUpperCase()}
              {activeBan.banLeaderboard ? " · LEADERBOARD BLOCKED" : ""}
            </div>
          )}
          <div>
            <strong>Duration:</strong>{" "}
            {activeBan?.expiresAt
              ? `Until ${new Date(activeBan.expiresAt).toLocaleString()}`
              : "Permanent unless lifted by Admin"}
          </div>
        </div>

        <div className="pt-2 flex flex-wrap items-center gap-3">
          <Link
            href="/"
            className="rounded-full border border-[#cbd0de] px-5 py-2.5 text-[13px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
