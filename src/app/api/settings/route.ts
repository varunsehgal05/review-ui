import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { VALID_LANGUAGE_CODES } from "@/lib/i18n";
import { VALID_LEADERBOARD_DOMAINS } from "@/lib/leaderboard";
import { checkSafeFields } from "@/lib/moderation";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import { ensureUserProfile, updateUserProfile } from "@/lib/storage";
import type { LeaderboardDomain, ReportViewMode, ReviewLevel, UserSettings } from "@/types/review";
import { DEFAULT_USER_SETTINGS } from "@/lib/settings-defaults";

export { DEFAULT_USER_SETTINGS };

const VALID_LEVELS = new Set<ReviewLevel>([
  "beginner",
  "intermediate",
  "senior",
  "flagship",
]);

const VALID_VIEW_MODES = new Set<ReportViewMode>(["simple", "developer", "expert"]);

export async function GET() {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({
      signedIn: false,
      settings: DEFAULT_USER_SETTINGS,
    });
  }

  const profile = await ensureUserProfile(email, session?.user?.name || undefined);
  return NextResponse.json({
    signedIn: true,
    handle: profile.handle,
    settings: {
      ...DEFAULT_USER_SETTINGS,
      ...(profile.settings || {}),
    },
    profileLinks: {
      linkedinUrl: profile.linkedinUrl || "",
      githubUrl: profile.githubUrl || "",
      websiteUrl: profile.websiteUrl || "",
    },
  });
}

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json(
      { error: "Please sign in to save settings to your cloud account." },
      { status: 401 }
    );
  }

  let body: Partial<UserSettings> & {
    linkedinUrl?: string;
    githubUrl?: string;
    websiteUrl?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const safeCheck = checkSafeFields([
    { label: "target role", value: body.defaultTargetRole },
    { label: "resume summary", value: body.defaultResumeText },
  ]);
  if (!safeCheck.safe) {
    return NextResponse.json({ error: safeCheck.reason }, { status: 400 });
  }

  const profile = await ensureUserProfile(email, session?.user?.name || undefined);
  const prev = { ...DEFAULT_USER_SETTINGS, ...(profile.settings || {}) };

  const nextSettings: UserSettings = {
    language:
      body.language && VALID_LANGUAGE_CODES.has(body.language)
        ? body.language
        : prev.language,
    density: body.density === "compact" ? "compact" : body.density === "cozy" ? "cozy" : prev.density,
    reportViewMode:
      body.reportViewMode && VALID_VIEW_MODES.has(body.reportViewMode)
        ? body.reportViewMode
        : prev.reportViewMode ?? "expert",
    defaultReviewLevel:
      body.defaultReviewLevel && VALID_LEVELS.has(body.defaultReviewLevel)
        ? body.defaultReviewLevel
        : prev.defaultReviewLevel,
    defaultAuditDepth:
      body.defaultAuditDepth === "standard" || body.defaultAuditDepth === "full"
        ? body.defaultAuditDepth
        : prev.defaultAuditDepth,
    defaultDomain:
      body.defaultDomain && VALID_LEADERBOARD_DOMAINS.has(body.defaultDomain as LeaderboardDomain)
        ? (body.defaultDomain as LeaderboardDomain)
        : prev.defaultDomain,
    defaultTargetRole:
      body.defaultTargetRole !== undefined
        ? String(body.defaultTargetRole).trim().slice(0, 80)
        : prev.defaultTargetRole,
    defaultResumeUrl:
      body.defaultResumeUrl !== undefined
        ? String(body.defaultResumeUrl).trim().slice(0, 300)
        : prev.defaultResumeUrl,
    defaultResumeText:
      body.defaultResumeText !== undefined
        ? String(body.defaultResumeText).trim().slice(0, 8000)
        : prev.defaultResumeText,
    emailOnAuditDone:
      typeof body.emailOnAuditDone === "boolean"
        ? body.emailOnAuditDone
        : prev.emailOnAuditDone,
    emailOnComment:
      typeof body.emailOnComment === "boolean"
        ? body.emailOnComment
        : prev.emailOnComment,
    weeklyLeaderboardReminder:
      typeof body.weeklyLeaderboardReminder === "boolean"
        ? body.weeklyLeaderboardReminder
        : prev.weeklyLeaderboardReminder,
  };

  const updated = await updateUserProfile(email, {
    domain: nextSettings.defaultDomain,
    ...(typeof body.linkedinUrl === "string" ? { linkedinUrl: body.linkedinUrl } : {}),
    ...(typeof body.githubUrl === "string" ? { githubUrl: body.githubUrl } : {}),
    ...(typeof body.websiteUrl === "string" ? { websiteUrl: body.websiteUrl } : {}),
    settings: nextSettings,
  });

  return NextResponse.json({
    ok: true,
    settings: updated.settings ?? nextSettings,
    profileLinks: {
      linkedinUrl: updated.linkedinUrl || "",
      githubUrl: updated.githubUrl || "",
      websiteUrl: updated.websiteUrl || "",
    },
  });
}
