"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ButtonSpinner } from "@/components/Spinner";

export function QuickAuditForm() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = url.trim();
    startTransition(() => {
      if (!trimmed) {
        router.push("/submit");
        return;
      }
      router.push(`/submit?url=${encodeURIComponent(trimmed)}`);
    });
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 max-w-[540px] pt-1"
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
            <span>Run review</span>
            <span className="text-[#f5d565]" aria-hidden="true">
              ↗
            </span>
          </>
        )}
      </button>
    </form>
  );
}
