"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  Award,
  Briefcase,
  Clock,
  Code2,
  ExternalLink,
  Search,
  Sparkles,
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
  getIsoWeekKey,
  LEADERBOARD_DOMAINS,
} from "@/lib/leaderboard";
import type { LeaderboardDomain, LeaderboardEntry } from "@/types/review";

export interface EnrichedLeaderboardItem extends LeaderboardEntry {
  followersCount: number;
  isFollowedByViewer: boolean;
}

interface WeeklyEligibility {
  canPost: boolean;
  nextEligibleAt?: string;
  remainingHuman?: string;
}

interface LeaderboardClientProps {
  initialEntries: EnrichedLeaderboardItem[];
  viewerEmail: string | null;
  viewerHandle?: string | null;
  initialDomain?: string;
  weeklyEligibility: WeeklyEligibility | null;
}

export function LeaderboardClient({
  initialEntries,
  viewerEmail,
  viewerHandle,
  initialDomain = "all",
  weeklyEligibility,
}: LeaderboardClientProps) {
  const [entries, setEntries] = useState<EnrichedLeaderboardItem[]>(initialEntries);
  const [domainFilter, setDomainFilter] = useState<LeaderboardDomain | "all">(
    LEADERBOARD_DOMAINS.some((d) => d.id === initialDomain)
      ? (initialDomain as LeaderboardDomain)
      : "all"
  );
  const [sortBy, setSortBy] = useState<
    "points" | "followers" | "ai" | "newest"
  >("points");
  const [timeframeFilter, setTimeframeFilter] = useState<"all" | "week" | "30d">(
    "all"
  );
  const [gradeFilter, setGradeFilter] = useState<"all" | "A" | "standout">("all");
  const [query, setQuery] = useState("");
  const [followBusyHandle, setFollowBusyHandle] = useState<string | null>(null);
  const [expandedBreakdownId, setExpandedBreakdownId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const currentWeek = getIsoWeekKey();

  const domainCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      map.set(e.domain, (map.get(e.domain) ?? 0) + 1);
    }
    return map;
  }, [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const nowMs = Date.now();
    const list = entries.filter((e) => {
      if (domainFilter !== "all" && e.domain !== domainFilter) return false;
      if (timeframeFilter === "week" && e.weekKey !== currentWeek) return false;
      if (timeframeFilter === "30d") {
        const ageMs = nowMs - new Date(e.publishedAt).getTime();
        if (Number.isFinite(ageMs) && ageMs > 30 * 24 * 60 * 60 * 1000) return false;
      }
      if (gradeFilter === "A" && e.grade !== "A") return false;
      if (
        gradeFilter === "standout" &&
        e.tier !== "Flagship" &&
        e.tier !== "Standout"
      ) {
        return false;
      }
      if (!q) return true;
      return (
        e.siteTitle.toLowerCase().includes(q) ||
        e.siteHost.toLowerCase().includes(q) ||
        e.ownerName.toLowerCase().includes(q) ||
        e.ownerHandle.toLowerCase().includes(q) ||
        e.headline.toLowerCase().includes(q) ||
        e.roleTag.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "followers") {
        if (b.followersCount !== a.followersCount) {
          return b.followersCount - a.followersCount;
        }
        return b.points - a.points;
      }
      if (sortBy === "ai") {
        if (b.aiScore !== a.aiScore) return b.aiScore - a.aiScore;
        return b.points - a.points;
      }
      if (sortBy === "newest") {
        return (
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
        );
      }
      if (b.points !== a.points) return b.points - a.points;
      return (
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
      );
    });
  }, [entries, domainFilter, timeframeFilter, gradeFilter, currentWeek, query, sortBy]);

  async function handleToggleFollow(targetHandle: string, ownerEmail: string) {
    if (!viewerEmail) {
      setToastMsg("Sign in on SiteScope to follow creators & save your feed.");
      return;
    }
    if (viewerEmail.toLowerCase() === ownerEmail.toLowerCase()) return;
    setFollowBusyHandle(targetHandle);
    setToastMsg(null);
    try {
      const res = await fetch(
        `/api/profile/${encodeURIComponent(targetHandle)}/follow`,
        { method: "POST" }
      );
      const data = (await res.json()) as {
        following?: boolean;
        followersCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setToastMsg(data.error || "Could not update follow status.");
        return;
      }
      setEntries((prev) =>
        prev.map((item) =>
          item.ownerEmail.toLowerCase() === ownerEmail.toLowerCase()
            ? {
                ...item,
                isFollowedByViewer: Boolean(data.following),
                followersCount: data.followersCount ?? item.followersCount,
              }
            : item
        )
      );
    } catch {
      setToastMsg("Network error updating follow status.");
    } finally {
      setFollowBusyHandle(null);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>

        <nav className="flex flex-wrap items-center gap-2 sm:gap-4 text-[13px] sm:text-[14px]">
          <span className="rounded-full bg-[#eef1f8] text-[#141b33] font-semibold px-3 py-1 whitespace-nowrap">
            Leaderboard 🏆
          </span>
          <Link href="/explore" className="px-2 py-1 hover:underline underline-offset-4 whitespace-nowrap">
            Explore gallery
          </Link>
          <Link href="/compare" className="px-2 py-1 hover:underline underline-offset-4 whitespace-nowrap">
            Compare ⇄
          </Link>
          <Link
            href={viewerHandle ? `/u/${viewerHandle}` : "/profile"}
            className="px-2 py-1 hover:underline underline-offset-4 whitespace-nowrap font-medium text-[#394982]"
          >
            {viewerEmail ? "My profile" : "Profiles"}
          </Link>
          <Link
            href="/submit"
            className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[13px] font-medium hover:bg-[#1f2a4d] no-underline whitespace-nowrap"
          >
            Audit &amp; post ↗
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-10 sm:py-14 space-y-9">
        {/* Hero Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-[700px] space-y-3">
            <div className="inline-flex items-center gap-2 font-eyebrow text-[#394982]">
              <Trophy className="w-4 h-4 text-[#e36d43]" aria-hidden="true" />
              <span>DOMAIN PORTFOLIO &amp; SITE LEADERBOARD</span>
            </div>
            <h1 className="editorial-h1 text-[42px] sm:text-[56px] text-[#141b33]">
              Ranked by <em className="editorial-em">real browser craft.</em>
            </h1>
            <p className="text-[15px] sm:text-[17px] text-[#4a5572]">
              Portfolios &amp; sites scored up to <strong>1,000 points</strong> on UX,
              Core Web Vitals, Accessibility, Interactive A–Z controls, Projects &amp; Web AI
              readiness. Curated by domain — max <strong>1 post per week</strong> per user.
            </p>
          </div>

          {/* User Weekly Posting Status Card */}
          <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-4 sm:p-5 lg:w-[330px] shrink-0 space-y-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
                WEEKLY LEADERBOARD SLOT
              </span>
              <span className="rounded-full bg-[#eef1f8] px-2.5 py-0.5 font-mono-meta text-[11px] text-[#141b33]">
                {currentWeek}
              </span>
            </div>
            {!viewerEmail ? (
              <p className="text-[13px] text-[#4a5572]">
                Run a review on{" "}
                <Link href="/submit" className="underline text-[#394982]">
                  SiteScope
                </Link>{" "}
                and opt in after completion with your domain &amp; LinkedIn to rank here.
              </p>
            ) : weeklyEligibility?.canPost ? (
              <p className="text-[13px] text-[#245c4b] font-medium flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Your weekly post slot is open! Open any owned report to publish.</span>
              </p>
            ) : (
              <p className="text-[13px] text-[#8a5612] flex items-center gap-1.5">
                <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  1/1 weekly post used — next project unlocks in{" "}
                  <strong>{weeklyEligibility?.remainingHuman || "7d"}</strong>.
                </span>
              </p>
            )}
          </div>
        </div>

        {toastMsg && (
          <div className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8] px-4 py-3 text-[13px] text-[#141b33] flex items-center justify-between gap-3">
            <span>{toastMsg}</span>
            {!viewerEmail && (
              <Link
                href="/submit?callbackUrl=/leaderboard"
                className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1 text-[12px] font-medium no-underline"
              >
                Sign in ↗
              </Link>
            )}
          </div>
        )}

        {/* Domain Filter Pills + Search / Sort Controls */}
        <div className="space-y-4 border-b border-[#d4d8e4] pb-5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setDomainFilter("all")}
              className={`rounded-full px-4 py-1.5 text-[13px] font-medium border cursor-pointer transition-colors ${
                domainFilter === "all"
                  ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                  : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
              }`}
            >
              All Domains ({entries.length})
            </button>
            {LEADERBOARD_DOMAINS.map((dom) => {
              const count = domainCounts.get(dom.id) ?? 0;
              const active = domainFilter === dom.id;
              return (
                <button
                  key={dom.id}
                  type="button"
                  onClick={() => setDomainFilter(dom.id)}
                  className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium border cursor-pointer transition-colors ${
                    active
                      ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                      : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                  }`}
                >
                  {dom.shortLabel} ({count})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: "all", label: "All time" },
                  { id: "week", label: "This week" },
                  { id: "30d", label: "Last 30 days" },
                ] as const
              ).map((tf) => (
                <button
                  key={tf.id}
                  type="button"
                  onClick={() => setTimeframeFilter(tf.id)}
                  className={`rounded-full px-3 py-1.5 text-[12px] font-medium border cursor-pointer transition-colors ${
                    timeframeFilter === tf.id
                      ? "bg-[#394982] text-[#faf9f4] border-[#394982]"
                      : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de] hover:text-[#141b33]"
                  }`}
                >
                  {tf.label}
                </button>
              ))}

              <select
                aria-label="Filter leaderboard grade tier"
                value={gradeFilter}
                onChange={(e) =>
                  setGradeFilter(e.target.value as "all" | "A" | "standout")
                }
                className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1.5 text-[12px] text-[#141b33]"
              >
                <option value="all">Tier: All grades</option>
                <option value="A">Tier: Grade A only</option>
                <option value="standout">Tier: Flagship &amp; Standout</option>
              </select>

              <select
                aria-label="Sort leaderboard"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as "points" | "followers" | "ai" | "newest")
                }
                className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3.5 py-1.5 text-[13px] text-[#141b33]"
              >
                <option value="points">Sort: Top Leaderboard Points</option>
                <option value="followers">Sort: Most Followed Creators</option>
                <option value="ai">Sort: Best AI Readiness</option>
                <option value="newest">Sort: Newest Published</option>
              </select>
            </div>

            <div className="relative w-full sm:w-[270px]">
              <Search
                className="w-4 h-4 text-[#8a94b0] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search site, role, or @handle..."
                className="w-full rounded-full border border-[#cbd0de] bg-[#fffefa] pl-9 pr-4 py-2 text-[13px]"
              />
            </div>
          </div>
        </div>

        {/* Leaderboard List */}
        {filtered.length === 0 ? (
          <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-10 text-center space-y-4">
            <Award className="w-10 h-10 text-[#394982] mx-auto" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="font-editorial text-[26px] text-[#141b33]">
                No published entries in this view yet
              </h2>
              <p className="text-[14px] text-[#4a5572]">
                Be the first to audit your portfolio or project in{" "}
                <strong>
                  {domainFilter === "all"
                    ? "any domain"
                    : getDomainLabel(domainFilter)}
                </strong>{" "}
                and claim the #1 rank.
              </p>
            </div>
            <Link
              href="/submit"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-semibold no-underline"
            >
              Audit a site &amp; publish ↗
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {filtered.map((item, idx) => {
              const rank = idx + 1;
              const isSelf =
                Boolean(viewerEmail) &&
                viewerEmail!.toLowerCase() === item.ownerEmail.toLowerCase();
              const isBreakdownOpen = expandedBreakdownId === item.id;
              const rankStyle =
                rank === 1
                  ? "bg-[#f5d565] text-[#141b33] border-[#d6b23a]"
                  : rank === 2
                    ? "bg-[#e3e8f2] text-[#141b33] border-[#b4bed4]"
                    : rank === 3
                      ? "bg-[#f2dfd0] text-[#5e2c14] border-[#d4a586]"
                      : "bg-[#faf9f4] text-[#4a5572] border-[#cbd0de]";

              return (
                <article
                  key={item.id}
                  className="rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-4 sm:p-5 shadow-xs hover:shadow-md transition-shadow space-y-4"
                >
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-center">
                    {/* Left: Rank + Thumbnail */}
                    <div className="lg:col-span-4 flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-11 h-11 sm:w-12 sm:h-12 rounded-[12px] border font-mono-meta font-bold text-[15px] flex items-center justify-center shrink-0 ${rankStyle}`}
                      >
                        #{rank}
                      </div>

                      <Link
                        href={`/r/${item.reportSlug}`}
                        className="relative w-32 sm:w-36 aspect-[16/10] rounded-[10px] border border-[#d4d8e4] bg-[#eef1f8] overflow-hidden shrink-0 block"
                      >
                        <img
                          src={item.heroImage}
                          alt={item.headline}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1.5 left-1.5 rounded-full bg-[#141b33]/90 text-[#f5d565] px-2 py-0.5 font-mono-meta text-[10px] font-semibold">
                          GRADE {item.grade}
                        </span>
                      </Link>

                      <div className="min-w-0 space-y-1 lg:hidden">
                        <span className="inline-block rounded-full bg-[#eef1f8] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                          {getDomainShortLabel(item.domain)}
                        </span>
                        <h2 className="font-editorial text-[20px] leading-tight text-[#141b33] truncate">
                          {item.headline}
                        </h2>
                        <div className="font-mono-meta text-[11px] text-[#4a5572] truncate">
                          {item.siteHost}
                        </div>
                      </div>
                    </div>

                    {/* Center: Title, Pitch, Creator */}
                    <div className="lg:col-span-5 min-w-0 space-y-2">
                      <div className="hidden lg:flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[#eef1f8] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                          {getDomainLabel(item.domain)}
                        </span>
                        <span className="font-mono-meta text-[11px] text-[#4a5572]">
                          {item.roleTag}
                        </span>
                      </div>

                      <div className="hidden lg:block">
                        <Link
                          href={`/r/${item.reportSlug}`}
                          className="font-editorial text-[24px] leading-snug text-[#141b33] hover:underline no-underline"
                        >
                          {item.headline}
                        </Link>
                      </div>

                      {item.summaryNote && (
                        <p className="text-[13px] text-[#4a5572] line-clamp-2">
                          {item.summaryNote}
                        </p>
                      )}

                      {/* Creator Row + LinkedIn / GitHub */}
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <Link
                          href={`/u/${item.ownerHandle}`}
                          className="inline-flex items-center gap-2 rounded-full border border-[#dce1ee] bg-[#faf9f4] pl-1 pr-3 py-1 hover:bg-[#eef1f8] no-underline"
                        >
                          {item.ownerAvatarUrl ? (
                            <img
                              src={item.ownerAvatarUrl}
                              alt={item.ownerName}
                              className="w-6 h-6 rounded-full object-cover"
                            />
                          ) : (
                            <span className="w-6 h-6 rounded-full bg-[#141b33] text-[#f5d565] font-mono-meta text-[10px] font-bold flex items-center justify-center">
                              {item.ownerName.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                          <span className="text-[12px] font-medium text-[#141b33]">
                            {item.ownerName}
                          </span>
                          <span className="font-mono-meta text-[11px] text-[#4a5572]">
                            @{item.ownerHandle}
                          </span>
                        </Link>

                        <span className="inline-flex items-center gap-1 font-mono-meta text-[11px] text-[#4a5572]">
                          <Users className="w-3.5 h-3.5" aria-hidden="true" />
                          {item.followersCount} followers
                        </span>

                        {!isSelf && (
                          <button
                            type="button"
                            disabled={followBusyHandle === item.ownerHandle}
                            onClick={() =>
                              void handleToggleFollow(item.ownerHandle, item.ownerEmail)
                            }
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                              item.isFollowedByViewer
                                ? "bg-[#eef1f8] text-[#141b33] border border-[#394982]"
                                : "bg-[#141b33] text-[#f5d565] hover:bg-[#1f2a4d]"
                            }`}
                          >
                            {followBusyHandle === item.ownerHandle ? (
                              <ButtonSpinner className="w-3 h-3" />
                            ) : item.isFollowedByViewer ? (
                              <UserCheck className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <UserPlus className="w-3 h-3" aria-hidden="true" />
                            )}
                            <span>{item.isFollowedByViewer ? "Following" : "Follow"}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Right: Points + Actions */}
                    <div className="lg:col-span-3 flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 border-t lg:border-t-0 lg:border-l border-[#eceef5] pt-3 lg:pt-0 lg:pl-4">
                      <div className="lg:text-right space-y-1">
                        <div className="flex items-center lg:justify-end gap-2">
                          <span className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 font-mono-meta text-[13px] font-bold">
                            {item.points} PTS
                          </span>
                          <span className="rounded-full bg-[#eef1f8] text-[#394982] px-2.5 py-0.5 font-mono-meta text-[10px] font-semibold uppercase">
                            {item.tier}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBreakdownId(isBreakdownOpen ? null : item.id)
                          }
                          className="font-mono-meta text-[11px] text-[#394982] hover:underline cursor-pointer"
                        >
                          {isBreakdownOpen ? "Hide breakdown ▲" : "Points breakdown ▾"}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <a
                          href={item.linkedinUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="LinkedIn profile"
                          className="inline-flex items-center gap-1 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-2.5 py-1 text-[11px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                        >
                          <Briefcase className="w-3 h-3 text-[#0a66c2]" aria-hidden="true" />
                          <span>LinkedIn</span>
                        </a>
                        {item.githubUrl && (
                          <a
                            href={item.githubUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="GitHub profile"
                            className="inline-flex items-center gap-1 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-2.5 py-1 text-[11px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                          >
                            <Code2 className="w-3 h-3" aria-hidden="true" />
                            <span>GitHub</span>
                          </a>
                        )}
                        <a
                          href={item.targetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-full border border-[#cbd0de] bg-[#fffefa] px-2.5 py-1 text-[11px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                        >
                          <span>Site</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                        <Link
                          href={`/r/${item.reportSlug}`}
                          className="rounded-full bg-[#141b33] text-[#faf9f4] px-3 py-1 text-[11px] font-medium hover:bg-[#1f2a4d] no-underline"
                        >
                          Review ↗
                        </Link>
                      </div>
                    </div>
                  </div>

                  {/* Expandable Points Breakdown */}
                  {isBreakdownOpen && (
                    <div className="border-t border-[#e5e8f1] pt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                      {item.breakdown.map((b) => (
                        <div
                          key={b.key}
                          className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-2.5 text-[11px] space-y-0.5"
                        >
                          <div className="font-mono-meta font-semibold text-[#141b33]">
                            +{b.points}/{b.maxPoints}
                          </div>
                          <div className="font-medium text-[#394982]">{b.label}</div>
                          <div className="text-[#4a5572]">{b.reason}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
