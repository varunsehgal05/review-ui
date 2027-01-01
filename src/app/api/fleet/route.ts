import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { checkSafeFields } from "@/lib/moderation";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import {
  listFleetClientAssignmentsByEmail,
  listJourneyMonitorsByEmail,
  listMonitorsByEmail,
  listReportsByEmail,
  saveFleetClientAssignment,
} from "@/lib/storage";

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [reports, monitors, journeys, assignments] = await Promise.all([
    listReportsByEmail(email),
    listMonitorsByEmail(email),
    listJourneyMonitorsByEmail(email),
    listFleetClientAssignmentsByEmail(email),
  ]);

  const clientMap = new Map(assignments.map((a) => [a.host, a.clientName]));
  const siteMap = new Map<
    string,
    {
      host: string;
      url: string;
      clientName: string;
      latestReportSlug?: string;
      latestGrade?: string;
      desktopScore?: number;
      mobileScore?: number;
      lcpMs?: number;
      monitorActive: boolean;
      journeysCount: number;
      status: "healthy" | "warning" | "issue";
      reason: string;
      lastAuditedAt?: string;
    }
  >();

  for (const r of reports) {
    const host = r.siteHost.toLowerCase();
    const prev = siteMap.get(host);
    if (prev && prev.lastAuditedAt && prev.lastAuditedAt >= r.createdAt) continue;

    const d = r.diagnostics.scores?.desktopScore ?? 7;
    const m = r.diagnostics.scores?.mobileScore ?? 7;
    const broken = r.diagnostics.linkHealth?.brokenLinks.length ?? 0;
    const lcp = r.diagnostics.webVitals?.lcpMs ?? r.diagnostics.loadTimeMs;
    const hasIssue = m < 6 || d < 6 || broken >= 3;
    const hasWarn = !hasIssue && (lcp > 3200 || r.diagnostics.axeMobileViolations >= 3 || broken > 0);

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

  return NextResponse.json({
    fleet,
    summary: {
      total: fleet.length,
      healthy: fleet.filter((f) => f.status === "healthy").length,
      warnings: fleet.filter((f) => f.status === "warning").length,
      issues: fleet.filter((f) => f.status === "issue").length,
    },
  });
}

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    host?: string;
    clientName?: string;
  };
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }
  const host = (body.host || "").trim().toLowerCase().replace(/^www\./, "");
  const clientName = (body.clientName || "").trim().slice(0, 60);
  if (!host || !clientName) {
    return NextResponse.json({ error: "Host and client name are required." }, { status: 400 });
  }
  const mod = checkSafeFields([{ label: "client name", value: clientName }]);
  if (!mod.safe) {
    return NextResponse.json({ error: mod.reason }, { status: 400 });
  }

  const entry = {
    host,
    ownerEmail: email.toLowerCase(),
    clientName,
    updatedAt: new Date().toISOString(),
  };
  await saveFleetClientAssignment(entry);
  return NextResponse.json({ assignment: entry });
}
