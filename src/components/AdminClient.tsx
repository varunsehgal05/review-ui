"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { signOut } from "next-auth/react";
import { BrandMark } from "@/components/BrandMark";
import { ButtonSpinner } from "@/components/Spinner";
import type { CloudStackStatus } from "@/lib/cloud-status";
import type {
  ReportData,
  ReportVisibility,
  ReviewRequestRecord,
  ReviewStatus,
  ScheduledMonitor,
  SiteCategory,
} from "@/types/review";
import type { StoredUser } from "@/lib/storage";

interface AdminClientProps {
  adminEmail: string;
  initialRequests: ReviewRequestRecord[];
  initialReports: ReportData[];
  initialUsers: StoredUser[];
  initialMonitors?: ScheduledMonitor[];
  cloudStatus?: CloudStackStatus;
}

type DeskTab = "queue" | "reports" | "monitors" | "users";

function StatusPill({ status }: { status: ReviewStatus }) {
  const styles: Record<ReviewStatus, string> = {
    Completed: "bg-[#e3f2ec] text-[#245c4b] border-[#b7dccd]",
    Reviewing: "bg-[#fef4d6] text-[#8a5612] border-[#f0d890]",
    New: "bg-[#e8ecf5] text-[#394982] border-[#cbd0de]",
    Failed: "bg-[#fbe9e6] text-[#963c29] border-[#e6beb7]",
    Declined: "bg-[#f1f2f5] text-[#4a5572] border-[#d4d8e4]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono-meta text-[11px] uppercase tracking-wider ${styles[status]}`}
    >
      {status}
    </span>
  );
}

