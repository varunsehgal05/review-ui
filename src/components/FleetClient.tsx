"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { BUILTIN_AUDIT_RECIPES } from "@/lib/recipes";
import type {
  AuditRecipeRecord,
  ChangeInboxItem,
  CustomTestStepInput,
  JourneyMonitorRecord,
  ReleaseGuardianRun,
  SiteCategory,
} from "@/types/review";

export type FleetTab =
  | "fleet"
  | "journeys"
  | "inbox"
  | "guardian"
  | "recipes"
  | "companion";

export interface FleetSiteRow {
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

interface FleetClientProps {
  userEmail: string | null;
  initialTab?: FleetTab;
  initialFleet: FleetSiteRow[];
  initialJourneys: JourneyMonitorRecord[];
  initialInbox: ChangeInboxItem[];
  initialGuardianRuns: ReleaseGuardianRun[];
  initialCustomRecipes: AuditRecipeRecord[];
}

export function FleetClient({
  userEmail,
  initialTab = "fleet",
  initialFleet,
  initialJourneys,
  initialInbox,
  initialGuardianRuns,
  initialCustomRecipes,
}: FleetClientProps) {
  const [tab, setTab] = useState<FleetTab>(initialTab);
  const [fleet, setFleet] = useState<FleetSiteRow[]>(initialFleet);
  const [journeys, setJourneys] = useState<JourneyMonitorRecord[]>(initialJourneys);
  const [inbox, setInbox] = useState<ChangeInboxItem[]>(initialInbox);
  const [guardianRuns, setGuardianRuns] = useState<ReleaseGuardianRun[]>(initialGuardianRuns);
  const [customRecipes, setCustomRecipes] = useState<AuditRecipeRecord[]>(initialCustomRecipes);

  // Fleet client filter & editing
  const [clientFilter, setClientFilter] = useState("ALL");
  const [editingHost, setEditingHost] = useState<string | null>(null);
  const [clientDraft, setClientDraft] = useState("");
  const [fleetNotice, setFleetNotice] = useState<string | null>(null);

  // Journey creation form
  const [jName, setJName] = useState("");
  const [jUrl, setJUrl] = useState("");
  const [jFreq, setJFreq] = useState<"every_6h" | "daily" | "weekly">("daily");
  const [jSteps, setJSteps] = useState<CustomTestStepInput[]>([
    { action: "click", target: "Pricing" },
    { action: "verify_text", target: "Free" },
  ]);
  const [jBusy, setJBusy] = useState(false);
  const [jMsg, setJMsg] = useState<string | null>(null);

  // Inbox filter
  const [inboxFilter, setInboxFilter] = useState<"all" | "unread" | "high">("all");

  // Release Guardian manual check
  const [gRepo, setGRepo] = useState("org/website");
  const [gBranch, setGBranch] = useState("feat/navbar-fix");
  const [gPr, setGPr] = useState("128");
  const [gUrl, setGUrl] = useState("");
  const [gBusy, setGBusy] = useState(false);
  const [gMsg, setGMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Custom recipe form
  const [rName, setRName] = useState("");
  const [rDesc, setRDesc] = useState("");
  const [rCat, setRCat] = useState<SiteCategory>("landing");
  const [rFocus, setRFocus] = useState("");
  const [rPublic, setRPublic] = useState(true);
  const [rBusy, setRBusy] = useState(false);
  const [rMsg, setRMsg] = useState<string | null>(null);

  const clientNames = useMemo(() => {
    const s = new Set(fleet.map((f) => f.clientName));
    return ["ALL", ...Array.from(s).sort()];
  }, [fleet]);

  const filteredFleet = useMemo(() => {
    if (clientFilter === "ALL") return fleet;
    return fleet.filter((f) => f.clientName === clientFilter);
  }, [fleet, clientFilter]);

  const filteredInbox = useMemo(() => {
    return inbox.filter((it) => {
      if (inboxFilter === "unread") return !it.acknowledged;
      if (inboxFilter === "high") return it.severity === "high";
      return true;
    });
  }, [inbox, inboxFilter]);

  const unackCount = inbox.filter((i) => !i.acknowledged).length;

  async function saveClientTag(host: string) {
    if (!clientDraft.trim()) return;
    const res = await fetch("/api/fleet", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host, clientName: clientDraft.trim() }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      assignment?: { host: string; clientName: string };
      error?: string;
    };
    if (res.ok && data.assignment) {
      setFleet((prev) =>
        prev.map((row) =>
          row.host === host
            ? { ...row, clientName: data.assignment!.clientName }
            : row
        )
      );
      setEditingHost(null);
      setFleetNotice(`Assigned ${host} -> ${data.assignment.clientName}`);
    } else {
      setFleetNotice(data.error || "Could not update client tag.");
    }
  }

  function exportFleetCsv() {
    const headers = [
      "Client",
      "Host",
      "Status",
      "Grade",
      "Desktop UX",
      "Mobile UX",
      "LCP (ms)",
      "Reason",
    ];
    const rows = filteredFleet.map((f) => [
      f.clientName,
      f.host,
      f.status,
      f.latestGrade || "-",
      String(f.desktopScore ?? ""),
      String(f.mobileScore ?? ""),
      String(f.lcpMs ?? ""),
      `"${f.reason.replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sitescope-fleet-health.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCreateJourney(e: React.FormEvent) {
    e.preventDefault();
    setJBusy(true);
    setJMsg(null);
    try {
      const res = await fetch("/api/journeys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: jName.trim(),
          url: jUrl.trim(),
          frequency: jFreq,
          steps: jSteps.filter((s) => s.target.trim()),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        journey?: JourneyMonitorRecord;
        error?: string;
      };
      if (!res.ok || !data.journey) {
        setJMsg(data.error || "Failed to save journey monitor.");
      } else {
        setJourneys((prev) => [data.journey!, ...prev]);
        setJName("");
        setJUrl("");
        setJMsg(`Saved journey "${data.journey.name}"!`);
      }
    } finally {
      setJBusy(false);
    }
  }

  async function runJourneyNow(id: string) {
    setJMsg("Dispatching live Playwright journey check...");
    const res = await fetch(`/api/journeys/${encodeURIComponent(id)}/run`, {
      method: "POST",
    });
    const data = (await res.json().catch(() => ({}))) as {
      request?: { id: string };
      error?: string;
    };
    if (!res.ok) {
      setJMsg(data.error || "Could not start journey check.");
      return;
    }
    setJMsg(
      `Journey queued cleanly (Request #${data.request?.id ?? ""}) — track progress on Submit Desk.`
    );
  }

  async function toggleJourney(j: JourneyMonitorRecord) {
    const res = await fetch("/api/journeys", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: j.id, enabled: !j.enabled }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      journey?: JourneyMonitorRecord;
    };
    if (res.ok && data.journey) {
      setJourneys((prev) =>
        prev.map((item) => (item.id === j.id ? data.journey! : item))
      );
    }
  }

  async function deleteJourney(id: string) {
    const res = await fetch(`/api/journeys?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setJourneys((prev) => prev.filter((j) => j.id !== id));
    }
  }

  async function toggleInboxAck(item: ChangeInboxItem) {
    const res = await fetch("/api/inbox", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, acknowledged: !item.acknowledged }),
    });
    const data = (await res.json().catch(() => ({}))) as { item?: ChangeInboxItem };
    if (res.ok && data.item) {
      setInbox((prev) => prev.map((it) => (it.id === item.id ? data.item! : it)));
    }
  }

  async function triggerGuardianPreview(e: React.FormEvent) {
    e.preventDefault();
    setGBusy(true);
    setGMsg(null);
    try {
      const res = await fetch("/api/guardian", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo: gRepo.trim(),
          branch: gBranch.trim(),
          prNumber: gPr ? Number(gPr) : undefined,
          previewUrl: gUrl.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        guardianRun?: ReleaseGuardianRun;
        error?: string;
      };
      if (!res.ok || !data.guardianRun) {
        setGMsg(data.error || "Could not trigger Release Guardian check.");
      } else {
        setGuardianRuns((prev) => [data.guardianRun!, ...prev]);
        setGUrl("");
        setGMsg(`Release Guardian queued preview audit for ${data.guardianRun.branch}!`);
      }
    } finally {
      setGBusy(false);
    }
  }

  async function handleSaveRecipe(e: React.FormEvent) {
    e.preventDefault();
    setRBusy(true);
    setRMsg(null);
    try {
      const res = await fetch("/api/recipes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: rName.trim(),
          description: rDesc.trim(),
          siteCategory: rCat,
          focusQuestion: rFocus.trim(),
          isPublic: rPublic,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        recipe?: AuditRecipeRecord;
        error?: string;
      };
      if (!res.ok || !data.recipe) {
        setRMsg(data.error || "Failed to save custom recipe.");
      } else {
        setCustomRecipes((prev) => [data.recipe!, ...prev]);
        setRName("");
        setRDesc("");
        setRFocus("");
        setRMsg(`Saved recipe "${data.recipe.name}"!`);
      }
    } finally {
      setRBusy(false);
    }
  }

  const allRecipes = [...customRecipes, ...BUILTIN_AUDIT_RECIPES];

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>
        <nav className="flex flex-wrap items-center gap-3 text-[13px] sm:text-[14px]">
          <Link href="/dashboard" className="hover:underline underline-offset-4">
            Dashboard
          </Link>
          <span className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 text-[12px] font-medium">
            Fleet &amp; Guardian
          </span>
          <Link href="/submit" className="hover:underline underline-offset-4">
            Review desk
          </Link>
          <Link href="/projects" className="hover:underline underline-offset-4">
            Projects
          </Link>
          <Link href="/compare" className="hover:underline underline-offset-4">
            Compare ⇄
          </Link>
          <Link href="/leaderboard" className="hover:underline underline-offset-4 font-medium text-[#394982]">
            Leaderboard 🏆
          </Link>
        </nav>
      </header>

      <main className="flex-1 wrap-landing py-8 sm:py-10 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="font-eyebrow text-[#394982]">
              CONTINUOUS QUALITY GUARDIAN · WORKFLOWS
            </div>
            <h1 className="editorial-h2 text-[32px] sm:text-[42px] text-[#141b33]">
              Fleet, Journeys &amp; Releases
            </h1>
            <p className="text-[14px] text-[#4a5572]">
              Keep every client site, user journey, pull request preview, and audit recipe in one daily command view.
            </p>
          </div>
          {userEmail && (
            <div className="font-mono-meta text-[11px] text-[#4a5572]">
              Signed in as {userEmail}
            </div>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[#cbd0de] pb-3">
          {(
            [
              { id: "fleet", label: `Website Fleet (${fleet.length})` },
              { id: "journeys", label: `Journey Monitors (${journeys.length})` },
              { id: "inbox", label: `Change Inbox (${unackCount})` },
              { id: "guardian", label: `Release Guardian (${guardianRuns.length})` },
              { id: "recipes", label: `Audit Recipes (${allRecipes.length})` },
              { id: "companion", label: "Browser Companion" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-full px-4 py-1.5 text-[12.5px] font-medium border cursor-pointer transition-colors ${
                tab === item.id
                  ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                  : "bg-[#fffefa] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {!userEmail && tab !== "recipes" && tab !== "companion" ? (
          <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-3">
            <h2 className="font-editorial text-[24px]">
              Sign in to manage your Website Fleet, Journeys &amp; Release Guardian
            </h2>
            <p className="text-[14px] text-[#4a5572]">
              Browse public Audit Recipes or download the Chrome Companion freely, or sign in on Submit Desk to unlock continuous monitoring.
            </p>
            <Link
              href="/submit"
              className="inline-flex rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium"
            >
              Sign in at Submit Desk ↗
            </Link>
          </div>
        ) : null}

        {/* TAB 1: AGENCY WEBSITE FLEET */}
        {tab === "fleet" && userEmail && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: "FLEET SITES", val: fleet.length, tone: "text-[#141b33]" },
                {
                  label: "HEALTHY",
                  val: fleet.filter((f) => f.status === "healthy").length,
                  tone: "text-[#245c4b]",
                },
                {
                  label: "WARNINGS",
                  val: fleet.filter((f) => f.status === "warning").length,
                  tone: "text-[#8a5612]",
                },
                {
                  label: "ISSUES",
                  val: fleet.filter((f) => f.status === "issue").length,
                  tone: "text-[#963c29]",
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4"
                >
                  <div className="font-mono-meta text-[10.5px] text-[#4a5572]">
                    {stat.label}
                  </div>
                  <div className={`font-editorial text-[28px] ${stat.tone}`}>
                    {stat.val}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-meta text-[11px] uppercase text-[#4a5572]">
                  Client Filter:
                </span>
                {clientNames.map((cn) => (
                  <button
                    key={cn}
                    type="button"
                    onClick={() => setClientFilter(cn)}
                    className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border cursor-pointer ${
                      clientFilter === cn
                        ? "bg-[#394982] text-[#faf9f4] border-[#394982]"
                        : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                    }`}
                  >
                    {cn}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={exportFleetCsv}
                className="rounded-full border border-[#141b33] bg-[#fffefa] px-3.5 py-1.5 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
              >
                Export Health Report CSV ↓
              </button>
            </div>

            {fleetNotice && (
              <div className="rounded-[10px] border border-[#b9decb] bg-[#eef7f3] px-3.5 py-2 text-[12.5px] text-[#245c4b]">
                {fleetNotice}
              </div>
            )}

            {filteredFleet.length === 0 ? (
              <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 text-[14px] text-[#4a5572]">
                No audited domains yet — launch an audit from{" "}
                <Link href="/submit" className="text-[#394982] underline">
                  Review Desk
                </Link>{" "}
                to build your agency website fleet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredFleet.map((row) => (
                  <div
                    key={row.host}
                    className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-mono-meta text-[10.5px] uppercase text-[#394982]">
                          {row.clientName} · {row.monitorActive ? "Monitor ON" : "Manual"} ·{" "}
                          {row.journeysCount} journey(s)
                        </div>
                        <h3 className="font-editorial text-[22px] text-[#141b33]">
                          {row.host}
                        </h3>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[10.5px] uppercase ${
                          row.status === "healthy"
                            ? "bg-[#e3f2ec] text-[#245c4b]"
                            : row.status === "warning"
                              ? "bg-[#fef4d6] text-[#8a5612]"
                              : "bg-[#fce8e6] text-[#963c29]"
                        }`}
                      >
                        {row.status} · {row.latestGrade ?? "B"}
                      </span>
                    </div>

                    <p className="text-[13px] text-[#4a5572]">{row.reason}</p>

                    {editingHost === row.host ? (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={clientDraft}
                          onChange={(e) => setClientDraft(e.target.value)}
                          placeholder="Client name (e.g. Acme Retail)"
                          className="flex-1 rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-2.5 py-1 text-[12px]"
                        />
                        <button
                          type="button"
                          onClick={() => void saveClientTag(row.host)}
                          className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 text-[11px] cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11.5px] font-mono-meta">
                        {row.latestReportSlug && (
                          <>
                            <Link
                              href={`/r/${row.latestReportSlug}`}
                              className="rounded-full bg-[#141b33] text-[#faf9f4] px-3 py-1"
                            >
                              Report ↗
                            </Link>
                            <Link
                              href={`/card/${row.latestReportSlug}`}
                              className="rounded-full border border-[#cbd0de] px-3 py-1 text-[#394982]"
                            >
                              Quality Card
                            </Link>
                          </>
                        )}
                        <Link
                          href={`/submit?url=${encodeURIComponent(row.url)}`}
                          className="rounded-full border border-[#cbd0de] px-3 py-1 text-[#141b33]"
                        >
                          Re-audit
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingHost(row.host);
                            setClientDraft(row.clientName === "Unassigned" ? "" : row.clientName);
                          }}
                          className="text-[#4a5572] underline cursor-pointer ml-auto"
                        >
                          Assign client
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: JOURNEY MONITORS */}
        {tab === "journeys" && userEmail && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleCreateJourney}
              className="lg:col-span-5 rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3 h-fit"
            >
              <div className="font-eyebrow text-[#394982]">
                CREATE VISITOR JOURNEY MONITOR
              </div>
              <p className="text-[12.5px] text-[#4a5572]">
                Record critical multi-step flows (up to 5 steps) to verify on a schedule via BullMQ + Playwright.
              </p>
              <input
                type="text"
                required
                value={jName}
                onChange={(e) => setJName(e.target.value)}
                placeholder="Journey name (e.g. Pricing to Signup)"
                className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
              />
              <input
                type="url"
                required
                value={jUrl}
                onChange={(e) => setJUrl(e.target.value)}
                placeholder="https://yoursite.com"
                className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
              />
              <select
                value={jFreq}
                onChange={(e) => setJFreq(e.target.value as typeof jFreq)}
                className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
              >
                <option value="every_6h">Run every 6 hours</option>
                <option value="daily">Run daily</option>
                <option value="weekly">Run weekly</option>
              </select>

              <div className="space-y-2 pt-1">
                <div className="font-mono-meta text-[10.5px] uppercase text-[#4a5572]">
                  Journey Steps ({jSteps.length}/5)
                </div>
                {jSteps.map((st, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={st.action}
                      onChange={(e) =>
                        setJSteps((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, action: e.target.value as CustomTestStepInput["action"] }
                              : item
                          )
                        )
                      }
                      className="rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-2 py-1.5 text-[12px]"
                    >
                      <option value="click">Click</option>
                      <option value="fill">Fill</option>
                      <option value="verify_text">Assert text</option>
                      <option value="navigate">Navigate</option>
                    </select>
                    <input
                      type="text"
                      value={st.target}
                      onChange={(e) =>
                        setJSteps((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, target: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Target label, text, or /path"
                      className="flex-1 rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-2.5 py-1.5 text-[12px]"
                    />
                    {jSteps.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setJSteps((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[11px] text-[#963c29] cursor-pointer px-1"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
                {jSteps.length < 5 && (
                  <button
                    type="button"
                    onClick={() =>
                      setJSteps((prev) => [...prev, { action: "verify_text", target: "" }])
                    }
                    className="font-mono-meta text-[11px] text-[#394982] underline cursor-pointer"
                  >
                    + Add step
                  </button>
                )}
              </div>

              {jMsg && (
                <p className="text-[12px] text-[#245c4b] bg-[#eef7f3] rounded px-3 py-1.5">
                  {jMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={jBusy}
                className="w-full rounded-full bg-[#141b33] text-[#f5d565] py-2.5 text-[13px] font-medium cursor-pointer disabled:opacity-60"
              >
                {jBusy ? "Saving..." : "Save Journey Monitor"}
              </button>
            </form>

            <div className="lg:col-span-7 space-y-3">
              {journeys.length === 0 ? (
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 text-[13.5px] text-[#4a5572]">
                  No Journey Monitors configured yet. Create one on the left to automatically verify checkout, signup, or portfolio navigation flows.
                </div>
              ) : (
                journeys.map((j) => (
                  <div
                    key={j.id}
                    className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono-meta text-[10.5px] uppercase text-[#394982]">
                          {j.frequency.replace("_", " ")} · {j.steps.length} steps
                        </div>
                        <h3 className="font-editorial text-[22px]">{j.name}</h3>
                        <p className="font-mono-meta text-[11px] text-[#4a5572]">{j.url}</p>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 font-mono-meta text-[11px] ${
                          j.lastPassed === true
                            ? "bg-[#e3f2ec] text-[#245c4b]"
                            : j.lastPassed === false
                              ? "bg-[#fce8e6] text-[#963c29]"
                              : "bg-[#eef1f8] text-[#4a5572]"
                        }`}
                      >
                        {j.lastPassed === true
                          ? "Passed ✓"
                          : j.lastPassed === false
                            ? `Failed Step ${(j.lastFailedStepIndex ?? 0) + 1}`
                            : "Awaiting first run"}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {j.steps.map((s, idx) => (
                        <span
                          key={idx}
                          className={`rounded-full border px-2.5 py-0.5 font-mono-meta text-[10.5px] ${
                            j.lastPassed === false && j.lastFailedStepIndex === idx
                              ? "border-[#e6beb7] bg-[#fce8e6] text-[#963c29]"
                              : "border-[#dce1ee] bg-[#faf9f4] text-[#4a5572]"
                          }`}
                        >
                          {idx + 1}. {s.action}: {s.target}
                        </span>
                      ))}
                    </div>

                    {j.lastSummary && (
                      <p className="text-[12.5px] text-[#4a5572]">{j.lastSummary}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1 font-mono-meta text-[11px]">
                      <button
                        type="button"
                        onClick={() => void runJourneyNow(j.id)}
                        className="rounded-full bg-[#141b33] text-[#f5d565] px-3 py-1 cursor-pointer"
                      >
                        Run now ↗
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleJourney(j)}
                        className="rounded-full border border-[#cbd0de] px-3 py-1 cursor-pointer"
                      >
                        {j.enabled ? "Pause" : "Resume"}
                      </button>
                      {j.lastReportSlug && (
                        <Link
                          href={`/r/${j.lastReportSlug}`}
                          className="rounded-full border border-[#cbd0de] px-3 py-1 text-[#394982]"
                        >
                          Latest Report
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => void deleteJourney(j.id)}
                        className="text-[#963c29] underline cursor-pointer ml-auto"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: CHANGE INBOX */}
        {tab === "inbox" && userEmail && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {(["all", "unread", "high"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setInboxFilter(f)}
                  className={`rounded-full px-3 py-1 font-mono-meta text-[11px] border uppercase cursor-pointer ${
                    inboxFilter === f
                      ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                      : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de]"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            {filteredInbox.length === 0 ? (
              <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 text-[13.5px] text-[#4a5572]">
                No change alerts matching this filter. Scheduled monitors, journey runs, and Browser Companion captures automatically surface meaningful changes here.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredInbox.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-[14px] border bg-[#fffefa] p-5 space-y-2.5 ${
                      item.acknowledged ? "border-[#dce1ee] opacity-75" : "border-[#cbd0de]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-mono-meta text-[10px] uppercase ${
                            item.severity === "high"
                              ? "bg-[#fce8e6] text-[#963c29]"
                              : item.severity === "medium"
                                ? "bg-[#fef4d6] text-[#8a5612]"
                                : "bg-[#eef1f8] text-[#394982]"
                          }`}
                        >
                          {item.severity} · {item.category}
                        </span>
                        <span className="font-mono-meta text-[11px] text-[#4a5572]">
                          {item.host} · {new Date(item.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void toggleInboxAck(item)}
                        className="rounded-full border border-[#cbd0de] px-3 py-1 font-mono-meta text-[11px] hover:bg-[#eef1f8] cursor-pointer"
                      >
                        {item.acknowledged ? "Re-open" : "Acknowledge ✓"}
                      </button>
                    </div>
                    <h3 className="font-editorial text-[20px] text-[#141b33]">{item.title}</h3>
                    <p className="text-[13px] text-[#4a5572]">{item.summary}</p>
                    <div className="flex flex-wrap gap-3 font-mono-meta text-[11px]">
                      {!item.reportSlug.startsWith("pending-") && (
                        <Link
                          href={`/r/${item.reportSlug}`}
                          className="text-[#394982] underline underline-offset-4"
                        >
                          Open Report ↗
                        </Link>
                      )}
                      {item.previousReportSlug && (
                        <Link
                          href={`/compare?a=${encodeURIComponent(item.previousReportSlug)}&b=${encodeURIComponent(item.reportSlug)}`}
                          className="text-[#245c4b] underline underline-offset-4"
                        >
                          Compare Before vs After ⇄
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: RELEASE GUARDIAN */}
        {tab === "guardian" && userEmail && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={triggerGuardianPreview}
              className="lg:col-span-5 rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3 h-fit"
            >
              <div className="font-eyebrow text-[#394982]">
                SITESCOPE RELEASE GUARDIAN · PR GATE
              </div>
              <p className="text-[12.5px] text-[#4a5572]">
                Point GitHub PR previews at <code className="text-[#141b33]">POST /api/guardian</code> with your API key, or trigger a preview gate check below.
              </p>
              <input
                type="text"
                required
                value={gRepo}
                onChange={(e) => setGRepo(e.target.value)}
                placeholder="owner/repo"
                className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={gBranch}
                  onChange={(e) => setGBranch(e.target.value)}
                  placeholder="branch name"
                  className="rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                />
                <input
                  type="number"
                  value={gPr}
                  onChange={(e) => setGPr(e.target.value)}
                  placeholder="PR #"
                  className="rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                />
              </div>
              <input
                type="url"
                required
                value={gUrl}
                onChange={(e) => setGUrl(e.target.value)}
                placeholder="https://your-pr-preview.vercel.app"
                className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
              />
              {gMsg && (
                <p className="text-[12px] text-[#245c4b] bg-[#eef7f3] rounded px-3 py-1.5">
                  {gMsg}
                </p>
              )}
              <button
                type="submit"
                disabled={gBusy}
                className="w-full rounded-full bg-[#141b33] text-[#f5d565] py-2.5 text-[13px] font-medium cursor-pointer"
              >
                {gBusy ? "Dispatching..." : "Audit Preview Deployment ↗"}
              </button>
            </form>

            <div className="lg:col-span-7 space-y-3">
              {guardianRuns.length === 0 ? (
                <div className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-6 text-[13.5px] text-[#4a5572]">
                  No Release Guardian checks yet. Trigger a PR preview check on the left or call <code className="text-[#141b33]">POST /api/guardian</code> from GitHub Actions.
                </div>
              ) : (
                guardianRuns.map((run) => (
                  <div
                    key={run.id}
                    className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono-meta text-[10.5px] uppercase text-[#394982]">
                          {run.repo} · {run.branch}
                          {run.prNumber ? ` · PR #${run.prNumber}` : ""}
                        </div>
                        <div className="text-[13px] font-medium break-all">{run.previewUrl}</div>
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 font-mono-meta text-[11px] uppercase ${
                          run.status === "passed"
                            ? "bg-[#e3f2ec] text-[#245c4b]"
                            : run.status === "review_required"
                              ? "bg-[#fce8e6] text-[#963c29]"
                              : "bg-[#fef4d6] text-[#8a5612]"
                        }`}
                      >
                        {run.status.replace("_", " ")}
                      </span>
                    </div>
                    <p className="text-[13px] text-[#4a5572]">{run.summary}</p>
                    <div className="flex flex-wrap gap-2 font-mono-meta text-[10.5px]">
                      <span className="rounded bg-[#faf9f4] border border-[#dce1ee] px-2 py-0.5">
                        Mobile: {run.mobileStatus}
                      </span>
                      <span className="rounded bg-[#faf9f4] border border-[#dce1ee] px-2 py-0.5">
                        Nav: {run.navStatus}
                      </span>
                      <span className="rounded bg-[#faf9f4] border border-[#dce1ee] px-2 py-0.5">
                        A11y: {run.a11yStatus}
                      </span>
                      <span className="rounded bg-[#faf9f4] border border-[#dce1ee] px-2 py-0.5">
                        Visual: {run.visualChanged ? "changed" : "stable"}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-3 font-mono-meta text-[11px]">
                      {run.reportSlug && (
                        <Link
                          href={`/r/${run.reportSlug}`}
                          className="text-[#394982] underline underline-offset-4"
                        >
                          Open Report ↗
                        </Link>
                      )}
                      {run.markdownComment && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(run.markdownComment);
                            setCopiedId(run.id);
                            setTimeout(() => setCopiedId(null), 1800);
                          }}
                          className="text-[#245c4b] underline cursor-pointer"
                        >
                          {copiedId === run.id ? "PR Markdown Copied ✓" : "Copy PR Markdown"}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 5: AUDIT RECIPES GALLERY */}
        {tab === "recipes" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {allRecipes.map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-meta text-[10px] uppercase text-[#394982]">
                        {rec.ownerEmail === "system" ? "Official Recipe" : "Custom Recipe"} ·{" "}
                        {rec.auditDepth === "full" ? "A–Z Full" : "Quick Scan"}
                      </span>
                      <span className="rounded-full border border-[#dce1ee] bg-[#faf9f4] px-2 py-0.5 font-mono-meta text-[10px]">
                        {rec.siteCategory}
                      </span>
                    </div>
                    <h3 className="font-editorial text-[22px] text-[#141b33]">
                      {rec.name}
                    </h3>
                    <p className="text-[13px] leading-[1.5] text-[#4a5572]">
                      {rec.description}
                    </p>
                  </div>
                  <Link
                    href={`/submit?recipe=${encodeURIComponent(rec.id)}`}
                    className="inline-flex items-center justify-center rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[12.5px] font-medium"
                  >
                    Use This Recipe ↗
                  </Link>
                </div>
              ))}
            </div>

            {userEmail && (
              <form
                onSubmit={handleSaveRecipe}
                className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-5 space-y-3 max-w-2xl"
              >
                <div className="font-eyebrow text-[#394982]">
                  CREATE REUSABLE TEAM RECIPE
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={rName}
                    onChange={(e) => setRName(e.target.value)}
                    placeholder="Recipe name (e.g. Healthcare Portal Check)"
                    className="rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                  />
                  <select
                    value={rCat}
                    onChange={(e) => setRCat(e.target.value as SiteCategory)}
                    className="rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                  >
                    <option value="landing">Landing page</option>
                    <option value="saas">SaaS</option>
                    <option value="webapp">Web app</option>
                    <option value="portfolio">Portfolio</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={rDesc}
                  onChange={(e) => setRDesc(e.target.value)}
                  placeholder="Short description of what this recipe checks"
                  className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                />
                <input
                  type="text"
                  value={rFocus}
                  onChange={(e) => setRFocus(e.target.value)}
                  placeholder="Default focus prompt sent to reviewer"
                  className="w-full rounded-[8px] border border-[#cbd0de] bg-[#faf9f4] px-3 py-2 text-[13px]"
                />
                <label className="flex items-center gap-2 text-[12.5px] text-[#4a5572]">
                  <input
                    type="checkbox"
                    checked={rPublic}
                    onChange={(e) => setRPublic(e.target.checked)}
                  />
                  Share recipe with community gallery
                </label>
                {rMsg && <p className="text-[12px] text-[#245c4b]">{rMsg}</p>}
                <button
                  type="submit"
                  disabled={rBusy}
                  className="rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2 text-[13px] font-medium cursor-pointer"
                >
                  {rBusy ? "Saving..." : "Save Custom Recipe"}
                </button>
              </form>
            )}
          </div>
        )}

        {/* TAB 6: BROWSER COMPANION EXTENSION */}
        {tab === "companion" && (
          <div className="rounded-[16px] border border-[#cbd0de] bg-[#fffefa] p-6 space-y-5 max-w-3xl">
            <div className="space-y-1.5">
              <div className="font-eyebrow text-[#394982]">
                CHROME / EDGE / BRAVE · MANIFEST V3 EXTENSION
              </div>
              <h2 className="editorial-h2 text-[28px] text-[#141b33]">
                SiteScope Browser Companion
              </h2>
              <p className="text-[14px] text-[#4a5572]">
                Spot a layout bug while browsing any site? Open a Quick Audit in one click or capture a screenshot note straight into your Website Change Inbox. Zero background tracking — it only activates on click.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <a
                href="/api/companion/download"
                className="inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13.5px] font-medium"
              >
                Download Chrome Extension (.zip) ↓
              </a>
              <Link
                href="/submit"
                className="rounded-full border border-[#cbd0de] px-4 py-2 text-[13px]"
              >
                Generate API Key for Captures ↗
              </Link>
            </div>

            <ol className="list-decimal pl-5 text-[13px] text-[#4a5572] space-y-1.5">
              <li>Download and unzip <code>sitescope-browser-companion.zip</code>.</li>
              <li>Open <code>chrome://extensions</code> and enable <strong>Developer mode</strong>.</li>
              <li>Click <strong>Load unpacked</strong> and select the extracted folder.</li>
              <li>Pin the extension, paste an optional SiteScope API key, and capture issues from any tab.</li>
            </ol>
          </div>
        )}
      </main>
    </div>
  );
}
