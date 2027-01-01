import type {
  JourneyMonitorRecord,
  ProductAnalyticsSnapshot,
  ReleaseGuardianRun,
  ReportData,
  ReviewRequestRecord,
  ScheduledMonitor,
} from "@/types/review";

export function computeProductAnalyticsSnapshot(params: {
  totalUsers: number;
  requests: ReviewRequestRecord[];
  reports: ReportData[];
  monitors: ScheduledMonitor[];
  journeys: JourneyMonitorRecord[];
  guardianRuns: ReleaseGuardianRun[];
  nowMs?: number;
}): ProductAnalyticsSnapshot {
  const now = params.nowMs ?? Date.now();
  const dayMs = 1000 * 60 * 60 * 24;

  const byUser = new Map<string, ReviewRequestRecord[]>();
  const completedDurationsSec: number[] = [];
  const weeklyUsers = new Set<string>();
  const active7d = new Set<string>();
  const active30d = new Set<string>();
  const olderThan7d = new Set<string>();
  const olderThan30d = new Set<string>();

  let totalCompletedAudits = 0;

  for (const req of params.requests) {
    if (req.status === "Declined") continue;
    const email = req.ownerEmail.toLowerCase();
    const arr = byUser.get(email) ?? [];
    arr.push(req);
    byUser.set(email, arr);

    const createdMs = new Date(req.createdAt).getTime();
    if (!Number.isNaN(createdMs)) {
      if (now - createdMs <= 7 * dayMs) weeklyUsers.add(email);
      if (now - createdMs >= 7 * dayMs) olderThan7d.add(email);
      if (now - createdMs >= 30 * dayMs) olderThan30d.add(email);
      if (now - createdMs <= 7 * dayMs) active7d.add(email);
      if (now - createdMs <= 30 * dayMs) active30d.add(email);
    }

    if (req.status === "Completed") {
      totalCompletedAudits += 1;
      const startMs = new Date(req.createdAt).getTime();
      const endMs = new Date(req.updatedAt).getTime();
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
        const sec = Math.round((endMs - startMs) / 1000);
        if (sec > 0 && sec <= 1200) completedDurationsSec.push(sec);
      }
    }
  }

  let usersWithOneAudit = 0;
  let usersWithTwoPlusAudits = 0;
  for (const [, list] of byUser) {
    if (list.some((r) => r.status === "Completed")) usersWithOneAudit += 1;
    if (list.filter((r) => r.status === "Completed").length >= 2) {
      usersWithTwoPlusAudits += 1;
    }
  }

  const denomUsers = Math.max(1, params.totalUsers || byUser.size);
  const firstAuditCompletionPct = Math.round((usersWithOneAudit / denomUsers) * 100);
  const secondAuditRatePct =
    usersWithOneAudit > 0
      ? Math.round((usersWithTwoPlusAudits / usersWithOneAudit) * 100)
      : 0;

  completedDurationsSec.sort((a, b) => a - b);
  const medianTimeToResultSec =
    completedDurationsSec.length > 0
      ? completedDurationsSec[Math.floor(completedDurationsSec.length / 2)]
      : 0;

  const retained7d = [...olderThan7d].filter((u) => active7d.has(u)).length;
  const retention7dPct =
    olderThan7d.size > 0
      ? Math.round((retained7d / olderThan7d.size) * 100)
      : secondAuditRatePct;

  const retained30d = [...olderThan30d].filter((u) => active30d.has(u)).length;
  const retention30dPct =
    olderThan30d.size > 0
      ? Math.round((retained30d / olderThan30d.size) * 100)
      : firstAuditCompletionPct;

  const sharedOrPublicReportsCount = params.reports.filter(
    (r) => (r.visibility ?? "public") === "public" || (r.sharedWith?.length ?? 0) > 0
  ).length;

  const catCounts = new Map<string, number>();
  for (const r of params.reports) {
    catCounts.set(r.siteCategory, (catCounts.get(r.siteCategory) ?? 0) + 1);
  }
  const topCategories = Array.from(catCounts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalUsers: Math.max(params.totalUsers, byUser.size),
    usersWithOneAudit,
    usersWithTwoPlusAudits,
    firstAuditCompletionPct,
    secondAuditRatePct,
    medianTimeToResultSec,
    weeklyActiveUsers: weeklyUsers.size,
    totalCompletedAudits,
    activeMonitorsCount: params.monitors.filter((m) => m.enabled).length,
    journeyMonitorsCount: params.journeys.filter((j) => j.enabled).length,
    guardianRunsCount: params.guardianRuns.length,
    sharedOrPublicReportsCount,
    retention7dPct,
    retention30dPct,
    topCategories,
  };
}
