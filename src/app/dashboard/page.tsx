import Link from "next/link";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { BrandMark } from "@/components/BrandMark";
import {
  getRumSummaryByHost,
  listMonitorsByEmail,
  listProjectsByEmail,
  listReportsByEmail,
  listRequestsByEmail,
  listVerifiedDomainsByEmail,
} from "@/lib/storage";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  const email = session?.user?.email ?? null;

  if (!email) {
    return (
      <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex items-center justify-center p-6">
        <div className="max-w-md space-y-4">
          <p className="font-eyebrow text-[#394982]">PERSONALIZED WORKSPACE</p>
          <h1 className="editorial-h1 text-[38px]">Sign in to open your dashboard</h1>
          <Link
            href="/submit?callbackUrl=/dashboard"
            className="inline-block rounded-full bg-[#141b33] text-[#f5d565] px-6 py-3 text-[13px] font-medium"
          >
            Sign in ↗
          </Link>
        </div>
      </div>
    );
  }

  const admin = isAdminEmail(email);
  const [requests, reports, monitors, projects, verifiedDomains] = await Promise.all([
    listRequestsByEmail(email),
    listReportsByEmail(email),
    listMonitorsByEmail(email),
    listProjectsByEmail(email),
    listVerifiedDomainsByEmail(email),
  ]);

  const openIssues = reports.flatMap((rep) =>
    rep.review.notes
      .filter((n) => (n.issueMeta?.status ?? (n.resolved ? "resolved" : "open")) !== "resolved")
      .map((n) => ({
        reportSlug: rep.slug,
        siteHost: rep.siteHost,
        noteIndex: n.index,
        title: n.title,
        priority: n.issueMeta?.priority ?? "medium",
        status: n.issueMeta?.status ?? "open",
        assignee: n.issueMeta?.assignee,
        dueDate: n.issueMeta?.dueDate,
      }))
  );
  const resolvedCount = reports.reduce(
    (sum, rep) =>
      sum +
      rep.review.notes.filter(
        (n) => (n.issueMeta?.status ?? (n.resolved ? "resolved" : "open")) === "resolved"
      ).length,
    0
  );

  const uniqueHosts = Array.from(new Set(reports.map((r) => r.siteHost))).slice(0, 4);
  const rumList = await Promise.all(uniqueHosts.map((h) => getRumSummaryByHost(h)));
  const activeMonitorsWithAlerts = monitors.filter((m) => Boolean(m.lastRegressionSummary));

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>
        <nav className="flex flex-wrap items-center gap-3 text-[13.5px]">
          <span className="rounded-full bg-[#141b33] text-[#f5d565] font-medium px-3 py-1 text-[12px]">
            Dashboard
          </span>
          <Link href="/submit" className="px-2 py-1 hover:underline underline-offset-4">
            New Audit
          </Link>
          <Link href="/fleet" className="px-2 py-1 hover:underline underline-offset-4 font-medium text-[#394982]">
            Fleet &amp; Guardian
          </Link>
          <Link href="/projects" className="px-2 py-1 hover:underline underline-offset-4">
            Projects ({projects.length})
          </Link>
          <Link href="/usage" className="px-2 py-1 hover:underline underline-offset-4">
            Usage
          </Link>
          <Link href="/leaderboard" className="px-2 py-1 hover:underline underline-offset-4">
            Leaderboard 🏆
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-10 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <p className="font-eyebrow text-[#394982]">
              WEBSITE QUALITY INTELLIGENCE · NEXT PRIORITIES
            </p>
            <h1 className="editorial-h1 text-[40px] sm:text-[52px] text-[#141b33]">
              Your priority <em className="editorial-em">workspace.</em>
            </h1>
            <p className="font-mono-meta text-[12px] text-[#4a5572]">
              {email} · {admin ? "Co-Admin (∞ reviews)" : `${requests.length}/5 reviews`} · {verifiedDomains.length} verified domain(s)
            </p>
          </div>
          <Link
            href="/submit"
            className="rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium no-underline"
          >
            Run new audit ↗
          </Link>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[
            { label: "Completed Audits", value: reports.length },
            { label: "Open Issues", value: openIssues.length },
            { label: "Issues Resolved", value: resolvedCount },
            { label: "Monitor Regressions", value: activeMonitorsWithAlerts.length },
          ].map((tile) => (
            <div
              key={tile.label}
              className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-1"
            >
              <div className="font-eyebrow text-[#394982]">{tile.label}</div>
              <div className="font-editorial text-[34px] text-[#141b33]">{tile.value}</div>
            </div>
          ))}
        </div>

        {/* Priority Issues + Recent Sites */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-eyebrow text-[#394982]">
                WHAT SHOULD I FIX NEXT? ({openIssues.length})
              </h2>
              <span className="font-mono-meta text-[11px] text-[#4a5572]">
                From Issue Tracker
              </span>
            </div>
            {openIssues.length === 0 ? (
              <p className="text-[14px] text-[#4a5572]">
                No unresolved issues yet — audit a site or inspect existing reports to assign priorities.
              </p>
            ) : (
              <div className="space-y-2.5">
                {openIssues.slice(0, 8).map((iss) => (
                  <Link
                    key={`${iss.reportSlug}-${iss.noteIndex}`}
                    href={`/r/${iss.reportSlug}#review`}
                    className="block rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] px-3.5 py-2.5 hover:bg-[#eef1f8] no-underline"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13.5px] font-medium text-[#141b33] truncate">
                        {iss.siteHost} · #{iss.noteIndex} {iss.title}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 font-mono-meta text-[10px] uppercase font-semibold ${
                          iss.priority === "critical" || iss.priority === "high"
                            ? "bg-[#fce8e6] text-[#963c29]"
                            : "bg-[#eef1f8] text-[#394982]"
                        }`}
                      >
                        {iss.priority} · {iss.status.replace("_", " ")}
                      </span>
                    </div>
                    {(iss.assignee || iss.dueDate) && (
                      <div className="font-mono-meta text-[10.5px] text-[#4a5572] mt-1">
                        {iss.assignee ? `Assigned: ${iss.assignee}` : ""}
                        {iss.assignee && iss.dueDate ? " · " : ""}
                        {iss.dueDate ? `Due: ${iss.dueDate}` : ""}
                      </div>
                    )}
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-4">
            <h2 className="font-eyebrow text-[#394982]">
              RECENTLY AUDITED SITES &amp; REAL-USER RUM
            </h2>
            {reports.length === 0 ? (
              <p className="text-[14px] text-[#4a5572]">
                No completed reports yet. Launch your first audit from the Submit Desk.
              </p>
            ) : (
              <div className="space-y-2.5">
                {reports.slice(0, 6).map((rep) => {
                  const rum = rumList.find((r) => r.host === rep.siteHost && r.sampleCount > 0);
                  return (
                    <div
                      key={rep.slug}
                      className="rounded-[10px] border border-[#e5e8f1] bg-[#faf9f4] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/r/${rep.slug}`}
                          className="text-[13.5px] font-medium text-[#141b33] hover:underline truncate block"
                        >
                          {rep.siteTitle} ({rep.siteHost}) · Grade{" "}
                          {rep.diagnostics.scores?.grade ?? "B"}
                        </Link>
                        <div className="font-mono-meta text-[11px] text-[#4a5572]">
                          Coverage {rep.diagnostics.auditCoverage?.coveragePct ?? 100}% · Desktop{" "}
                          {rep.diagnostics.scores?.desktopScore ?? "—"}/10
                          {rum ? ` · RUM p75 LCP ${rum.p75LcpMs ?? "—"}ms (${rum.sampleCount} visits)` : ""}
                        </div>
                      </div>
                      <Link
                        href={`/submit?rereviewUrl=${encodeURIComponent(rep.targetUrl)}&previousSlug=${encodeURIComponent(rep.slug)}`}
                        className="rounded-full border border-[#141b33] px-3 py-1 font-mono-meta text-[11px] text-[#141b33] hover:bg-[#eef1f8] no-underline"
                      >
                        Re-audit ↗
                      </Link>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
