"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import type { ReportData, SiteCategory } from "@/types/review";

interface ExploreClientProps {
  reports: ReportData[];
  userEmail: string | null;
}

const CATEGORIES: Array<{ value: SiteCategory | "all"; label: string }> = [
  { value: "all", label: "All sites" },
  { value: "portfolio", label: "Portfolio" },
  { value: "saas", label: "SaaS" },
  { value: "landing", label: "Landing" },
  { value: "webapp", label: "Web app" },
];

export function ExploreClient({ reports, userEmail }: ExploreClientProps) {
  const [category, setCategory] = useState<SiteCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "grade" | "lcp" | "ai">("newest");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = reports.filter((r) => {
      if (category !== "all" && r.siteCategory !== category) return false;
      if (!q) return true;
      return (
        r.siteTitle.toLowerCase().includes(q) ||
        r.siteHost.toLowerCase().includes(q) ||
        r.hero.lead.toLowerCase().includes(q)
      );
    });
    const gradeWeight: Record<string, number> = { A: 4, B: 3, C: 2, D: 1 };
    return [...list].sort((a, b) => {
      if (sortBy === "grade") {
        const ga = gradeWeight[a.diagnostics.scores?.grade ?? "C"] ?? 2;
        const gb = gradeWeight[b.diagnostics.scores?.grade ?? "C"] ?? 2;
        if (gb !== ga) return gb - ga;
        return (b.diagnostics.scores?.desktopScore ?? 0) - (a.diagnostics.scores?.desktopScore ?? 0);
      }
      if (sortBy === "lcp") {
        const la = a.diagnostics.webVitals?.lcpMs ?? a.diagnostics.loadTimeMs;
        const lb = b.diagnostics.webVitals?.lcpMs ?? b.diagnostics.loadTimeMs;
        return la - lb;
      }
      if (sortBy === "ai") {
        const aa = a.diagnostics.scores?.aiScore ?? a.agents.modes.rendered.score;
        const ab = b.diagnostics.scores?.aiScore ?? b.agents.modes.rendered.score;
        return ab - aa;
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [reports, category, query, sortBy]);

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
          <span className="rounded-full bg-[#eef1f8] text-[#141b33] font-semibold px-3 py-1 whitespace-nowrap">
            Explore gallery
          </span>
          <Link href="/compare" className="px-2 py-1 hover:underline underline-offset-4 whitespace-nowrap">
            Compare ⇄
          </Link>
          {userEmail && (
            <Link href="/profile" className="px-2 py-1 hover:underline underline-offset-4 whitespace-nowrap">
              My profile
            </Link>
          )}
          <Link
            href="/submit"
            className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[13px] font-medium hover:bg-[#1f2a4d] no-underline whitespace-nowrap"
          >
            {userEmail ? "Review desk ↗" : "Submit a site ↗"}
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing pt-10 sm:pt-14 pb-24 space-y-8">
        <div className="max-w-[720px] space-y-3">
          <p className="font-eyebrow text-[#394982]">PUBLIC BENCHMARK GALLERY</p>
          <h1 className="editorial-h1 text-[46px] sm:text-[58px] text-[#141b33]">
            Explore <em className="editorial-em">reviewed sites.</em>
          </h1>
          <p className="text-[16px] text-[#4a5572]">
            Browse public dual-lens reviews, inspect real UX &amp; AI
            readability scores, or compare any two sites side by side.
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d4d8e4] pb-5">
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => {
              const active = category === c.value;
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setCategory(c.value)}
                  className={`rounded-full px-4 py-1.5 text-[13px] font-medium border cursor-pointer transition-colors ${
                    active
                      ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                      : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <span className="font-mono-meta text-[11px] text-[#4a5572] mr-1">
              Showing {filtered.length} of {reports.length}
            </span>
            <select
              aria-label="Sort public reviews"
              value={sortBy}
              onChange={(e) =>
                setSortBy(e.target.value as "newest" | "grade" | "lcp" | "ai")
              }
              className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2 text-[13px] text-[#141b33]"
            >
              <option value="newest">Sort: Newest</option>
              <option value="grade">Sort: Highest grade</option>
              <option value="lcp">Sort: Fastest LCP</option>
              <option value="ai">Sort: Best AI score</option>
            </select>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by site or thesis..."
              className="w-full sm:w-[250px] rounded-full border border-[#cbd0de] bg-[#fffefa] px-4 py-2 text-[13px]"
            />
          </div>
        </div>

        {/* Grid */}
        {filtered.length === 0 ? (
          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-8 text-center space-y-3">
            <p className="text-[15px] text-[#4a5572]">
              No public reviews match that filter yet.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {(category !== "all" || query.trim() !== "") && (
                <button
                  type="button"
                  onClick={() => {
                    setCategory("all");
                    setQuery("");
                  }}
                  className="rounded-full border border-[#cbd0de] bg-[#eef1f8] text-[#141b33] px-4 py-2 text-[13px] font-medium hover:bg-[#dfe6f5] cursor-pointer"
                >
                  Reset filters
                </button>
              )}
              <Link
                href="/submit"
                className="inline-block rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2 text-[13px] font-medium"
              >
                Audit a site &amp; make it public ↗
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filtered.map((rep) => {
              const scores = rep.diagnostics.scores;
              return (
                <article
                  key={rep.slug}
                  className="card-lift animate-fade-rise rounded-[16px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden flex flex-col shadow-xs hover:shadow-md"
                >
                  <div className="relative aspect-[16/10] bg-[#eef1f8] border-b border-[#d4d8e4] overflow-hidden">
                    <img
                      src={rep.hero.heroImage}
                      alt={rep.siteTitle}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-3 left-3 rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 font-mono-meta text-[11px] font-semibold">
                      GRADE {scores?.grade ?? "B"}
                    </span>
                    <span className="absolute top-3 right-3 rounded-full bg-[#faf9f4]/95 border border-[#cbd0de] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                      {rep.siteCategory}
                    </span>
                  </div>

                  <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-1.5">
                      <div className="font-mono-meta text-[11px] text-[#4a5572] truncate">
                        {rep.siteHost}
                      </div>
                      <h2 className="font-editorial text-[24px] leading-tight text-[#141b33]">
                        {rep.siteTitle}
                      </h2>
                      <p className="text-[13px] text-[#4a5572] line-clamp-2">
                        {rep.hero.lead}
                      </p>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-[#eceef5]">
                      <div className="flex flex-wrap gap-2 font-mono-meta text-[11px] text-[#141b33]">
                        <span className="rounded-full bg-[#eef1f8] px-2.5 py-0.5">
                          Desktop {scores?.desktopScore ?? 7}/10
                        </span>
                        <span className="rounded-full bg-[#eef1f8] px-2.5 py-0.5">
                          Mobile {scores?.mobileScore ?? 7}/10
                        </span>
                        <span className="rounded-full bg-[#eef1f8] px-2.5 py-0.5">
                          AI {scores?.aiScore ?? rep.agents.modes.rendered.score}/9
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <Link
                          href={`/r/${rep.slug}`}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d]"
                        >
                          Open review ↗
                        </Link>
                        <Link
                          href={`/compare?left=${encodeURIComponent(rep.slug)}`}
                          className="rounded-full border border-[#cbd0de] px-3.5 py-1.5 text-[12px] text-[#141b33] hover:bg-[#eef1f8]"
                        >
                          Compare ⇄
                        </Link>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
