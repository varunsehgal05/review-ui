"use client";

import React, { useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import {
  compareEnvironmentManifests,
  detectWebsiteChangeDelta,
} from "@/lib/intelligence";
import type { ReportData } from "@/types/review";

interface CompareClientProps {
  reports: ReportData[];
  initialLeftSlug: string;
  initialRightSlug: string;
}

function getMetric(
  report: ReportData,
  key:
    | "desktop"
    | "mobile"
    | "ai"
    | "raw"
    | "lcp"
    | "cls"
    | "axeD"
    | "axeM"
    | "taps"
    | "transfer"
    | "runtimeErrs"
): number {
  switch (key) {
    case "desktop":
      return (
        report.diagnostics.scores?.desktopScore ??
        report.review.tasks.reduce((s, r) => s + (r.desktopGrade ?? 0), 0)
      );
    case "mobile":
      return (
        report.diagnostics.scores?.mobileScore ??
        report.review.tasks.reduce((s, r) => s + (r.mobileGrade ?? 0), 0)
      );
    case "ai":
      return report.diagnostics.scores?.aiScore ?? report.agents.modes.rendered.score;
    case "raw":
      return report.agents.modes.raw.score;
    case "lcp":
      return report.diagnostics.webVitals?.lcpMs ?? report.diagnostics.loadTimeMs;
    case "cls":
      return report.diagnostics.webVitals?.cls ?? 0;
    case "axeD":
      return report.diagnostics.axeDesktopViolations;
    case "axeM":
      return report.diagnostics.axeMobileViolations;
    case "taps":
      return report.diagnostics.mobileMetrics?.smallTapTargetCount ?? 0;
    case "transfer":
      return report.diagnostics.runtimeHealth?.totalTransferKb ?? 0;
    case "runtimeErrs":
      return (
        (report.diagnostics.runtimeHealth?.consoleErrors.length ?? 0) +
        (report.diagnostics.runtimeHealth?.pageErrors.length ?? 0) +
        (report.diagnostics.runtimeHealth?.brokenImages.length ?? 0) +
        (report.diagnostics.runtimeHealth?.failedRequests.length ?? 0)
      );
  }
}

function formatCompareOptionLabel(r: ReportData): string {
  const shortDate = r.createdAt
    ? new Date(r.createdAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      })
    : "";
  const shortTag = r.id ? `#${r.id.slice(0, 4)}` : "";
  const suffix = [shortDate, shortTag].filter(Boolean).join(" · ");
  return `${r.siteTitle} (${r.siteHost}) · v${r.version}${suffix ? ` · ${suffix}` : ""}`;
}

