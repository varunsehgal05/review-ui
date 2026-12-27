"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import {
  Briefcase,
  Camera,
  Check,
  Clock,
  Code2,
  Edit3,
  ExternalLink,
  Globe,
  Lock,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { ButtonSpinner } from "@/components/Spinner";
import {
  getDomainLabel,
  getDomainShortLabel,
  LEADERBOARD_DOMAINS,
} from "@/lib/leaderboard";
import { checkSafeFields } from "@/lib/moderation";
import { syncUserProfileToFirestore } from "@/lib/firebase-client";
import type {
  LeaderboardDomain,
  LeaderboardEntry,
  PublicUserProfile,
  ReportData,
} from "@/types/review";

export interface FollowPersonSummary {
  handle: string;
  name: string;
  avatarUrl?: string;
  domain: LeaderboardDomain;
  headline: string;
}

interface ProfileClientProps {
  initialProfile: Omit<PublicUserProfile, "email"> & { email?: string };
  isOwnProfile: boolean;
  viewerSignedIn: boolean;
  initialIsFollowing: boolean;
  initialFollowers: FollowPersonSummary[];
  initialFollowing: FollowPersonSummary[];
  leaderboardEntries: LeaderboardEntry[];
  reports: ReportData[];
  weeklyEligibility?: {
    canPost: boolean;
    nextEligibleAt?: string;
    remainingHuman?: string;
  } | null;
}

