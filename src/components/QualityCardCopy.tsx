"use client";

import React, { useState } from "react";

export function QualityCardCopy({
  badgeUrl,
  cardUrl,
  siteTitle,
}: {
  badgeUrl: string;
  cardUrl: string;
  siteTitle: string;
}) {
  const [copied, setCopied] = useState<"" | "md" | "html" | "link">("");
  const mdSnippet = `[![SiteScope Quality Card](${badgeUrl})](${cardUrl})`;
  const htmlSnippet = `<a href="${cardUrl}" target="_blank" rel="noopener noreferrer"><img src="${badgeUrl}" alt="SiteScope Quality Card for ${siteTitle}" /></a>`;

  async function copy(kind: "md" | "html" | "link", text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(""), 2000);
    } catch {}
  }

  return (
    <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-eyebrow text-[#394982]">
          SHARE OR EMBED QUALITY BADGE
        </span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void copy("md", mdSnippet)}
            className="rounded-full border border-[#141b33] bg-[#141b33] text-[#f5d565] px-3 py-1 font-mono-meta text-[11px] cursor-pointer"
          >
            {copied === "md" ? "Markdown Copied ✓" : "Copy Markdown Badge"}
          </button>
          <button
            type="button"
            onClick={() => void copy("html", htmlSnippet)}
            className="rounded-full border border-[#cbd0de] bg-[#faf9f4] text-[#141b33] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
          >
            {copied === "html" ? "HTML Copied ✓" : "Copy HTML Embed"}
          </button>
          <button
            type="button"
            onClick={() => void copy("link", cardUrl)}
            className="rounded-full border border-[#cbd0de] bg-[#faf9f4] text-[#394982] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
          >
            {copied === "link" ? "Link Copied ✓" : "Copy Card Link"}
          </button>
        </div>
      </div>

      <div className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] p-3 flex flex-wrap items-center justify-between gap-3">
        <img src={badgeUrl} alt={`SiteScope badge for ${siteTitle}`} height={28} />
        <a
          href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(cardUrl)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono-meta text-[11px] text-[#394982] underline underline-offset-4"
        >
          Share on LinkedIn ↗
        </a>
      </div>
    </div>
  );
}
