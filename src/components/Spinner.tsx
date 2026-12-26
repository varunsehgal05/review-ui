import React from "react";

export function ButtonSpinner({
  className = "w-3.5 h-3.5",
}: {
  className?: string;
}) {
  return (
    <svg
      className={`animate-spin shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="3"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ScopeLoader({
  label = "Loading SiteScope…",
}: {
  label?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-8">
      <div className="relative w-14 h-14 flex items-center justify-center">
        <div className="absolute inset-0 rounded-2xl bg-[#141b33] shadow-lg animate-scope-breathe" />
        <div className="relative w-7 h-7 rounded-full border-2 border-[#f5d565]/30 border-t-[#f5d565] animate-spin" />
        <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#e36d43] animate-pulse" />
      </div>
      <div className="font-mono-meta text-[12px] tracking-wider uppercase text-[#394982]">
        {label}
      </div>
    </div>
  );
}
