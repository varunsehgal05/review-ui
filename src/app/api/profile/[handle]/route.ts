import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  enrichUserProfileStats,
  getFollowState,
  getRawProfileByHandle,
  listFollowersAndFollowingProfiles,
  listLeaderboardEntries,
  listReportsByEmail,
} from "@/lib/storage";

export async function GET(
  _request: Request,
  context: { params: Promise<{ handle: string }> }
) {
  const { handle } = await context.params;
  const session = await auth();
  const viewerEmail = session?.user?.email?.trim().toLowerCase() ?? null;

  const baseProfile = await getRawProfileByHandle(handle);
  if (!baseProfile) {
    return NextResponse.json({ error: "Creator profile not found." }, { status: 404 });
  }

  const targetEmail = baseProfile.email.toLowerCase();
  const isOwnProfile = Boolean(viewerEmail && viewerEmail === targetEmail);
  const canSeePrivate = isOwnProfile || isAdminEmail(viewerEmail);

  const [profile, followState, followLists, allEntries, ownerReports] = await Promise.all([
    enrichUserProfileStats(baseProfile),
    getFollowState(viewerEmail, targetEmail),
    listFollowersAndFollowingProfiles(targetEmail),
    listLeaderboardEntries(200),
    listReportsByEmail(targetEmail),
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

  return NextResponse.json({
    profile: {
      ...profile,
      // Redact private email for other viewers
      email: canSeePrivate ? profile.email : undefined,
    },
    isOwnProfile,
    isFollowing: followState.isFollowing,
    followers: followLists.followers.map((f) => ({
      handle: f.handle,
      name: f.name,
      avatarUrl: f.avatarUrl,
      domain: f.domain,
      headline: f.headline,
    })),
    following: followLists.following.map((f) => ({
      handle: f.handle,
      name: f.name,
      avatarUrl: f.avatarUrl,
      domain: f.domain,
      headline: f.headline,
    })),
    leaderboardEntries: publishedEntries,
    reports: visibleReports.slice(0, 24),
  });
}
