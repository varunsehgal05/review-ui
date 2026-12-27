import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { getWeeklyPostEligibility } from "@/lib/leaderboard";
import {
  enrichUserProfileStats,
  getFollowState,
  getLastLeaderboardPostAtForUser,
  getRawProfileByHandle,
  listFollowersAndFollowingProfiles,
  listLeaderboardEntries,
  listReportsByEmail,
} from "@/lib/storage";
import { ProfileClient } from "@/components/ProfileClient";

export const dynamic = "force-dynamic";

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const session = await auth();
  const viewerEmail = session?.user?.email?.trim().toLowerCase() ?? null;

  const baseProfile = await getRawProfileByHandle(handle);
  if (!baseProfile) {
    notFound();
  }

  const targetEmail = baseProfile.email.toLowerCase();
  const isOwnProfile = Boolean(viewerEmail && viewerEmail === targetEmail);
  const canSeePrivate = isOwnProfile || isAdminEmail(viewerEmail);

  const [
    profile,
    followState,
    followLists,
    allEntries,
    ownerReports,
    lastPostAt,
  ] = await Promise.all([
    enrichUserProfileStats(baseProfile),
    getFollowState(viewerEmail, targetEmail),
    listFollowersAndFollowingProfiles(targetEmail),
    listLeaderboardEntries(200),
    listReportsByEmail(targetEmail),
    isOwnProfile ? getLastLeaderboardPostAtForUser(targetEmail) : Promise.resolve(null),
  ]);

  const publishedEntries = allEntries.filter(
    (e) => e.ownerEmail.toLowerCase() === targetEmail
  );

  const visibleReports = ownerReports.filter((r) => {
    if (r.isPublicSample) return false;
    if (canSeePrivate) return true;
    const vis = r.visibility ?? "private";
    return vis === "public" || (vis === "authenticated" && Boolean(viewerEmail));
  });

  return (
    <ProfileClient
      initialProfile={{
        ...profile,
        email: canSeePrivate ? profile.email : undefined,
      }}
      isOwnProfile={isOwnProfile}
      viewerSignedIn={Boolean(viewerEmail)}
      initialIsFollowing={followState.isFollowing}
      initialFollowers={followLists.followers.map((f) => ({
        handle: f.handle,
        name: f.name,
        avatarUrl: f.avatarUrl,
        domain: f.domain,
        headline: f.headline,
      }))}
      initialFollowing={followLists.following.map((f) => ({
        handle: f.handle,
        name: f.name,
        avatarUrl: f.avatarUrl,
        domain: f.domain,
        headline: f.headline,
      }))}
      leaderboardEntries={publishedEntries}
      reports={visibleReports.slice(0, 24)}
      weeklyEligibility={
        isOwnProfile ? getWeeklyPostEligibility(lastPostAt) : null
      }
    />
  );
}
