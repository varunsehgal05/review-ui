import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  MAX_CONCURRENT_AUDITS_PER_DOMAIN,
  MAX_CONCURRENT_AUDITS_PER_USER,
} from "@/lib/queue";
import { evaluateSiteReviewQuota } from "@/lib/quotas";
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

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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

  return NextResponse.json({
    email,
    tier: admin ? "Admin (∞ Unlimited)" : "Free Tier (5 Site Reviews Max)",
    quotas: {
      maxReviewsLimit: quota.maxReviews,
      usedReviews: quota.usedReviews,
      remainingReviews: quota.remainingReviews,
      hourlyLimit: admin ? null : 12,
      usedLastHour,
      concurrentLimit: admin ? null : MAX_CONCURRENT_AUDITS_PER_USER,
      activeConcurrent,
      perDomainLimit: MAX_CONCURRENT_AUDITS_PER_DOMAIN,
      webhooksLimit: 10,
    },
    counts: {
      totalRequests: requests.length,
      completedReports: reports.length,
      projectsCount: projects.length,
      batchesCount: batches.length,
      monitorsCount: monitors.length,
      webhooksCount: webhooks.length,
      apiKeysCount: apiKeys.length,
    },
  });
}
