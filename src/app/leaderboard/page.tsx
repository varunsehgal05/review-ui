import { auth } from "@/lib/auth";
import { getWeeklyPostEligibility } from "@/lib/leaderboard";
import {
  ensureUserProfile,
  getLastLeaderboardPostAtForUser,
  listFollowEdges,
  listLeaderboardEntries,
} from "@/lib/storage";
import {
  LeaderboardClient,
  type EnrichedLeaderboardItem,
} from "@/components/LeaderboardClient";

export const dynamic = "force-dynamic";

export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<{ domain?: string }>;
}) {
  const [{ domain }, session] = await Promise.all([searchParams, auth()]);
  const viewerEmail = session?.user?.email?.trim().toLowerCase() ?? null;

  const [entries, edges, viewerProfile, lastPostAt] = await Promise.all([
    listLeaderboardEntries(200),
    listFollowEdges(),
    viewerEmail
      ? ensureUserProfile(viewerEmail, session?.user?.name || undefined).catch(() => null)
      : Promise.resolve(null),
    viewerEmail ? getLastLeaderboardPostAtForUser(viewerEmail) : Promise.resolve(null),
  ]);

  const followerCounts = new Map<string, number>();
  const viewerFollowing = new Set<string>();
  for (const edge of edges) {
    const t = edge.targetEmail.toLowerCase();
    const f = edge.followerEmail.toLowerCase();
    followerCounts.set(t, (followerCounts.get(t) ?? 0) + 1);
    if (viewerEmail && f === viewerEmail) {
      viewerFollowing.add(t);
    }
  }

  const enriched: EnrichedLeaderboardItem[] = entries.map((e) => ({
    ...e,
    followersCount: followerCounts.get(e.ownerEmail.toLowerCase()) ?? 0,
    isFollowedByViewer: viewerFollowing.has(e.ownerEmail.toLowerCase()),
  }));

  return (
    <LeaderboardClient
      initialEntries={enriched}
      viewerEmail={viewerEmail}
      viewerHandle={viewerProfile?.handle ?? null}
      initialDomain={domain || "all"}
      weeklyEligibility={viewerEmail ? getWeeklyPostEligibility(lastPostAt) : null}
    />
  );
}
