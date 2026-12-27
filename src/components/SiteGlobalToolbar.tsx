"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Globe, Search, Settings, Trophy, User, X } from "lucide-react";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { checkSafeText } from "@/lib/moderation";
import { useSitePreferences } from "@/components/SitePreferencesProvider";

interface SearchResultsPayload {
  pages: Array<{ title: string; subtitle: string; href: string }>;
  reviews: Array<{
    slug: string;
    siteTitle: string;
    siteHost: string;
    grade: string;
    category: string;
    href: string;
  }>;
  leaderboard: Array<{
    id: string;
    headline: string;
    ownerName: string;
    ownerHandle: string;
    points: number;
    domainLabel: string;
    href: string;
  }>;
  creators: Array<{
    handle: string;
    name: string;
    domainLabel: string;
    href: string;
  }>;
}

export function SiteGlobalToolbar() {
  const { language, setLanguage, translating } = useSitePreferences();

  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResultsPayload | null>(null);

  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Ctrl+K / "/" keyboard shortcut to focus search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
        inputRef.current?.focus();
      } else if (e.key === "Escape") {
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = query.trim();
    if (trimmed) {
      const safe = checkSafeText(trimmed, "search query");
      if (!safe.safe) {
        setSearchError(safe.reason || "18+ or profane words are not allowed.");
        setResults(null);
        return;
      }
    }
    setSearchError(null);

    const timer = setTimeout(() => {
      setLoading(true);
      fetch(`/api/search?q=${encodeURIComponent(trimmed)}`)
        .then(async (r) => {
          const data = await r.json();
          if (!r.ok) {
            setSearchError((data as { error?: string }).error || "Search failed.");
            return;
          }
          setResults(data as SearchResultsPayload);
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 180);

    return () => clearTimeout(timer);
  }, [query, searchOpen]);

  return (
    <div className="no-print w-full bg-[#11172d] text-[#faf9f4] border-b border-[#253059] z-50">
      <div className="wrap-editorial min-h-[44px] py-1.5 flex flex-wrap items-center justify-between gap-2.5">
        {/* Global Search Input */}
        <div
          ref={searchWrapRef}
          className="relative flex-1 min-w-[200px] max-w-[460px]"
        >
          <div className="relative flex items-center">
            <Search
              className="w-3.5 h-3.5 text-[#9aa4bf] absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              value={query}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Search sites, leaderboard, creators, pages... (Ctrl+K)"
              aria-label="Global search across SiteScope"
              className="w-full rounded-full border border-[#2d3a68] bg-[#192244] pl-8 pr-8 py-1.5 text-[12px] text-[#faf9f4] placeholder:text-[#8e9ac0] focus:outline-none focus:border-[#f5d565]"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="absolute right-2.5 text-[#9aa4bf] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {searchOpen && (
            <div className="absolute left-0 right-0 mt-1.5 rounded-[14px] border border-[#cbd0de] bg-[#fffefa] text-[#141b33] shadow-2xl p-3 max-h-[75vh] overflow-y-auto z-[70] space-y-3 text-[12px]">
              {searchError ? (
                <div className="rounded-[8px] bg-[#fce8e6] text-[#963c29] px-3 py-2">
                  {searchError}
                </div>
              ) : loading && !results ? (
                <div className="text-[#4a5572] px-2 py-2">Searching SiteScope…</div>
              ) : results ? (
                <>
                  {results.leaderboard.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-mono-meta text-[10px] uppercase text-[#394982] px-2">
                        Leaderboard
                      </div>
                      {results.leaderboard.map((item) => (
                        <Link
                          key={item.id}
                          href={item.href}
                          onClick={() => setSearchOpen(false)}
                          className="flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 hover:bg-[#eef1f8] no-underline text-[#141b33]"
                        >
                          <span className="truncate font-medium">
                            {item.headline} · <span className="text-[#4a5572]">@{item.ownerHandle}</span>
                          </span>
                          <span className="font-mono-meta text-[10px] rounded-full bg-[#141b33] text-[#f5d565] px-2 py-0.5 shrink-0">
                            {item.points} pts
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}

                  {results.reviews.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-mono-meta text-[10px] uppercase text-[#394982] px-2">
                        Audited Reviews
                      </div>
                      {results.reviews.map((rep) => (
                        <Link
                          key={rep.slug}
                          href={rep.href}
                          onClick={() => setSearchOpen(false)}
                          className="flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 hover:bg-[#eef1f8] no-underline text-[#141b33]"
                        >
                          <span className="truncate">
                            <strong>{rep.siteTitle}</strong>{" "}
                            <span className="text-[#4a5572]">({rep.siteHost})</span>
                          </span>
                          <span className="font-mono-meta text-[10px] rounded-full bg-[#eef1f8] text-[#394982] px-2 py-0.5 shrink-0">
                            GRADE {rep.grade}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}

                  {results.creators.length > 0 && (
                    <div className="space-y-1">
                      <div className="font-mono-meta text-[10px] uppercase text-[#394982] px-2">
                        Creators
                      </div>
                      {results.creators.map((c) => (
                        <Link
                          key={c.handle}
                          href={c.href}
                          onClick={() => setSearchOpen(false)}
                          className="flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 hover:bg-[#eef1f8] no-underline text-[#141b33]"
                        >
                          <span>
                            {c.name} <span className="font-mono-meta text-[11px] text-[#4a5572]">@{c.handle}</span>
                          </span>
                          <span className="font-mono-meta text-[10px] text-[#394982]">
                            {c.domainLabel}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}

                  {results.pages.length > 0 && (
                    <div className="space-y-1 border-t border-[#e5e8f1] pt-2">
                      <div className="font-mono-meta text-[10px] uppercase text-[#4a5572] px-2">
                        Quick Navigation
                      </div>
                      {results.pages.map((p) => (
                        <Link
                          key={p.href}
                          href={p.href}
                          onClick={() => setSearchOpen(false)}
                          className="block rounded-[8px] px-2.5 py-1.5 hover:bg-[#eef1f8] no-underline text-[#141b33]"
                        >
                          <div className="font-medium">{p.title}</div>
                          <div className="text-[11px] text-[#4a5572]">{p.subtitle}</div>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          )}
        </div>

        {/* Right Controls: Language Dropdown + Quick Shortcuts + Settings */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 text-[12px]">
          <Link
            href="/leaderboard"
            className="hidden md:inline-flex items-center gap-1 rounded-full border border-[#2d3a68] bg-[#192244] px-3 py-1 text-[#f5d565] hover:bg-[#243160] no-underline whitespace-nowrap"
          >
            <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Leaderboard</span>
          </Link>

          <Link
            href="/profile"
            className="hidden sm:inline-flex items-center gap-1 rounded-full border border-[#2d3a68] bg-[#192244] px-3 py-1 text-[#faf9f4] hover:bg-[#243160] no-underline whitespace-nowrap"
          >
            <User className="w-3.5 h-3.5 text-[#f5d565]" aria-hidden="true" />
            <span>Profile</span>
          </Link>

          {/* Language Dropdown */}
          <div
            data-no-translate="true"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#2d3a68] bg-[#192244] px-2.5 py-1"
            title="Translate full SiteScope interface"
          >
            <Globe
              className={`w-3.5 h-3.5 text-[#f5d565] shrink-0 ${
                translating ? "animate-spin" : ""
              }`}
              aria-hidden="true"
            />
            <select
              aria-label="Select site language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="bg-transparent text-[#faf9f4] text-[12px] font-medium focus:outline-none cursor-pointer pr-1"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option
                  key={lang.code}
                  value={lang.code}
                  className="bg-[#141b33] text-[#faf9f4]"
                >
                  {lang.nativeLabel} ({lang.label})
                </option>
              ))}
            </select>
          </div>

          <Link
            href="/settings"
            aria-label="Open Settings"
            className="inline-flex items-center gap-1 rounded-full border border-[#2d3a68] bg-[#192244] px-3 py-1 text-[#faf9f4] hover:bg-[#243160] no-underline whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5 text-[#f5d565]" aria-hidden="true" />
            <span className="hidden sm:inline">Settings</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
