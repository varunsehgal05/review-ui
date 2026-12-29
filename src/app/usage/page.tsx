import Link from "next/link";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { BrandMark } from "@/components/BrandMark";
import {
  MAX_CONCURRENT_AUDITS_PER_DOMAIN,
  MAX_CONCURRENT_AUDITS_PER_USER,
} from "@/lib/queue";
import { evaluateSiteReviewQuota, MAX_SITE_REVIEWS_PER_USER } from "@/lib/quotas";
import {
  countActiveRequestsByEmail,
  countRecentRequestsByEmail,
  listApiKeysByEmail,
  listBatchesByEmail,
  listMonitorsByEmail,
  listProjectsByEmail,
  listReportsByEmail,
  listRequestsByEmail,
  listUserWebhooksByEmail,
} from "@/lib/storage";

export const dynamic = "force-dynamic";

export default async function UsagePage() {
  const session = await auth();
  const email = session?.user?.email ?? null;

  if (!email) {
    return (
      <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center p-6">
        <div className="max-w-md space-y-4">
          <p className="font-eyebrow text-[#394982]">USAGE &amp; QUOTAS</p>
          <h1 className="editorial-h1 text-[38px]">Sign in to view usage</h1>
          <Link
            href="/submit?callbackUrl=/usage"
            className="inline-block rounded-full bg-[#141b33] text-[#f5d565] px-6 py-3 text-[13px] font-medium"
          >
            Sign in ↗
          </Link>
        </div>
      </div>
    );
  }

  const admin = isAdminEmail(email);
  const [
    usedLastHour,
    activeConcurrent,
    requests,
    reports,
    projects,
    batches,
    monitors,
    webhooks,
    apiKeys,
  ] = await Promise.all([
    countRecentRequestsByEmail(email, 60),
    countActiveRequestsByEmail(email),
    listRequestsByEmail(email),
    listReportsByEmail(email),
    listProjectsByEmail(email),
    listBatchesByEmail(email),
    listMonitorsByEmail(email),
    listUserWebhooksByEmail(email),
    listApiKeysByEmail(email),
  ]);

  const quota = evaluateSiteReviewQuota({ email, existingRequests: requests });
  const reviewLimit = quota.maxReviews;
  const reviewPct = reviewLimit
    ? Math.min(100, Math.round((quota.usedReviews / reviewLimit) * 100))
    : 0;
  const hourlyLimit = admin ? null : 12;
  const hourlyPct = hourlyLimit ? Math.min(100, Math.round((usedLastHour / hourlyLimit) * 100)) : 0;

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>
        <nav className="flex flex-wrap items-center gap-3 text-[13.5px]">
          <Link href="/submit" className="px-2 py-1 hover:underline underline-offset-4">
            Review desk
          </Link>
          <Link href="/projects" className="px-2 py-1 hover:underline underline-offset-4">
            Projects
          </Link>
          <span className="rounded-full bg-[#141b33] text-[#f5d565] font-medium px-3 py-1 text-[12px]">
            Usage &amp; Quotas
          </span>
          <Link href="/profile" className="px-2 py-1 hover:underline underline-offset-4">
            My profile
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-10 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="font-eyebrow text-[#394982]">
              ACCOUNT CONSUMPTION &amp; FAIR-USE LIMITS
            </p>
            <h1 className="editorial-h1 text-[40px] sm:text-[52px] text-[#141b33]">
              Usage &amp; <em className="editorial-em">quotas.</em>
            </h1>
            <p className="font-mono-meta text-[12px] text-[#4a5572]">
              Account: {email} · Plan:{" "}
              {admin
                ? "Co-Admin (∞ Unlimited site reviews)"
                : `Free Tier (${MAX_SITE_REVIEWS_PER_USER} site reviews max · 2 concurrent)`}
            </p>
          </div>
          <Link
            href="/submit"
            className="rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium no-underline"
          >
            New site audit ↗
          </Link>
        </div>

        {/* Live Quota Meters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
            <div className="font-eyebrow text-[#394982]">SITE REVIEWS QUOTA</div>
            <div className="font-editorial text-[32px] text-[#141b33]">
              {quota.usedReviews} / {reviewLimit ?? "∞"}
            </div>
            <div className="h-2 w-full rounded-full bg-[#e5e8f1] overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  reviewLimit && quota.usedReviews >= reviewLimit
                    ? "bg-[#963c29]"
                    : "bg-[#141b33]"
                }`}
                style={{ width: `${admin ? 12 : Math.max(4, reviewPct)}%` }}
              />
            </div>
            <div className="font-mono-meta text-[11px] text-[#4a5572]">
              {admin
                ? "Unlimited admin allowance"
                : `${quota.remainingReviews} slot(s) remaining (delete old reviews to free slots)`}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
            <div className="font-eyebrow text-[#394982]">HOURLY AUDIT RATE</div>
            <div className="font-editorial text-[32px] text-[#141b33]">
              {usedLastHour} / {hourlyLimit ?? "∞"}
            </div>
            <div className="h-2 w-full rounded-full bg-[#e5e8f1] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#141b33]"
                style={{ width: `${Math.max(4, hourlyPct)}%` }}
              />
            </div>
            <div className="font-mono-meta text-[11px] text-[#4a5572]">
              Rolling 60-minute window per account
            </div>
          </div>

          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
            <div className="font-eyebrow text-[#394982]">ACTIVE CONCURRENT SLOTS</div>
            <div className="font-editorial text-[32px] text-[#141b33]">
              {activeConcurrent} / {admin ? "∞" : MAX_CONCURRENT_AUDITS_PER_USER}
            </div>
            <div className="font-mono-meta text-[11px] text-[#4a5572]">
              Also capped at {MAX_CONCURRENT_AUDITS_PER_DOMAIN} active audits per target domain globally
            </div>
          </div>

          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
            <div className="font-eyebrow text-[#394982]">CUSTOM WEBHOOKS</div>
            <div className="font-editorial text-[32px] text-[#141b33]">
              {webhooks.length} / 10
            </div>
            <div className="font-mono-meta text-[11px] text-[#4a5572]">
              Signed `audit.completed`, `audit.failed`, `audit.regression` alerts
            </div>
          </div>
        </div>

        {/* All Account Assets */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[
            { label: "Total Requests", value: requests.length },
            { label: "Completed Reports", value: reports.length },
            { label: "Audit Projects", value: projects.length },
            { label: "Batch Runs", value: batches.length },
            { label: "Watch Monitors", value: monitors.length },
            { label: "CI / API Keys", value: apiKeys.length },
          ].map((tile) => (
            <div
              key={tile.label}
              className="rounded-[12px] border border-[#dce1ee] bg-[#fffefa] p-4"
            >
              <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                {tile.label}
              </div>
              <div className="font-editorial text-[28px] text-[#141b33] mt-1">
                {tile.value}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
