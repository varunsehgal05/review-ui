import { auth } from "@/lib/auth";
import { FleetClient, type FleetSiteRow, type FleetTab } from "@/components/FleetClient";
import {
  listAuditRecipesForUser,
  listChangeInboxByEmail,
  listFleetClientAssignmentsByEmail,
  listJourneyMonitorsByEmail,
  listMonitorsByEmail,
  listReleaseGuardianRunsByEmail,
  listReportsByEmail,
} from "@/lib/storage";

export const dynamic = "force-dynamic";

const VALID_TABS = new Set<FleetTab>([
  "fleet",
  "journeys",
  "inbox",
  "guardian",
  "recipes",
  "companion",
]);

export default async function FleetPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const sp = await searchParams;
  const initialTab: FleetTab =
    sp.tab && VALID_TABS.has(sp.tab as FleetTab)
      ? (sp.tab as FleetTab)
      : "fleet";

  const session = await auth();
  const email = session?.user?.email ?? null;

  const customRecipes = await listAuditRecipesForUser(email);

  if (!email) {
    return (
      <FleetClient
        userEmail={null}
        initialTab={initialTab === "companion" ? "companion" : "recipes"}
        initialFleet={[]}
        initialJourneys={[]}
        initialInbox={[]}
        initialGuardianRuns={[]}
        initialCustomRecipes={customRecipes}
      />
    );
  }

  const [reports, monitors, journeys, inbox, guardianRuns, assignments] =
    await Promise.all([
      listReportsByEmail(email),
      listMonitorsByEmail(email),
      listJourneyMonitorsByEmail(email),
      listChangeInboxByEmail(email, 80),
      listReleaseGuardianRunsByEmail(email),
      listFleetClientAssignmentsByEmail(email),
    ]);

  const clientMap = new Map(assignments.map((a) => [a.host, a.clientName]));
  const siteMap = new Map<string, FleetSiteRow>();

  for (const r of reports) {
    const host = r.siteHost.toLowerCase();
    const prev = siteMap.get(host);
    if (prev && prev.lastAuditedAt && prev.lastAuditedAt >= r.createdAt) continue;

    const d = r.diagnostics.scores?.desktopScore ?? 7;
    const m = r.diagnostics.scores?.mobileScore ?? 7;
    const broken = r.diagnostics.linkHealth?.brokenLinks.length ?? 0;
    const lcp = r.diagnostics.webVitals?.lcpMs ?? r.diagnostics.loadTimeMs;
    const hasIssue = m < 6 || d < 6 || broken >= 3;
    const hasWarn =
      !hasIssue && (lcp > 3200 || r.diagnostics.axeMobileViolations >= 3 || broken > 0);

    siteMap.set(host, {
      host,
      url: r.targetUrl,
      clientName: clientMap.get(host) || "Unassigned",
      latestReportSlug: r.slug,
      latestGrade: r.diagnostics.scores?.grade ?? "B",
      desktopScore: d,
      mobileScore: m,
      lcpMs: lcp,
      monitorActive: false,
      journeysCount: 0,
      status: hasIssue ? "issue" : hasWarn ? "warning" : "healthy",
      reason: hasIssue
        ? `Desktop ${d}/10 · Mobile ${m}/10 · ${broken} broken link(s)`
        : hasWarn
          ? `LCP ${(lcp / 1000).toFixed(1)}s · ${r.diagnostics.axeMobileViolations} mobile a11y issue(s)`
          : "Passing layout, vitals & link checks",
      lastAuditedAt: r.createdAt,
    });
  }

  for (const mon of monitors) {
    let host = mon.url;
    try {
      host = new URL(mon.url).hostname.replace(/^www\./, "").toLowerCase();
    } catch {}
    const entry = siteMap.get(host);
    if (entry) {
      entry.monitorActive = mon.enabled;
      if (mon.lastRegressionSummary) {
        entry.status = "issue";
        entry.reason = mon.lastRegressionSummary;
      }
    }
  }

  for (const j of journeys) {
    let host = j.url;
    try {
      host = new URL(j.url).hostname.replace(/^www\./, "").toLowerCase();
    } catch {}
    const entry = siteMap.get(host);
    if (entry) {
      entry.journeysCount += 1;
      if (j.lastPassed === false) {
        entry.status = "issue";
        entry.reason = `Journey "${j.name}" failed (${j.lastFailedStepLabel || "step failed"})`;
      }
    }
  }

  const fleet = Array.from(siteMap.values()).sort((a, b) => {
    const rank = { issue: 0, warning: 1, healthy: 2 };
    return rank[a.status] - rank[b.status];
  });

  return (
    <FleetClient
      userEmail={email}
      initialTab={initialTab}
      initialFleet={fleet}
      initialJourneys={journeys}
      initialInbox={inbox}
      initialGuardianRuns={guardianRuns}
      initialCustomRecipes={customRecipes}
    />
  );
}
