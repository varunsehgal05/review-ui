"use client";

import React, { useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { buildAnimationSuggestions } from "@/lib/animation-advisor";
import { InfoHintButton } from "@/components/InfoHintButton";
import type { AnimationSuggestion, ReportData } from "@/types/review";

function LivePreviewChip({ kind }: { kind: AnimationSuggestion["previewEffect"] }) {
  const [pulseTick, setPulseTick] = useState(0);

  if (kind === "fade_rise") {
    return (
      <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
        <div key={pulseTick} className="animate-fade-rise space-y-1">
          <div className="h-2.5 w-24 rounded-full bg-[#141b33]" />
          <div className="h-2 w-16 rounded-full bg-[#9aa4bf]" />
        </div>
        <button
          type="button"
          onClick={() => setPulseTick((n) => n + 1)}
          className="rounded-full border border-[#cbd0de] bg-white px-2.5 py-1 font-mono-meta text-[10px] text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
        >
          Replay demo ↻
        </button>
      </div>
    );
  }

  if (kind === "card_lift") {
    return (
      <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3">
        <div className="rounded-[8px] border border-[#cbd0de] bg-white px-3 py-2 text-[11px] font-medium text-[#141b33] transition-all duration-200 hover:-translate-y-1 hover:shadow-md cursor-pointer flex items-center justify-between">
          <span>Hover card to preview lift</span>
          <span className="font-mono-meta text-[10px] text-[#394982]">-4px ↑</span>
        </div>
      </div>
    );
  }

  if (kind === "dock_spring") {
    return (
      <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {["Home", "Work", "CV"].map((lbl) => (
            <span
              key={lbl}
              className="rounded-lg border border-[#cbd0de] bg-white px-2.5 py-1 text-[11px] font-medium text-[#141b33] transition-transform duration-150 hover:-translate-y-1 hover:scale-110 cursor-pointer"
            >
              {lbl}
            </span>
          ))}
        </div>
        <span className="font-mono-meta text-[10px] text-[#4a5572]">Hover icons</span>
      </div>
    );
  }

  if (kind === "crossfade") {
    return (
      <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
        <span
          key={pulseTick}
          className={`text-[11px] font-medium text-[#141b33] transition-all duration-200 ${
            pulseTick % 2 === 1 ? "opacity-40 scale-95" : "opacity-100 scale-100"
          }`}
        >
          {pulseTick % 2 === 1 ? "Splash fading out…" : "Main view crisp"}
        </span>
        <button
          type="button"
          onClick={() => setPulseTick((n) => n + 1)}
          className="rounded-full border border-[#cbd0de] bg-white px-2.5 py-1 font-mono-meta text-[10px] text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
        >
          Toggle fade
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
      <button
        type="button"
        className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1 text-[11px] font-medium transition-transform duration-100 active:scale-95 cursor-pointer"
      >
        Press &amp; hold me
      </button>
      <span className="font-mono-meta text-[10px] text-[#4a5572]">scale(0.97) on press</span>
    </div>
  );
}

export function AnimationSuggestionsSection({ report }: { report: ReportData }) {
  const suggestions = buildAnimationSuggestions(report);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openCodeId, setOpenCodeId] = useState<string | null>(suggestions[0]?.id ?? null);

  async function copySnippet(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore clipboard block
    }
  }

  return (
    <section id="animations" className="border-t border-[#d4d8e4] bg-[#faf9f4]">
      <div className="wrap-editorial py-16 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-2.5">
            <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
              <Sparkles className="w-4 h-4 text-[#e36d43]" aria-hidden="true" />
              <span>MOTION &amp; ANIMATION SUGGESTIONS</span>
              <InfoHintButton
                term="GPU Transform Animations & CLS"
                fallbackNote="Always animate CSS transform and opacity (not width, height, or top/left) so animations stay 60fps smooth without causing layout shift (CLS)."
                align="left"
              />
            </div>
            <h2 className="editorial-h2 text-[32px] sm:text-[40px] text-[#141b33]">
              Where to add animation &amp; how each works
            </h2>
            <p className="text-[15px] text-[#4a5572]">
              Tailored motion recommendations for {report.siteTitle} — specifying the exact
              UI section, animation pattern, user trigger, timing curve, why it improves UX,
              and ready-to-paste GPU-safe code (with <code className="text-[13px]">prefers-reduced-motion</code>).
            </p>
          </div>
          <span className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3.5 py-1.5 font-mono-meta text-[11px] text-[#141b33]">
            {suggestions.length} Motion Blueprints
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {suggestions.map((item) => {
            const isCodeOpen = openCodeId === item.id;
            return (
              <article
                key={item.id}
                className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 sm:p-6 shadow-xs flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#394982]">
                        WHERE TO ADD
                      </div>
                      <h3 className="font-editorial text-[22px] leading-snug text-[#141b33]">
                        {item.where}
                      </h3>
                    </div>
                    <span className="rounded-full bg-[#eef1f8] text-[#141b33] px-3 py-1 font-mono-meta text-[10px] font-semibold">
                      {item.durationAndEasing.split("·")[0].trim()}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
                    <div className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] p-3">
                      <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                        KIND OF ANIMATION
                      </div>
                      <div className="font-semibold text-[#141b33] mt-0.5">
                        {item.animationType}
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] p-3">
                      <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                        TRIGGER &amp; EASING
                      </div>
                      <div className="text-[#141b33] mt-0.5">{item.trigger}</div>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-[13px] leading-[1.55]">
                    <div>
                      <strong className="text-[#141b33]">How it works: </strong>
                      <span className="text-[#4a5572]">{item.howItWorks}</span>
                    </div>
                    <div>
                      <strong className="text-[#245c4b]">Why it helps UX: </strong>
                      <span className="text-[#4a5572]">{item.whyItHelps}</span>
                    </div>
                  </div>

                  <LivePreviewChip kind={item.previewEffect} />
                </div>

                <div className="pt-2 border-t border-[#eceef5] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setOpenCodeId(isCodeOpen ? null : item.id)}
                      className="font-mono-meta text-[11px] text-[#394982] hover:underline cursor-pointer"
                    >
                      {isCodeOpen ? "Hide CSS / Motion snippet ▲" : "View copyable CSS / Motion code ▾"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void copySnippet(item.id, item.codeSnippet)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3 py-1 font-mono-meta text-[11px] text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                    >
                      {copiedId === item.id ? (
                        <Check className="w-3 h-3 text-[#245c4b]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>{copiedId === item.id ? "Copied ✓" : "Copy snippet"}</span>
                    </button>
                  </div>

                  {isCodeOpen && (
                    <pre className="rounded-[10px] bg-[#141b33] text-[#f4f6fc] p-3.5 text-[11px] leading-[1.55] overflow-x-auto font-mono-meta">
                      <code>{item.codeSnippet}</code>
                    </pre>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
