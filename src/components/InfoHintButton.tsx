"use client";

import React, { useEffect, useRef, useState } from "react";
import { Info, X } from "lucide-react";
import { explainTermInEasyWords } from "@/lib/easy-glossary";

interface InfoHintButtonProps {
  term: string;
  fallbackNote?: string;
  align?: "left" | "right";
}

export function InfoHintButton({
  term,
  fallbackNote,
  align = "right",
}: InfoHintButtonProps) {
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [hoveredOpen, setHoveredOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const info = explainTermInEasyWords(term, fallbackNote);
  const open = pinnedOpen || hoveredOpen;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setPinnedOpen(false);
        setHoveredOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPinnedOpen(false);
        setHoveredOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      ref={wrapRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setHoveredOpen(true)}
      onMouseLeave={() => setHoveredOpen(false)}
    >
      <button
        type="button"
        aria-label={`Explain ${term} in easy words`}
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (pinnedOpen) {
            setPinnedOpen(false);
            setHoveredOpen(false);
          } else {
            setPinnedOpen(true);
          }
        }}
        className="w-5 h-5 rounded-full border border-[#cbd0de] bg-[#eef1f8] text-[#394982] hover:bg-[#141b33] hover:text-[#f5d565] hover:border-[#141b33] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
      >
        <Info className="w-3 h-3" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={`Easy explanation for ${info.title}`}
          className={`absolute top-full mt-2 ${
            align === "left" ? "left-0" : "right-0"
          } w-72 sm:w-80 rounded-[14px] border border-[#3a4773] bg-[#141b33] text-[#faf9f4] p-4 shadow-2xl z-50 text-left space-y-2`}
        >
          <div className="flex items-start justify-between gap-2 border-b border-[#2a365f] pb-1.5">
            <div>
              <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#f5d565] font-semibold">
                IN EASY WORDS
              </div>
              <div className="text-[13px] font-semibold text-white">
                {info.title}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPinnedOpen(false);
                setHoveredOpen(false);
              }}
              aria-label="Close explanation"
              className="text-[#cad2e6] hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <p className="text-[12px] leading-[1.55] text-[#e8ecf7]">
            {info.inEasyWords}
          </p>

          <div className="rounded-[8px] bg-[#1d2748] px-2.5 py-2 space-y-1 text-[11px]">
            <div className="text-[#f5d565] font-semibold">Why it matters</div>
            <div className="text-[#cad2e6] leading-[1.45]">
              {info.whyItMatters}
            </div>
          </div>

          <div className="text-[11px] leading-[1.45] text-[#b9decb]">
            <strong className="text-white">Quick tip:</strong> {info.quickTip}
          </div>
        </div>
      )}
    </div>
  );
}