export function ProfileClient({
  initialProfile,
  isOwnProfile,
  viewerSignedIn,
  initialIsFollowing,
  initialFollowers,
  initialFollowing,
  leaderboardEntries,
  reports,
  weeklyEligibility,
}: ProfileClientProps) {
  const [profile, setProfile] = useState(initialProfile);
  const [isFollowing, setIsFollowing] = useState(initialIsFollowing);
  const [followersCount, setFollowersCount] = useState(initialProfile.followersCount);
  const [followersList] = useState<FollowPersonSummary[]>(initialFollowers);
  const [followingList] = useState<FollowPersonSummary[]>(initialFollowing);

  const [activeTab, setActiveTab] = useState<
    "leaderboard" | "reviews" | "followers" | "following"
  >(leaderboardEntries.length > 0 ? "leaderboard" : "reviews");

  const [followBusy, setFollowBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [formName, setFormName] = useState(profile.name);
  const [formHandle, setFormHandle] = useState(profile.handle);
  const [formDomain, setFormDomain] = useState<LeaderboardDomain>(profile.domain);
  const [formHeadline, setFormHeadline] = useState(profile.headline || "");
  const [formBio, setFormBio] = useState(profile.bio || "");
  const [formLinkedin, setFormLinkedin] = useState(profile.linkedinUrl || "");
  const [formGithub, setFormGithub] = useState(profile.githubUrl || "");
  const [formWebsite, setFormWebsite] = useState(profile.websiteUrl || "");
  const [formSkills, setFormSkills] = useState((profile.skills || []).join(", "));

  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  async function handleFollowToggle() {
    if (!viewerSignedIn) {
      setStatusError("Please sign in on SiteScope to follow creators.");
      return;
    }
    if (isOwnProfile) return;
    setFollowBusy(true);
    setStatusError(null);
    try {
      const res = await fetch(
        `/api/profile/${encodeURIComponent(profile.handle)}/follow`,
        { method: "POST" }
      );
      const data = (await res.json()) as {
        following?: boolean;
        followersCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setStatusError(data.error || "Could not update follow status.");
        return;
      }
      setIsFollowing(Boolean(data.following));
      setFollowersCount(data.followersCount ?? followersCount);
    } catch {
      setStatusError("Network error while updating follow state.");
    } finally {
      setFollowBusy(false);
    }
  }

  async function handleAvatarChange(file: File | null | undefined) {
    if (!file) return;
    setStatusError(null);
    setStatusNotice(null);
    setAvatarBusy(true);
    try {
      const fd = new FormData();
      fd.append("avatar", file);
      const res = await fetch("/api/profile/avatar", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as {
        error?: string;
        avatarUrl?: string;
        profile?: PublicUserProfile;
      };
      if (!res.ok || !data.avatarUrl) {
        setStatusError(data.error || "Could not upload profile photo.");
        return;
      }
      setProfile((p) => ({ ...p, avatarUrl: data.avatarUrl }));
      setStatusNotice("Profile photo updated & verified safe ✓");
      if (data.profile) void syncUserProfileToFirestore(data.profile);
    } catch {
      setStatusError("Network error uploading profile photo.");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setStatusError(null);
    setStatusNotice(null);

    const skills = formSkills
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 16);

    const mod = checkSafeFields([
      { label: "name", value: formName },
      { label: "handle", value: formHandle },
      { label: "headline", value: formHeadline },
      { label: "bio", value: formBio },
      ...skills.map((s) => ({ label: "skills", value: s })),
    ]);
    if (!mod.safe) {
      setStatusError(mod.reason || "Please remove inappropriate words.");
      return;
    }

    setSavingProfile(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: formName.trim(),
          handle: formHandle.trim(),
          domain: formDomain,
          headline: formHeadline.trim(),
          bio: formBio.trim(),
          linkedinUrl: formLinkedin.trim(),
          githubUrl: formGithub.trim(),
          websiteUrl: formWebsite.trim(),
          skills,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        profile?: PublicUserProfile;
      };
      if (!res.ok || !data.profile) {
        setStatusError(data.error || "Could not update profile.");
        return;
      }
      const nextHandle = data.profile.handle;
      const oldHandle = profile.handle;
      setProfile(data.profile);
      setEditOpen(false);
      setStatusNotice("Profile saved ✓");
      void syncUserProfileToFirestore(data.profile);
      if (nextHandle !== oldHandle && typeof window !== "undefined") {
        window.history.replaceState({}, "", `/u/${nextHandle}`);
      }
    } catch {
      setStatusError("Network error while saving profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-4 sm:py-[23px] border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>

        <nav className="flex flex-wrap items-center gap-4 sm:gap-6 text-[13px] sm:text-[14px]">
          <Link href="/leaderboard" className="hover:underline underline-offset-4 whitespace-nowrap font-medium">
            Leaderboard 🏆
          </Link>
          <Link href="/explore" className="hover:underline underline-offset-4 whitespace-nowrap">
            Explore gallery
          </Link>
          <Link href="/submit" className="hover:underline underline-offset-4 whitespace-nowrap">
            Review desk ↗
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-10 sm:py-14 space-y-8">
        {statusError && (
          <div className="rounded-[12px] border border-[#e6beb7] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#963c29] flex flex-wrap items-center justify-between gap-2">
            <span>{statusError}</span>
            {!viewerSignedIn && (
              <Link
                href={`/submit?callbackUrl=${encodeURIComponent(`/u/${profile.handle}`)}`}
                className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1 text-[12px] font-medium no-underline"
              >
                Sign in ↗
              </Link>
            )}
          </div>
        )}
        {statusNotice && (
          <div className="rounded-[12px] border border-[#b9decb] bg-[#eef7f3] px-4 py-3 text-[13px] text-[#245c4b]">
            {statusNotice}
          </div>
        )}

        {/* Creator Profile Header Card */}
        <section className="rounded-[20px] border border-[#cbd0de] bg-[#fffefa] p-6 sm:p-8 shadow-xs space-y-6">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="flex flex-col sm:flex-row items-start gap-5 min-w-0">
              <div className="relative shrink-0">
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.name}
                    className="w-20 h-20 sm:w-24 sm:h-24 rounded-[20px] object-cover border border-[#cbd0de]"
                  />
                ) : (
                  <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-[20px] bg-[#141b33] text-[#f5d565] font-editorial text-[32px] flex items-center justify-center">
                    {profile.name.slice(0, 2).toUpperCase()}
                  </div>
                )}

                {isOwnProfile && (
                  <>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => void handleAvatarChange(e.target.files?.[0])}
                    />
                    <button
                      type="button"
                      disabled={avatarBusy}
                      onClick={() => avatarInputRef.current?.click()}
                      title="Upload safe profile photo"
                      className="absolute -bottom-2 -right-2 w-8 h-8 rounded-full bg-[#141b33] text-[#f5d565] border-2 border-[#fffefa] flex items-center justify-center shadow-md cursor-pointer hover:bg-[#1f2a4d]"
                    >
                      {avatarBusy ? (
                        <ButtonSpinner className="w-3.5 h-3.5" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </>
                )}
              </div>

              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#eef1f8] text-[#394982] px-3 py-0.5 font-mono-meta text-[11px] uppercase font-medium">
                    {getDomainLabel(profile.domain)}
                  </span>
                  {profile.bestPoints > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#141b33] text-[#f5d565] px-3 py-0.5 font-mono-meta text-[11px] font-bold">
                      <Trophy className="w-3 h-3" aria-hidden="true" />
                      Best: {profile.bestPoints} PTS
                    </span>
                  )}
                </div>

                <div>
                  <h1 className="editorial-h1 text-[34px] sm:text-[42px] leading-tight text-[#141b33]">
                    {profile.name}
                  </h1>
                  <div className="font-mono-meta text-[13px] text-[#4a5572]">
                    @{profile.handle}
                  </div>
                </div>

                {profile.headline && (
                  <p className="text-[15px] font-medium text-[#141b33]">
                    {profile.headline}
                  </p>
                )}
                {profile.bio && (
                  <p className="text-[14px] leading-[1.6] text-[#4a5572] max-w-[620px]">
                    {profile.bio}
                  </p>
                )}

                {profile.skills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {profile.skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full border border-[#dce1ee] bg-[#faf9f4] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#394982]"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                )}

                {/* Social & Portfolio Links */}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {profile.linkedinUrl && (
                    <a
                      href={profile.linkedinUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                    >
                      <Briefcase className="w-3.5 h-3.5 text-[#0a66c2]" aria-hidden="true" />
                      <span>LinkedIn ↗</span>
                    </a>
                  )}
                  {profile.githubUrl && (
                    <a
                      href={profile.githubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                    >
                      <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>GitHub ↗</span>
                    </a>
                  )}
                  {profile.websiteUrl && (
                    <a
                      href={profile.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                    >
                      <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Portfolio ↗</span>
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Right Action Column */}
            <div className="flex flex-col sm:flex-row md:flex-col items-start sm:items-center md:items-end gap-3 shrink-0">
              {isOwnProfile ? (
                <button
                  type="button"
                  onClick={() => setEditOpen((v) => !v)}
                  className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-semibold hover:bg-[#1f2a4d] cursor-pointer"
                >
                  <Edit3 className="w-4 h-4" aria-hidden="true" />
                  <span>{editOpen ? "Close editor" : "Edit profile"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={followBusy}
                  onClick={() => void handleFollowToggle()}
                  className={`btn-interactive inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-[13px] font-semibold cursor-pointer transition-colors ${
                    isFollowing
                      ? "border border-[#394982] bg-[#eef1f8] text-[#141b33] hover:bg-[#fce8e6] hover:border-[#963c29] hover:text-[#963c29]"
                      : "bg-[#141b33] text-[#f5d565] hover:bg-[#1f2a4d]"
                  }`}
                >
                  {followBusy ? (
                    <ButtonSpinner className="w-4 h-4" />
                  ) : isFollowing ? (
                    <UserCheck className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{isFollowing ? "Following ✓" : "Follow creator"}</span>
                </button>
              )}

              {isOwnProfile && weeklyEligibility && (
                <div className="rounded-full border border-[#dce1ee] bg-[#faf9f4] px-3.5 py-1.5 font-mono-meta text-[11px] text-[#4a5572] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#394982]" aria-hidden="true" />
                  <span>
                    {weeklyEligibility.canPost
                      ? "1 weekly leaderboard slot ready"
                      : `Next post in ${weeklyEligibility.remainingHuman}`}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Stats Strip (Followers / Following / Points / Reviews) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#e5e8f1]">
            <button
              type="button"
              onClick={() => setActiveTab("followers")}
              className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3 text-left hover:bg-[#eef1f8] cursor-pointer transition-colors"
            >
              <div className="font-mono-meta text-[11px] text-[#4a5572]">FOLLOWERS</div>
              <div className="font-editorial text-[26px] text-[#141b33]">
                {followersCount}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("following")}
              className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3 text-left hover:bg-[#eef1f8] cursor-pointer transition-colors"
            >
              <div className="font-mono-meta text-[11px] text-[#4a5572]">FOLLOWING</div>
              <div className="font-editorial text-[26px] text-[#141b33]">
                {followingList.length}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("leaderboard")}
              className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3 text-left hover:bg-[#eef1f8] cursor-pointer transition-colors"
            >
              <div className="font-mono-meta text-[11px] text-[#4a5572]">TOTAL POINTS</div>
              <div className="font-editorial text-[26px] text-[#141b33]">
                {profile.totalPoints}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("reviews")}
              className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3 text-left hover:bg-[#eef1f8] cursor-pointer transition-colors"
            >
              <div className="font-mono-meta text-[11px] text-[#4a5572]">SITE REVIEWS</div>
              <div className="font-editorial text-[26px] text-[#141b33]">
                {reports.length}
              </div>
            </button>
          </div>

          {/* Own Profile Editor */}
          {isOwnProfile && editOpen && (
            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              className="border-t border-[#d4d8e4] pt-6 space-y-4"
            >
              <h2 className="font-editorial text-[24px] text-[#141b33]">
                Edit public profile
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    Public @handle
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    value={formHandle}
                    onChange={(e) => setFormHandle(e.target.value)}
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    Primary Domain
                  </label>
                  <select
                    value={formDomain}
                    onChange={(e) => setFormDomain(e.target.value as LeaderboardDomain)}
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  >
                    {LEADERBOARD_DOMAINS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    Headline
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={formHeadline}
                    onChange={(e) => setFormHeadline(e.target.value)}
                    placeholder="Product Designer building AI workflows"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    LinkedIn URL
                  </label>
                  <input
                    type="url"
                    value={formLinkedin}
                    onChange={(e) => setFormLinkedin(e.target.value)}
                    placeholder="https://linkedin.com/in/your-handle"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    GitHub URL
                  </label>
                  <input
                    type="url"
                    value={formGithub}
                    onChange={(e) => setFormGithub(e.target.value)}
                    placeholder="https://github.com/your-handle"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    Portfolio / Website URL
                  </label>
                  <input
                    type="url"
                    value={formWebsite}
                    onChange={(e) => setFormWebsite(e.target.value)}
                    placeholder="https://yoursite.dev"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                    Skills (comma-separated)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={formSkills}
                    onChange={(e) => setFormSkills(e.target.value)}
                    placeholder="Figma, React, Next.js, TypeScript"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Short Bio
                </label>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={formBio}
                  onChange={(e) => setFormBio(e.target.value)}
                  placeholder="Tell recruiters & fellow builders what you design or engineer..."
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="rounded-full border border-[#cbd0de] px-4 py-2 text-[13px] text-[#4a5572] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2 text-[13px] font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingProfile ? (
                    <ButtonSpinner className="w-3.5 h-3.5" />
                  ) : (
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Save profile</span>
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Profile Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[#d4d8e4] pb-3">
          {(
            [
              { key: "leaderboard", label: `Leaderboard Posts (${leaderboardEntries.length})` },
              { key: "reviews", label: `Site Reviews (${reports.length})` },
              { key: "followers", label: `Followers (${followersCount})` },
              { key: "following", label: `Following (${followingList.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`rounded-full px-4 py-1.5 text-[13px] font-medium border cursor-pointer transition-colors ${
                activeTab === t.key
                  ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                  : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        {activeTab === "leaderboard" && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {leaderboardEntries.length === 0 ? (
              <div className="col-span-full rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-8 text-center text-[14px] text-[#4a5572]">
                {isOwnProfile
                  ? "No portfolios published to the Leaderboard yet. Open any completed report to publish your first entry!"
                  : "This creator hasn't published a portfolio to the Leaderboard yet."}
              </div>
            ) : (
              leaderboardEntries.map((entry) => (
                <article
                  key={entry.id}
                  className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden flex flex-col shadow-xs"
                >
                  <div className="relative aspect-[16/10] bg-[#eef1f8] border-b border-[#d4d8e4]">
                    <img
                      src={entry.heroImage}
                      alt={entry.headline}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-3 left-3 rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 font-mono-meta text-[11px] font-bold">
                      {entry.points} PTS · GRADE {entry.grade}
                    </span>
                    <span className="absolute top-3 right-3 rounded-full bg-[#faf9f4]/95 border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                      {getDomainShortLabel(entry.domain)}
                    </span>
                  </div>
                  <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-1">
                      <div className="font-mono-meta text-[11px] text-[#4a5572]">
                        {entry.siteHost} · {entry.weekKey}
                      </div>
                      <h3 className="font-editorial text-[22px] text-[#141b33]">
                        {entry.headline}
                      </h3>
                      {entry.summaryNote && (
                        <p className="text-[13px] text-[#4a5572] line-clamp-2">
                          {entry.summaryNote}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#eceef5]">
                      <Link
                        href={`/r/${entry.reportSlug}`}
                        className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[12px] font-medium no-underline"
                      >
                        Open review ↗
                      </Link>
                      <a
                        href={entry.targetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-[#cbd0de] px-3 py-1.5 text-[12px] text-[#141b33] hover:bg-[#eef1f8] no-underline"
                      >
                        <span>Visit site</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>
        )}

        {activeTab === "reviews" && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {reports.length === 0 ? (
              <div className="col-span-full rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-8 text-center text-[14px] text-[#4a5572]">
                {isOwnProfile
                  ? "No site audits yet. Start a review from the Review desk!"
                  : "No public reviews shared on this profile yet."}
              </div>
            ) : (
              reports.map((rep) => {
                const scores = rep.diagnostics.scores;
                const vis = rep.visibility ?? "private";
                return (
                  <article
                    key={rep.slug}
                    className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden flex flex-col shadow-xs"
                  >
                    <div className="relative aspect-[16/10] bg-[#eef1f8] border-b border-[#d4d8e4]">
                      <img
                        src={rep.hero.heroImage}
                        alt={rep.siteTitle}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-3 left-3 rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 font-mono-meta text-[11px] font-semibold">
                        GRADE {scores?.grade ?? "B"}
                      </span>
                      {vis !== "public" && (
                        <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-[#faf9f4]/95 border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#4a5572]">
                          <Lock className="w-3 h-3" aria-hidden="true" />
                          {vis}
                        </span>
                      )}
                    </div>
                    <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                      <div className="space-y-1">
                        <div className="font-mono-meta text-[11px] text-[#4a5572]">
                          {rep.siteHost} · v{rep.version}
                        </div>
                        <h3 className="font-editorial text-[22px] text-[#141b33]">
                          {rep.siteTitle}
                        </h3>
                        <p className="text-[13px] text-[#4a5572] line-clamp-2">
                          {rep.hero.lead}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#eceef5]">
                        <Link
                          href={`/r/${rep.slug}`}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[12px] font-medium no-underline"
                        >
                          Open review ↗
                        </Link>
                        {isOwnProfile &&
                          rep.leaderboardDecision?.status !== "published" && (
                            <Link
                              href={`/r/${rep.slug}#overview`}
                              className="rounded-full border border-[#394982] px-3 py-1.5 text-[11px] font-medium text-[#394982] hover:bg-[#eef1f8] no-underline"
                            >
                              Publish to Leaderboard 🏆
                            </Link>
                          )}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {(activeTab === "followers" || activeTab === "following") && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {(activeTab === "followers" ? followersList : followingList).length ===
            0 ? (
              <div className="col-span-full rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-8 text-center text-[14px] text-[#4a5572] flex flex-col items-center gap-2">
                <Users className="w-7 h-7 text-[#8a94b0]" aria-hidden="true" />
                <span>
                  {activeTab === "followers"
                    ? "No followers yet."
                    : "Not following anyone yet."}
                </span>
              </div>
            ) : (
              (activeTab === "followers" ? followersList : followingList).map(
                (person) => (
                  <Link
                    key={person.handle}
                    href={`/u/${person.handle}`}
                    className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4 flex items-center gap-3.5 hover:bg-[#eef1f8]/60 transition-colors no-underline"
                  >
                    {person.avatarUrl ? (
                      <img
                        src={person.avatarUrl}
                        alt={person.name}
                        className="w-11 h-11 rounded-full object-cover border border-[#cbd0de] shrink-0"
                      />
                    ) : (
                      <span className="w-11 h-11 rounded-full bg-[#141b33] text-[#f5d565] font-mono-meta text-[13px] font-bold flex items-center justify-center shrink-0">
                        {person.name.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-[#141b33] truncate">
                        {person.name}
                      </div>
                      <div className="font-mono-meta text-[11px] text-[#4a5572] truncate">
                        @{person.handle} · {getDomainShortLabel(person.domain)}
                      </div>
                    </div>
                  </Link>
                )
              )
            )}
          </div>
        )}
      </main>
    </div>
  );
}
