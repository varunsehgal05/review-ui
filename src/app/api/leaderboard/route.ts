import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { enforceRequestNotBanned } from "@/lib/bans";
import {
  computeLeaderboardPoints,
  getIsoWeekKey,
  getWeeklyPostEligibility,
  inferDefaultDomain,
  VALID_LEADERBOARD_DOMAINS,
  validateLinkedinUrl,
  validateOptionalSocialUrl,
} from "@/lib/leaderboard";
import { checkSafeFields } from "@/lib/moderation";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import {
  deleteLeaderboardEntryBySlug,
  ensureUserProfile,
  generateId,
  getFollowState,
  getLastLeaderboardPostAtForUser,
  getLeaderboardEntryBySlug,
  getRedisClient,
  getReportBySlug,
  listFollowEdges,
  listLeaderboardEntries,
  saveLeaderboardEntry,
  saveReport,
  updateUserProfile,
} from "@/lib/storage";
import type { LeaderboardDomain, LeaderboardEntry } from "@/types/review";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const domainParam = searchParams.get("domain")?.trim() || "all";

  const session = await auth();
  const viewerEmail = session?.user?.email?.trim().toLowerCase() ?? null;

  const [entries, edges, lastPostAt] = await Promise.all([
    listLeaderboardEntries(200),
    listFollowEdges(),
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

  const filtered =
    domainParam && domainParam !== "all"
      ? entries.filter((e) => e.domain === domainParam)
      : entries;

  const enriched = filtered.map((e, idx) => ({
    ...e,
    rank: idx + 1,
    followersCount: followerCounts.get(e.ownerEmail.toLowerCase()) ?? 0,
    isFollowedByViewer: viewerFollowing.has(e.ownerEmail.toLowerCase()),
  }));

  return NextResponse.json({
    entries: enriched,
    totalCount: entries.length,
    weeklyEligibility: viewerEmail ? getWeeklyPostEligibility(lastPostAt) : null,
  });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const session = await auth();
  const userEmail = session?.user?.email?.trim().toLowerCase();
  if (!userEmail) {
    return NextResponse.json(
      { error: "Please sign in to publish or manage leaderboard entries." },
      { status: 401 }
    );
  }

  const banCheck = await enforceRequestNotBanned(request, userEmail, {
    checkLeaderboard: true,
  });
  if (banCheck.blocked) {
    return NextResponse.json({ error: banCheck.reason }, { status: 403 });
  }

  const allowed = await checkDistributedRateLimit({
    key: `leaderboard:${userEmail || getClientIp(request)}`,
    limit: 25,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many leaderboard requests. Please try again later." },
      { status: 429 }
    );
  }

  let body: {
    action?: "publish" | "decline";
    reportSlug?: string;
    domain?: LeaderboardDomain;
    linkedinUrl?: string;
    githubUrl?: string;
    xUrl?: string;
    headline?: string;
    roleTag?: string;
    summaryNote?: string;
    skills?: string[];
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const slug = String(body.reportSlug || "").trim();
  if (!slug) {
    return NextResponse.json({ error: "Missing report slug." }, { status: 400 });
  }

  const report = await getReportBySlug(slug);
  if (!report || report.isPublicSample) {
    return NextResponse.json({ error: "Report not found or cannot be published." }, { status: 404 });
  }

  const isOwner = report.ownerEmail.toLowerCase() === userEmail;
  if (!isOwner && !isAdminEmail(userEmail)) {
    return NextResponse.json(
      { error: "Only the owner of this review can publish it to the leaderboard." },
      { status: 403 }
    );
  }

  if (body.action === "decline") {
    const now = new Date().toISOString();
    await saveReport({
      ...report,
      leaderboardDecision: {
        status: "declined",
        decidedAt: now,
      },
    });
    return NextResponse.json({ ok: true, status: "declined" });
  }

  // Validate text fields for 18+ / profanity
  const safeCheck = checkSafeFields([
    { label: "project headline", value: body.headline },
    { label: "role or tagline", value: body.roleTag },
    { label: "short summary", value: body.summaryNote },
    ...(Array.isArray(body.skills)
      ? body.skills.map((s) => ({ label: "skills", value: s }))
      : []),
  ]);
  if (!safeCheck.safe) {
    return NextResponse.json({ error: safeCheck.reason }, { status: 400 });
  }

  const domain: LeaderboardDomain =
    body.domain && VALID_LEADERBOARD_DOMAINS.has(body.domain)
      ? body.domain
      : inferDefaultDomain(report);

  const linkedinCheck = validateLinkedinUrl(String(body.linkedinUrl || ""));
  if (!linkedinCheck.valid || !linkedinCheck.normalized) {
    return NextResponse.json(
      { error: linkedinCheck.error || "LinkedIn URL is required." },
      { status: 400 }
    );
  }

  let githubUrl: string | undefined;
  let xUrl: string | undefined;
  try {
    githubUrl = validateOptionalSocialUrl(body.githubUrl, "github.com");
    xUrl = validateOptionalSocialUrl(body.xUrl);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid social URL." },
      { status: 400 }
    );
  }

  const existingEntry = await getLeaderboardEntryBySlug(slug);
  if (!existingEntry) {
    const lastPostAt = await getLastLeaderboardPostAtForUser(report.ownerEmail);
    const eligibility = getWeeklyPostEligibility(lastPostAt);
    if (!eligibility.canPost) {
      return NextResponse.json(
        {
          error: `Only 1 project can be posted per week to keep the leaderboard curated. Next slot opens in ${eligibility.remainingHuman}.`,
          weeklyEligibility: eligibility,
        },
        { status: 429 }
      );
    }
  }

  const ownerProfile = await ensureUserProfile(
    report.ownerEmail,
    session?.user?.name || report.siteNameFirst
  );

  const cleanedSkills = Array.isArray(body.skills)
    ? body.skills.map((s) => String(s).trim().slice(0, 32)).filter(Boolean).slice(0, 12)
    : undefined;

  const updatedProfile = await updateUserProfile(report.ownerEmail, {
    domain,
    linkedinUrl: linkedinCheck.normalized,
    githubUrl: githubUrl ?? ownerProfile.githubUrl,
    websiteUrl: ownerProfile.websiteUrl || report.targetUrl,
    ...(cleanedSkills && cleanedSkills.length > 0 ? { skills: cleanedSkills } : {}),
    ...(!existingEntry ? { lastLeaderboardPostAt: new Date().toISOString() } : {}),
  });

  const { totalPoints, tier, breakdown } = computeLeaderboardPoints(report);
  const scores = report.diagnostics.scores;
  const now = new Date().toISOString();

  const entry: LeaderboardEntry = {
    id: existingEntry?.id || generateId(5),
    reportSlug: report.slug,
    ownerEmail: report.ownerEmail.toLowerCase(),
    ownerHandle: updatedProfile.handle,
    ownerName: updatedProfile.name,
    ownerAvatarUrl: updatedProfile.avatarUrl,
    domain,
    siteTitle: report.siteTitle,
    siteHost: report.siteHost,
    targetUrl: report.targetUrl,
    heroImage: report.hero.heroImage,
    headline: (body.headline || report.siteTitle).trim().slice(0, 110) || report.siteTitle,
    roleTag: (body.roleTag || report.targetRole).trim().slice(0, 80) || report.targetRole,
    summaryNote: body.summaryNote?.trim().slice(0, 240) || report.hero.lead.slice(0, 200),
    linkedinUrl: linkedinCheck.normalized,
    githubUrl,
    xUrl,
    points: totalPoints,
    tier,
    breakdown,
    grade: scores?.grade ?? "B",
    desktopScore: scores?.desktopScore ?? 7,
    mobileScore: scores?.mobileScore ?? 7,
    aiScore: scores?.aiScore ?? report.agents.modes.rendered.score,
    weekKey: existingEntry?.weekKey || getIsoWeekKey(now),
    publishedAt: existingEntry?.publishedAt || now,
    updatedAt: now,
  };

  await saveLeaderboardEntry(entry);

  // Publishing onto the leaderboard makes the linked review viewable publicly
  await saveReport({
    ...report,
    visibility: "public",
    leaderboardDecision: {
      status: "published",
      entryId: entry.id,
      domain,
      decidedAt: now,
    },
  });

  const followState = await getFollowState(userEmail, report.ownerEmail);

  return NextResponse.json(
    {
      ok: true,
      entry: {
        ...entry,
        followersCount: followState.followersCount,
      },
      profile: updatedProfile,
      weeklyEligibility: getWeeklyPostEligibility(updatedProfile.lastLeaderboardPostAt),
    },
    { status: existingEntry ? 200 : 201 }
  );
}

export async function DELETE(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const userEmail = session?.user?.email?.trim().toLowerCase();
  if (!userEmail) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const slug = searchParams.get("slug")?.trim() || "";
  if (!slug) {
    return NextResponse.json({ error: "Missing slug." }, { status: 400 });
  }

  const existing = await getLeaderboardEntryBySlug(slug);
  if (!existing) {
    return NextResponse.json({ error: "Entry not found." }, { status: 404 });
  }

  if (existing.ownerEmail.toLowerCase() !== userEmail && !isAdminEmail(userEmail)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  await deleteLeaderboardEntryBySlug(slug);
  const report = await getReportBySlug(slug);
  if (report) {
    await saveReport({
      ...report,
      leaderboardDecision: {
        status: "declined",
        decidedAt: new Date().toISOString(),
      },
    });
  }

  return NextResponse.json({ ok: true });
}
