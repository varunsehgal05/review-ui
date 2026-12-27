"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Bell, Check, Globe, Settings, Sliders, Sparkles, UserCheck } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { ButtonSpinner } from "@/components/Spinner";
import { useSitePreferences } from "@/components/SitePreferencesProvider";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { LEADERBOARD_DOMAINS } from "@/lib/leaderboard";
import { checkSafeFields } from "@/lib/moderation";
import type { LeaderboardDomain, ReviewLevel, UserSettings } from "@/types/review";

interface SettingsClientProps {
  signedIn: boolean;
  userEmail: string | null;
  userHandle?: string | null;
  initialSettings: UserSettings;
  initialLinks: {
    linkedinUrl: string;
    githubUrl: string;
    websiteUrl: string;
  };
}

export function SettingsClient({
  signedIn,
  userEmail,
  userHandle,
  initialSettings,
  initialLinks,
}: SettingsClientProps) {
  const { updateLocalSettings, setLanguage } = useSitePreferences();

  const [language, setLangInput] = useState(initialSettings.language || "en");
  const [density, setDensity] = useState<"cozy" | "compact">(
    initialSettings.density || "cozy"
  );
  const [defaultReviewLevel, setDefaultReviewLevel] = useState<ReviewLevel>(
    initialSettings.defaultReviewLevel || "intermediate"
  );
  const [defaultAuditDepth, setDefaultAuditDepth] = useState<"standard" | "full">(
    initialSettings.defaultAuditDepth || "full"
  );
  const [defaultDomain, setDefaultDomain] = useState<LeaderboardDomain>(
    initialSettings.defaultDomain || "ui-ux"
  );
  const [defaultTargetRole, setDefaultTargetRole] = useState(
    initialSettings.defaultTargetRole || ""
  );
  const [defaultResumeUrl, setDefaultResumeUrl] = useState(
    initialSettings.defaultResumeUrl || ""
  );
  const [defaultResumeText, setDefaultResumeText] = useState(
    initialSettings.defaultResumeText || ""
  );
  const [linkedinUrl, setLinkedinUrl] = useState(initialLinks.linkedinUrl);
  const [githubUrl, setGithubUrl] = useState(initialLinks.githubUrl);
  const [websiteUrl, setWebsiteUrl] = useState(initialLinks.websiteUrl);
  const [emailOnAuditDone, setEmailOnAuditDone] = useState(
    initialSettings.emailOnAuditDone
  );
  const [emailOnComment, setEmailOnComment] = useState(
    initialSettings.emailOnComment
  );
  const [weeklyLeaderboardReminder, setWeeklyLeaderboardReminder] = useState(
    initialSettings.weeklyLeaderboardReminder
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);

    const mod = checkSafeFields([
      { label: "default target role", value: defaultTargetRole },
      { label: "saved résumé text", value: defaultResumeText },
    ]);
    if (!mod.safe) {
      setError(mod.reason || "Please remove inappropriate words.");
      return;
    }

    const nextSettings: UserSettings = {
      language,
      density,
      defaultReviewLevel,
      defaultAuditDepth,
      defaultDomain,
      defaultTargetRole: defaultTargetRole.trim(),
      defaultResumeUrl: defaultResumeUrl.trim(),
      defaultResumeText: defaultResumeText.trim(),
      emailOnAuditDone,
      emailOnComment,
      weeklyLeaderboardReminder,
    };

    updateLocalSettings(nextSettings);
    setLanguage(language);

    if (!signedIn) {
      setSavedNotice("Saved preferences in this browser ✓ (Sign in to sync across devices.)");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...nextSettings,
          linkedinUrl: linkedinUrl.trim(),
          githubUrl: githubUrl.trim(),
          websiteUrl: websiteUrl.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not save settings to cloud.");
        return;
      }
      setSavedNotice("All preferences synced to your SiteScope account ✓");
    } catch {
      setError("Network error while saving settings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-4 sm:py-[23px] border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>
        <nav className="flex flex-wrap items-center gap-4 sm:gap-6 text-[13px] sm:text-[14px]">
          <Link href="/leaderboard" className="hover:underline underline-offset-4">
            Leaderboard 🏆
          </Link>
          <Link href="/explore" className="hover:underline underline-offset-4">
            Explore gallery
          </Link>
          {userHandle && (
            <Link href={`/u/${userHandle}`} className="hover:underline underline-offset-4">
              My profile
            </Link>
          )}
          <Link href="/submit" className="hover:underline underline-offset-4">
            Review desk ↗
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-10 sm:py-14 max-w-[920px] space-y-8">
        <div className="space-y-2.5">
          <div className="inline-flex items-center gap-2 font-eyebrow text-[#394982]">
            <Settings className="w-4 h-4 text-[#e36d43]" aria-hidden="true" />
            <span>PREFERENCES &amp; WORKSPACE DEFAULTS</span>
          </div>
          <h1 className="editorial-h1 text-[38px] sm:text-[50px] text-[#141b33]">
            SiteScope <em className="editorial-em">Settings.</em>
          </h1>
          <p className="text-[15px] text-[#4a5572]">
            Configure your global site language, pre-fill résumé/LinkedIn links for audits
            and leaderboard submissions, and manage email alerts.
          </p>
        </div>

        {!signedIn && (
          <div className="rounded-[14px] border border-[#e7cd78] bg-[#fdf9ea] px-4 py-3 text-[13px] text-[#7a5b11] flex flex-wrap items-center justify-between gap-2">
            <span>
              You&apos;re editing browser-local preferences. Sign in to sync your saved defaults
              across devices and manage email alerts.
            </span>
            <Link
              href="/submit?callbackUrl=/settings"
              className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[12px] font-medium no-underline"
            >
              Sign in ↗
            </Link>
          </div>
        )}

        {error && (
          <div className="rounded-[12px] border border-[#e6beb7] bg-[#fce8e6] px-4 py-3 text-[13px] text-[#963c29]">
            {error}
          </div>
        )}
        {savedNotice && (
          <div className="rounded-[12px] border border-[#b9decb] bg-[#eef7f3] px-4 py-3 text-[13px] text-[#245c4b]">
            {savedNotice}
          </div>
        )}

        <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
          {/* 1. Language & Experience */}
          <section className="rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
            <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
              <Globe className="w-4 h-4" aria-hidden="true" />
              <span>LANGUAGE &amp; DISPLAY</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Full-Site Language
                </label>
                <select
                  value={language}
                  onChange={(e) => {
                    setLangInput(e.target.value);
                    setLanguage(e.target.value);
                  }}
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.nativeLabel} — {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Layout Spacing Density
                </label>
                <select
                  value={density}
                  onChange={(e) => setDensity(e.target.value as "cozy" | "compact")}
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                >
                  <option value="cozy">Cozy (Default editorial spacing)</option>
                  <option value="compact">Compact (Denser cards &amp; tables)</option>
                </select>
              </div>
            </div>
          </section>

          {/* 2. Default Audit Configuration */}
          <section className="rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
            <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
              <Sliders className="w-4 h-4" aria-hidden="true" />
              <span>AUDIT &amp; LEADERBOARD DEFAULTS</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Default Audit Depth
                </label>
                <select
                  value={defaultAuditDepth}
                  onChange={(e) =>
                    setDefaultAuditDepth(e.target.value as "standard" | "full")
                  }
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                >
                  <option value="full">Full A–Z (Apps, Tabs, Projects, Résumé)</option>
                  <option value="standard">Standard Quick Audit</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Default Review Strictness
                </label>
                <select
                  value={defaultReviewLevel}
                  onChange={(e) => setDefaultReviewLevel(e.target.value as ReviewLevel)}
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                >
                  <option value="beginner">Beginner / Student</option>
                  <option value="intermediate">Intermediate / Mid-Level</option>
                  <option value="senior">Senior / Staff</option>
                  <option value="flagship">Flagship / Award Grade</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Primary Leaderboard Domain
                </label>
                <select
                  value={defaultDomain}
                  onChange={(e) =>
                    setDefaultDomain(e.target.value as LeaderboardDomain)
                  }
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                >
                  {LEADERBOARD_DOMAINS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* 3. Saved Social Links & Pre-filled Résumé */}
          <section className="rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
            <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
              <UserCheck className="w-4 h-4" aria-hidden="true" />
              <span>PRE-FILLED PORTFOLIO, SOCIALS &amp; RÉSUMÉ</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Default Target Role
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={defaultTargetRole}
                  onChange={(e) => setDefaultTargetRole(e.target.value)}
                  placeholder="e.g. Product Designer · Full-Stack AI Engineer"
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Saved LinkedIn URL
                </label>
                <input
                  type="url"
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  placeholder="https://linkedin.com/in/your-handle"
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Saved GitHub URL
                </label>
                <input
                  type="url"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  placeholder="https://github.com/your-handle"
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                  Saved Website / Portfolio URL
                </label>
                <input
                  type="url"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://yoursite.dev"
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                Saved Résumé PDF Link (Optional)
              </label>
              <input
                type="url"
                value={defaultResumeUrl}
                onChange={(e) => setDefaultResumeUrl(e.target.value)}
                placeholder="https://yoursite.dev/resume.pdf"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono-meta text-[11px] uppercase text-[#394982]">
                Saved Résumé / Skills Text (Optional)
              </label>
              <textarea
                rows={3}
                maxLength={8000}
                value={defaultResumeText}
                onChange={(e) => setDefaultResumeText(e.target.value)}
                placeholder="Paste your default résumé summary/skills to auto-fill future audits..."
                className="w-full rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2.5 text-[13px]"
              />
            </div>
          </section>

          {/* 4. Email Notifications */}
          <section className="rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-3">
            <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
              <Bell className="w-4 h-4" aria-hidden="true" />
              <span>EMAIL ALERTS {userEmail ? `(${userEmail})` : ""}</span>
            </div>

            <label className="flex items-center gap-3 text-[14px] cursor-pointer">
              <input
                type="checkbox"
                checked={emailOnAuditDone}
                onChange={(e) => setEmailOnAuditDone(e.target.checked)}
                className="w-4 h-4 accent-[#141b33]"
              />
              <span>Email me when background browser audits finish or fail</span>
            </label>
            <label className="flex items-center gap-3 text-[14px] cursor-pointer">
              <input
                type="checkbox"
                checked={emailOnComment}
                onChange={(e) => setEmailOnComment(e.target.checked)}
                className="w-4 h-4 accent-[#141b33]"
              />
              <span>Email me when collaborators comment on my shared reviews</span>
            </label>
            <label className="flex items-center gap-3 text-[14px] cursor-pointer">
              <input
                type="checkbox"
                checked={weeklyLeaderboardReminder}
                onChange={(e) => setWeeklyLeaderboardReminder(e.target.checked)}
                className="w-4 h-4 accent-[#141b33]"
              />
              <span>Weekly leaderboard slot notifications (1 project post / week)</span>
            </label>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-[13px]">
              {userHandle && (
                <Link
                  href={`/u/${userHandle}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#fffefa] px-4 py-2 font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#394982]" aria-hidden="true" />
                  <span>Open public profile ↗</span>
                </Link>
              )}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-6 py-2.5 text-[14px] font-semibold hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
            >
              {busy ? (
                <ButtonSpinner className="w-4 h-4" />
              ) : (
                <Check className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{busy ? "Saving..." : "Save all settings"}</span>
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
