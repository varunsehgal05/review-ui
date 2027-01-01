"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ButtonSpinner } from "@/components/Spinner";

export function QuickAuditForm() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [fullAtoZ, setFullAtoZ] = useState(true);
  const [isPending, startTransition] = useTransition();
  const [guestBusy, setGuestBusy] = useState(false);
  const [guestStage, setGuestStage] = useState<string | null>(null);
  const [guestError, setGuestError] = useState<string | null>(null);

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

  async function handleGuestPreview() {
    const trimmed = url.trim();
    if (!trimmed) {
      setGuestError("Enter a website URL first to run an instant guest preview.");
      return;
    }
    setGuestBusy(true);
    setGuestError(null);
    setGuestStage("Starting instant browser preview...");
    try {
      const res = await fetch("/api/trial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        request?: { id: string; progressStage?: string };
        error?: string;
      };
      if (!res.ok || !data.request?.id) {
        setGuestError(data.error || "Could not start guest preview.");
        setGuestBusy(false);
        return;
      }
      const reqId = data.request.id;
      for (let attempt = 0; attempt < 45; attempt++) {
        await new Promise((r) => setTimeout(r, 3000));
        const stRes = await fetch(`/api/trial/claim?id=${encodeURIComponent(reqId)}`);
        if (!stRes.ok) continue;
        const st = (await stRes.json()) as {
          status: string;
          progressStage?: string;
          reportSlug?: string;
          errorEasySummary?: string;
        };
        if (st.progressStage) setGuestStage(st.progressStage);
        if (st.status === "Completed" && st.reportSlug) {
          router.push(`/r/${st.reportSlug}?trialClaim=${encodeURIComponent(reqId)}`);
          return;
        }
        if (st.status === "Declined") {
          setGuestError(
            st.errorEasySummary || "Preview audit could not finish cleanly. Try opening Desk ↗."
          );
          setGuestBusy(false);
          return;
        }
      }
      setGuestError("Preview took longer than expected — sign in on Submit Desk to track in background.");
    } catch {
      setGuestError("Network error running guest preview.");
    } finally {
      setGuestBusy(false);
    }
  }

  return (
    <div className="space-y-2.5 max-w-[580px] pt-1">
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
          onChange={(e) => {
            setUrl(e.target.value);
            if (guestError) setGuestError(null);
          }}
          placeholder="Paste any website URL (e.g. yoursite.com)"
          className="flex-1 rounded-full border border-[#9aa4bf] bg-[#fffefa] px-5 py-3.5 text-[14px] text-[#141b33] placeholder:text-[#6d7690] focus:outline-none focus:border-[#141b33] transition-colors"
        />
        <button
          type="submit"
          disabled={isPending || guestBusy}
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
        <button
          type="button"
          disabled={guestBusy}
          onClick={() => void handleGuestPreview()}
          className="btn-interactive inline-flex items-center gap-1.5 rounded-full border border-[#394982] bg-[#fffefa] text-[#394982] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer disabled:opacity-60"
        >
          {guestBusy && <ButtonSpinner className="w-3 h-3" />}
          <span>{guestBusy ? "Running preview…" : "Instant preview (no sign-in) ⚡"}</span>
        </button>
      </div>

      {guestStage && guestBusy && (
        <div className="rounded-[10px] border border-[#cbd0de] bg-[#eef1f8] px-3.5 py-2 font-mono-meta text-[11.5px] text-[#394982]">
          {guestStage}
        </div>
      )}
      {guestError && (
        <div role="alert" className="rounded-[10px] border border-[#e6beb7] bg-[#fce8e6] px-3.5 py-2 text-[12px] text-[#963c29]">
          {guestError}
        </div>
      )}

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
