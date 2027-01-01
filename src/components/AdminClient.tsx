"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { signOut } from "next-auth/react";
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Download,
  ExternalLink,
  MessageSquare,
  Search,
  Star,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { ButtonSpinner } from "@/components/Spinner";
import { explainAuditFailure } from "@/lib/error-explainer";
import type { CloudStackStatus } from "@/lib/cloud-status";
import type {
  BanScope,
  BullMqControlCenterSnapshot,
  FeedbackCategory,
  FeedbackStatus,
  NoteComment,
  ProductAnalyticsSnapshot,
  ReportData,
  ReportVisibility,
  ReviewRequestRecord,
  ReviewStatus,
  ScheduledMonitor,
  SiteCategory,
  UserBanRecord,
  UserFeedbackRecord,
  UserTelemetryRecord,
  WorkerMetricsSnapshot,
} from "@/types/review";
import { Ban, ShieldAlert } from "lucide-react";
import type { StoredUser } from "@/lib/storage";

interface AdminClientProps {
  adminEmail: string;
  initialRequests: ReviewRequestRecord[];
  initialReports: ReportData[];
  initialUsers: StoredUser[];
  initialMonitors?: ScheduledMonitor[];
  initialFeedback?: UserFeedbackRecord[];
  initialComments?: NoteComment[];
  initialBans?: UserBanRecord[];
  initialTelemetry?: UserTelemetryRecord[];
  cloudStatus?: CloudStackStatus;
  productAnalytics?: ProductAnalyticsSnapshot;
}

type DeskTab = "queue" | "control" | "reports" | "users" | "feedback" | "monitors" | "bans" | "analytics";

interface EnrichedUserSummary {
  email: string;
  name: string;
  provider: string;
  createdAt: string;
  lastActiveAt: string;
  requests: ReviewRequestRecord[];
  ownedReports: ReportData[];
  sharedReports: ReportData[];
  monitors: ScheduledMonitor[];
  feedback: UserFeedbackRecord[];
  comments: NoteComment[];
  reviewedSites: Array<{
    url: string;
    host: string;
    category: SiteCategory;
    status: ReviewStatus;
    reportSlug?: string;
    grade?: string;
    desktopScore?: number;
    mobileScore?: number;
    aiScore?: number;
    createdAt: string;
  }>;
  avgDesktopScore: number | null;
  avgMobileScore: number | null;
}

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