export function AdminClient({
  adminEmail,
  initialRequests,
  initialReports,
  initialUsers,
  initialMonitors = [],
  cloudStatus,
}: AdminClientProps) {
  const [tab, setTab] = useState<DeskTab>("queue");
  const [requests, setRequests] = useState<ReviewRequestRecord[]>(initialRequests);
  const [reports, setReports] = useState<ReportData[]>(initialReports);
  const [users] = useState<StoredUser[]>(initialUsers);
  const [monitors, setMonitors] = useState<ScheduledMonitor[]>(initialMonitors);

  const [statusFilter, setStatusFilter] = useState<ReviewStatus | "All">("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Quick Launch Form
  const [launchUrl, setLaunchUrl] = useState("");
  const [launchOwner, setLaunchOwner] = useState(adminEmail);
  const [launchCategory, setLaunchCategory] = useState<SiteCategory>("portfolio");
  const [launchRole, setLaunchRole] = useState("");
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Studio Editor Modal
  const studioRef = useRef<HTMLDialogElement | null>(null);
  const [editingReport, setEditingReport] = useState<ReportData | null>(null);
  const [editLead, setEditLead] = useState("");
  const [editIntro, setEditIntro] = useState("");
  const [editReviewerNote, setEditReviewerNote] = useState("");
  const [editVisibility, setEditVisibility] = useState<ReportVisibility>("private");
  const [editSharedCsv, setEditSharedCsv] = useState("");
  const [editPromptText, setEditPromptText] = useState("");
  const [editNotes, setEditNotes] = useState<
    Array<{
      index: string;
      title: string;
      body: string;
      recommendation: string;
      pinX: number;
      pinY: number;
      image: string;
    }>
  >([]);
  const [activeStudioPinIdx, setActiveStudioPinIdx] = useState(0);
  const [savingStudio, setSavingStudio] = useState(false);
  const [studioStatus, setStudioStatus] = useState<string | null>(null);

  // Poll automatically while any request is New or Reviewing
  const hasActiveJobs = requests.some(
    (r) => r.status === "New" || r.status === "Reviewing"
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/admin/overview");
        if (!res.ok) return;
        const data = (await res.json()) as {
          requests: ReviewRequestRecord[];
          reports: ReportData[];
          users: StoredUser[];
        };
        setRequests(data.requests);
        setReports(data.reports);
      } catch {
        // ignore
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [hasActiveJobs]);

  async function refreshOverview() {
    const res = await fetch("/api/admin/overview");
    if (!res.ok) return;
    const data = (await res.json()) as {
      requests: ReviewRequestRecord[];
      reports: ReportData[];
      users: StoredUser[];
    };
    setRequests(data.requests);
    setReports(data.reports);
  }

  function openStudio(report: ReportData) {
    setEditingReport(report);
    setEditLead(report.hero.lead);
    setEditIntro(report.hero.intro);
    setEditReviewerNote(report.hero.reviewerNote || "");
    setEditVisibility(report.visibility ?? "private");
    setEditSharedCsv((report.sharedWith ?? []).join(", "));
    setEditPromptText(report.prompt.promptText);
    setEditNotes(
      report.review.notes.map((n, idx) => ({
        index: n.index,
        title: n.title,
        body: n.body,
        recommendation: n.recommendation,
        pinX: n.pins[0]?.x ?? 30 + idx * 12,
        pinY: n.pins[0]?.y ?? 30 + idx * 8,
        image: n.image,
      }))
    );
    setActiveStudioPinIdx(0);
    setStudioStatus(null);
    studioRef.current?.showModal();
  }

  async function toggleMonitor(id: string, enabled: boolean) {
    const res = await fetch("/api/monitors", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, enabled }),
    });
    if (res.ok) {
      setMonitors((prev) =>
        prev.map((m) => (m.id === id ? { ...m, enabled } : m))
      );
    }
  }

  async function runMonitorNow(id: string) {
    setBusyId(id);
    try {
      const res = await fetch("/api/monitors", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, runNow: true }),
      });
      if (res.ok) {
        await refreshOverview();
        setTab("queue");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function deleteMonitor(id: string) {
    const res = await fetch(`/api/monitors?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMonitors((prev) => prev.filter((m) => m.id !== id));
    }
  }

  async function saveStudio(e: React.FormEvent) {
    e.preventDefault();
    if (!editingReport) return;
    setSavingStudio(true);
    setStudioStatus(null);
    try {
      const sharedWith = editSharedCsv
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

      const res = await fetch(`/api/admin/reports/${editingReport.slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lead: editLead,
          intro: editIntro,
          reviewerNote: editReviewerNote,
          visibility: editVisibility,
          sharedWith,
          promptText: editPromptText,
          notes: editNotes,
        }),
      });
      const data = (await res.json()) as { error?: string; report?: ReportData };
      if (!res.ok || !data.report) {
        setStudioStatus(data.error || "Could not save edits.");
        return;
      }
      setReports((prev) =>
        prev.map((r) => (r.slug === data.report!.slug ? data.report! : r))
      );
      setEditingReport(data.report);
      setStudioStatus("Saved & published.");
    } catch {
      setStudioStatus("Network error while saving.");
    } finally {
      setSavingStudio(false);
    }
  }

  async function handleAdminLaunch(e: React.FormEvent) {
    e.preventDefault();
    setLaunchError(null);
    setLaunching(true);
    try {
      const res = await fetch("/api/admin/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: launchUrl,
          ownerEmail: launchOwner,
          siteCategory: launchCategory,
          targetRole: launchRole,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        request?: ReviewRequestRecord;
      };
      if (!res.ok || !data.request) {
        setLaunchError(data.error || "Could not start audit.");
        return;
      }
      setRequests((prev) => [data.request!, ...prev]);
      setLaunchUrl("");
      setTab("queue");
    } catch {
      setLaunchError("Failed to start admin audit.");
    } finally {
      setLaunching(false);
    }
  }

  async function handleRequestAction(
    id: string,
    payload: { action?: "rerun"; status?: ReviewStatus }
  ) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/admin/requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        await refreshOverview();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteRequest(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/admin/requests/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setRequests((prev) => prev.filter((r) => r.id !== id));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteReport(slug: string) {
    setBusyId(slug);
    try {
      const res = await fetch(`/api/admin/reports/${slug}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setReports((prev) => prev.filter((r) => r.slug !== slug));
      }
    } finally {
      setBusyId(null);
    }
  }

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== "All" && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.url.toLowerCase().includes(q) ||
        r.ownerEmail.toLowerCase().includes(q) ||
        r.siteCategory.toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, searchQuery]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter(
      (r) =>
        r.siteTitle.toLowerCase().includes(q) ||
        r.targetUrl.toLowerCase().includes(q) ||
        r.ownerEmail.toLowerCase().includes(q) ||
        r.slug.toLowerCase().includes(q)
    );
  }, [reports, searchQuery]);

  const avgAxe = useMemo(() => {
    if (reports.length === 0) return "0.0";
    const total = reports.reduce(
      (acc, r) => acc + (r.diagnostics?.axeDesktopViolations ?? 0),
      0
    );
    return (total / reports.length).toFixed(1);
  }, [reports]);

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      {/* Header */}
      <header className="wrap-editorial py-[22px] border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href="/" className="no-underline">
            <BrandMark compact />
          </Link>
          <span className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 font-eyebrow text-[10px]">
            ADMIN DESK
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-[14px]">
          <Link href="/submit" className="hover:underline underline-offset-4">
            Submit desk ↗
          </Link>
          <Link
            href="/r/portfolio-review-varun-sehgal#review"
            className="hover:underline underline-offset-4"
          >
            Sample report ↗
          </Link>
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/submit" })}
            className="text-[#4a5572] hover:text-[#141b33] underline underline-offset-4 cursor-pointer"
          >
            Sign out ({adminEmail})
          </button>
        </div>
      </header>

      <main className="flex-1 wrap-editorial py-10 space-y-10">
        {/* Title + Refresh */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="font-eyebrow text-[#394982]">
              REVIEW DESK & STUDIO
            </p>
            <h1 className="editorial-h1 text-[44px] sm:text-[56px] text-[#141b33]">
              Manage <em className="editorial-em">reviews.</em>
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void refreshOverview()}
            className="rounded-full border border-[#141b33] px-4 py-2 text-[13px] font-medium hover:bg-[#eef1f8] cursor-pointer"
          >
            Refresh desk ↻
          </button>
        </div>

        {/* Multi-Cloud Stack Health */}
        {cloudStatus && (
          <section className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4 sm:p-5 space-y-3">
            <div className="font-eyebrow text-[#394982]">
              MULTI-CLOUD INFRASTRUCTURE STACK
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[12px] font-mono-meta">
              <div className="rounded-[10px] border border-[#d4d8e4] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#141b33]">Vercel App &amp; Blob</div>
                  <div className="text-[11px] text-[#4a5572]">
                    {cloudStatus.vercel.blob ? "Blob storage connected" : "Local images fallback"}
                  </div>
                </div>
                <span className="rounded-full bg-[#e3f2ec] text-[#245c4b] px-2 py-0.5 text-[10px]">
                  ACTIVE
                </span>
              </div>

              <div className="rounded-[10px] border border-[#d4d8e4] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#141b33]">MongoDB Atlas</div>
                  <div className="text-[11px] text-[#4a5572]">
                    {cloudStatus.mongodb.configured
                      ? `DB: ${cloudStatus.mongodb.dbName}`
                      : cloudStatus.postgres.configured
                        ? "Fallback: Neon Postgres"
                        : "Local fallback"}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    cloudStatus.mongodb.configured
                      ? "bg-[#e3f2ec] text-[#245c4b]"
                      : "bg-[#fef4d6] text-[#8a5612]"
                  }`}
                >
                  {cloudStatus.mongodb.configured ? "CONNECTED" : "STANDBY"}
                </span>
              </div>

              <div className="rounded-[10px] border border-[#d4d8e4] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#141b33]">Render Audit Worker</div>
                  <div className="text-[11px] text-[#4a5572] truncate max-w-[165px]">
                    {cloudStatus.render.configured
                      ? cloudStatus.render.workerUrl
                      : "Vercel Chromium fallback"}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    cloudStatus.render.configured && cloudStatus.render.healthy
                      ? "bg-[#e3f2ec] text-[#245c4b]"
                      : cloudStatus.render.configured
                        ? "bg-[#fef4d6] text-[#8a5612]"
                        : "bg-[#eef1f8] text-[#4a5572]"
                  }`}
                >
                  {cloudStatus.render.configured
                    ? cloudStatus.render.healthy
                      ? "HEALTHY"
                      : "WAKING"
                    : "STANDBY"}
                </span>
              </div>

              <div className="rounded-[10px] border border-[#d4d8e4] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#141b33]">Firebase Google Auth</div>
                  <div className="text-[11px] text-[#4a5572]">
                    {cloudStatus.firebase.configured
                      ? `Project: ${cloudStatus.firebase.projectId}`
                      : cloudStatus.googleOAuth.configured
                        ? "NextAuth Google OAuth"
                        : "Email & Password active"}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    cloudStatus.firebase.configured || cloudStatus.googleOAuth.configured
                      ? "bg-[#e3f2ec] text-[#245c4b]"
                      : "bg-[#fef4d6] text-[#8a5612]"
                  }`}
                >
                  {cloudStatus.firebase.configured || cloudStatus.googleOAuth.configured
                    ? "ENABLED"
                    : "STANDBY"}
                </span>
              </div>
            </div>
          </section>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: "Total requests",
              value: String(requests.length),
              sub: `${requests.filter((r) => r.status === "Reviewing" || r.status === "New").length} running`,
            },
            {
              label: "Published reports",
              value: String(reports.length),
              sub: `${reports.filter((r) => (r.sharedWith?.length ?? 0) > 0 || r.visibility !== "private").length} shared`,
            },
            {
              label: "Registered users",
              value: String(users.length),
              sub: cloudStatus?.mongodb.configured
                ? "MongoDB Atlas"
                : cloudStatus?.postgres.configured
                  ? "Neon Postgres"
                  : "Local auth store",
            },
            {
              label: "Avg desktop axe",
              value: avgAxe,
              sub: "Findings per site",
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-1"
            >
              <div className="font-eyebrow text-[#394982]">{kpi.label}</div>
              <div className="font-editorial text-[36px] leading-tight text-[#141b33]">
                {kpi.value}
              </div>
              <div className="font-mono-meta text-[11px] text-[#4a5572]">
                {kpi.sub}
              </div>
            </div>
          ))}
        </section>

        {/* Quick Admin Audit Launcher */}
        <section className="rounded-[16px] border border-[#cbd0de] bg-[#e8ecf5] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-eyebrow text-[#394982]">
              RUN AUDIT FOR ANY USER OR SITE
            </span>
            <span className="font-mono-meta text-[11px] text-[#4a5572]">
              Assigns ownership to the target email automatically
            </span>
          </div>

          {launchError && (
            <div
              role="alert"
              className="rounded-[10px] border border-[#963c29]/30 bg-[#963c29]/5 px-4 py-2 text-[13px] text-[#963c29]"
            >
              {launchError}
            </div>
          )}

          <form
            onSubmit={handleAdminLaunch}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-4 space-y-1">
              <label
                htmlFor="admin-launch-url"
                className="block font-mono-meta text-[11px] text-[#4a5572]"
              >
                Website URL
              </label>
              <input
                id="admin-launch-url"
                type="text"
                required
                value={launchUrl}
                onChange={(e) => setLaunchUrl(e.target.value)}
                placeholder="https://portfolio-site.com"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
              />
            </div>

            <div className="md:col-span-3 space-y-1">
              <label
                htmlFor="admin-launch-owner"
                className="block font-mono-meta text-[11px] text-[#4a5572]"
              >
                Owner email
              </label>
              <input
                id="admin-launch-owner"
                type="email"
                value={launchOwner}
                onChange={(e) => setLaunchOwner(e.target.value)}
                placeholder="client@domain.com"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
              />
            </div>

            <div className="md:col-span-2 space-y-1">
              <label
                htmlFor="admin-launch-cat"
                className="block font-mono-meta text-[11px] text-[#4a5572]"
              >
                Site type
              </label>
              <select
                id="admin-launch-cat"
                value={launchCategory}
                onChange={(e) =>
                  setLaunchCategory(e.target.value as SiteCategory)
                }
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2.5 text-[14px]"
              >
                <option value="portfolio">Portfolio</option>
                <option value="saas">SaaS</option>
                <option value="landing">Landing page</option>
                <option value="webapp">Web app</option>
                <option value="other">Any site</option>
              </select>
            </div>

            <div className="md:col-span-2 space-y-1">
              <label
                htmlFor="admin-launch-role"
                className="block font-mono-meta text-[11px] text-[#4a5572]"
              >
                Target role
              </label>
              <input
                id="admin-launch-role"
                type="text"
                value={launchRole}
                onChange={(e) => setLaunchRole(e.target.value)}
                placeholder="Product Designer"
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
              />
            </div>

            <div className="md:col-span-1">
              <button
                type="submit"
                disabled={launching}
                className="btn-interactive inline-flex items-center justify-center gap-1.5 w-full rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
              >
                {launching && <ButtonSpinner className="w-3.5 h-3.5" />}
                <span>{launching ? "…" : "Run"}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Desk Tabs + Search */}
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d4d8e4] pb-4">
            <div className="flex flex-wrap gap-2" role="tablist">
              {(
                [
                  { key: "queue", label: `Queue (${requests.length})` },
                  { key: "reports", label: `Reports & Studio (${reports.length})` },
                  { key: "monitors", label: `Monitors (${monitors.length})` },
                  { key: "users", label: `Users (${users.length})` },
                ] as const
              ).map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.key)}
                    className={`rounded-full px-4 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#141b33] text-[#f5d565]"
                        : "bg-[#fffefa] border border-[#cbd0de] text-[#141b33] hover:bg-[#eef1f8]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by URL, email, or title..."
              className="w-full sm:w-[280px] rounded-full border border-[#cbd0de] bg-[#fffefa] px-4 py-2 text-[13px]"
            />
          </div>

          {/* TAB 1: QUEUE */}
          {tab === "queue" && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {(
                  ["All", "New", "Reviewing", "Completed", "Failed", "Declined"] as const
                ).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border cursor-pointer ${
                      statusFilter === st
                        ? "bg-[#394982] text-[#faf9f4] border-[#394982]"
                        : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <div className="space-y-3">
                {filteredRequests.length === 0 ? (
                  <p className="text-[14px] text-[#4a5572] py-6">
                    No matching review requests.
                  </p>
                ) : (
                  filteredRequests.map((req) => {
                    const matchedReport = reports.find(
                      (rep) => rep.slug === req.reportSlug
                    );
                    const isBusy = busyId === req.id;
                    return (
                      <div
                        key={req.id}
                        className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <StatusPill status={req.status} />
                            <span className="font-medium text-[15px] text-[#141b33] truncate">
                              {req.url}
                            </span>
                          </div>
                          <div className="font-mono-meta text-[12px] text-[#4a5572]">
                            Owner: {req.ownerEmail} · {req.siteCategory.toUpperCase()} · v
                            {req.version} · {req.progressStage}
                          </div>
                          {req.errorMessage && (
                            <div className="text-[12px] text-[#963c29]">
                              Error: {req.errorMessage}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {req.reportSlug && (
                            <Link
                              href={`/r/${req.reportSlug}`}
                              className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d]"
                            >
                              Open ↗
                            </Link>
                          )}
                          {matchedReport && (
                            <button
                              type="button"
                              onClick={() => openStudio(matchedReport)}
                              className="rounded-full border border-[#394982] px-3.5 py-1.5 text-[12px] font-medium text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                            >
                              Studio ✎
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleRequestAction(req.id, { action: "rerun" })
                            }
                            className="btn-interactive inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] px-3 py-1.5 text-[12px] text-[#141b33] hover:bg-[#eef1f8] cursor-pointer disabled:opacity-50"
                          >
                            {isBusy && <ButtonSpinner className="w-3 h-3" />}
                            <span>{isBusy ? "Working…" : "Re-run ↻"}</span>
                          </button>
                          {req.status !== "Declined" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleRequestAction(req.id, {
                                  status: "Declined",
                                })
                              }
                              className="rounded-full border border-[#cbd0de] px-3 py-1.5 text-[12px] text-[#4a5572] hover:bg-[#eef1f8] cursor-pointer"
                            >
                              Decline
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteRequest(req.id)}
                            className="rounded-full border border-[#e6beb7] px-3 py-1.5 text-[12px] text-[#963c29] hover:bg-[#fbe9e6] cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 2: REPORTS & STUDIO */}
          {tab === "reports" && (
            <div className="space-y-3">
              {filteredReports.length === 0 ? (
                <p className="text-[14px] text-[#4a5572] py-6">
                  No reports generated yet.
                </p>
              ) : (
                filteredReports.map((rep) => (
                  <div
                    key={rep.slug}
                    className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-editorial text-[20px] text-[#141b33]">
                          {rep.siteTitle}
                        </span>
                        {rep.diagnostics.scores && (
                          <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[11px] font-semibold">
                            Grade {rep.diagnostics.scores.grade} · D{" "}
                            {rep.diagnostics.scores.desktopScore}/10
                          </span>
                        )}
                        <span className="rounded-full bg-[#e8ecf5] px-2.5 py-0.5 font-mono-meta text-[11px] uppercase text-[#394982]">
                          {rep.visibility ?? "private"}
                        </span>
                        {(rep.sharedWith?.length ?? 0) > 0 && (
                          <span className="font-mono-meta text-[11px] text-[#245c4b]">
                            +{rep.sharedWith?.length} invited
                          </span>
                        )}
                      </div>
                      <div className="font-mono-meta text-[12px] text-[#4a5572]">
                        {rep.targetUrl} · Owner: {rep.ownerEmail} ·{" "}
                        {rep.diagnostics.axeDesktopViolations} desktop /{" "}
                        {rep.diagnostics.axeMobileViolations} mobile axe ·{" "}
                        {rep.diagnostics.analysisEngine}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/r/${rep.slug}`}
                        className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d]"
                      >
                        Open ↗
                      </Link>
                      <button
                        type="button"
                        onClick={() => openStudio(rep)}
                        className="rounded-full border border-[#394982] px-3.5 py-1.5 text-[12px] font-medium text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                      >
                        Edit in Studio ✎
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rep.slug}
                        onClick={() => void handleDeleteReport(rep.slug)}
                        className="rounded-full border border-[#e6beb7] px-3 py-1.5 text-[12px] text-[#963c29] hover:bg-[#fbe9e6] cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 2.5: MONITORS */}
          {tab === "monitors" && (
            <div className="space-y-3">
              {monitors.length === 0 ? (
                <p className="text-[14px] text-[#4a5572] py-6">
                  No scheduled monitors created yet. Users can add daily or
                  weekly monitors from the Submit desk.
                </p>
              ) : (
                monitors.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[15px] text-[#141b33]">
                          {m.url}
                        </span>
                        <span className="rounded-full bg-[#e8ecf5] px-2.5 py-0.5 font-mono-meta text-[11px] uppercase text-[#394982]">
                          {m.frequency}
                        </span>
                        <span className="font-mono-meta text-[11px] text-[#4a5572]">
                          {m.enabled ? "Active" : "Paused"}
                        </span>
                      </div>
                      <div className="font-mono-meta text-[12px] text-[#4a5572]">
                        Owner: {m.ownerEmail} ·{" "}
                        {m.lastRunAt
                          ? `Last run: ${new Date(m.lastRunAt).toLocaleDateString()}`
                          : "Never run yet"}
                        {typeof m.lastAxeCount === "number"
                          ? ` · Last axe: ${m.lastAxeCount}`
                          : ""}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {m.lastReportSlug && (
                        <Link
                          href={`/r/${m.lastReportSlug}`}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium"
                        >
                          Last report ↗
                        </Link>
                      )}
                      <button
                        type="button"
                        disabled={busyId === m.id}
                        onClick={() => void runMonitorNow(m.id)}
                        className="rounded-full border border-[#394982] px-3.5 py-1.5 text-[12px] font-medium text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                      >
                        Run now ↻
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleMonitor(m.id, !m.enabled)}
                        className="rounded-full border border-[#cbd0de] px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        {m.enabled ? "Pause" : "Resume"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteMonitor(m.id)}
                        className="rounded-full border border-[#e6beb7] px-3 py-1.5 text-[12px] text-[#963c29] cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 3: USERS */}
          {tab === "users" && (
            <div className="overflow-x-auto border border-[#d4d8e4] rounded-[12px] bg-[#fffefa]">
              <table className="w-full border-collapse text-left text-[14px]">
                <thead>
                  <tr className="border-b border-[#d4d8e4] font-mono-meta text-[11px] uppercase tracking-wider text-[#394982]">
                    <th className="py-3 px-4 font-medium">Name</th>
                    <th className="py-3 px-4 font-medium">Email</th>
                    <th className="py-3 px-4 font-medium">Auth</th>
                    <th className="py-3 px-4 font-medium">Reviews</th>
                    <th className="py-3 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#d4d8e4]">
                  {users.map((u) => {
                    const count = requests.filter(
                      (r) => r.ownerEmail.toLowerCase() === u.email.toLowerCase()
                    ).length;
                    return (
                      <tr key={u.email}>
                        <td className="py-3.5 px-4 font-medium text-[#141b33]">
                          {u.name}
                        </td>
                        <td className="py-3.5 px-4 font-mono-meta text-[13px] text-[#4a5572]">
                          {u.email}
                        </td>
                        <td className="py-3.5 px-4 font-mono-meta text-[12px] text-[#394982]">
                          {u.provider}
                        </td>
                        <td className="py-3.5 px-4 font-mono-meta text-[13px]">
                          {count}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setLaunchOwner(u.email);
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                            className="rounded-full border border-[#cbd0de] px-3 py-1 text-[12px] hover:bg-[#eef1f8] cursor-pointer"
                          >
                            Assign review ↑
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* Review Studio Editor Dialog */}
      <dialog
        ref={studioRef}
        className="backdrop:bg-[#0c1021]/80 bg-transparent max-w-[820px] w-[94vw] max-h-[92vh] m-auto p-0 rounded-[16px]"
      >
        {editingReport && (
          <form
            onSubmit={saveStudio}
            className="bg-[#faf9f4] text-[#141b33] border border-[#cbd0de] rounded-[16px] p-6 sm:p-8 space-y-6 max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#d4d8e4] pb-4">
              <div className="space-y-1">
                <p className="font-eyebrow text-[#394982]">REVIEW STUDIO</p>
                <h2 className="font-editorial text-[28px] text-[#141b33]">
                  {editingReport.siteTitle}{" "}
                  <span className="font-mono-meta text-[13px] text-[#4a5572]">
                    /r/{editingReport.slug}
                  </span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => studioRef.current?.close()}
                className="rounded-full border border-[#cbd0de] px-3.5 py-1.5 font-mono-meta text-[12px] cursor-pointer"
              >
                Close ×
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block font-eyebrow text-[#394982]">
                  Visibility
                </label>
                <select
                  value={editVisibility}
                  onChange={(e) =>
                    setEditVisibility(e.target.value as ReportVisibility)
                  }
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
                >
                  <option value="private">Private (Owner + invited)</option>
                  <option value="authenticated">Signed-in users</option>
                  <option value="public">Public link</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-eyebrow text-[#394982]">
                  Invited emails (comma separated)
                </label>
                <input
                  type="text"
                  value={editSharedCsv}
                  onChange={(e) => setEditSharedCsv(e.target.value)}
                  placeholder="user1@domain.com, user2@domain.com"
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block font-eyebrow text-[#394982]">
                Hero thesis (Lead)
              </label>
              <input
                type="text"
                value={editLead}
                onChange={(e) => setEditLead(e.target.value)}
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[15px]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-eyebrow text-[#394982]">
                Hero intro
              </label>
              <textarea
                rows={3}
                value={editIntro}
                onChange={(e) => setEditIntro(e.target.value)}
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-eyebrow text-[#394982]">
                Reviewer callout note (optional)
              </label>
              <textarea
                rows={2}
                value={editReviewerNote}
                onChange={(e) => setEditReviewerNote(e.target.value)}
                placeholder="Optional highlighted reviewer quote..."
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px]"
              />
            </div>

            {/* Axe Diagnostics Drawer */}
            <div className="rounded-[12px] border border-[#cbd0de] bg-[#e8ecf5] p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-eyebrow text-[#394982]">
                  AXE-CORE DIAGNOSTICS ({editingReport.diagnostics.axeDesktopViolations}{" "}
                  desktop · {editingReport.diagnostics.axeMobileViolations} mobile)
                </div>
                <span className="font-mono-meta text-[11px] text-[#4a5572]">
                  Engine: {editingReport.diagnostics.analysisEngine}
                </span>
              </div>
              {editingReport.diagnostics.llmNote && (
                <p className="font-mono-meta text-[11px] text-[#8a5612]">
                  LLM note: {editingReport.diagnostics.llmNote}
                </p>
              )}
              {editingReport.diagnostics.axeSummary.length === 0 ? (
                <p className="text-[13px] text-[#4a5572]">
                  No automated desktop axe-core violations recorded.
                </p>
              ) : (
                <ul className="space-y-1 text-[13px] text-[#141b33]">
                  {editingReport.diagnostics.axeSummary.map((v) => (
                    <li key={`d-${v.id}`}>
                      <code className="font-mono-meta text-[12px] font-semibold">
                        [Desktop] {v.id}
                      </code>{" "}
                      ({v.impact}, {v.nodes} node{v.nodes === 1 ? "" : "s"}):{" "}
                      {v.description}
                    </li>
                  ))}
                  {(editingReport.diagnostics.mobileAxeSummary ?? []).map((v) => (
                    <li key={`m-${v.id}`}>
                      <code className="font-mono-meta text-[12px] font-semibold">
                        [Mobile] {v.id}
                      </code>{" "}
                      ({v.impact}, {v.nodes} node{v.nodes === 1 ? "" : "s"}):{" "}
                      {v.description}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Visual Click-to-Pin Editor */}
            {editNotes[activeStudioPinIdx] && (
              <div className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-eyebrow text-[#394982]">
                    VISUAL PIN PLACEMENT (CLICK SCREENSHOT TO MOVE PIN{" "}
                    {activeStudioPinIdx + 1})
                  </span>
                  <div className="flex gap-1.5">
                    {editNotes.map((n, idx) => (
                      <button
                        key={n.index}
                        type="button"
                        onClick={() => setActiveStudioPinIdx(idx)}
                        className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[11px] cursor-pointer ${
                          idx === activeStudioPinIdx
                            ? "bg-[#141b33] text-[#f5d565]"
                            : "bg-[#fffefa] border border-[#cbd0de] text-[#4a5572]"
                        }`}
                      >
                        Pin {idx + 1}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Click screenshot to reposition active pin"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = Math.max(
                      5,
                      Math.min(
                        95,
                        Math.round(((e.clientX - rect.left) / rect.width) * 100)
                      )
                    );
                    const y = Math.max(
                      5,
                      Math.min(
                        95,
                        Math.round(((e.clientY - rect.top) / rect.height) * 100)
                      )
                    );
                    setEditNotes((prev) =>
                      prev.map((item, i) =>
                        i === activeStudioPinIdx ? { ...item, pinX: x, pinY: y } : item
                      )
                    );
                  }}
                  className="relative rounded-[10px] overflow-hidden border border-[#cbd0de] cursor-crosshair bg-[#fffefa]"
                >
                  <img
                    src={editNotes[activeStudioPinIdx].image}
                    alt="Studio pin editor"
                    className="w-full h-auto block select-none pointer-events-none"
                  />
                  <span
                    style={{
                      left: `${editNotes[activeStudioPinIdx].pinX}%`,
                      top: `${editNotes[activeStudioPinIdx].pinY}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#f5d565] text-[#141b33] ring-3 ring-[#ea734b] font-mono-meta text-[13px] font-bold shadow-lg flex items-center justify-center pointer-events-none"
                  >
                    {activeStudioPinIdx + 1}
                  </span>
                </div>

                <div className="font-mono-meta text-[11px] text-[#4a5572]">
                  Active: Note {editNotes[activeStudioPinIdx].index} (x:{" "}
                  {editNotes[activeStudioPinIdx].pinX}%, y:{" "}
                  {editNotes[activeStudioPinIdx].pinY}%)
                </div>
              </div>
            )}

            {/* 5 Design Notes */}
            <div className="space-y-3">
              <div className="font-eyebrow text-[#394982]">
                Five design notes
              </div>
              {editNotes.map((note, idx) => (
                <div
                  key={note.index}
                  className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono-meta text-[12px] text-[#394982]">
                      {note.index}
                    </span>
                    <input
                      type="text"
                      value={note.title}
                      onChange={(e) =>
                        setEditNotes((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, title: e.target.value } : item
                          )
                        )
                      }
                      className="flex-1 rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-1.5 text-[14px] font-medium"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={note.body}
                    onChange={(e) =>
                      setEditNotes((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, body: e.target.value } : item
                        )
                      )
                    }
                    className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-1.5 text-[13px]"
                  />
                  <input
                    type="text"
                    value={note.recommendation}
                    onChange={(e) =>
                      setEditNotes((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, recommendation: e.target.value }
                            : item
                        )
                      )
                    }
                    className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-1.5 text-[13px]"
                  />
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="block font-eyebrow text-[#394982]">
                Coding agent implementation prompt
              </label>
              <textarea
                rows={6}
                value={editPromptText}
                onChange={(e) => setEditPromptText(e.target.value)}
                className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 font-mono-meta text-[12px]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#d4d8e4]">
              <span
                role="status"
                className="font-mono-meta text-[12px] text-[#245c4b]"
              >
                {studioStatus || ""}
              </span>
              <div className="flex items-center gap-3">
                <Link
                  href={`/r/${editingReport.slug}`}
                  className="rounded-full border border-[#cbd0de] px-4 py-2 text-[13px] font-medium"
                >
                  View report ↗
                </Link>
                <button
                  type="submit"
                  disabled={savingStudio}
                  className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-6 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
                >
                  {savingStudio && <ButtonSpinner className="w-3.5 h-3.5" />}
                  <span>{savingStudio ? "Saving..." : "Save & publish"}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
