import { getDomainLabel } from "@/lib/leaderboard";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import {
  getRawProfileByEmail,
  listFollowEdges,
  listLeaderboardEntries,
  saveRawProfile,
} from "@/lib/storage";
import type { LeaderboardEntry } from "@/types/review";

const WEEKLY_DIGEST_INTERVAL_MS = 6.5 * 24 * 60 * 60 * 1000;

export interface RankDigestRecipientResult {
  email: string;
  handle: string;
  domain: string;
  rank: number;
  domainTotal: number;
  points: number;
  sent: boolean;
  reason?: string;
}

export async function runWeeklyLeaderboardRankDigest(options?: {
  force?: boolean;
  onlyEmail?: string;
}): Promise<{
  checkedCreators: number;
  sentCount: number;
  results: RankDigestRecipientResult[];
}> {
  if (!hasEmailDelivery()) {
    return { checkedCreators: 0, sentCount: 0, results: [] };
  }

  const [entries, edges] = await Promise.all([
    listLeaderboardEntries(250),
    listFollowEdges(),
  ]);

  if (entries.length === 0) {
    return { checkedCreators: 0, sentCount: 0, results: [] };
  }

  // Group entries by domain sorted by points descending to determine exact ranks
  const byDomain = new Map<string, LeaderboardEntry[]>();
  for (const entry of entries) {
    const arr = byDomain.get(entry.domain) || [];
    arr.push(entry);
    byDomain.set(entry.domain, arr);
  }
  for (const [, list] of byDomain) {
    list.sort((a, b) => b.points - a.points);
  }

  // Best entry per creator email
  const bestByEmail = new Map<
    string,
    { entry: LeaderboardEntry; rank: number; domainTotal: number; leaderPoints: number }
  >();
  for (const [, list] of byDomain) {
    const leaderPoints = list[0]?.points ?? 0;
    list.forEach((entry, idx) => {
      const email = entry.ownerEmail.toLowerCase();
      const prev = bestByEmail.get(email);
      if (!prev || entry.points > prev.entry.points) {
        bestByEmail.set(email, {
          entry,
          rank: idx + 1,
          domainTotal: list.length,
          leaderPoints,
        });
      }
    });
  }

  const followerCounts = new Map<string, number>();
  for (const edge of edges) {
    const t = edge.targetEmail.toLowerCase();
    followerCounts.set(t, (followerCounts.get(t) ?? 0) + 1);
  }

  const appUrl = getPublicAppUrl();
  const nowMs = Date.now();
  const results: RankDigestRecipientResult[] = [];
  let sentCount = 0;

  for (const [email, info] of bestByEmail) {
    if (options?.onlyEmail && email !== options.onlyEmail.trim().toLowerCase()) {
      continue;
    }

    const profile = await getRawProfileByEmail(email).catch(() => null);
    if (profile?.settings?.weeklyLeaderboardReminder === false && !options?.force) {
      results.push({
        email,
        handle: info.entry.ownerHandle,
        domain: info.entry.domain,
        rank: info.rank,
        domainTotal: info.domainTotal,
        points: info.entry.points,
        sent: false,
        reason: "opted_out",
      });
      continue;
    }

    if (!options?.force && profile?.lastRankDigestAt) {
      const prevMs = Date.parse(profile.lastRankDigestAt);
      if (Number.isFinite(prevMs) && nowMs - prevMs < WEEKLY_DIGEST_INTERVAL_MS) {
        continue;
      }
    }

    const domainName = getDomainLabel(info.entry.domain);
    const followers = followerCounts.get(email) ?? 0;
    const gapToFirst = Math.max(0, info.leaderPoints - info.entry.points);
    const leaderboardUrl = `${appUrl}/leaderboard?domain=${encodeURIComponent(info.entry.domain)}`;
    const profileUrl = `${appUrl}/u/${info.entry.ownerHandle}`;

    const mailRes = await sendNotificationEmail({
      to: email,
      subject: `Weekly SiteScope Rank: #${info.rank} in ${domainName} (${info.entry.points} pts)`,
      text: `Your weekly SiteScope Leaderboard update:\n\nRank: #${info.rank} of ${info.domainTotal} in ${domainName}\nPoints: ${info.entry.points} / 1000 (${info.entry.tier})\nFollowers: ${followers}\n${gapToFirst > 0 ? `Only ${gapToFirst} pts behind #1!` : "You hold the #1 spot!"}\n\nView Leaderboard: ${leaderboardUrl}\nView Your Profile: ${profileUrl}`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "WEEKLY LEADERBOARD RANK DIGEST",
        title: `You're Ranked #${info.rank} in ${domainName}`,
        paragraphs: [
          `Here is your weekly SiteScope Leaderboard snapshot for ${info.entry.headline}:`,
          gapToFirst > 0
            ? `You are just ${gapToFirst} points behind #1 in ${domainName}. Improve Core Web Vitals, Accessibility, or post a stronger project to climb!`
            : `Congratulations — you hold the #1 spot in ${domainName} this week! Keep your projects & Web AI metadata fresh.`,
        ],
        highlightBox: [
          { label: "Domain Rank", value: `#${info.rank} of ${info.domainTotal} (${domainName})` },
          { label: "Leaderboard Points", value: `${info.entry.points} / 1000 pts (${info.entry.tier})` },
          { label: "Followers", value: `${followers} creators following @${info.entry.ownerHandle}` },
          { label: "Site Audited", value: info.entry.siteHost },
        ],
        ctaLabel: "Check Live Leaderboard →",
        ctaUrl: leaderboardUrl,
      }),
    }).catch(() => ({ sent: false, error: "send error" }));

    if (mailRes.sent && profile) {
      await saveRawProfile({
        ...profile,
        lastRankDigestAt: new Date().toISOString(),
      }).catch(() => {});
    }

    if (mailRes.sent) sentCount++;
    results.push({
      email,
      handle: info.entry.ownerHandle,
      domain: info.entry.domain,
      rank: info.rank,
      domainTotal: info.domainTotal,
      points: info.entry.points,
      sent: mailRes.sent,
    });
  }

  return {
    checkedCreators: bestByEmail.size,
    sentCount,
    results,
  };
}
