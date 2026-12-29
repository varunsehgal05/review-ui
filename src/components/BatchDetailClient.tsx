"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { ButtonSpinner } from "@/components/Spinner";
import type { BatchAuditRecord, ReviewStatus } from "@/types/review";

interface BatchItemRow {
  requestId: string;
  url: string;
  status: ReviewStatus;
  progressStage: string;
  queuePosition?: number;
  reportSlug?: string;
  grade?: string;
  desktopScore?: number;
  mobileScore?: number;
  aiScore?: number;
  errorMessage?: string;
}

interface BatchDetailClientProps {
  initialBatch: BatchAuditRecord;
  initialSummary: {
    total: number;
    completed: number;
    active: number;
    failed: number;
    cancelled: number;
  };
  initialItems: BatchItemRow[];
}

export function BatchDetailClient({
  initialBatch,
  initialSummary,
  initialItems,
}: BatchDetailClientProps) {
  const [summary, setSummary] = useState(initialSummary);
  const [items, setItems] = useState<BatchItemRow[]>(initialItems);
  const [refreshing, setRefreshing] = useState(false);

  async function fetchBatchStatus() {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/batches/${encodeURIComponent(initialBatch.id)}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        summary?: typeof initialSummary;
        items?: BatchItemRow[];
      };
      if (data.summary) setSummary(data.summary);
      if (data.items) setItems(data.items);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (summary.active === 0) return;
    const timer = setInterval(() => {
      void fetchBatchStatus();
    }, 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary.active, initialBatch.id]);

  async function handleCancelItem(requestId: string) {
    const res = await fetch(`/api/reviews/${encodeURIComponent(requestId)}/cancel`, {
      method: "POST",
    });
    if (res.ok) {
      await fetchBatchStatus();
    }
  }

  const doneCount = summary.completed + summary.failed + summary.cancelled;
  const pct = summary.total > 0 ? Math.round((doneCount / summary.total) * 100) : 0;

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>
        <nav className="flex flex-wrap items-center gap-3 text-[13.5px]">
          <Link href="/submit" className="px-2 py-1 hover:underline underline-offset-4">
            Review desk
          </Link>
          <Link href="/projects" className="px-2 py-1 hover:underline underline-offset-4">
            Projects
          </Link>
          <Link href="/leaderboard" className="px-2 py-1 hover:underline underline-offset-4 text-[#394982]">
            Leaderboard 🏆
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-10 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="font-eyebrow text-[#394982]">
              BATCH AUDIT · {initialBatch.auditDepth === "standard" ? "QUICK LANE" : "FULL A–Z LANE"}
            </p>
            <h1 className="editorial-h1 text-[38px] sm:text-[48px] text-[#141b33]">
              {initialBatch.title}
            </h1>
            <p className="font-mono-meta text-[12px] text-[#4a5572]">
              Batch ID: {initialBatch.id} · {summary.total} sites · {initialBatch.siteCategory.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void fetchBatchStatus()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#141b33] bg-[#fffefa] px-4 py-2 text-[13px] font-medium hover:bg-[#eef1f8] cursor-pointer"
          >
            {refreshing && <ButtonSpinner className="w-3.5 h-3.5" />}
            <span>Refresh status ↻</span>
          </button>
        </div>

        {/* Batch Progress Card */}
        <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-editorial text-[26px] text-[#141b33]">
              Batch progress: {summary.completed} / {summary.total} ready
            </span>
            <div className="flex flex-wrap items-center gap-2 font-mono-meta text-[11px]">
              <span className="rounded-full bg-[#eef7f3] text-[#245c4b] px-2.5 py-0.5">
                {summary.completed} Completed
              </span>
              <span className="rounded-full bg-[#fef4d6] text-[#8a5612] px-2.5 py-0.5">
                {summary.active} Active/Queued
              </span>
              {summary.failed > 0 && (
                <span className="rounded-full bg-[#fce8e6] text-[#963c29] px-2.5 py-0.5">
                  {summary.failed} Failed
                </span>
              )}
            </div>
          </div>

          <div className="h-3 w-full rounded-full bg-[#e5e8f1] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#141b33] transition-all duration-500"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>
        </div>

        {/* URL Status Rows */}
        <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] divide-y divide-[#e5e8f1] overflow-hidden">
          {items.map((item) => (
            <div
              key={item.requestId}
              className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[10px] uppercase font-semibold ${
                      item.status === "Completed"
                        ? "bg-[#e3f2ec] text-[#245c4b] border-[#b7dccd]"
                        : item.status === "Failed"
                          ? "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]"
                          : item.status === "Declined"
                            ? "bg-[#f1f2f5] text-[#4a5572] border-[#d4d8e4]"
                            : "bg-[#fef4d6] text-[#8a5612] border-[#f0d890]"
                    }`}
                  >
                    {item.status === "Declined" ? "Cancelled" : item.status}
                  </span>
                  <span className="font-medium text-[15px] text-[#141b33] truncate">
                    {item.url}
                  </span>
                  {item.grade && (
                    <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[10px]">
                      GRADE {item.grade}
                    </span>
                  )}
                </div>
                <div className="font-mono-meta text-[11.5px] text-[#4a5572]">
                  {item.status === "Completed"
                    ? `Desktop ${item.desktopScore ?? "—"}/10 · Mobile ${item.mobileScore ?? "—"}/10 · AI ${item.aiScore ?? "—"}/9`
                    : item.progressStage}
                </div>
                {item.errorMessage && (
                  <div className="text-[12px] text-[#963c29]">{item.errorMessage}</div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {item.status === "Completed" && item.reportSlug && (
                  <Link
                    href={`/r/${item.reportSlug}`}
                    className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 text-[12px] font-medium no-underline"
                  >
                    Open report ↗
                  </Link>
                )}
                {(item.status === "New" || item.status === "Reviewing") && (
                  <button
                    type="button"
                    onClick={() => void handleCancelItem(item.requestId)}
                    className="rounded-full border border-[#e6beb7] px-3 py-1.5 text-[12px] text-[#963c29] hover:bg-[#fce8e6] cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