export function CompareClient({
  reports,
  initialLeftSlug,
  initialRightSlug,
}: CompareClientProps) {
  const [leftSlug, setLeftSlug] = useState(initialLeftSlug);
  const [rightSlug, setRightSlug] = useState(initialRightSlug);

  const left = reports.find((r) => r.slug === leftSlug) ?? reports[0];
  const right =
    reports.find((r) => r.slug === rightSlug) ?? reports[1] ?? reports[0];

  const rows: Array<{
    label: string;
    key: Parameters<typeof getMetric>[1];
    unit: string;
    higherBetter: boolean;
  }> = [
    { label: "Desktop UX", key: "desktop", unit: "/10", higherBetter: true },
    { label: "Mobile UX", key: "mobile", unit: "/10", higherBetter: true },
    { label: "AI Readability (Loaded)", key: "ai", unit: "/9", higherBetter: true },
    { label: "Initial HTML AI", key: "raw", unit: "/9", higherBetter: true },
    { label: "LCP Speed", key: "lcp", unit: " ms", higherBetter: false },
    { label: "Layout Shift (CLS)", key: "cls", unit: "", higherBetter: false },
    { label: "Desktop Axe Issues", key: "axeD", unit: "", higherBetter: false },
    { label: "Mobile Axe Issues", key: "axeM", unit: "", higherBetter: false },
    { label: "Small Tap Targets (<44px)", key: "taps", unit: "", higherBetter: false },
    { label: "Page Transfer Weight", key: "transfer", unit: " KB", higherBetter: false },
    { label: "Runtime / Asset Errors", key: "runtimeErrs", unit: "", higherBetter: false },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>
        <nav className="flex flex-wrap items-center gap-2 sm:gap-4 text-[13px] sm:text-[14px]">
          <Link href="/leaderboard" className="px-2 py-1 hover:underline underline-offset-4 whitespace-nowrap font-medium text-[#394982]">
            Leaderboard 🏆
          </Link>
          <Link href="/explore" className="px-2 py-1 hover:underline underline-offset-4 whitespace-nowrap">
            Explore gallery
          </Link>
          <span className="rounded-full bg-[#eef1f8] text-[#141b33] font-semibold px-3 py-1 whitespace-nowrap">
            Compare ⇄
          </span>
          <Link
            href="/submit"
            className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[13px] font-medium hover:bg-[#1f2a4d] no-underline whitespace-nowrap"
          >
            Submit desk ↗
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing pt-10 sm:pt-14 pb-24 space-y-10">
        <div className="max-w-[760px] space-y-3">
          <p className="font-eyebrow text-[#394982]">COMPETITOR &amp; PEER BENCHMARK</p>
          <h1 className="editorial-h1 text-[44px] sm:text-[56px] text-[#141b33]">
            Compare <em className="editorial-em">two sites.</em>
          </h1>
          <p className="text-[16px] text-[#4a5572]">
            Benchmark any two SiteScope reports side by side across UX scores,
            Web Vitals, accessibility findings, and AI readability.
          </p>
        </div>

        {/* Selectors */}
        <div className="rounded-[16px] border border-[#cbd0de] bg-[#e8ecf5] p-5 grid grid-cols-1 md:grid-cols-11 gap-4 items-end">
          <div className="md:col-span-5 space-y-1.5">
            <label
              htmlFor="compare-left"
              className="block font-eyebrow text-[#394982]"
            >
              Site A
            </label>
            <select
              id="compare-left"
              value={left?.slug || ""}
              onChange={(e) => setLeftSlug(e.target.value)}
              className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
            >
              {reports.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {formatCompareOptionLabel(r)}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-1 flex justify-center">
            <button
              type="button"
              onClick={() => {
                setLeftSlug(right.slug);
                setRightSlug(left.slug);
              }}
              aria-label="Swap sites"
              className="rounded-full border border-[#141b33] bg-[#fffefa] px-3.5 py-2 text-[14px] hover:bg-[#141b33] hover:text-[#f5d565] transition-colors cursor-pointer"
            >
              ⇄
            </button>
          </div>

          <div className="md:col-span-5 space-y-1.5">
            <label
              htmlFor="compare-right"
              className="block font-eyebrow text-[#394982]"
            >
              Site B
            </label>
            <select
              id="compare-right"
              value={right?.slug || ""}
              onChange={(e) => setRightSlug(e.target.value)}
              className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
            >
              {reports.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {formatCompareOptionLabel(r)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {left && right && (() => {
          let aLeads = 0;
          let bLeads = 0;
          let tied = 0;
          for (const row of rows) {
            const a = getMetric(left, row.key);
            const b = getMetric(right, row.key);
            const aWins = row.higherBetter ? a > b : a < b;
            const bWins = row.higherBetter ? b > a : b < a;
            if (aWins) aLeads++;
            else if (bWins) bLeads++;
            else tied++;
          }
          return (
          <div className="space-y-8">
            {/* Scoreboard Winner Summary Bar */}
            <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 font-mono-meta text-[12px]">
                <span className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 font-semibold">
                  {left.siteTitle}: {aLeads} wins
                </span>
                <span className="text-[#4a5572]">vs</span>
                <span className="rounded-full bg-[#394982] text-[#faf9f4] px-3 py-1 font-semibold">
                  {right.siteTitle}: {bLeads} wins
                </span>
                {tied > 0 && (
                  <span className="rounded-full bg-[#eef1f8] text-[#4a5572] px-3 py-1">
                    {tied} tied
                  </span>
                )}
              </div>
              <div className="font-mono-meta text-[12px] font-medium text-[#245c4b]">
                {aLeads === bLeads
                  ? "Dead even across all benchmark checks"
                  : aLeads > bLeads
                    ? `${left.siteTitle} leads ${aLeads} of ${rows.length} checks`
                    : `${right.siteTitle} leads ${bLeads} of ${rows.length} checks`}
              </div>
            </div>

            {/* Visual Screenshots & Thesis */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {[
                { label: "SITE A", rep: left },
                { label: "SITE B", rep: right },
              ].map(({ label, rep }) => (
                <div
                  key={`${label}-${rep.slug}`}
                  className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden"
                >
                  <div className="px-5 py-3 border-b border-[#d4d8e4] flex items-center justify-between gap-2 bg-[#f4f5fa]">
                    <span className="font-eyebrow text-[#394982]">
                      {label} · GRADE {rep.diagnostics.scores?.grade ?? "B"}
                    </span>
                    <Link
                      href={`/r/${rep.slug}`}
                      className="font-mono-meta text-[12px] text-[#141b33] underline underline-offset-4"
                    >
                      Open report ↗
                    </Link>
                  </div>
                  <img
                    src={rep.hero.heroImage}
                    alt={rep.siteTitle}
                    className="w-full aspect-[16/10] object-cover border-b border-[#d4d8e4]"
                  />
                  <div className="p-5 space-y-1.5">
                    <div className="font-editorial text-[24px] text-[#141b33]">
                      {rep.siteTitle}
                    </div>
                    <p className="text-[14px] text-[#4a5572]">{rep.hero.lead}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Environment Parity & Change Detector Summary */}
            {(() => {
              const leftEnv = left.diagnostics.environmentManifest;
              const rightEnv = right.diagnostics.environmentManifest;
              const envDiffs = compareEnvironmentManifests(leftEnv, rightEnv);
              const domChanges = detectWebsiteChangeDelta(
                left.diagnostics.changeSnapshot,
                right.diagnostics.changeSnapshot
              );
              const hasManifest = Boolean(leftEnv || rightEnv);
              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-2">
                    <div className="font-eyebrow text-[#394982]">
                      AUDIT ENVIRONMENT PARITY CHECK
                    </div>
                    {!hasManifest ? (
                      <p className="text-[13px] text-[#4a5572]">
                        Environment manifests were not captured on these earlier baseline snapshots. Fresh audits automatically record browser, viewport, locale, and simulation parity.
                      </p>
                    ) : !leftEnv || !rightEnv ? (
                      <p className="text-[13px] text-[#8a5612]">
                        Only one side ({leftEnv ? left.siteTitle : right.siteTitle}) carries a reproducible Environment Manifest — re-audit the other report for full condition parity.
                      </p>
                    ) : envDiffs.length === 0 ? (
                      <p className="text-[13px] text-[#245c4b]">
                        Both reports ran under matching Chromium ({leftEnv.browserVersion}), viewport, locale ({leftEnv.locale}), and simulation conditions.
                      </p>
                    ) : (
                      <ul className="list-disc pl-4 text-[13px] text-[#8a5612] space-y-1">
                        {envDiffs.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-2">
                    <div className="font-eyebrow text-[#394982]">
                      DOM &amp; CONTENT CHANGE DETECTOR
                    </div>
                    <p className="text-[13px] text-[#141b33]">{domChanges.summary}</p>
                    {domChanges.changes.length > 0 && (
                      <ul className="list-disc pl-4 text-[12.5px] text-[#4a5572] space-y-0.5">
                        {domChanges.changes.map((c) => (
                          <li key={c}>{c}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Metric Comparison Table */}
            <div className="overflow-x-auto border border-[#d4d8e4] rounded-[14px] bg-[#fffefa]">
              <table className="w-full min-w-[460px] border-collapse text-left text-[13px] sm:text-[14px]">
                <thead>
                  <tr className="border-b border-[#d4d8e4] font-mono-meta text-[11px] uppercase tracking-wider text-[#394982] bg-[#f4f5fa]">
                    <th className="py-3 px-3 sm:py-3.5 sm:px-4 font-medium">Metric</th>
                    <th className="py-3 px-3 sm:py-3.5 sm:px-4 font-medium">{left.siteTitle}</th>
                    <th className="py-3 px-3 sm:py-3.5 sm:px-4 font-medium">{right.siteTitle}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d4d8e4]">
                  {rows.map((row) => {
                    const a = getMetric(left, row.key);
                    const b = getMetric(right, row.key);
                    const aWins = row.higherBetter ? a > b : a < b;
                    const bWins = row.higherBetter ? b > a : b < a;
                    return (
                      <tr key={row.key}>
                        <td className="py-3.5 px-4 font-medium text-[#141b33]">
                          {row.label}
                        </td>
                        <td
                          className={`py-3.5 px-4 font-mono-meta ${
                            aWins ? "text-[#245c4b] font-bold bg-[#e3f2ec]/40" : "text-[#4a5572]"
                          }`}
                        >
                          {a}
                          {row.unit} {aWins ? "★" : ""}
                        </td>
                        <td
                          className={`py-3.5 px-4 font-mono-meta ${
                            bWins ? "text-[#245c4b] font-bold bg-[#e3f2ec]/40" : "text-[#4a5572]"
                          }`}
                        >
                          {b}
                          {row.unit} {bWins ? "★" : ""}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          );
        })()}
      </main>
    </div>
  );
}
