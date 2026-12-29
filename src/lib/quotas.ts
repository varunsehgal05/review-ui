import { isAdminEmail } from "@/lib/admin";
import { MAX_SITE_REVIEWS_PER_USER } from "@/lib/quota-constants";
import { listRequestsByEmail } from "@/lib/storage";
import type { ReviewRequestRecord } from "@/types/review";

export { MAX_SITE_REVIEWS_PER_USER };

export interface UserReviewQuotaResult {
  allowed: boolean;
  isAdmin: boolean;
  usedReviews: number;
  maxReviews: number | null; // null = infinity (admin)
  remainingReviews: number | null;
  error?: string;
}

/**
 * Pure quota evaluator: admins (`varun.sehgal02@gmail.com`, `sitescope.review@gmail.com`)
 * have infinite site reviews (`maxReviews = null`), while normal users are capped at 5
 * non-cancelled site reviews. Deleting a review immediately frees a slot.
 */
export function evaluateSiteReviewQuota(params: {
  email: string;
  existingRequests: Array<Pick<ReviewRequestRecord, "status">>;
  requestedCount?: number;
}): UserReviewQuotaResult {
  const admin = isAdminEmail(params.email);
  const usedReviews = params.existingRequests.filter(
    (r) => r.status !== "Declined"
  ).length;
  const needed = Math.max(1, params.requestedCount ?? 1);

  if (admin) {
    return {
      allowed: true,
      isAdmin: true,
      usedReviews,
      maxReviews: null,
      remainingReviews: null,
    };
  }

  const remaining = Math.max(0, MAX_SITE_REVIEWS_PER_USER - usedReviews);
  const allowed = usedReviews + needed <= MAX_SITE_REVIEWS_PER_USER;

  return {
    allowed,
    isAdmin: false,
    usedReviews,
    maxReviews: MAX_SITE_REVIEWS_PER_USER,
    remainingReviews: remaining,
    ...(allowed
      ? {}
      : {
          error:
            remaining === 0
              ? `Free account limit reached (${usedReviews}/${MAX_SITE_REVIEWS_PER_USER} site reviews used). Delete an older review on Submit Desk to free up a slot.`
              : `This request needs ${needed} review slot(s), but your account only has ${remaining} of ${MAX_SITE_REVIEWS_PER_USER} remaining. Delete an older review to free slots.`,
        }),
  };
}

export async function checkUserReviewQuota(
  email: string,
  requestedCount = 1
): Promise<UserReviewQuotaResult> {
  const existingRequests = await listRequestsByEmail(email);
  return evaluateSiteReviewQuota({
    email,
    existingRequests,
    requestedCount,
  });
}
