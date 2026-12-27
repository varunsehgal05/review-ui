import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { enforceRequestNotBanned } from "@/lib/bans";
import {
  getWeeklyPostEligibility,
  VALID_LEADERBOARD_DOMAINS,
  validateLinkedinUrl,
  validateOptionalSocialUrl,
} from "@/lib/leaderboard";
import { checkSafeFields } from "@/lib/moderation";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import {
  enrichUserProfileStats,
  ensureUserProfile,
  getLastLeaderboardPostAtForUser,
  updateUserProfile,
} from "@/lib/storage";
import type { LeaderboardDomain } from "@/types/review";

export async function GET(request: Request) {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const banCheck = await enforceRequestNotBanned(request, email);
  if (banCheck.blocked) {
    return NextResponse.json({ error: banCheck.reason }, { status: 403 });
  }

  const base = await ensureUserProfile(email, session?.user?.name || undefined);
  const [profile, lastPostAt] = await Promise.all([
    enrichUserProfileStats(base),
    getLastLeaderboardPostAtForUser(email),
  ]);

  return NextResponse.json({
    profile,
    weeklyEligibility: getWeeklyPostEligibility(lastPostAt),
  });
}

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const banCheck = await enforceRequestNotBanned(request, email);
  if (banCheck.blocked) {
    return NextResponse.json({ error: banCheck.reason }, { status: 403 });
  }

  let body: {
    name?: string;
    handle?: string;
    domain?: LeaderboardDomain;
    headline?: string;
    bio?: string;
    linkedinUrl?: string;
    githubUrl?: string;
    websiteUrl?: string;
    skills?: string[];
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const safeCheck = checkSafeFields([
    { label: "display name", value: body.name },
    { label: "profile handle", value: body.handle },
    { label: "headline", value: body.headline },
    { label: "bio", value: body.bio },
    ...(Array.isArray(body.skills)
      ? body.skills.map((s) => ({ label: "skills", value: s }))
      : []),
  ]);
  if (!safeCheck.safe) {
    return NextResponse.json({ error: safeCheck.reason }, { status: 400 });
  }

  let linkedinUrl: string | undefined = body.linkedinUrl !== undefined ? "" : undefined;
  if (body.linkedinUrl?.trim()) {
    const check = validateLinkedinUrl(body.linkedinUrl);
    if (!check.valid || !check.normalized) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
    linkedinUrl = check.normalized;
  }

  let githubUrl: string | undefined = body.githubUrl !== undefined ? "" : undefined;
  let websiteUrl: string | undefined = body.websiteUrl !== undefined ? "" : undefined;
  try {
    if (body.githubUrl?.trim()) {
      githubUrl = validateOptionalSocialUrl(body.githubUrl, "github.com");
    }
    if (body.websiteUrl?.trim()) {
      websiteUrl = validateOptionalSocialUrl(body.websiteUrl);
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid link format." },
      { status: 400 }
    );
  }

  const domain =
    body.domain && VALID_LEADERBOARD_DOMAINS.has(body.domain)
      ? body.domain
      : undefined;

  const cleanedSkills = Array.isArray(body.skills)
    ? body.skills.map((s) => String(s).trim().slice(0, 32)).filter(Boolean).slice(0, 16)
    : undefined;

  try {
    const updated = await updateUserProfile(email, {
      name: body.name,
      handle: body.handle,
      domain,
      headline: body.headline,
      bio: body.bio,
      linkedinUrl,
      githubUrl,
      websiteUrl,
      skills: cleanedSkills,
    });
    return NextResponse.json({ ok: true, profile: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update profile." },
      { status: 400 }
    );
  }
}
