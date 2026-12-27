"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Award, CheckCircle2, Clock, ExternalLink, Lock, Sparkles, Trophy, X } from "lucide-react";
import {
  computeLeaderboardPoints,
  getDomainLabel,
  inferDefaultDomain,
  LEADERBOARD_DOMAINS,
} from "@/lib/leaderboard";
import { checkSafeFields } from "@/lib/moderation";
import {
  syncLeaderboardEntryToFirestore,
  syncUserProfileToFirestore,
} from "@/lib/firebase-client";
import { ButtonSpinner } from "@/components/Spinner";
import type {
  LeaderboardDomain,
  LeaderboardEntry,
  PublicUserProfile,
  ReportData,
} from "@/types/review";

interface WeeklyEligibility {
  canPost: boolean;
  nextEligibleAt?: string;
  remainingHuman?: string;
}

interface LeaderboardPublishCardProps {
  report: ReportData;
  isOwner: boolean;
  isAdmin?: boolean;
  ownerHandle?: string;
  ownerLinkedinUrl?: string;
  ownerGithubUrl?: string;
  initialEntry?: LeaderboardEntry | null;
  initialWeeklyEligibility?: WeeklyEligibility;
}

export function LeaderboardPublishCard({
  report,
  isOwner,
  isAdmin,
  ownerHandle,
  ownerLinkedinUrl,
  ownerGithubUrl,
  initialEntry,
  initialWeeklyEligibility,
}: LeaderboardPublishCardProps) {
  const canManage = (isOwner || Boolean(isAdmin)) && !report.isPublicSample;

  const [entry, setEntry] = useState<LeaderboardEntry | null>(initialEntry ?? null);
  const [decisionStatus, setDecisionStatus] = useState<"undecided" | "published" | "declined">(
    initialEntry
      ? "published"
      : report.leaderboardDecision?.status === "declined"
        ? "declined"
        : "undecided"
  );
  const [formOpen, setFormOpen] = useState(false);
  const [domain, setDomain] = useState<LeaderboardDomain>(
    initialEntry?.domain ||
      report.leaderboardDecision?.domain ||
      inferDefaultDomain(report)
  );
  const [linkedinUrl, setLinkedinUrl] = useState(
    initialEntry?.linkedinUrl || ownerLinkedinUrl || ""
  );
  const [githubUrl, setGithubUrl] = useState(
    initialEntry?.githubUrl || ownerGithubUrl || ""
  );
  const [headline, setHeadline] = useState(initialEntry?.headline || report.siteTitle);
  const [roleTag, setRoleTag] = useState(initialEntry?.roleTag || report.targetRole);
  const [summaryNote, setSummaryNote] = useState(
    initialEntry?.summaryNote || report.hero.lead.slice(0, 180)
  );
  const [skillsText, setSkillsText] = useState(
    (report.diagnostics.resumeReview?.detectedSkills ?? []).slice(0, 6).join(", ")
  );
  const [eligibility, setEligibility] = useState<WeeklyEligibility | undefined>(
    initialWeeklyEligibility
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const pointEstimate = useMemo(() => computeLeaderboardPoints(report), [report]);

  if (!canManage && !entry) {
    return null;
  }

  // Visitors viewing an already-published review see a clean leaderboard badge card
  if (!canManage && entry) {
    return (
      <div className="rounded-[14px] border border-[#cbd0de] bg-[#eef1f8]/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[11px] font-semibold">
            <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
            {entry.points} PTS
          </span>
          <span className="font-medium text-[#141b33]">
            Featured on {getDomainLabel(entry.domain)} Leaderboard
          </span>
          {ownerHandle && (
            <Link
              href={`/u/${ownerHandle}`}
              className="font-mono-meta text-[12px] text-[#394982] underline underline-offset-4 hover:text-[#141b33]"
            >
              View @{ownerHandle}&apos;s profile ↗
            </Link>
          )}
        </div>
        <Link
          href={`/leaderboard?domain=${encodeURIComponent(entry.domain)}`}
          className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3.5 py-1 text-[12px] font-medium text-[#141b33] hover:bg-white no-underline"
        >
          View Domain Leaderboard ↗
        </Link>
      </div>
    );
  }

  async function handleDecline() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decline", reportSlug: report.slug }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not update preference.");
        return;
      }
      setDecisionStatus("declined");
      setFormOpen(false);
    } catch {
      setError("Network error while saving preference.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const skills = skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

    const textCheck = checkSafeFields([
      { label: "headline", value: headline },
      { label: "role tagline", value: roleTag },
      { label: "summary", value: summaryNote },
      ...skills.map((s) => ({ label: "skills", value: s })),
    ]);
    if (!textCheck.safe) {
      setError(textCheck.reason || "Please remove inappropriate words.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish",
          reportSlug: report.slug,
          domain,
          linkedinUrl: linkedinUrl.trim(),
          githubUrl: githubUrl.trim() || undefined,
          headline: headline.trim(),
          roleTag: roleTag.trim(),
          summaryNote: summaryNote.trim(),
          skills,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        entry?: LeaderboardEntry;
        profile?: PublicUserProfile;
        weeklyEligibility?: WeeklyEligibility;
      };
      if (!res.ok || !data.entry) {
        if (data.weeklyEligibility) setEligibility(data.weeklyEligibility);
        setError(data.error || "Could not publish to leaderboard.");
        return;
      }
      setEntry(data.entry);
      if (data.weeklyEligibility) setEligibility(data.weeklyEligibility);
      setDecisionStatus("published");
      setFormOpen(false);
      setSuccessMsg(
        `Published to ${getDomainLabel(data.entry.domain)} with ${data.entry.points} points ✓`
      );
      // Best-effort Firebase Firestore sync for Google/Firebase authenticated creators
      void syncLeaderboardEntryToFirestore(data.entry);
      if (data.profile) {
        void syncUserProfileToFirestore(data.profile);
      }
    } catch {
      setError("Network error while publishing to leaderboard.");
    } finally {
      setBusy(false);
    }
  }

  // Collapsed state after choosing "No, keep off Leaderboard"
  if (decisionStatus === "declined" && !formOpen) {
    return (
      <div className="no-print rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <div className="flex items-center gap-2 text-[#4a5572]">
          <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Kept off the public Leaderboard (Worth ~{pointEstimate.totalPoints} pts if published).
          </span>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen(true)}
          className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1 text-[12px] font-medium text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
        >
          Publish later ↗
        </button>
      </div>
    );
  }

  // Published confirmation banner
  if (decisionStatus === "published" && entry && !formOpen) {
    return (
      <div className="no-print rounded-[16px] border border-[#141b33] bg-[#141b33] text-[#faf9f4] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#f5d565] text-[#141b33] px-3 py-0.5 font-mono-meta text-[11px] font-bold">
              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
              {entry.points} / 1000 PTS · {entry.tier.toUpperCase()}
            </span>
            <span className="inline-flex items-center gap-1 font-mono-meta text-[11px] text-[#9ec4b7]">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Live on {getDomainLabel(entry.domain)} Leaderboard
            </span>
          </div>
          <p className="text-[13px] text-[#cad2e6]">
            {successMsg ||
              `Your portfolio is ranked with LinkedIn linked for recruiters & peers. (${eligibility?.canPost ? "Weekly quota ready" : `1 post/week rule · next slot in ${eligibility?.remainingHuman || "7d"}`})`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/leaderboard?domain=${encodeURIComponent(entry.domain)}`}
            className="rounded-full bg-[#f5d565] text-[#141b33] px-4 py-1.5 text-[12px] font-semibold hover:bg-[#fbe285] no-underline"
          >
            View Leaderboard ↗
          </Link>
          {ownerHandle && (
            <Link
              href={`/u/${ownerHandle}`}
              className="rounded-full border border-[#3a4773] px-3.5 py-1.5 text-[12px] text-[#faf9f4] hover:bg-[#1f2a4d] no-underline"
            >
              My Profile
            </Link>
          )}
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            className="rounded-full border border-[#3a4773] px-3.5 py-1.5 text-[12px] text-[#cad2e6] hover:text-white cursor-pointer"
          >
            Edit info
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="no-print rounded-[18px] border-2 border-[#141b33] bg-[#fffefa] p-5 sm:p-6 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-[660px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-3 py-0.5 font-mono-meta text-[11px] font-semibold">
              <Award className="w-3.5 h-3.5" aria-hidden="true" />
              ESTIMATED SCORE: {pointEstimate.totalPoints} / 1000 PTS ({pointEstimate.tier})
            </span>
            <span className="font-mono-meta text-[11px] text-[#394982]">
              1 POST PER WEEK LIMIT
            </span>
          </div>
          <h3 className="font-editorial text-[24px] sm:text-[28px] leading-tight text-[#141b33]">
            Publish {report.siteTitle} to the Domain Leaderboard?
          </h3>
          <p className="text-[13px] sm:text-[14px] text-[#4a5572]">
            Share your audited link with peers &amp; recruiters in your domain, earn ranked
            SiteScope points, and get discovered on your public creator profile. Or keep it
            private — your choice.
          </p>
        </div>

        {!formOpen && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => setFormOpen(true)}
              className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-semibold hover:bg-[#1f2a4d] cursor-pointer"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>Yes, publish to Leaderboard 🏆</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDecline()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-4 py-2.5 text-[13px] font-medium text-[#4a5572] hover:text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>No, keep off leaderboard</span>
            </button>
          </div>
        )}
      </div>

      {/* Transparent Points Breakdown Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1">
        {pointEstimate.breakdown.map((b) => (
          <div
            key={b.key}
            title={b.reason}
            className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] px-2.5 py-2 text-[11px]"
          >
            <div className="font-mono-meta font-semibold text-[#141b33]">
              +{b.points}
              <span className="text-[#8a94b0]">/{b.maxPoints}</span>
            </div>
            <div className="text-[#4a5572] truncate" title={b.label}>
              {b.label.split("(")[0].trim()}
            </div>
          </div>
        ))}
      </div>

      {formOpen && (
        <form
          onSubmit={(e) => void handlePublish(e)}
          className="border-t border-[#d4d8e4] pt-4 space-y-4"
        >
          {eligibility && !eligibility.canPost && !entry && (
            <div className="rounded-[10px] border border-[#e7cd78] bg-[#fdf9ea] px-4 py-3 text-[13px] text-[#7a5b11] flex items-center gap-2">
              <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                You already posted 1 project this week. To keep rankings curated, your next
                new project post unlocks in <strong>{eligibility.remainingHuman}</strong>.
              </span>
            </div>
          )}

          {error && (
            <div className="rounded-[10px] border border-[#e6beb7] bg-[#fce8e6] px-4 py-2.5 text-[13px] text-[#963c29]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="lb-domain"
                className="block font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]"
              >
                Your Domain *
              </label>
              <select
                id="lb-domain"
                value={domain}
                onChange={(e) => setDomain(e.target.value as LeaderboardDomain)}
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px] text-[#141b33]"
              >
                {LEADERBOARD_DOMAINS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lb-linkedin"
                className="block font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]"
              >
                LinkedIn Profile URL * (Required)
              </label>
              <input
                id="lb-linkedin"
                type="url"
                required
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
                placeholder="https://linkedin.com/in/your-handle"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px] text-[#141b33]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lb-headline"
                className="block font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]"
              >
                Project / Portfolio Title
              </label>
              <input
                id="lb-headline"
                type="text"
                maxLength={110}
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder="e.g. VarunOS — Fluid OS Product Design Portfolio"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px] text-[#141b33]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lb-role"
                className="block font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]"
              >
                Target Role / Tagline
              </label>
              <input
                id="lb-role"
                type="text"
                maxLength={80}
                value={roleTag}
                onChange={(e) => setRoleTag(e.target.value)}
                placeholder="e.g. Product Designer · SaaS & AI UX"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px] text-[#141b33]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lb-github"
                className="block font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]"
              >
                GitHub URL (Optional)
              </label>
              <input
                id="lb-github"
                type="url"
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
                placeholder="https://github.com/your-handle"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px] text-[#141b33]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="lb-skills"
                className="block font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]"
              >
                Top Skills (comma-separated)
              </label>
              <input
                id="lb-skills"
                type="text"
                maxLength={180}
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="React, Next.js, Figma, TypeScript"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px] text-[#141b33]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="lb-summary"
              className="block font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]"
            >
              Short Pitch for Leaderboard Card
            </label>
            <input
              id="lb-summary"
              type="text"
              maxLength={240}
              value={summaryNote}
              onChange={(e) => setSummaryNote(e.target.value)}
              placeholder="What makes this portfolio or product worth checking out?"
              className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px] text-[#141b33]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-[12px] text-[#4a5572]">
              Publishing unlocks your public report link on{" "}
              <Link href="/leaderboard" className="underline text-[#394982]">
                /leaderboard
              </Link>{" "}
              &amp; awards <strong>+{pointEstimate.totalPoints} pts</strong>.
            </span>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-full border border-[#cbd0de] px-4 py-2 text-[13px] text-[#4a5572] hover:bg-[#eef1f8] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || (Boolean(eligibility && !eligibility.canPost) && !entry)}
                className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2 text-[13px] font-semibold hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-50"
              >
                {busy && <ButtonSpinner className="w-3.5 h-3.5" />}
                <span>
                  {entry ? "Save Leaderboard Info ✓" : `Confirm & Publish (+${pointEstimate.totalPoints} pts)`}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
