"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ButtonSpinner } from "@/components/Spinner";

export function QuickAuditForm() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [fullAtoZ, setFullAtoZ] = useState(true);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = url.trim();
    const depth = fullAtoZ ? "full" : "standard";
    startTransition(() => {
      if (!trimmed) {
        router.push(`/submit?auditDepth=${depth}`);
        return;
      }
      router.push(`/submit?url=${encodeURIComponent(trimmed)}&auditDepth=${depth}`);
    });
  }

  return (
    <div className="space-y-2.5 max-w-[560px] pt-1">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
      >
        <label htmlFor="hero-quick-url" className="sr-only">
          Website URL to audit
        </label>
        <input
          id="hero-quick-url"
          name="quickUrl"
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste any website URL (e.g. yoursite.com)"
          className="flex-1 rounded-full border border-[#9aa4bf] bg-[#fffefa] px-5 py-3.5 text-[14px] text-[#141b33] placeholder:text-[#6d7690] focus:outline-none focus:border-[#141b33] transition-colors"
        />
        <button
          type="submit"
          disabled={isPending}
          className="btn-interactive inline-flex items-center justify-center gap-2 rounded-full bg-[#141b33] text-[#faf9f4] px-6 py-3.5 text-[15px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-75 shrink-0"
        >
          {isPending ? (
            <>
              <ButtonSpinner className="w-4 h-4 text-[#f5d565]" />
              <span>Opening desk…</span>
            </>
          ) : (
            <>
              <span>{fullAtoZ ? "Run A–Z review" : "Run review"}</span>
              <span className="text-[#f5d565]" aria-hidden="true">
                ↗
              </span>
            </>
          )}
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <button
          type="button"
          aria-pressed={fullAtoZ}
          onClick={() => setFullAtoZ((v) => !v)}
          className={`btn-interactive inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono-meta text-[11px] cursor-pointer ${
            fullAtoZ
              ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
              : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de] hover:bg-[#eef1f8]"
          }`}
        >
          <span>{fullAtoZ ? "A–Z Full Crawl: ON ✓" : "A–Z Full Crawl: OFF"}</span>
        </button>
        <span className="text-[#6d7690]">
          Opens internal apps, sidebar tabs, modals &amp; interactive buttons
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
        <span className="font-mono-meta uppercase tracking-wider text-[#6d7690] mr-1">
          Try:
        </span>
        {[
          { label: "linear.app", url: "https://linear.app/" },
          { label: "sparkcloud.studio", url: "https://sparkcloud.studio/" },
        ].map((sample) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => setUrl(sample.url)}
            className="rounded-full border border-[#d4d8e4] bg-[#fffefa] px-2.5 py-0.5 font-mono-meta text-[#394982] hover:border-[#141b33] hover:bg-[#eef1f8] transition-colors cursor-pointer"
          >
            {sample.label}
          </button>
        ))}
      </div>
    </div>
  );
}