function FeedbackStatusBadge({ status }: { status: FeedbackStatus }) {
  const styles: Record<FeedbackStatus, string> = {
    new: "bg-[#fef4d6] text-[#8a5612] border-[#f0d890]",
    reviewed: "bg-[#e8ecf5] text-[#394982] border-[#cbd0de]",
    resolved: "bg-[#e3f2ec] text-[#245c4b] border-[#b7dccd]",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono-meta text-[10px] uppercase tracking-wider ${styles[status]}`}
    >
      {status}
    </span>
  );
}

const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  general: "General",
  review_quality: "Review quality",
  ux: "UI / UX",
  feature: "Feature request",
  bug: "Bug report",
};

function safeHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return rawUrl;
  }
}

function formatDateShort(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatDateTimeUtc(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return (
    d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "UTC",
    }) + " UTC"
  );
}

function downloadCsv(filename: string, headers: string[], rows: string[][]) {
  const esc = (v: string) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminClient({
  adminEmail,
  initialRequests,
  initialReports,
  initialUsers,
  initialMonitors = [],
  initialFeedback = [],
  initialComments = [],
  initialBans = [],
  initialTelemetry = [],
  cloudStatus,
  productAnalytics,
}: AdminClientProps) {
  const [tab, setTab] = useState<DeskTab>("queue");
  const [requests, setRequests] = useState<ReviewRequestRecord[]>(initialRequests);
  const [reports, setReports] = useState<ReportData[]>(initialReports);
  const [users, setUsers] = useState<StoredUser[]>(initialUsers);
  const [monitors, setMonitors] = useState<ScheduledMonitor[]>(initialMonitors);
  const [feedbackList, setFeedbackList] = useState<UserFeedbackRecord[]>(initialFeedback);
  const [comments, setComments] = useState<NoteComment[]>(initialComments);
  const [bans, setBans] = useState<UserBanRecord[]>(initialBans);
  const [telemetryList, setTelemetryList] = useState<UserTelemetryRecord[]>(initialTelemetry);
  const [liveCloudStatus, setLiveCloudStatus] = useState<CloudStackStatus | undefined>(cloudStatus);
  const [queueCenter, setQueueCenter] = useState<BullMqControlCenterSnapshot | null>(null);
  const [pendingOutbox, setPendingOutbox] = useState<ReviewRequestRecord[]>([]);
  const [queueWorkerMetrics, setQueueWorkerMetrics] = useState<WorkerMetricsSnapshot | null>(
    cloudStatus?.workerMetrics ?? null
  );
  const [queueCenterBusy, setQueueCenterBusy] = useState(false);
  const [queueCenterMsg, setQueueCenterMsg] = useState<string | null>(null);
  const [findingRules, setFindingRules] = useState<
    Array<{ ruleId: string; accurateCount: number; falsePositiveCount: number; reasons: string[] }>
  >([]);

  useEffect(() => {
    if (tab !== "feedback") return;
    fetch("/api/findings-feedback")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { ruleSummary?: typeof findingRules } | null) => {
        if (d?.ruleSummary) setFindingRules(d.ruleSummary);
      })
      .catch(() => {});
  }, [tab]);

  async function refreshQueueControlCenter() {
    setQueueCenterBusy(true);
    try {
      const res = await fetch("/api/admin/queue");
      if (!res.ok) return;
      const data = (await res.json()) as {
        controlCenter?: BullMqControlCenterSnapshot;
        pendingOutbox?: ReviewRequestRecord[];
        workerMetrics?: WorkerMetricsSnapshot;
      };
      if (data.controlCenter) setQueueCenter(data.controlCenter);
      if (data.pendingOutbox) setPendingOutbox(data.pendingOutbox);
      if (data.workerMetrics) setQueueWorkerMetrics(data.workerMetrics);
    } finally {
      setQueueCenterBusy(false);
    }
  }

  async function runQueueControlAction(payload: {
    action: "cancel_job" | "retry_job" | "sweep_outbox";
    requestId?: string;
  }) {
    setQueueCenterBusy(true);
    setQueueCenterMsg(null);
    try {
      const res = await fetch("/api/admin/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        recovered?: number;
        checked?: number;
      };
      if (!res.ok) {
        setQueueCenterMsg(data.error || "Queue action failed.");
      } else if (payload.action === "sweep_outbox") {
        setQueueCenterMsg(
          `Outbox sweep checked ${data.checked ?? 0} pending request(s), recovered ${data.recovered ?? 0}.`
        );
      } else {
        setQueueCenterMsg(
          payload.action === "retry_job"
            ? `Re-queued job ${payload.requestId} ✓`
            : `Cancelled job ${payload.requestId} ✓`
        );
      }
      await Promise.all([refreshQueueControlCenter(), refreshOverview()]);
    } finally {
      setQueueCenterBusy(false);
    }
  }

  useEffect(() => {
    if (tab === "control" && !queueCenter) {
      void refreshQueueControlCenter();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  // Ban Console State
  const [banManualEmail, setBanManualEmail] = useState("");
  const [banManualIp, setBanManualIp] = useState("");
  const [banManualWifi, setBanManualWifi] = useState("");
  const [banManualSystem, setBanManualSystem] = useState("");
  const [banScopeMode, setBanScopeMode] = useState<"full" | "leaderboard">("full");
  const [banDurationHours, setBanDurationHours] = useState<string>("0");
  const [banReasonDraft, setBanReasonDraft] = useState("");
  const [banNotice, setBanNotice] = useState<string | null>(null);
  const [banBusy, setBanBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState<ReviewStatus | "All">("All");
  const [userEmailFilter, setUserEmailFilter] = useState<string | null>(null);
  const [gradeFilter, setGradeFilter] = useState<"All" | "A" | "B" | "C" | "D">("All");
  const [visibilityFilter, setVisibilityFilter] = useState<ReportVisibility | "All">("All");
  const [feedbackStatusFilter, setFeedbackStatusFilter] = useState<FeedbackStatus | "all">("all");
  const [feedbackCategoryFilter, setFeedbackCategoryFilter] = useState<FeedbackCategory | "all">("all");
  const [userSort, setUserSort] = useState<"active" | "reviews" | "joined" | "email">("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adminNoteDrafts, setAdminNoteDrafts] = useState<Record<string, string>>({});

  // Quick Launch Form
  const [launchUrl, setLaunchUrl] = useState("");
  const [launchOwner, setLaunchOwner] = useState(adminEmail);
  const [launchCategory, setLaunchCategory] = useState<SiteCategory>("portfolio");
  const [launchRole, setLaunchRole] = useState("");
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // User Dossier Dialog
  const userDialogRef = useRef<HTMLDialogElement | null>(null);
  const [inspectedUserEmail, setInspectedUserEmail] = useState<string | null>(null);

  // Feedback Screenshot Lightbox
  const fbLightboxRef = useRef<HTMLDialogElement | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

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
  const [emailTestBusy, setEmailTestBusy] = useState(false);
  const [emailTestResult, setEmailTestResult] = useState<string | null>(null);
  const [rankDigestBusy, setRankDigestBusy] = useState(false);
  const [rankDigestResult, setRankDigestResult] = useState<string | null>(null);

  async function handleSendWeeklyRankDigest() {
    setRankDigestBusy(true);
    setRankDigestResult(null);
    try {
      const res = await fetch("/api/admin/rank-digest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      const data = (await res.json()) as {
        checkedCreators?: number;
        sentCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setRankDigestResult(data.error || "Weekly rank digest dispatch failed.");
        return;
      }
      setRankDigestResult(
        `Sent weekly leaderboard rank digest to ${data.sentCount ?? 0}/${data.checkedCreators ?? 0} ranked creator(s) ✓`
      );
    } catch {
      setRankDigestResult("Network error while dispatching weekly rank digest.");
    } finally {
      setRankDigestBusy(false);
    }
  }

  async function handleRunEmailTests() {
    setEmailTestBusy(true);
    setEmailTestResult(null);
    try {
      const res = await fetch("/api/admin/test-emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipient: adminEmail }),
      });
      const data = (await res.json()) as {
        sentCount?: number;
        totalCount?: number;
        recipient?: string;
        error?: string;
      };
      if (!res.ok) {
        setEmailTestResult(data.error || "Email suite test failed.");
        return;
      }
      setEmailTestResult(
        `Sent ${data.sentCount ?? 0}/${data.totalCount ?? 6} transactional test emails to ${data.recipient || adminEmail} ✓`
      );
    } catch {
      setEmailTestResult("Network error while testing emails.");
    } finally {
      setEmailTestBusy(false);
    }
  }

  const hasActiveJobs = requests.some(
    (r) => r.status === "New" || r.status === "Reviewing"
  );

  async function refreshOverview() {
    try {
      const res = await fetch("/api/admin/overview");
      if (!res.ok) return;
      const data = (await res.json()) as {
        requests: ReviewRequestRecord[];
        reports: ReportData[];
        users: StoredUser[];
        monitors?: ScheduledMonitor[];
        feedback?: UserFeedbackRecord[];
        comments?: NoteComment[];
        bans?: UserBanRecord[];
        telemetry?: UserTelemetryRecord[];
        cloudStatus?: CloudStackStatus;
      };
      setRequests(data.requests);
      setReports(data.reports);
      setUsers(data.users);
      if (data.monitors) setMonitors(data.monitors);
      if (data.feedback) setFeedbackList(data.feedback);
      if (data.comments) setComments(data.comments);
      if (data.bans) setBans(data.bans);
      if (data.telemetry) setTelemetryList(data.telemetry);
      if (data.cloudStatus) setLiveCloudStatus(data.cloudStatus);
    } catch {
      // ignore transient poll failures
    }
  }

  async function issueUserBan(params: {
    targetEmail?: string;
    ip?: string;
    wifiSubnet?: string;
    systemFingerprint?: string;
    scopes: BanScope[];
    reason?: string;
    durationHours?: number | null;
  }) {
    setBanBusy(true);
    setBanNotice(null);
    try {
      const res = await fetch("/api/admin/bans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const data = (await res.json()) as { ban?: UserBanRecord; error?: string };
      if (!res.ok || !data.ban) {
        setBanNotice(data.error || "Could not apply ban.");
        return;
      }
      setBans((prev) => [data.ban!, ...prev.filter((b) => b.id !== data.ban!.id)]);
      setBanNotice(
        `Applied ${data.ban.scopes.join(" + ").toUpperCase()} ban (${data.ban.targetEmail || data.ban.ips[0] || "rule"}) ✓`
      );
    } finally {
      setBanBusy(false);
    }
  }

  async function toggleBanActive(banId: string, active: boolean) {
    setBanBusy(true);
    setBanNotice(null);
    try {
      const res = await fetch("/api/admin/bans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: banId, active }),
      });
      const data = (await res.json()) as { ban?: UserBanRecord; error?: string };
      if (res.ok && data.ban) {
        setBans((prev) => prev.map((b) => (b.id === banId ? data.ban! : b)));
        setBanNotice(active ? `Re-activated ban ${banId}` : `Unbanned ${data.ban.targetEmail || banId} ✓`);
      }
    } finally {
      setBanBusy(false);
    }
  }

  async function removeBanRecord(banId: string) {
    setBanBusy(true);
    try {
      const res = await fetch(`/api/admin/bans?id=${encodeURIComponent(banId)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setBans((prev) => prev.filter((b) => b.id !== banId));
      }
    } finally {
      setBanBusy(false);
    }
  }

  const activeAdminJobId = requests.find(
    (r) => r.status === "New" || r.status === "Reviewing"
  )?.id;

  useEffect(() => {
    if (!activeAdminJobId) return;
    const source = new EventSource(`/api/reviews/${encodeURIComponent(activeAdminJobId)}/stream`);
    source.addEventListener("state", () => {
      void refreshOverview();
    });
    source.addEventListener("done", () => {
      void refreshOverview();
      source.close();
    });
    source.onerror = () => {
      source.close();
    };
    const safetyTimer = setInterval(() => {
      void refreshOverview();
    }, 30000);
    return () => {
      source.close();
      clearInterval(safetyTimer);
    };
  }, [activeAdminJobId]);

  function openUserDossier(email: string) {
    setInspectedUserEmail(email.toLowerCase());
    userDialogRef.current?.showModal();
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

  async function updateFeedback(
    id: string,
    payload: { status?: FeedbackStatus; adminNote?: string }
  ) {
    setBusyId(`fb-${id}`);
    try {
      const res = await fetch(`/api/admin/feedback/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as { feedback?: UserFeedbackRecord };
        if (data.feedback) {
          setFeedbackList((prev) =>
            prev.map((f) => (f.id === id ? data.feedback! : f))
          );
        }
      }
    } finally {
      setBusyId(null);
    }
  }

  async function deleteFeedback(id: string) {
    setBusyId(`fb-${id}`);
    try {
      const res = await fetch(`/api/admin/feedback/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setFeedbackList((prev) => prev.filter((f) => f.id !== id));
      }
    } finally {
      setBusyId(null);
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
      const deletedReq = requests.find((r) => r.id === id);
      const res = await fetch(`/api/admin/requests/${id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setRequests((prev) => prev.filter((r) => r.id !== id));
        setReports((prev) =>
          prev.filter(
            (rep) =>
              rep.id !== id &&
              (!deletedReq?.reportSlug || rep.slug !== deletedReq.reportSlug)
          )
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteReport(slug: string) {
    setBusyId(slug);
    try {
      const deletedRep = reports.find((r) => r.slug === slug);
      const res = await fetch(`/api/admin/reports/${slug}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setReports((prev) => prev.filter((r) => r.slug !== slug));
        setRequests((prev) =>
          prev.filter(
            (req) =>
              req.reportSlug !== slug &&
              (!deletedRep?.id || req.id !== deletedRep.id)
          )
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  // Merge all known emails from users + requests + reports + monitors + feedback + comments
  const userDirectory = useMemo<EnrichedUserSummary[]>(() => {
    const byEmail = new Map<
      string,
      {
        email: string;
        name: string;
        provider: string;
        createdAt: string;
      }
    >();

    for (const u of users) {
      const em = u.email.trim().toLowerCase();
      byEmail.set(em, {
        email: em,
        name: u.name || em.split("@")[0],
        provider: u.provider || "credentials",
        createdAt: u.createdAt,
      });
    }

    const ensureEmail = (raw?: string | null, fallbackName?: string, seenAt?: string) => {
      if (!raw) return;
      const em = raw.trim().toLowerCase();
      if (!em || byEmail.has(em)) return;
      byEmail.set(em, {
        email: em,
        name: fallbackName || em.split("@")[0],
        provider: "activity",
        createdAt: seenAt || "",
      });
    };

    for (const r of requests) ensureEmail(r.ownerEmail, undefined, r.createdAt);
    for (const rep of reports) ensureEmail(rep.ownerEmail, undefined, rep.createdAt);
    for (const m of monitors) ensureEmail(m.ownerEmail, undefined, m.createdAt);
    for (const f of feedbackList) ensureEmail(f.userEmail, f.userName, f.createdAt);
    for (const c of comments) ensureEmail(c.authorEmail, c.authorName, c.createdAt);

    const reportsBySlug = new Map(reports.map((rep) => [rep.slug, rep]));

    const summaries: EnrichedUserSummary[] = [];
    for (const base of byEmail.values()) {
      const em = base.email;
      const userReqs = requests.filter((r) => r.ownerEmail.toLowerCase() === em);
      const ownedReps = reports.filter((rep) => rep.ownerEmail.toLowerCase() === em);
      const sharedReps = reports.filter(
        (rep) =>
          rep.ownerEmail.toLowerCase() !== em &&
          (rep.sharedWith ?? []).some((s) => s.toLowerCase() === em)
      );
      const userMons = monitors.filter((m) => m.ownerEmail.toLowerCase() === em);
      const userFbs = feedbackList.filter(
        (f) => f.userEmail?.toLowerCase() === em
      );
      const userComments = comments.filter(
        (c) => c.authorEmail.toLowerCase() === em
      );

      // Build reviewed sites combining requests and any standalone reports
      const seenSlugs = new Set<string>();
      const reviewedSites: EnrichedUserSummary["reviewedSites"] = [];
      for (const req of userReqs) {
        const rep = req.reportSlug ? reportsBySlug.get(req.reportSlug) : undefined;
        if (req.reportSlug) seenSlugs.add(req.reportSlug);
        reviewedSites.push({
          url: req.url,
          host: safeHost(req.url),
          category: req.siteCategory,
          status: req.status,
          reportSlug: req.reportSlug,
          grade: rep?.diagnostics.scores?.grade,
          desktopScore: rep?.diagnostics.scores?.desktopScore,
          mobileScore: rep?.diagnostics.scores?.mobileScore,
          aiScore: rep?.diagnostics.scores?.aiScore,
          createdAt: req.createdAt,
        });
      }
      for (const rep of ownedReps) {
        if (seenSlugs.has(rep.slug)) continue;
        reviewedSites.push({
          url: rep.targetUrl,
          host: rep.siteHost || safeHost(rep.targetUrl),
          category: rep.siteCategory,
          status: "Completed",
          reportSlug: rep.slug,
          grade: rep.diagnostics.scores?.grade,
          desktopScore: rep.diagnostics.scores?.desktopScore,
          mobileScore: rep.diagnostics.scores?.mobileScore,
          aiScore: rep.diagnostics.scores?.aiScore,
          createdAt: rep.createdAt,
        });
      }

      const scoredReports = ownedReps.filter((r) => r.diagnostics.scores);
      const avgDesktopScore =
        scoredReports.length > 0
          ? Number(
              (
                scoredReports.reduce(
                  (acc, r) => acc + (r.diagnostics.scores?.desktopScore ?? 0),
                  0
                ) / scoredReports.length
              ).toFixed(1)
            )
          : null;
      const avgMobileScore =
        scoredReports.length > 0
          ? Number(
              (
                scoredReports.reduce(
                  (acc, r) => acc + (r.diagnostics.scores?.mobileScore ?? 0),
                  0
                ) / scoredReports.length
              ).toFixed(1)
            )
          : null;

      const allDates = [
        base.createdAt,
        ...userReqs.map((r) => r.updatedAt || r.createdAt),
        ...ownedReps.map((r) => r.createdAt),
        ...userFbs.map((f) => f.createdAt),
        ...userComments.map((c) => c.createdAt),
      ]
        .map((s) => new Date(s).getTime())
        .filter((t) => Number.isFinite(t));

      const lastActiveAt =
        allDates.length > 0
          ? new Date(Math.max(...allDates)).toISOString()
          : base.createdAt;

      summaries.push({
        ...base,
        lastActiveAt,
        requests: userReqs,
        ownedReports: ownedReps,
        sharedReports: sharedReps,
        monitors: userMons,
        feedback: userFbs,
        comments: userComments,
        reviewedSites,
        avgDesktopScore,
        avgMobileScore,
      });
    }

    return summaries;
  }, [users, requests, reports, monitors, feedbackList, comments]);

  const inspectedUser = useMemo(
    () =>
      inspectedUserEmail
        ? userDirectory.find((u) => u.email === inspectedUserEmail) ?? null
        : null,
    [userDirectory, inspectedUserEmail]
  );

  // Analytics metrics
  const analytics = useMemo(() => {
    const gradeCounts = { A: 0, B: 0, C: 0, D: 0 };
    const categoryCounts: Record<SiteCategory, number> = {
      portfolio: 0,
      saas: 0,
      landing: 0,
      webapp: 0,
      other: 0,
    };
    const hostMap = new Map<
      string,
      { host: string; count: number; latestGrade?: string; latestSlug?: string }
    >();
    let resumeReportsCount = 0;
    let atozReportsCount = 0;

    for (const rep of reports) {
      const g = rep.diagnostics.scores?.grade;
      if (g && g in gradeCounts) gradeCounts[g]++;
      categoryCounts[rep.siteCategory] = (categoryCounts[rep.siteCategory] || 0) + 1;
      if (rep.diagnostics.resumeReview?.found) resumeReportsCount++;
      if (rep.diagnostics.aToZAudit?.mode === "full_atoz") atozReportsCount++;

      const h = rep.siteHost || safeHost(rep.targetUrl);
      const prev = hostMap.get(h);
      hostMap.set(h, {
        host: h,
        count: (prev?.count || 0) + 1,
        latestGrade: prev?.latestGrade ?? g,
        latestSlug: prev?.latestSlug ?? rep.slug,
      });
    }

    const topHosts = Array.from(hostMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const newFeedbackCount = feedbackList.filter((f) => f.status === "new").length;
    const avgRating =
      feedbackList.length > 0
        ? (
            feedbackList.reduce((acc, f) => acc + (f.rating || 5), 0) /
            feedbackList.length
          ).toFixed(1)
        : "—";

    const avgAxe =
      reports.length > 0
        ? (
            reports.reduce(
              (acc, r) => acc + (r.diagnostics?.axeDesktopViolations ?? 0),
              0
            ) / reports.length
          ).toFixed(1)
        : "0.0";

    const completedCount = requests.filter((r) => r.status === "Completed").length;
    const successRate =
      requests.length > 0
        ? Math.round((completedCount / requests.length) * 100)
        : 100;

    return {
      gradeCounts,
      categoryCounts,
      topHosts,
      resumeReportsCount,
      atozReportsCount,
      newFeedbackCount,
      avgRating,
      avgAxe,
      successRate,
    };
  }, [reports, requests, feedbackList]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== "All" && r.status !== statusFilter) return false;
      if (userEmailFilter && r.ownerEmail.toLowerCase() !== userEmailFilter) return false;
      if (!q) return true;
      return (
        r.url.toLowerCase().includes(q) ||
        r.ownerEmail.toLowerCase().includes(q) ||
        r.siteCategory.toLowerCase().includes(q) ||
        (r.targetRole || "").toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, userEmailFilter, searchQuery]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      if (userEmailFilter && r.ownerEmail.toLowerCase() !== userEmailFilter) return false;
      if (gradeFilter !== "All" && r.diagnostics.scores?.grade !== gradeFilter) return false;
      if (visibilityFilter !== "All" && (r.visibility ?? "private") !== visibilityFilter)
        return false;
      if (!q) return true;
      return (
        r.siteTitle.toLowerCase().includes(q) ||
        r.targetUrl.toLowerCase().includes(q) ||
        r.ownerEmail.toLowerCase().includes(q) ||
        r.slug.toLowerCase().includes(q)
      );
    });
  }, [reports, userEmailFilter, gradeFilter, visibilityFilter, searchQuery]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = userDirectory.filter((u) => {
      if (!q) return true;
      return (
        u.email.includes(q) ||
        u.name.toLowerCase().includes(q) ||
        u.provider.toLowerCase().includes(q) ||
        u.reviewedSites.some(
          (s) => s.url.toLowerCase().includes(q) || s.host.toLowerCase().includes(q)
        )
      );
    });

    return [...list].sort((a, b) => {
      if (userSort === "reviews") return b.reviewedSites.length - a.reviewedSites.length;
      if (userSort === "email") return a.email.localeCompare(b.email);
      if (userSort === "joined")
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return new Date(b.lastActiveAt).getTime() - new Date(a.lastActiveAt).getTime();
    });
  }, [userDirectory, searchQuery, userSort]);

  const filteredFeedback = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return feedbackList.filter((f) => {
      if (feedbackStatusFilter !== "all" && f.status !== feedbackStatusFilter) return false;
      if (feedbackCategoryFilter !== "all" && f.category !== feedbackCategoryFilter)
        return false;
      if (userEmailFilter && f.userEmail?.toLowerCase() !== userEmailFilter) return false;
      if (!q) return true;
      return (
        f.message.toLowerCase().includes(q) ||
        (f.userEmail || "").toLowerCase().includes(q) ||
        f.userName.toLowerCase().includes(q) ||
        (f.reportSlug || "").toLowerCase().includes(q)
      );
    });
  }, [feedbackList, feedbackStatusFilter, feedbackCategoryFilter, userEmailFilter, searchQuery]);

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
          <Link href="/explore" className="hover:underline underline-offset-4">
            Explore gallery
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

      <main className="flex-1 wrap-editorial py-10 space-y-8">
        {/* Title + Refresh + Export */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="font-eyebrow text-[#394982]">
              ADVANCED REVIEW DESK · USERS, ANALYTICS &amp; FEEDBACK
            </p>
            <h1 className="editorial-h1 text-[42px] sm:text-[54px] text-[#141b33]">
              Command <em className="editorial-em">center.</em>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  "sitescope-users-reviews.csv",
                  ["Email", "Name", "Provider", "Reviews", "AvgDesktop", "AvgMobile", "FeedbackCount", "SitesReviewed", "LastActive"],
                  userDirectory.map((u) => [
                    u.email,
                    u.name,
                    u.provider,
                    String(u.reviewedSites.length),
                    u.avgDesktopScore !== null ? String(u.avgDesktopScore) : "",
                    u.avgMobileScore !== null ? String(u.avgMobileScore) : "",
                    String(u.feedback.length),
                    u.reviewedSites.map((s) => s.url).join(" | "),
                    u.lastActiveAt,
                  ])
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#fffefa] px-4 py-2 text-[13px] font-medium hover:bg-[#eef1f8] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              disabled={rankDigestBusy}
              onClick={() => void handleSendWeeklyRankDigest()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#394982] bg-[#eef1f8] text-[#141b33] px-4 py-2 text-[13px] font-medium hover:bg-[#e1e6f4] cursor-pointer disabled:opacity-60"
            >
              {rankDigestBusy && <ButtonSpinner className="w-3.5 h-3.5" />}
              <span>{rankDigestBusy ? "Sending ranks…" : "Weekly Rank Digest ✉"}</span>
            </button>
            <button
              type="button"
              disabled={emailTestBusy}
              onClick={() => void handleRunEmailTests()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
            >
              {emailTestBusy && <ButtonSpinner className="w-3.5 h-3.5" />}
              <span>{emailTestBusy ? "Sending 6 emails…" : "Test all emails ✉"}</span>
            </button>
            <button
              type="button"
              onClick={() => void refreshOverview()}
              className="rounded-full border border-[#141b33] px-4 py-2 text-[13px] font-medium hover:bg-[#eef1f8] cursor-pointer"
            >
              Refresh desk ↻
            </button>
          </div>
        </div>
        {(emailTestResult || rankDigestResult) && (
          <div className="space-y-2">
            {emailTestResult && (
              <div className="rounded-[12px] border border-[#b9decb] bg-[#eef7f3] px-4 py-2.5 text-[13px] text-[#245c4b]">
                {emailTestResult}
              </div>
            )}
            {rankDigestResult && (
              <div className="rounded-[12px] border border-[#b9decb] bg-[#eef1f8] px-4 py-2.5 text-[13px] text-[#141b33]">
                {rankDigestResult}
              </div>
            )}
          </div>
        )}

        {/* Multi-Cloud Stack Health */}
        {liveCloudStatus && (
          <section className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4 sm:p-5 space-y-4">
            <div className="font-eyebrow text-[#394982]">
              MULTI-CLOUD INFRASTRUCTURE STACK
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[12px] font-mono-meta">
              <div className="rounded-[10px] border border-[#d4d8e4] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#141b33]">Vercel App &amp; Blob</div>
                  <div className="text-[11px] text-[#4a5572]">
                    {liveCloudStatus.vercel.blob ? "Blob storage connected" : "Local images fallback"}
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
                    {liveCloudStatus.mongodb.configured
                      ? `DB: ${liveCloudStatus.mongodb.dbName}`
                      : liveCloudStatus.postgres.configured
                        ? "Fallback: Neon Postgres"
                        : "Local fallback"}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    liveCloudStatus.mongodb.configured
                      ? "bg-[#e3f2ec] text-[#245c4b]"
                      : "bg-[#fef4d6] text-[#8a5612]"
                  }`}
                >
                  {liveCloudStatus.mongodb.configured ? "CONNECTED" : "STANDBY"}
                </span>
              </div>

              <div className="rounded-[10px] border border-[#d4d8e4] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#141b33]">Render Audit Worker</div>
                  <div className="text-[11px] text-[#4a5572] truncate max-w-[165px]">
                    {liveCloudStatus.render.configured
                      ? liveCloudStatus.render.workerUrl
                      : "Vercel Chromium fallback"}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    liveCloudStatus.render.configured && liveCloudStatus.render.healthy
                      ? "bg-[#e3f2ec] text-[#245c4b]"
                      : liveCloudStatus.render.configured
                        ? "bg-[#fef4d6] text-[#8a5612]"
                        : "bg-[#eef1f8] text-[#4a5572]"
                  }`}
                >
                  {liveCloudStatus.render.configured
                    ? liveCloudStatus.render.healthy
                      ? "HEALTHY"
                      : "WAKING"
                    : "STANDBY"}
                </span>
              </div>

              <div className="rounded-[10px] border border-[#d4d8e4] bg-[#faf9f4] p-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#141b33]">Firebase Google Auth</div>
                  <div className="text-[11px] text-[#4a5572]">
                    {liveCloudStatus.firebase.configured
                      ? `Project: ${liveCloudStatus.firebase.projectId}`
                      : liveCloudStatus.googleOAuth.configured
                        ? "NextAuth Google OAuth"
                        : "Email & Password active"}
                  </div>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    liveCloudStatus.firebase.configured || liveCloudStatus.googleOAuth.configured
                      ? "bg-[#e3f2ec] text-[#245c4b]"
                      : "bg-[#fef4d6] text-[#8a5612]"
                  }`}
                >
                  {liveCloudStatus.firebase.configured || liveCloudStatus.googleOAuth.configured
                    ? "ENABLED"
                    : "STANDBY"}
                </span>
              </div>
            </div>

            {/* Distributed Queue & Worker Telemetry Strip */}
            <div className="border-t border-[#e5e8f1] pt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-[11.5px] font-mono-meta">
              <div className="rounded-[8px] border border-[#dce1ee] bg-[#eef1f8] px-3 py-2">
                <div className="text-[10px] uppercase text-[#394982]">Queue Backend</div>
                <div className="font-semibold text-[#141b33] mt-0.5">
                  {liveCloudStatus.redisQueue?.connected
                    ? "Redis + BullMQ ✓"
                    : liveCloudStatus.redisQueue?.configured
                      ? "Redis connecting…"
                      : "Dual-Priority Worker"}
                </div>
              </div>
              <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] px-3 py-2">
                <div className="text-[10px] uppercase text-[#4a5572]">Worker RAM</div>
                <div className="font-semibold text-[#141b33] mt-0.5">
                  {liveCloudStatus.workerMetrics?.rssMb !== undefined
                    ? `${liveCloudStatus.workerMetrics.rssMb} MB RSS`
                    : "—"}
                </div>
              </div>
              <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] px-3 py-2">
                <div className="text-[10px] uppercase text-[#4a5572]">Active / Concurrency</div>
                <div className="font-semibold text-[#141b33] mt-0.5">
                  {liveCloudStatus.workerMetrics?.activeJobs ?? 0} /{" "}
                  {liveCloudStatus.workerMetrics?.concurrency ?? 1}
                </div>
              </div>
              <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] px-3 py-2">
                <div className="text-[10px] uppercase text-[#4a5572]">Quick / Full Queue</div>
                <div className="font-semibold text-[#141b33] mt-0.5">
                  {(liveCloudStatus.redisQueue?.connected
                    ? liveCloudStatus.redisQueue.waitingQuick
                    : liveCloudStatus.workerMetrics?.queuedQuick) ?? 0}{" "}
                  quick ·{" "}
                  {(liveCloudStatus.redisQueue?.connected
                    ? liveCloudStatus.redisQueue.waitingFull
                    : liveCloudStatus.workerMetrics?.queuedFull) ?? 0}{" "}
                  full
                </div>
              </div>
              <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] px-3 py-2">
                <div className="text-[10px] uppercase text-[#4a5572]">Avg / P95 Audit</div>
                <div className="font-semibold text-[#141b33] mt-0.5">
                  {liveCloudStatus.workerMetrics?.avgDurationSec
                    ? `${liveCloudStatus.workerMetrics.avgDurationSec}s / ${liveCloudStatus.workerMetrics.p95DurationSec ?? liveCloudStatus.workerMetrics.avgDurationSec}s`
                    : "—"}
                </div>
              </div>
              <div className="rounded-[8px] border border-[#dce1ee] bg-[#faf9f4] px-3 py-2">
                <div className="text-[10px] uppercase text-[#4a5572]">WS Live Clients</div>
                <div className="font-semibold text-[#141b33] mt-0.5">
                  {liveCloudStatus.workerMetrics?.wsConnections ?? 0} open ·{" "}
                  {liveCloudStatus.workerMetrics?.wsDisconnects ?? 0} closed
                </div>
              </div>
            </div>
          </section>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
          {[
            {
              label: "Review requests",
              value: String(requests.length),
              sub: `${analytics.successRate}% completed · ${requests.filter((r) => r.status === "Reviewing" || r.status === "New").length} active`,
              onClick: () => setTab("queue"),
            },
            {
              label: "Published reports",
              value: String(reports.length),
              sub: `${analytics.atozReportsCount} A–Z · ${analytics.resumeReportsCount} résumé scans`,
              onClick: () => setTab("reports"),
            },
            {
              label: "Active users",
              value: String(userDirectory.length),
              sub: `${users.length} signed accounts · ${monitors.length} watches`,
              onClick: () => setTab("users"),
            },
            {
              label: "User feedback",
              value: String(feedbackList.length),
              sub: `${analytics.newFeedbackCount} unread · ${analytics.avgRating}★ avg rating`,
              highlight: analytics.newFeedbackCount > 0,
              onClick: () => setTab("feedback"),
            },
            {
              label: "Avg desktop axe",
              value: analytics.avgAxe,
              sub: `${comments.length} note comments`,
              onClick: () => setTab("reports"),
            },
          ].map((kpi) => (
            <button
              key={kpi.label}
              type="button"
              onClick={kpi.onClick}
              className={`text-left rounded-[14px] border p-5 space-y-1 transition-colors cursor-pointer ${
                kpi.highlight
                  ? "border-[#e36d43] bg-[#fff8f3] hover:bg-[#fef1e8]"
                  : "border-[#cbd0de] bg-[#fffefa] hover:bg-[#f4f6fb]"
              }`}
            >
              <div className="font-eyebrow text-[#394982]">{kpi.label}</div>
              <div className="font-editorial text-[34px] leading-tight text-[#141b33]">
                {kpi.value}
              </div>
              <div className="font-mono-meta text-[11px] text-[#4a5572]">
                {kpi.sub}
              </div>
            </button>
          ))}
        </section>

        {/* Visual Analytics Breakdown */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Grade Distribution */}
          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-eyebrow text-[#394982] inline-flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5" /> REPORT GRADE SPREAD
              </span>
              <span className="font-mono-meta text-[11px] text-[#4a5572]">
                {reports.length} reports
              </span>
            </div>
            <div className="space-y-2">
              {(["A", "B", "C", "D"] as const).map((g) => {
                const count = analytics.gradeCounts[g];
                const pct = reports.length ? Math.round((count / reports.length) * 100) : 0;
                const colors: Record<typeof g, string> = {
                  A: "bg-[#245c4b]",
                  B: "bg-[#394982]",
                  C: "bg-[#d68910]",
                  D: "bg-[#963c29]",
                };
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setGradeFilter(g);
                      setTab("reports");
                    }}
                    className="w-full text-left flex items-center gap-3 text-[12px] font-mono-meta hover:opacity-85 cursor-pointer"
                  >
                    <span className="w-6 font-semibold text-[#141b33]">{g}</span>
                    <div className="flex-1 h-2.5 rounded-full bg-[#eef1f8] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${colors[g]}`}
                        style={{ width: `${Math.max(pct, count > 0 ? 6 : 0)}%` }}
                      />
                    </div>
                    <span className="w-16 text-right text-[#4a5572]">
                      {count} ({pct}%)
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Site Category Breakdown */}
          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-eyebrow text-[#394982] inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5" /> SITE TYPES REVIEWED
              </span>
              <span className="font-mono-meta text-[11px] text-[#4a5572]">
                All-time
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              {(
                [
                  { key: "portfolio", label: "Portfolio" },
                  { key: "saas", label: "SaaS" },
                  { key: "landing", label: "Landing" },
                  { key: "webapp", label: "Web App" },
                  { key: "other", label: "Any site" },
                ] as const
              ).map((c) => (
                <div
                  key={c.key}
                  className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-2 flex items-center justify-between"
                >
                  <span className="text-[#4a5572]">{c.label}</span>
                  <span className="font-mono-meta font-semibold text-[#141b33]">
                    {analytics.categoryCounts[c.key] || 0}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Most Audited Domains */}
          <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-eyebrow text-[#394982]">
                MOST REVIEWED DOMAINS
              </span>
              <span className="font-mono-meta text-[11px] text-[#4a5572]">
                Click to filter
              </span>
            </div>
            {analytics.topHosts.length === 0 ? (
              <p className="text-[13px] text-[#4a5572]">No domains audited yet.</p>
            ) : (
              <div className="space-y-1.5">
                {analytics.topHosts.map((h) => (
                  <button
                    key={h.host}
                    type="button"
                    onClick={() => setSearchQuery(h.host)}
                    className="w-full flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] hover:bg-[#eef1f8] cursor-pointer"
                  >
                    <span className="font-mono-meta text-[#141b33] truncate">
                      {h.host}
                    </span>
                    <span className="inline-flex items-center gap-2 shrink-0 font-mono-meta text-[11px] text-[#394982]">
                      {h.latestGrade && (
                        <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2 py-0.2 text-[10px]">
                          {h.latestGrade}
                        </span>
                      )}
                      <span>{h.count}×</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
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

        {/* Desk Tabs + Search + Active User Filter */}
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d4d8e4] pb-4">
            <div className="flex flex-wrap gap-2" role="tablist">
              {(
                [
                  { key: "queue", label: `Queue (${requests.length})` },
                  {
                    key: "control",
                    label: "Queue Control Center",
                    badge:
                      (queueCenter?.counts.failed ??
                        liveCloudStatus?.redisQueue?.failedCount ??
                        0) || undefined,
                  },
                  { key: "reports", label: `Reports & Studio (${reports.length})` },
                  { key: "users", label: `Users & Reviews (${userDirectory.length})` },
                  {
                    key: "feedback",
                    label: `Feedback (${feedbackList.length})`,
                    badge: analytics.newFeedbackCount,
                  },
                  { key: "monitors", label: `Monitors & Notes (${monitors.length})` },
                  {
                    key: "bans",
                    label: `Security & Bans (${bans.filter((b) => b.active).length})`,
                  },
                  {
                    key: "analytics",
                    label: "Analytics & Retention",
                  },
                ] as Array<{ key: DeskTab; label: string; badge?: number }>
              ).map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.key)}
                    className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-[#141b33] text-[#f5d565]"
                        : "bg-[#fffefa] border border-[#cbd0de] text-[#141b33] hover:bg-[#eef1f8]"
                    }`}
                  >
                    <span>{item.label}</span>
                    {typeof item.badge === "number" && item.badge > 0 && (
                      <span className="rounded-full bg-[#e36d43] text-[#faf9f4] px-2 py-0.2 font-mono-meta text-[10px]">
                        {item.badge} new
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {userEmailFilter && (
                <button
                  type="button"
                  onClick={() => setUserEmailFilter(null)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#394982] text-[#faf9f4] px-3 py-1.5 font-mono-meta text-[11px] cursor-pointer"
                >
                  <span>User: {userEmailFilter}</span>
                  <span>×</span>
                </button>
              )}
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-[#4a5572] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search URL, user email, message..."
                  className="w-full sm:w-[270px] rounded-full border border-[#cbd0de] bg-[#fffefa] pl-9 pr-4 py-2 text-[13px]"
                />
              </div>
            </div>
          </div>

          {/* TAB 1B: QUEUE CONTROL CENTER */}
          {tab === "control" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5">
                <div>
                  <div className="font-eyebrow text-[#394982]">
                    SITESCOPE QUEUE CONTROL CENTER · BULLMQ &amp; REDIS MEMORY
                  </div>
                  <h2 className="font-editorial text-[28px] text-[#141b33]">
                    Live Redis queue inspection, recovery &amp; memory guardrails
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={queueCenterBusy}
                    onClick={() => void runQueueControlAction({ action: "sweep_outbox" })}
                    className="rounded-full border border-[#394982] bg-[#eef1f8] px-4 py-2 text-[12px] font-medium text-[#141b33] hover:bg-[#dfe6f5] cursor-pointer disabled:opacity-60"
                  >
                    Sweep Outbox ({pendingOutbox.length})
                  </button>
                  <button
                    type="button"
                    disabled={queueCenterBusy}
                    onClick={() => void refreshQueueControlCenter()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[12px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
                  >
                    {queueCenterBusy && <ButtonSpinner className="w-3.5 h-3.5" />}
                    <span>Refresh BullMQ ↻</span>
                  </button>
                </div>
              </div>

              {queueCenterMsg && (
                <div className="rounded-[12px] border border-[#b9decb] bg-[#eef7f3] px-4 py-2.5 text-[13px] text-[#245c4b]">
                  {queueCenterMsg}
                </div>
              )}

              {/* Redis Memory Protection Meter (70% / 85% / 95% Thresholds) */}
              {queueCenter && (() => {
                const rm = queueCenter.redisMemory;
                const warnTone =
                  rm.warningLevel === "critical"
                    ? "border-[#e6beb7] bg-[#fce8e6] text-[#963c29]"
                    : rm.warningLevel === "high"
                      ? "border-[#f0c78a] bg-[#fef4d6] text-[#8a5612]"
                      : rm.warningLevel === "elevated"
                        ? "border-[#ebd28a] bg-[#fdf9ea] text-[#78530b]"
                        : "border-[#cbd0de] bg-[#fffefa] text-[#141b33]";
                const barFill =
                  rm.warningLevel === "critical"
                    ? "bg-[#963c29]"
                    : rm.warningLevel === "high"
                      ? "bg-[#d68910]"
                      : rm.warningLevel === "elevated"
                        ? "bg-[#b7950b]"
                        : "bg-[#245c4b]";
                return (
                  <div className={`rounded-[14px] border p-5 space-y-3 ${warnTone}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono-meta text-[11px] uppercase tracking-wider font-semibold">
                        Redis Memory Protection (30 MB Free · noeviction · max 100 job retention)
                      </div>
                      <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[11px]">
                        {rm.connected
                          ? `${rm.usedMb} MB / ${rm.limitMb} MB (${rm.usedPct}%) · ${rm.warningLevel.toUpperCase()}`
                          : "Redis disconnected"}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[#e5e8f1] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barFill}`}
                        style={{ width: `${Math.max(4, rm.usedPct)}%` }}
                      />
                    </div>
                    {rm.warningLevel !== "ok" && (
                      <p className="text-[12.5px] font-medium">
                        Warning ({rm.warningLevel}): Redis memory is at {rm.usedPct}% of the {rm.limitMb} MB cap — keep payloads compact and clear unneeded failed jobs.
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* 4 BullMQ Counters + Worker Health */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: "Waiting", value: String(queueCenter?.counts.waiting ?? 0), sub: "Quick + Full queues" },
                  { label: "Active", value: String(queueCenter?.counts.active ?? 0), sub: "Currently executing" },
                  { label: "Completed", value: String(queueCenter?.counts.completed ?? 0), sub: "Bounded (max 100/q)" },
                  { label: "Failed", value: String(queueCenter?.counts.failed ?? 0), sub: "Inspect or retry below" },
                  {
                    label: "Oldest Wait",
                    value: `${queueCenter?.oldestWaitingAgeSec ?? 0}s`,
                    sub: "Longest queued job",
                  },
                  {
                    label: "Worker Uptime",
                    value: queueWorkerMetrics?.uptimeSec
                      ? `${Math.floor(queueWorkerMetrics.uptimeSec / 60)}m`
                      : "—",
                    sub: `${queueWorkerMetrics?.rssMb ?? "—"} MB RSS · ${queueWorkerMetrics?.concurrency ?? 1} conc.`,
                  },
                ].map((tile) => (
                  <div
                    key={tile.label}
                    className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-1"
                  >
                    <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                      {tile.label}
                    </div>
                    <div className="font-editorial text-[28px] leading-tight text-[#141b33]">
                      {tile.value}
                    </div>
                    <div className="font-mono-meta text-[10.5px] text-[#4a5572]">
                      {tile.sub}
                    </div>
                  </div>
                ))}
              </div>

              {/* Audit Reliability & Failure Categorization Analytics */}
              {(() => {
                const totalReq = requests.length;
                const completedReq = requests.filter((r) => r.status === "Completed").length;
                const failedReq = requests.filter((r) => r.status === "Failed");
                const cancelledReq = requests.filter((r) => r.status === "Declined").length;
                const finishedCount = completedReq + failedReq.length;
                const successRate =
                  finishedCount > 0 ? Math.round((completedReq / finishedCount) * 100) : 100;

                const durationsSec = requests
                  .filter((r) => r.status === "Completed" && r.createdAt && r.updatedAt)
                  .map((r) =>
                    Math.max(
                      1,
                      Math.round(
                        (new Date(r.updatedAt).getTime() - new Date(r.createdAt).getTime()) /
                          1000
                      )
                    )
                  )
                  .filter((s) => Number.isFinite(s) && s < 1800);
                const avgLatencySec =
                  durationsSec.length > 0
                    ? Math.round(durationsSec.reduce((a, b) => a + b, 0) / durationsSec.length)
                    : 0;

                const reasonMap = new Map<string, number>();
                const hostMap = new Map<string, number>();
                for (const fr of failedReq) {
                  const info = explainAuditFailure(fr.errorMessage, fr.url);
                  reasonMap.set(info.headline, (reasonMap.get(info.headline) ?? 0) + 1);
                  try {
                    const host = new URL(fr.url).host;
                    hostMap.set(host, (hostMap.get(host) ?? 0) + 1);
                  } catch {
                    // ignore invalid url
                  }
                }
                const reasonBuckets = [...reasonMap.entries()].sort((a, b) => b[1] - a[1]);
                const failingHosts = [...hostMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

                return (
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-eyebrow text-[#394982]">
                          AUDIT RELIABILITY &amp; FAILURE ANALYTICS
                        </div>
                        <div className="text-[14px] text-[#4a5572]">
                          Completion health, duration, and root-cause breakdown across {totalReq} recent audits
                        </div>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 font-mono-meta text-[11px] font-semibold ${
                          successRate >= 85
                            ? "bg-[#e3f2ec] text-[#245c4b]"
                            : successRate >= 65
                              ? "bg-[#fef4d6] text-[#8a5612]"
                              : "bg-[#fce8e6] text-[#963c29]"
                        }`}
                      >
                        {successRate}% Completion Rate · Avg {avgLatencySec}s
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
                      <div className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-2.5">
                        <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">Completed</div>
                        <div className="font-editorial text-[22px] text-[#245c4b]">{completedReq}</div>
                      </div>
                      <div className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-2.5">
                        <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">Failed</div>
                        <div className="font-editorial text-[22px] text-[#963c29]">{failedReq.length}</div>
                      </div>
                      <div className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-2.5">
                        <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">Cancelled</div>
                        <div className="font-editorial text-[22px] text-[#4a5572]">{cancelledReq}</div>
                      </div>
                      <div className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-2.5">
                        <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">Avg Duration</div>
                        <div className="font-editorial text-[22px] text-[#141b33]">{avgLatencySec}s</div>
                      </div>
                    </div>

                    {reasonBuckets.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                        <div className="space-y-2">
                          <div className="font-mono-meta text-[10.5px] uppercase text-[#394982]">
                            Failure Categories ({failedReq.length})
                          </div>
                          {reasonBuckets.map(([label, cnt]) => {
                            const pct = Math.max(8, Math.round((cnt / failedReq.length) * 100));
                            return (
                              <div key={label} className="space-y-1">
                                <div className="flex justify-between font-mono-meta text-[11px] text-[#141b33]">
                                  <span className="truncate">{label}</span>
                                  <span>{cnt}</span>
                                </div>
                                <div className="h-1.5 rounded-full bg-[#e5e8f1] overflow-hidden">
                                  <div className="h-full bg-[#963c29] rounded-full" style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {failingHosts.length > 0 && (
                          <div className="space-y-2">
                            <div className="font-mono-meta text-[10.5px] uppercase text-[#394982]">
                              Top Failing Domains
                            </div>
                            <div className="space-y-1.5">
                              {failingHosts.map(([host, cnt]) => (
                                <div
                                  key={host}
                                  className="rounded-[8px] border border-[#e5e8f1] bg-[#faf9f4] px-3 py-1.5 flex items-center justify-between font-mono-meta text-[11px]"
                                >
                                  <span className="truncate text-[#141b33]">{host}</span>
                                  <span className="text-[#963c29] font-semibold">{cnt} failure(s)</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Pending Outbox Recovery List */}
              {pendingOutbox.length > 0 && (
                <div className="rounded-[14px] border border-[#ebd28a] bg-[#fdf9ea] p-4 space-y-2">
                  <div className="font-mono-meta text-[11px] uppercase text-[#78530b] font-semibold">
                    Pending MongoDB Outbox Records ({pendingOutbox.length})
                  </div>
                  <div className="space-y-1.5 text-[12.5px]">
                    {pendingOutbox.map((p) => (
                      <div key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-meta text-[#141b33]">
                          {p.id} · {p.url} ({p.ownerEmail})
                        </span>
                        <span className="text-[#78530b]">Awaiting BullMQ dispatch</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Live Jobs Table */}
              <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#e5e8f1] bg-[#faf9f4] flex items-center justify-between">
                  <span className="font-eyebrow text-[#394982]">
                    ACTIVE, WAITING, DELAYED &amp; FAILED BULLMQ JOBS ({queueCenter?.jobs.length ?? 0})
                  </span>
                </div>
                {!queueCenter || queueCenter.jobs.length === 0 ? (
                  <div className="p-6 text-[13.5px] text-[#4a5572]">
                    Queue is currently clean — no waiting, active, delayed, or failed jobs in Redis.
                  </div>
                ) : (
                  <div className="divide-y divide-[#e5e8f1]">
                    {queueCenter.jobs.map((job) => (
                      <div
                        key={`${job.queueName}-${job.id}-${job.state}`}
                        className="p-4 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[10px] uppercase font-semibold ${
                                job.state === "active"
                                  ? "bg-[#fef4d6] text-[#8a5612] border-[#f0d890]"
                                  : job.state === "failed"
                                    ? "bg-[#fce8e6] text-[#963c29] border-[#e6beb7]"
                                    : "bg-[#e8ecf5] text-[#394982] border-[#cbd0de]"
                              }`}
                            >
                              {job.state}
                            </span>
                            <span className="rounded bg-[#eef1f8] px-1.5 py-0.5 font-mono-meta text-[10px] uppercase text-[#394982]">
                              {job.lane}
                            </span>
                            <span className="font-mono-meta text-[12px] font-semibold text-[#141b33]">
                              #{job.id}
                            </span>
                            <span className="text-[13.5px] text-[#141b33] truncate">
                              {job.url}
                            </span>
                          </div>
                          <div className="font-mono-meta text-[11px] text-[#4a5572]">
                            Attempts: {job.attemptsMade}/{job.maxAttempts} · Age: {job.ageSec}s · Queue: {job.queueName}
                          </div>
                          {job.failedReason && (
                            <div className="rounded-[8px] border border-[#e6beb7] bg-[#fce8e6]/60 px-3 py-1.5 font-mono-meta text-[11px] text-[#963c29]">
                              Error: {job.failedReason}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {job.state === "failed" && job.retryable !== false && (
                            <button
                              type="button"
                              disabled={queueCenterBusy}
                              onClick={() =>
                                void runQueueControlAction({
                                  action: "retry_job",
                                  requestId: job.id,
                                })
                              }
                              className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1.5 text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
                            >
                              Retry ↻
                            </button>
                          )}
                          {(job.state === "waiting" ||
                            job.state === "delayed" ||
                            job.state === "active") && (
                            <button
                              type="button"
                              disabled={queueCenterBusy}
                              onClick={() =>
                                void runQueueControlAction({
                                  action: "cancel_job",
                                  requestId: job.id,
                                })
                              }
                              className="rounded-full border border-[#e6beb7] bg-[#fffefa] text-[#963c29] px-3 py-1.5 text-[11.5px] font-medium hover:bg-[#fce8e6] cursor-pointer disabled:opacity-50"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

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
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusPill status={req.status} />
                            <span className="font-medium text-[15px] text-[#141b33] truncate">
                              {req.url}
                            </span>
                            {req.auditDepth === "full" && (
                              <span className="rounded-full bg-[#e8ecf5] px-2 py-0.5 font-mono-meta text-[10px] text-[#394982]">
                                A–Z
                              </span>
                            )}
                            {req.reviewLevel && (
                              <span className="rounded-full border border-[#cbd0de] px-2 py-0.5 font-mono-meta text-[10px] text-[#4a5572]">
                                {req.reviewLevel}
                              </span>
                            )}
                            {req.authenticatedVisit && (
                              <span className="rounded-full bg-[#e3f2ec] px-2 py-0.5 font-mono-meta text-[10px] text-[#245c4b]">
                                Post-login
                              </span>
                            )}
                          </div>
                          <div className="font-mono-meta text-[12px] text-[#4a5572] flex flex-wrap items-center gap-x-2">
                            <span>Owner:</span>
                            <button
                              type="button"
                              onClick={() => openUserDossier(req.ownerEmail)}
                              className="text-[#394982] underline underline-offset-2 hover:text-[#141b33] cursor-pointer"
                            >
                              {req.ownerEmail}
                            </button>
                            <span>· {req.siteCategory.toUpperCase()}</span>
                            <span>· v{req.version}</span>
                            <span>· {formatDateShort(req.createdAt)}</span>
                            <span>· {req.progressStage}</span>
                          </div>
                          {req.errorMessage && (() => {
                            const info = explainAuditFailure(req.errorMessage, req.url);
                            return (
                              <div className="rounded-[8px] border border-[#e6beb7] bg-[#fce8e6]/70 px-3 py-2 text-[12px] text-[#7a2b1c] space-y-0.5">
                                <div className="font-semibold">{info.headline}</div>
                                <div className="text-[#141b33]">
                                  {req.errorEasySummary || info.easyReason}
                                </div>
                                <div className="font-mono-meta text-[10px] text-[#6d7894] truncate">
                                  Technical: {req.errorMessage}
                                </div>
                              </div>
                            );
                          })()}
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
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {(["All", "A", "B", "C", "D"] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGradeFilter(g)}
                      className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border cursor-pointer ${
                        gradeFilter === g
                          ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                          : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                      }`}
                    >
                      {g === "All" ? "All grades" : `Grade ${g}`}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(["All", "private", "authenticated", "public"] as const).map((vis) => (
                    <button
                      key={vis}
                      type="button"
                      onClick={() => setVisibilityFilter(vis)}
                      className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border cursor-pointer ${
                        visibilityFilter === vis
                          ? "bg-[#394982] text-[#faf9f4] border-[#394982]"
                          : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                      }`}
                    >
                      {vis === "All" ? "All visibility" : vis}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {filteredReports.length === 0 ? (
                  <p className="text-[14px] text-[#4a5572] py-6">
                    No matching reports found.
                  </p>
                ) : (
                  filteredReports.map((rep) => {
                    const commentCount = comments.filter(
                      (c) => c.reportSlug === rep.slug
                    ).length;
                    return (
                      <div
                        key={rep.slug}
                        className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-editorial text-[20px] text-[#141b33]">
                              {rep.siteTitle}
                            </span>
                            {rep.diagnostics.scores && (
                              <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[11px] font-semibold">
                                Grade {rep.diagnostics.scores.grade} · D{" "}
                                {rep.diagnostics.scores.desktopScore}/10 · M{" "}
                                {rep.diagnostics.scores.mobileScore}/10 · AI{" "}
                                {rep.diagnostics.scores.aiScore}/9
                              </span>
                            )}
                            <span className="rounded-full bg-[#e8ecf5] px-2.5 py-0.5 font-mono-meta text-[11px] uppercase text-[#394982]">
                              {rep.visibility ?? "private"}
                            </span>
                            {rep.diagnostics.aToZAudit && (
                              <span className="rounded-full border border-[#cbd0de] px-2 py-0.5 font-mono-meta text-[10px] text-[#4a5572]">
                                A–Z {rep.diagnostics.aToZAudit.testedCount}/
                                {rep.diagnostics.aToZAudit.discoveredCount}
                              </span>
                            )}
                            {rep.diagnostics.resumeReview?.found && (
                              <span className="rounded-full bg-[#e3f2ec] px-2 py-0.5 font-mono-meta text-[10px] text-[#245c4b]">
                                Résumé {rep.diagnostics.resumeReview.resumeScore}%
                              </span>
                            )}
                            {(rep.sharedWith?.length ?? 0) > 0 && (
                              <span className="font-mono-meta text-[11px] text-[#245c4b]">
                                +{rep.sharedWith?.length} invited
                              </span>
                            )}
                            {commentCount > 0 && (
                              <span className="font-mono-meta text-[11px] text-[#394982]">
                                {commentCount} comment{commentCount === 1 ? "" : "s"}
                              </span>
                            )}
                          </div>
                          <div className="font-mono-meta text-[12px] text-[#4a5572] flex flex-wrap items-center gap-x-2">
                            <span>{rep.targetUrl}</span>
                            <span>· Owner:</span>
                            <button
                              type="button"
                              onClick={() => openUserDossier(rep.ownerEmail)}
                              className="text-[#394982] underline underline-offset-2 hover:text-[#141b33] cursor-pointer"
                            >
                              {rep.ownerEmail}
                            </button>
                            <span>
                              · {rep.diagnostics.axeDesktopViolations}D /{" "}
                              {rep.diagnostics.axeMobileViolations}M axe ·{" "}
                              {rep.diagnostics.analysisEngine} ·{" "}
                              {formatDateShort(rep.createdAt)}
                            </span>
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
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 3: USERS & WHAT THEY REVIEWED */}
          {tab === "users" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[13px] text-[#4a5572]">
                  Every registered user and reviewer, all websites they audited, scores, and feedback.
                </p>
                <div className="flex items-center gap-2 font-mono-meta text-[11px]">
                  <span className="text-[#4a5572]">Sort:</span>
                  {(
                    [
                      { key: "active", label: "Last active" },
                      { key: "reviews", label: "Most reviews" },
                      { key: "joined", label: "Newest" },
                      { key: "email", label: "Email A–Z" },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setUserSort(s.key)}
                      className={`rounded-full px-3 py-1 border cursor-pointer ${
                        userSort === s.key
                          ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                          : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              {banNotice && (
                <div className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8] px-4 py-2.5 text-[13px] text-[#141b33]">
                  {banNotice}
                </div>
              )}

              <div className="space-y-3">
                {filteredUsers.map((u) => {
                  const tele = telemetryList.find(
                    (t) => t.email.toLowerCase() === u.email.toLowerCase()
                  );
                  const activeUserBan = bans.find(
                    (b) => b.active && b.targetEmail?.toLowerCase() === u.email.toLowerCase()
                  );
                  const isTargetAdmin = u.email.toLowerCase() === adminEmail.toLowerCase();
                  return (
                  <div
                    key={u.email}
                    className={`rounded-[14px] border p-4 sm:p-5 space-y-3 ${
                      activeUserBan
                        ? "border-[#e6beb7] bg-[#fff8f7]"
                        : "border-[#d4d8e4] bg-[#fffefa]"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-editorial text-[22px] text-[#141b33]">
                            {u.name}
                          </span>
                          <span className="font-mono-meta text-[12px] text-[#4a5572]">
                            {u.email}
                          </span>
                          <span className="rounded-full bg-[#e8ecf5] text-[#394982] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase">
                            {u.provider}
                          </span>
                          {isTargetAdmin && (
                            <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase">
                              ADMIN
                            </span>
                          )}
                          {activeUserBan && (
                            <span className="rounded-full bg-[#963c29] text-[#faf9f4] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase font-semibold">
                              {activeUserBan.scopes.includes("full")
                                ? "FULL SYSTEM + WIFI + IP BANNED"
                                : "LEADERBOARD BANNED"}
                            </span>
                          )}
                        </div>
                        <div className="font-mono-meta text-[11px] text-[#4a5572] flex flex-wrap gap-x-3 gap-y-1">
                          <span>Joined: {formatDateShort(u.createdAt)}</span>
                          <span>Last active: {formatDateShort(u.lastActiveAt)}</span>
                          <span>{u.reviewedSites.length} review(s)</span>
                          {u.avgDesktopScore !== null && (
                            <span className="text-[#245c4b]">
                              Avg D {u.avgDesktopScore}/10 · M {u.avgMobileScore}/10
                            </span>
                          )}
                          <span>{u.monitors.length} monitor(s)</span>
                          <span>{u.feedback.length} feedback</span>
                          <span>{u.comments.length} comment(s)</span>
                        </div>
                        {tele && (
                          <div className="pt-1 font-mono-meta text-[11px] text-[#394982] flex flex-wrap gap-x-3 gap-y-1">
                            {tele.lastIp && <span>IP: {tele.lastIp}</span>}
                            {tele.lastWifiSubnet && <span>WiFi Subnet: {tele.lastWifiSubnet}</span>}
                            {tele.lastSystemFingerprint && (
                              <span>System ID: {tele.lastSystemFingerprint.slice(0, 12)}…</span>
                            )}
                            {tele.lastDeviceLabel && <span>Device: {tele.lastDeviceLabel}</span>}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openUserDossier(u.email)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d] cursor-pointer"
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span>Inspect activity</span>
                        </button>
                        {!isTargetAdmin && (
                          activeUserBan ? (
                            <button
                              type="button"
                              disabled={banBusy}
                              onClick={() => void toggleBanActive(activeUserBan.id, false)}
                              className="inline-flex items-center gap-1 rounded-full bg-[#245c4b] text-[#faf9f4] px-3.5 py-1.5 text-[12px] font-medium hover:opacity-90 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Unban User</span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={banBusy}
                                onClick={() =>
                                  void issueUserBan({
                                    targetEmail: u.email,
                                    scopes: ["full", "account", "ip", "wifi", "system", "leaderboard"],
                                    reason: `Full System, WiFi, IP, Account & Leaderboard Ban issued by Admin for ${u.email}`,
                                  })
                                }
                                title="One-click ban across Account, all recorded IPs, WiFi subnets, System Fingerprint, Cookies & Leaderboard"
                                className="inline-flex items-center gap-1 rounded-full bg-[#963c29] text-[#faf9f4] px-3.5 py-1.5 text-[12px] font-semibold hover:opacity-90 cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Ban All (IP+WiFi+System)</span>
                              </button>
                              <button
                                type="button"
                                disabled={banBusy}
                                onClick={() =>
                                  void issueUserBan({
                                    targetEmail: u.email,
                                    scopes: ["leaderboard"],
                                    reason: `Restricted from SiteScope Domain Leaderboard by Admin`,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-full border border-[#e6beb7] bg-[#fce8e6] text-[#963c29] px-3 py-1.5 text-[12px] font-medium hover:bg-[#fad8d4] cursor-pointer"
                              >
                                <ShieldAlert className="w-3.5 h-3.5" />
                                <span>Ban Leaderboard</span>
                              </button>
                            </>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setUserEmailFilter(u.email);
                            setTab("queue");
                          }}
                          className="rounded-full border border-[#394982] px-3 py-1.5 text-[12px] text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                        >
                          Filter queue
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLaunchOwner(u.email);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          className="rounded-full border border-[#cbd0de] px-3 py-1.5 text-[12px] hover:bg-[#eef1f8] cursor-pointer"
                        >
                          Assign review ↑
                        </button>
                      </div>
                    </div>

                    {/* Websites reviewed chips */}
                    {u.reviewedSites.length > 0 ? (
                      <div className="pt-2 border-t border-[#eef1f8] space-y-1.5">
                        <div className="font-mono-meta text-[10px] uppercase tracking-wider text-[#394982]">
                          Sites reviewed by {u.name}:
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {u.reviewedSites.slice(0, 6).map((site, idx) =>
                            site.reportSlug ? (
                              <Link
                                key={`${site.url}-${idx}`}
                                href={`/r/${site.reportSlug}`}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3 py-1 font-mono-meta text-[11px] text-[#141b33] hover:bg-[#eef1f8]"
                              >
                                <span className="truncate max-w-[200px]">{site.host}</span>
                                <span className="text-[#4a5572]">({site.category})</span>
                                {site.grade && (
                                  <span className="rounded-full bg-[#141b33] text-[#f5d565] px-1.5 text-[10px]">
                                    {site.grade}
                                  </span>
                                )}
                                <ExternalLink className="w-3 h-3 text-[#394982]" />
                              </Link>
                            ) : (
                              <span
                                key={`${site.url}-${idx}`}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[#e5e8f1] bg-[#f8f9fc] px-3 py-1 font-mono-meta text-[11px] text-[#4a5572]"
                              >
                                <span className="truncate max-w-[200px]">{site.host}</span>
                                <span>· {site.status}</span>
                              </span>
                            )
                          )}
                          {u.reviewedSites.length > 6 && (
                            <button
                              type="button"
                              onClick={() => openUserDossier(u.email)}
                              className="rounded-full px-3 py-1 font-mono-meta text-[11px] text-[#394982] underline cursor-pointer"
                            >
                              +{u.reviewedSites.length - 6} more…
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-[#eef1f8] font-mono-meta text-[11px] text-[#8690a9]">
                        No sites submitted yet
                        {u.sharedReports.length > 0
                          ? ` · Has access to ${u.sharedReports.length} shared report(s)`
                          : ""}
                      </div>
                    )}
                  </div>
                );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: USER FEEDBACK INBOX */}
          {tab === "feedback" && (
            <div className="space-y-4">
              <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-eyebrow text-[#394982]">
                    DETECTION ACCURACY &amp; FALSE-POSITIVE LEARNING
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-meta text-[11px] text-[#4a5572]">
                      Aggregated from user finding ratings ({findingRules.length} rules)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        fetch("/api/findings-feedback")
                          .then((r) => (r.ok ? r.json() : null))
                          .then((d: { ruleSummary?: typeof findingRules } | null) => {
                            if (d?.ruleSummary) setFindingRules(d.ruleSummary);
                          })
                          .catch(() => {});
                      }}
                      className="rounded-full border border-[#cbd0de] bg-[#faf9f4] px-2.5 py-0.5 font-mono-meta text-[10px] text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                    >
                      Refresh ↻
                    </button>
                  </div>
                </div>
                {findingRules.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
                    {findingRules.slice(0, 8).map((fr) => (
                      <div
                        key={fr.ruleId}
                        className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-meta font-semibold text-[#141b33] truncate">
                            {fr.ruleId}
                          </span>
                          <span className="font-mono-meta text-[11px]">
                            <span className="text-[#245c4b]">{fr.accurateCount} accurate</span> ·{" "}
                            <span className="text-[#963c29]">{fr.falsePositiveCount} FP</span>
                          </span>
                        </div>
                        {fr.reasons.length > 0 && (
                          <p className="text-[#4a5572] text-[11.5px]">
                            Notes: {fr.reasons.join(" · ")}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[12.5px] text-[#4a5572]">
                    No finding-accuracy votes recorded yet — click <strong>✓ Accurate</strong> or{" "}
                    <strong>Flag false positive</strong> inside any report note&apos;s Discussion panel to tune rule precision.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {(["all", "new", "reviewed", "resolved"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setFeedbackStatusFilter(st)}
                      className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border capitalize cursor-pointer ${
                        feedbackStatusFilter === st
                          ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                          : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                      }`}
                    >
                      {st === "all" ? "All status" : st}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    ["all", "general", "review_quality", "ux", "feature", "bug"] as const
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFeedbackCategoryFilter(cat)}
                      className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border cursor-pointer ${
                        feedbackCategoryFilter === cat
                          ? "bg-[#394982] text-[#faf9f4] border-[#394982]"
                          : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                      }`}
                    >
                      {cat === "all" ? "All topics" : FEEDBACK_CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
              </div>

              {filteredFeedback.length === 0 ? (
                <div className="rounded-[14px] border border-[#d4d8e4] bg-[#fffefa] p-8 text-center space-y-2">
                  <MessageSquare className="w-7 h-7 text-[#394982] mx-auto" />
                  <p className="font-editorial text-[22px] text-[#141b33]">
                    No feedback messages match this filter yet.
                  </p>
                  <p className="text-[13px] text-[#4a5572]">
                    Submissions from the floating Feedback widget across the site appear here immediately.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredFeedback.map((fb) => {
                    const isBusy = busyId === `fb-${fb.id}`;
                    const noteValue =
                      adminNoteDrafts[fb.id] !== undefined
                        ? adminNoteDrafts[fb.id]
                        : fb.adminNote || "";

                    return (
                      <div
                        key={fb.id}
                        className={`rounded-[14px] border p-5 space-y-3 ${
                          fb.status === "new"
                            ? "border-[#e36d43] bg-[#fffefa]"
                            : "border-[#d4d8e4] bg-[#fffefa]"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <FeedbackStatusBadge status={fb.status} />
                              <span className="rounded-full bg-[#eef1f8] text-[#394982] px-2.5 py-0.5 font-mono-meta text-[10px] uppercase">
                                {FEEDBACK_CATEGORY_LABELS[fb.category]}
                              </span>
                              <span className="inline-flex items-center gap-0.5">
                                {[1, 2, 3, 4, 5].map((s) => (
                                  <Star
                                    key={s}
                                    className={`w-3.5 h-3.5 ${
                                      s <= fb.rating
                                        ? "fill-[#f5d565] text-[#d68910]"
                                        : "text-[#d4d8e4]"
                                    }`}
                                  />
                                ))}
                              </span>
                              <span className="font-medium text-[14px] text-[#141b33]">
                                {fb.userName}
                              </span>
                              {fb.userEmail ? (
                                <button
                                  type="button"
                                  onClick={() => openUserDossier(fb.userEmail!)}
                                  className="font-mono-meta text-[12px] text-[#394982] underline underline-offset-2 cursor-pointer"
                                >
                                  {fb.userEmail}
                                </button>
                              ) : (
                                <span className="font-mono-meta text-[11px] text-[#8690a9]">
                                  Guest
                                </span>
                              )}
                            </div>
                            <div className="font-mono-meta text-[11px] text-[#4a5572] flex flex-wrap gap-3">
                              <span>{formatDateTimeUtc(fb.createdAt)}</span>
                              {fb.pageUrl && <span>Page: {fb.pageUrl}</span>}
                              {fb.reportSlug && (
                                <Link
                                  href={`/r/${fb.reportSlug}`}
                                  className="text-[#394982] underline underline-offset-2"
                                >
                                  Report /r/{fb.reportSlug} ↗
                                </Link>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {fb.status !== "reviewed" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void updateFeedback(fb.id, { status: "reviewed" })
                                }
                                className="rounded-full border border-[#394982] px-3 py-1 text-[11px] font-medium text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                              >
                                Mark reviewed
                              </button>
                            )}
                            {fb.status !== "resolved" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void updateFeedback(fb.id, { status: "resolved" })
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-[#245c4b] text-[#faf9f4] px-3 py-1 text-[11px] font-medium hover:opacity-90 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Resolve</span>
                              </button>
                            )}
                            {fb.status === "resolved" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void updateFeedback(fb.id, { status: "new" })
                                }
                                className="rounded-full border border-[#cbd0de] px-3 py-1 text-[11px] text-[#4a5572] hover:bg-[#eef1f8] cursor-pointer"
                              >
                                Re-open
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void deleteFeedback(fb.id)}
                              aria-label="Delete feedback"
                              className="rounded-full border border-[#e6beb7] p-1.5 text-[#963c29] hover:bg-[#fbe9e6] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <p className="text-[14px] leading-[1.6] text-[#141b33] bg-[#faf9f4] rounded-[10px] border border-[#e5e8f1] p-3.5 whitespace-pre-wrap">
                          {fb.message}
                        </p>

                        {fb.imageUrl && (
                          <div>
                            <button
                              type="button"
                              onClick={() => {
                                setLightboxImageUrl(fb.imageUrl || null);
                                fbLightboxRef.current?.showModal();
                              }}
                              className="group relative inline-flex items-center gap-3 rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] p-2 hover:border-[#394982] cursor-pointer"
                            >
                              <img
                                src={fb.imageUrl}
                                alt="User feedback screenshot"
                                className="h-20 w-32 object-cover rounded-[6px] border border-[#e5e8f1]"
                              />
                              <span className="font-mono-meta text-[11px] text-[#394982] pr-2 group-hover:underline">
                                View full screenshot ↗
                              </span>
                            </button>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={noteValue}
                            onChange={(e) =>
                              setAdminNoteDrafts((prev) => ({
                                ...prev,
                                [fb.id]: e.target.value,
                              }))
                            }
                            placeholder="Internal admin note / triage decision..."
                            className="flex-1 min-w-[220px] rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-1.5 text-[12px]"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void updateFeedback(fb.id, {
                                adminNote: noteValue,
                                status: fb.status === "new" ? "reviewed" : fb.status,
                              })
                            }
                            className="rounded-full border border-[#141b33] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#eef1f8] cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? "Saving…" : "Save note"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: MONITORS & REPORT COMMENTS */}
          {tab === "monitors" && (
            <div className="space-y-8">
              <div className="space-y-3">
                <h2 className="font-eyebrow text-[#394982]">
                  SCHEDULED MONITORS ({monitors.length})
                </h2>
                {monitors.length === 0 ? (
                  <p className="text-[14px] text-[#4a5572] py-4">
                    No scheduled monitors created yet.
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
                          Owner:{" "}
                          <button
                            type="button"
                            onClick={() => openUserDossier(m.ownerEmail)}
                            className="text-[#394982] underline cursor-pointer"
                          >
                            {m.ownerEmail}
                          </button>{" "}
                          ·{" "}
                          {m.lastRunAt
                            ? `Last run: ${formatDateShort(m.lastRunAt)}`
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

              <div className="space-y-3 pt-4 border-t border-[#d4d8e4]">
                <h2 className="font-eyebrow text-[#394982]">
                  REPORT DISCUSSION COMMENTS ({comments.length})
                </h2>
                {comments.length === 0 ? (
                  <p className="text-[14px] text-[#4a5572] py-4">
                    No design note comments posted yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {comments.slice(0, 40).map((c) => (
                      <div
                        key={c.id}
                        className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 flex flex-wrap items-start justify-between gap-3"
                      >
                        <div className="space-y-1 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-mono-meta text-[12px]">
                            <span className="font-semibold text-[#141b33]">
                              {c.authorName}
                            </span>
                            <button
                              type="button"
                              onClick={() => openUserDossier(c.authorEmail)}
                              className="text-[#394982] underline cursor-pointer"
                            >
                              {c.authorEmail}
                            </button>
                            <span className="text-[#4a5572]">
                              · Note {c.noteIndex} · {formatDateShort(c.createdAt)}
                            </span>
                          </div>
                          <p className="text-[14px] text-[#141b33]">{c.body}</p>
                        </div>
                        <Link
                          href={`/r/${c.reportSlug}#review`}
                          className="rounded-full border border-[#cbd0de] px-3 py-1 font-mono-meta text-[11px] text-[#394982] hover:bg-[#eef1f8]"
                        >
                          View report ↗
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 6: SECURITY & MULTI-LAYER BANS */}
          {tab === "bans" && (
            <div className="space-y-6">
              {banNotice && (
                <div className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8] px-4 py-2.5 text-[13px] text-[#141b33]">
                  {banNotice}
                </div>
              )}

              <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 sm:p-6 space-y-4">
                <div className="space-y-1">
                  <div className="font-eyebrow text-[#963c29]">
                    MULTI-LAYER BAN ENFORCEMENT (ACCOUNT · IP · WIFI SUBNET · SYSTEM HARDWARE · LEADERBOARD)
                  </div>
                  <p className="text-[13px] text-[#4a5572]">
                    Full bans automatically lock the user&apos;s email, every recorded IP address, WiFi <code>/24</code> network subnet, WebGL/canvas hardware System ID, <code>HttpOnly</code> device token, and remove them from the Leaderboard — persisting across cleared cache and browser switches.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="email"
                    value={banManualEmail}
                    onChange={(e) => setBanManualEmail(e.target.value)}
                    placeholder="User Email (optional)"
                    className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[13px]"
                  />
                  <input
                    type="text"
                    value={banManualIp}
                    onChange={(e) => setBanManualIp(e.target.value)}
                    placeholder="Exact IP (e.g. 203.0.113.45)"
                    className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[13px]"
                  />
                  <input
                    type="text"
                    value={banManualWifi}
                    onChange={(e) => setBanManualWifi(e.target.value)}
                    placeholder="WiFi Subnet (e.g. 203.0.113.0/24)"
                    className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[13px]"
                  />
                  <input
                    type="text"
                    value={banManualSystem}
                    onChange={(e) => setBanManualSystem(e.target.value)}
                    placeholder="System Fingerprint Hash"
                    className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[13px]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={banScopeMode}
                    onChange={(e) => setBanScopeMode(e.target.value as "full" | "leaderboard")}
                    className="rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2 text-[13px]"
                  >
                    <option value="full">All-in-One Full Ban (Account + IP + WiFi + System + Leaderboard)</option>
                    <option value="leaderboard">Leaderboard Only Ban</option>
                  </select>
                  <select
                    value={banDurationHours}
                    onChange={(e) => setBanDurationHours(e.target.value)}
                    className="rounded-[10px] border border-[#cbd0de] bg-white px-3.5 py-2 text-[13px]"
                  >
                    <option value="0">Permanent Ban</option>
                    <option value="24">24 Hours</option>
                    <option value="168">7 Days</option>
                    <option value="720">30 Days</option>
                  </select>
                  <input
                    type="text"
                    value={banReasonDraft}
                    onChange={(e) => setBanReasonDraft(e.target.value)}
                    placeholder="Reason shown to banned user"
                    className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[13px]"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={banBusy}
                    onClick={() =>
                      void issueUserBan({
                        targetEmail: banManualEmail.trim() || undefined,
                        ip: banManualIp.trim() || undefined,
                        wifiSubnet: banManualWifi.trim() || undefined,
                        systemFingerprint: banManualSystem.trim() || undefined,
                        scopes:
                          banScopeMode === "full"
                            ? ["full", "account", "ip", "wifi", "system", "leaderboard"]
                            : ["leaderboard"],
                        reason: banReasonDraft.trim() || "Violated SiteScope platform & community rules.",
                        durationHours: Number(banDurationHours) > 0 ? Number(banDurationHours) : null,
                      })
                    }
                    className="inline-flex items-center gap-2 rounded-full bg-[#963c29] text-[#faf9f4] px-5 py-2 text-[13px] font-semibold hover:opacity-90 cursor-pointer disabled:opacity-60"
                  >
                    <Ban className="w-4 h-4" />
                    <span>{banBusy ? "Applying…" : "Issue Ban Now"}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <h2 className="font-eyebrow text-[#394982]">
                  ACTIVE &amp; HISTORICAL BANS ({bans.length})
                </h2>
                {bans.length === 0 ? (
                  <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 text-center text-[14px] text-[#4a5572]">
                    No users or networks are banned yet.
                  </div>
                ) : (
                  bans.map((b) => (
                    <div
                      key={b.id}
                      className={`rounded-[14px] border p-4 space-y-2 ${
                        b.active
                          ? "border-[#e6beb7] bg-[#fffefa]"
                          : "border-[#e5e8f1] bg-[#f7f8fb] opacity-75"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[10px] uppercase font-semibold ${
                                b.active
                                  ? "bg-[#963c29] text-white"
                                  : "bg-[#e3f2ec] text-[#245c4b]"
                              }`}
                            >
                              {b.active ? "ACTIVE" : "LIFTED"}
                            </span>
                            <span className="font-semibold text-[15px] text-[#141b33]">
                              {b.targetEmail || b.ips[0] || b.wifiSubnets[0] || `Ban #${b.id}`}
                            </span>
                            <span className="font-mono-meta text-[11px] text-[#394982]">
                              Scopes: {b.scopes.join(", ").toUpperCase()}
                            </span>
                            {b.banLeaderboard && (
                              <span className="rounded-full bg-[#fce8e6] text-[#963c29] px-2 py-0.5 font-mono-meta text-[10px]">
                                LEADERBOARD BLOCKED
                              </span>
                            )}
                          </div>
                          <p className="text-[13px] text-[#4a5572]">{b.reason}</p>
                          <div className="font-mono-meta text-[11px] text-[#4a5572] flex flex-wrap gap-x-4 gap-y-1">
                            <span>IPs ({b.ips.length}): {b.ips.join(", ") || "none"}</span>
                            <span>WiFi ({b.wifiSubnets.length}): {b.wifiSubnets.join(", ") || "none"}</span>
                            <span>Systems ({b.systemFingerprints.length}): {b.systemFingerprints.map((f) => f.slice(0, 10)).join(", ") || "none"}</span>
                            <span>Cookies ({b.deviceTokenIds.length})</span>
                            <span>{b.expiresAt ? `Expires ${formatDateShort(b.expiresAt)}` : "Permanent"}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={banBusy}
                            onClick={() => void toggleBanActive(b.id, !b.active)}
                            className="rounded-full border border-[#394982] px-3.5 py-1 text-[12px] font-medium text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
                          >
                            {b.active ? "Unban" : "Re-ban"}
                          </button>
                          <button
                            type="button"
                            disabled={banBusy}
                            onClick={() => void removeBanRecord(b.id)}
                            className="rounded-full border border-[#e6beb7] p-1.5 text-[#963c29] hover:bg-[#fbe9e6] cursor-pointer"
                            title="Delete ban record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 8: PRODUCT ANALYTICS & RETENTION */}
          {tab === "analytics" && productAnalytics && (
            <div className="space-y-5">
              <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-eyebrow text-[#394982]">
                      SITESCOPE PRODUCT ANALYTICS &amp; RETENTION COHORTS
                    </div>
                    <p className="text-[13px] text-[#4a5572]">
                      Measures first-value completion, repeat usage, recurring workflows, and sharing distribution.
                    </p>
                  </div>
                  <span className="font-mono-meta text-[11px] text-[#245c4b]">
                    Live DB Snapshot
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  {[
                    {
                      label: "First Audit Completion",
                      val: `${productAnalytics.firstAuditCompletionPct}%`,
                      sub: `${productAnalytics.usersWithOneAudit} / ${productAnalytics.totalUsers} users`,
                    },
                    {
                      label: "Median Time to Result",
                      val: `${productAnalytics.medianTimeToResultSec}s`,
                      sub: `${productAnalytics.totalCompletedAudits} completed audits`,
                    },
                    {
                      label: "Second Audit Rate",
                      val: `${productAnalytics.secondAuditRatePct}%`,
                      sub: `${productAnalytics.usersWithTwoPlusAudits} repeat users`,
                    },
                    {
                      label: "Weekly Active Users",
                      val: String(productAnalytics.weeklyActiveUsers),
                      sub: "Active in last 7 days",
                    },
                    {
                      label: "Scheduled Monitors + Journeys",
                      val: `${productAnalytics.activeMonitorsCount} + ${productAnalytics.journeyMonitorsCount}`,
                      sub: "Recurring workflow checks",
                    },
                    {
                      label: "Release Guardian Runs",
                      val: String(productAnalytics.guardianRunsCount),
                      sub: "PR / preview gate checks",
                    },
                    {
                      label: "Shared / Public Reports & Cards",
                      val: String(productAnalytics.sharedOrPublicReportsCount),
                      sub: "Organic distribution",
                    },
                    {
                      label: "Cohort Retention (7d / 30d)",
                      val: `${productAnalytics.retention7dPct}% / ${productAnalytics.retention30dPct}%`,
                      sub: "Returning active users",
                    },
                  ].map((m) => (
                    <div
                      key={m.label}
                      className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-4 space-y-1"
                    >
                      <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                        {m.label}
                      </div>
                      <div className="font-editorial text-[26px] text-[#141b33]">
                        {m.val}
                      </div>
                      <div className="font-mono-meta text-[10.5px] text-[#8690a9]">
                        {m.sub}
                      </div>
                    </div>
                  ))}
                </div>

                {productAnalytics.topCategories.length > 0 && (
                  <div className="pt-2 border-t border-[#e5e8f1]">
                    <div className="font-mono-meta text-[10.5px] uppercase text-[#394982] mb-2">
                      Audits by Site Category
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {productAnalytics.topCategories.map((c) => (
                        <span
                          key={c.category}
                          className="rounded-full border border-[#cbd0de] bg-[#faf9f4] px-3 py-1 font-mono-meta text-[11px]"
                        >
                          {c.category}: <strong>{c.count}</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </main>

      {/* User Activity Dossier Dialog */}
      <dialog
        ref={userDialogRef}
        onClick={(e) => {
          if (e.target === e.currentTarget) userDialogRef.current?.close();
        }}
        className="backdrop:bg-[#0c1021]/80 bg-transparent max-w-[820px] w-[94vw] max-h-[92vh] m-auto p-0 rounded-[16px]"
      >
        {inspectedUser && (
          <div className="bg-[#faf9f4] text-[#141b33] border border-[#cbd0de] rounded-[16px] p-6 sm:p-8 space-y-6 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#d4d8e4] pb-4">
              <div className="space-y-1">
                <p className="font-eyebrow text-[#394982] inline-flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5" /> USER ACTIVITY DOSSIER
                </p>
                <h2 className="font-editorial text-[30px] text-[#141b33]">
                  {inspectedUser.name}
                </h2>
                <div className="font-mono-meta text-[12px] text-[#4a5572]">
                  {inspectedUser.email} · Auth: {inspectedUser.provider} · Joined{" "}
                  {formatDateShort(inspectedUser.createdAt)} · Last active{" "}
                  {formatDateShort(inspectedUser.lastActiveAt)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => userDialogRef.current?.close()}
                className="rounded-full border border-[#cbd0de] px-3.5 py-1.5 font-mono-meta text-[12px] cursor-pointer"
              >
                Close ×
              </button>
            </div>

            {/* User KPI row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: "Reviews run", val: String(inspectedUser.reviewedSites.length) },
                {
                  label: "Avg UX (D/M)",
                  val:
                    inspectedUser.avgDesktopScore !== null
                      ? `${inspectedUser.avgDesktopScore} / ${inspectedUser.avgMobileScore}`
                      : "—",
                },
                { label: "Shared access", val: String(inspectedUser.sharedReports.length) },
                { label: "Feedback sent", val: String(inspectedUser.feedback.length) },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-3.5"
                >
                  <div className="font-eyebrow text-[#394982] text-[10px]">{stat.label}</div>
                  <div className="font-editorial text-[24px] text-[#141b33]">{stat.val}</div>
                </div>
              ))}
            </div>

            {/* All reviewed sites */}
            <div className="space-y-2.5">
              <h3 className="font-eyebrow text-[#394982]">
                WEBSITES REVIEWED ({inspectedUser.reviewedSites.length})
              </h3>
              {inspectedUser.reviewedSites.length === 0 ? (
                <p className="text-[13px] text-[#4a5572]">No website audits run yet.</p>
              ) : (
                <div className="space-y-2">
                  {inspectedUser.reviewedSites.map((s, idx) => (
                    <div
                      key={`${s.url}-${idx}`}
                      className="rounded-[10px] border border-[#d4d8e4] bg-[#fffefa] p-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill status={s.status} />
                          <span className="font-medium text-[14px] text-[#141b33] truncate">
                            {s.url}
                          </span>
                          {s.grade && (
                            <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2 py-0.5 font-mono-meta text-[10px]">
                              Grade {s.grade}
                            </span>
                          )}
                        </div>
                        <div className="font-mono-meta text-[11px] text-[#4a5572]">
                          {s.category.toUpperCase()} · {formatDateShort(s.createdAt)}
                          {typeof s.desktopScore === "number"
                            ? ` · D ${s.desktopScore}/10 · M ${s.mobileScore}/10 · AI ${s.aiScore}/9`
                            : ""}
                        </div>
                      </div>
                      {s.reportSlug && (
                        <Link
                          href={`/r/${s.reportSlug}`}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 text-[12px] font-medium"
                        >
                          Open report ↗
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Shared Reports */}
            {inspectedUser.sharedReports.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-eyebrow text-[#394982]">
                  SHARED WITH THIS USER ({inspectedUser.sharedReports.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {inspectedUser.sharedReports.map((rep) => (
                    <Link
                      key={rep.slug}
                      href={`/r/${rep.slug}`}
                      className="rounded-full border border-[#cbd0de] bg-[#fffefa] px-3 py-1.5 font-mono-meta text-[12px] hover:bg-[#eef1f8]"
                    >
                      {rep.siteTitle} (by {rep.ownerEmail}) ↗
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {/* User Feedback */}
            {inspectedUser.feedback.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-eyebrow text-[#394982]">
                  FEEDBACK SUBMITTED ({inspectedUser.feedback.length})
                </h3>
                <div className="space-y-2">
                  {inspectedUser.feedback.map((f) => (
                    <div
                      key={f.id}
                      className="rounded-[10px] border border-[#d4d8e4] bg-[#fffefa] p-3 text-[13px] space-y-1"
                    >
                      <div className="flex items-center gap-2 font-mono-meta text-[11px]">
                        <FeedbackStatusBadge status={f.status} />
                        <span>{f.rating}/5★</span>
                        <span>{FEEDBACK_CATEGORY_LABELS[f.category]}</span>
                        <span className="text-[#4a5572]">
                          {formatDateShort(f.createdAt)}
                        </span>
                      </div>
                      <p className="text-[#141b33]">{f.message}</p>
                      {f.imageUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setLightboxImageUrl(f.imageUrl || null);
                            fbLightboxRef.current?.showModal();
                          }}
                          className="mt-1 inline-flex items-center gap-2 rounded-[8px] border border-[#cbd0de] p-1.5 hover:border-[#394982] cursor-pointer"
                        >
                          <img
                            src={f.imageUrl}
                            alt="Feedback attachment"
                            className="h-12 w-20 object-cover rounded-[4px]"
                          />
                          <span className="font-mono-meta text-[11px] text-[#394982] pr-1">
                            View screenshot ↗
                          </span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#d4d8e4]">
              <button
                type="button"
                onClick={() => {
                  setUserEmailFilter(inspectedUser.email);
                  setTab("queue");
                  userDialogRef.current?.close();
                }}
                className="rounded-full border border-[#394982] px-4 py-2 text-[12px] font-medium text-[#394982] hover:bg-[#eef1f8] cursor-pointer"
              >
                Filter Queue to User
              </button>
              <button
                type="button"
                onClick={() => {
                  setLaunchOwner(inspectedUser.email);
                  userDialogRef.current?.close();
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[12px] font-medium cursor-pointer"
              >
                Run New Audit for User ↑
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Feedback Image Lightbox */}
      <dialog
        ref={fbLightboxRef}
        onClick={(e) => {
          if (e.target === e.currentTarget) fbLightboxRef.current?.close();
        }}
        className="backdrop:bg-[#0c1021]/85 bg-transparent max-w-[92vw] max-h-[90vh] m-auto p-0 rounded-[14px]"
      >
        {lightboxImageUrl && (
          <div className="bg-[#141b33] p-3 sm:p-4 rounded-[14px] border border-[#3a4773] space-y-3">
            <div className="flex items-center justify-between gap-4 font-mono-meta text-[12px] text-[#faf9f4]">
              <span>USER FEEDBACK ATTACHMENT</span>
              <button
                type="button"
                onClick={() => fbLightboxRef.current?.close()}
                className="rounded-full border border-[#3a4773] px-3 py-1 text-[#f5d565] hover:bg-[#222c4f] cursor-pointer"
              >
                Close ×
              </button>
            </div>
            <img
              src={lightboxImageUrl}
              alt="Full feedback screenshot"
              className="max-w-[88vw] max-h-[78vh] w-auto h-auto rounded-[8px] object-contain"
            />
          </div>
        )}
      </dialog>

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
