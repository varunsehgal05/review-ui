"use client";

import React, { useState } from "react";
import Link from "next/link";
import { FolderPlus, Layers, Trash2 } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { ButtonSpinner } from "@/components/Spinner";
import type {
  AuditProjectRecord,
  BatchAuditRecord,
  ReportData,
  SiteCategory,
} from "@/types/review";

interface ProjectsClientProps {
  userEmail: string | null;
  isAdmin?: boolean;
  initialProjects: AuditProjectRecord[];
  initialReports: ReportData[];
  initialBatches: BatchAuditRecord[];
}

export function ProjectsClient({
  userEmail,
  isAdmin = false,
  initialProjects,
  initialReports,
  initialBatches,
}: ProjectsClientProps) {
  const [projects, setProjects] = useState<AuditProjectRecord[]>(initialProjects);
  const [reports, setReports] = useState<ReportData[]>(initialReports);
  const [batches] = useState<BatchAuditRecord[]>(initialBatches);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    initialProjects[0]?.id ?? null
  );

  const [name, setName] = useState("");
  const [primaryDomain, setPrimaryDomain] = useState("");
  const [description, setDescription] = useState("");
  const [siteCategory, setSiteCategory] = useState<SiteCategory>("portfolio");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assignSlug, setAssignSlug] = useState("");

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          primaryDomain: primaryDomain || undefined,
          description: description || undefined,
          siteCategory,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        project?: AuditProjectRecord;
      };
      if (!res.ok || !data.project) {
        setError(data.error || "Could not create project.");
        return;
      }
      setProjects((prev) => [data.project!, ...prev]);
      setSelectedProjectId(data.project.id);
      setName("");
      setPrimaryDomain("");
      setDescription("");
    } catch {
      setError("Network error while creating project.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteProject(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setProjects((prev) => prev.filter((p) => p.id !== id));
        setReports((prev) =>
          prev.map((r) => (r.projectId === id ? { ...r, projectId: undefined } : r))
        );
        if (selectedProjectId === id) {
          setSelectedProjectId(null);
        }
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleAssignReport(projectId: string, slug: string) {
    if (!slug) return;
    setBusyId(slug);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignReportSlug: slug }),
      });
      if (res.ok) {
        setReports((prev) =>
          prev.map((r) => (r.slug === slug ? { ...r, projectId } : r))
        );
        setAssignSlug("");
      }
    } finally {
      setBusyId(null);
    }
  }

  function reportsForProject(proj: AuditProjectRecord) {
    return reports.filter(
      (r) =>
        r.projectId === proj.id ||
        (proj.primaryDomain &&
          r.siteHost.toLowerCase() === proj.primaryDomain.toLowerCase())
    );
  }

  const selectedProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;
  const selectedReports = selectedProject ? reportsForProject(selectedProject) : [];
  const unassignedReports = selectedProject
    ? reports.filter((r) => r.projectId !== selectedProject.id)
    : reports;

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>
        <nav className="flex flex-wrap items-center gap-3 text-[13.5px]">
          {isAdmin && (
            <Link
              href="/admin"
              className="rounded-full bg-[#e8ecf5] text-[#394982] px-3 py-1 font-mono-meta text-[11px] uppercase tracking-wider"
            >
              Admin desk ↗
            </Link>
          )}
          <Link href="/submit" className="px-2 py-1 hover:underline underline-offset-4">
            Review desk
          </Link>
          <span className="rounded-full bg-[#141b33] text-[#f5d565] font-medium px-3 py-1 text-[12px]">
            Projects &amp; Batches
          </span>
          <Link href="/leaderboard" className="px-2 py-1 hover:underline underline-offset-4 text-[#394982]">
            Leaderboard 🏆
          </Link>
          <Link href="/explore" className="px-2 py-1 hover:underline underline-offset-4">
            Explore gallery
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-10 space-y-10">
        {!userEmail ? (
          <div className="max-w-[520px] mx-auto rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-8 space-y-4">
            <p className="font-eyebrow text-[#394982]">AUDIT PROJECTS &amp; COLLECTIONS</p>
            <h1 className="editorial-h1 text-[38px] text-[#141b33]">
              Organise audits into <em className="editorial-em">projects.</em>
            </h1>
            <p className="text-[14.5px] text-[#4a5572] leading-relaxed">
              Sign in to group Homepage, Pricing, Projects, and Mobile audits under one health score and launch multi-URL batch runs.
            </p>
            <Link
              href="/submit?callbackUrl=/projects"
              className="inline-block rounded-full bg-[#141b33] text-[#f5d565] px-6 py-3 text-[14px] font-medium"
            >
              Sign in to open Projects ↗
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-2">
                <p className="font-eyebrow text-[#394982]">
                  AUDIT COLLECTIONS &amp; MULTI-URL BATCHES
                </p>
                <h1 className="editorial-h1 text-[40px] sm:text-[52px] text-[#141b33]">
                  Audit <em className="editorial-em">projects.</em>
                </h1>
                <p className="text-[15px] text-[#4a5572] max-w-2xl">
                  Group related page audits, track aggregate UX &amp; AI health scores, and monitor multi-site batch runs powered by BullMQ.
                </p>
              </div>
              <Link
                href="/submit?mode=batch"
                className="rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] no-underline"
              >
                + Launch Batch Audit ↗
              </Link>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Column: Create Project + Project List + Batches */}
              <div className="lg:col-span-5 space-y-6">
                <form
                  onSubmit={handleCreateProject}
                  className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3.5 shadow-xs"
                >
                  <div className="flex items-center gap-2 font-eyebrow text-[#394982]">
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>NEW PROJECT COLLECTION</span>
                  </div>
                  {error && (
                    <div className="rounded-[8px] border border-[#e6beb7] bg-[#fce8e6] px-3 py-2 text-[12.5px] text-[#963c29]">
                      {error}
                    </div>
                  )}
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Project name (e.g. My Portfolio, Client A)"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2.5 text-[13.5px]"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={primaryDomain}
                      onChange={(e) => setPrimaryDomain(e.target.value)}
                      placeholder="Primary domain (optional)"
                      className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[13px]"
                    />
                    <select
                      value={siteCategory}
                      onChange={(e) => setSiteCategory(e.target.value as SiteCategory)}
                      className="rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                    >
                      <option value="portfolio">Portfolio</option>
                      <option value="saas">SaaS</option>
                      <option value="landing">Landing page</option>
                      <option value="webapp">Web app</option>
                      <option value="other">Any site</option>
                    </select>
                  </div>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Short goal or note (optional)"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-3.5 py-2 text-[13px]"
                  />
                  <button
                    type="submit"
                    disabled={creating}
                    className="inline-flex items-center justify-center gap-2 w-full rounded-full bg-[#141b33] text-[#faf9f4] py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-60"
                  >
                    {creating && <ButtonSpinner className="w-3.5 h-3.5 text-[#f5d565]" />}
                    <span>{creating ? "Creating…" : "Create project"}</span>
                  </button>
                </form>

                {/* Projects List */}
                <div className="space-y-2.5">
                  <div className="font-eyebrow text-[#394982]">
                    YOUR PROJECTS ({projects.length})
                  </div>
                  {projects.length === 0 ? (
                    <div className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 text-[13px] text-[#4a5572]">
                      No projects yet. Create one above to collect related page audits under one health score.
                    </div>
                  ) : (
                    projects.map((p) => {
                      const matched = reportsForProject(p);
                      const isSel = selectedProject?.id === p.id;
                      const avgD =
                        matched.length > 0
                          ? (
                              matched.reduce(
                                (s, r) => s + (r.diagnostics.scores?.desktopScore ?? 0),
                                0
                              ) / matched.length
                            ).toFixed(1)
                          : null;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedProjectId(p.id)}
                          className={`w-full text-left rounded-[12px] border p-4 transition-colors cursor-pointer ${
                            isSel
                              ? "border-[#141b33] bg-[#eef1f8]"
                              : "border-[#cbd0de] bg-[#fffefa] hover:bg-[#f5f6fb]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-editorial text-[20px] text-[#141b33] truncate">
                              {p.name}
                            </span>
                            <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2.5 py-0.5 font-mono-meta text-[10px]">
                              {matched.length} audit{matched.length === 1 ? "" : "s"}
                            </span>
                          </div>
                          <div className="font-mono-meta text-[11px] text-[#4a5572] mt-1">
                            {p.primaryDomain ? `${p.primaryDomain} · ` : ""}
                            {p.siteCategory.toUpperCase()}
                            {avgD ? ` · Avg Desktop ${avgD}/10` : ""}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Recent Batch Runs */}
                <div className="space-y-2.5 pt-2 border-t border-[#d4d8e4]">
                  <div className="font-eyebrow text-[#394982] inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    <span>RECENT BATCH AUDITS ({batches.length})</span>
                  </div>
                  {batches.length === 0 ? (
                    <div className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 text-[13px] text-[#4a5572]">
                      No multi-URL batch runs yet. Launch one from the Review Desk.
                    </div>
                  ) : (
                    batches.slice(0, 6).map((b) => (
                      <Link
                        key={b.id}
                        href={`/batches/${b.id}`}
                        className="block rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-3.5 hover:bg-[#eef1f8] no-underline"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[14px] text-[#141b33] truncate">
                            {b.title}
                          </span>
                          <span className="rounded-full bg-[#e8ecf5] text-[#394982] px-2 py-0.5 font-mono-meta text-[10px]">
                            {b.urls.length} URLs ↗
                          </span>
                        </div>
                        <div className="font-mono-meta text-[11px] text-[#4a5572] mt-1">
                          {b.auditDepth === "standard" ? "Quick lane" : "Full A–Z"} · {b.siteCategory}
                        </div>
                      </Link>
                    ))
                  )}
                </div>
              </div>

              {/* Right Column: Selected Project Detail & Reports */}
              <div className="lg:col-span-7">
                {selectedProject ? (
                  <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e5e8f1] pb-4">
                      <div>
                        <div className="font-eyebrow text-[#394982]">
                          PROJECT OVERVIEW · {selectedProject.siteCategory.toUpperCase()}
                        </div>
                        <h2 className="editorial-h2 text-[32px] text-[#141b33]">
                          {selectedProject.name}
                        </h2>
                        {selectedProject.description && (
                          <p className="text-[13.5px] text-[#4a5572] mt-1">
                            {selectedProject.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/submit?projectId=${encodeURIComponent(selectedProject.id)}${selectedProject.primaryDomain ? `&url=${encodeURIComponent(`https://${selectedProject.primaryDomain}`)}` : ""}`}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[12px] font-medium no-underline"
                        >
                          Audit page in project ↗
                        </Link>
                        <button
                          type="button"
                          disabled={busyId === selectedProject.id}
                          onClick={() => void handleDeleteProject(selectedProject.id)}
                          aria-label="Delete project"
                          className="inline-flex items-center gap-1 rounded-full border border-[#e6beb7] px-3 py-2 text-[12px] text-[#963c29] hover:bg-[#fce8e6] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>

                    {/* Aggregate Project Health Metrics */}
                    {(() => {
                      const scored = selectedReports.filter((r) => r.diagnostics.scores);
                      const avgD = scored.length
                        ? (
                            scored.reduce((s, r) => s + (r.diagnostics.scores?.desktopScore ?? 0), 0) /
                            scored.length
                          ).toFixed(1)
                        : "—";
                      const avgM = scored.length
                        ? (
                            scored.reduce((s, r) => s + (r.diagnostics.scores?.mobileScore ?? 0), 0) /
                            scored.length
                          ).toFixed(1)
                        : "—";
                      const avgA = scored.length
                        ? (
                            scored.reduce((s, r) => s + (r.diagnostics.scores?.aiScore ?? 0), 0) /
                            scored.length
                          ).toFixed(1)
                        : "—";
                      return (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {[
                            { label: "Reports", value: String(selectedReports.length) },
                            { label: "Avg Desktop", value: avgD === "—" ? "—" : `${avgD}/10` },
                            { label: "Avg Mobile", value: avgM === "—" ? "—" : `${avgM}/10` },
                            { label: "Avg AI Readability", value: avgA === "—" ? "—" : `${avgA}/9` },
                          ].map((stat) => (
                            <div
                              key={stat.label}
                              className="rounded-[10px] border border-[#dce1ee] bg-[#faf9f4] p-3"
                            >
                              <div className="font-mono-meta text-[10px] uppercase text-[#394982]">
                                {stat.label}
                              </div>
                              <div className="font-editorial text-[24px] text-[#141b33] mt-0.5">
                                {stat.value}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}

                    {/* Attach existing report to project */}
                    {unassignedReports.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[#dce1ee] bg-[#eef1f8] p-3.5">
                        <select
                          value={assignSlug}
                          onChange={(e) => setAssignSlug(e.target.value)}
                          className="flex-1 min-w-[200px] rounded-[8px] border border-[#cbd0de] bg-[#fffefa] px-3 py-2 text-[12.5px]"
                        >
                          <option value="">Attach an existing report to this project…</option>
                          {unassignedReports.map((r) => (
                            <option key={r.slug} value={r.slug}>
                              {r.siteTitle} ({r.siteHost} · v{r.version})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!assignSlug || Boolean(busyId)}
                          onClick={() => void handleAssignReport(selectedProject.id, assignSlug)}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[12px] font-medium cursor-pointer disabled:opacity-50"
                        >
                          Attach ↗
                        </button>
                      </div>
                    )}

                    {/* Project Reports List */}
                    <div className="space-y-2.5">
                      <div className="font-eyebrow text-[#394982]">
                        COLLECTION AUDITS ({selectedReports.length})
                      </div>
                      {selectedReports.length === 0 ? (
                        <div className="rounded-[12px] border border-dashed border-[#cbd0de] p-5 text-[13px] text-[#4a5572]">
                          No audits in this project yet. Attach an existing report above or launch a new audit into this project.
                        </div>
                      ) : (
                        selectedReports.map((rep) => (
                          <div
                            key={rep.slug}
                            className="rounded-[12px] border border-[#d4d8e4] bg-[#faf9f4] p-4 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-[14.5px] text-[#141b33] truncate">
                                  {rep.siteTitle}
                                </span>
                                {rep.diagnostics.scores?.grade && (
                                  <span className="rounded-full bg-[#141b33] text-[#f5d565] px-2 py-0.5 font-mono-meta text-[10px]">
                                    GRADE {rep.diagnostics.scores.grade}
                                  </span>
                                )}
                              </div>
                              <div className="font-mono-meta text-[11px] text-[#4a5572] truncate">
                                {rep.targetUrl} · v{rep.version}
                              </div>
                            </div>
                            <Link
                              href={`/r/${rep.slug}`}
                              className="rounded-full border border-[#141b33] px-3.5 py-1.5 text-[12px] font-medium text-[#141b33] hover:bg-[#eef1f8] no-underline"
                            >
                              Open report ↗
                            </Link>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-8 text-[14px] text-[#4a5572]">
                    Create your first Audit Project on the left to collect pages, funnels, and historical audits under one dashboard.
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
