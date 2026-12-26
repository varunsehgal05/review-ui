"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn, signOut } from "next-auth/react";
import { BrandMark } from "@/components/BrandMark";
import type {
  ReportData,
  ReviewRequestRecord,
  SiteCategory,
} from "@/types/review";

interface SubmitClientProps {
  userEmail: string | null;
  hasGoogleAuth: boolean;
  magicTokenFromUrl?: string;
  initialRequests: ReviewRequestRecord[];
  initialReports: ReportData[];
  initialRereviewUrl?: string;
  initialRereviewSlug?: string;
}

const CATEGORIES: Array<{ value: SiteCategory; label: string }> = [
  { value: "portfolio", label: "Portfolio" },
  { value: "saas", label: "SaaS" },
  { value: "landing", label: "Landing page" },
  { value: "webapp", label: "Web app" },
  { value: "other", label: "Any site" },
];

export function SubmitClient({
  userEmail,
  hasGoogleAuth,
  magicTokenFromUrl,
  initialRequests,
  initialReports,
  initialRereviewUrl = "",
  initialRereviewSlug,
}: SubmitClientProps) {
  const router = useRouter();

  const [emailInput, setEmailInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [magicStatus, setMagicStatus] = useState<{
    message: string;
    devLink?: string;
  } | null>(null);

  const [url, setUrl] = useState(initialRereviewUrl);
  const [siteCategory, setSiteCategory] = useState<SiteCategory>("portfolio");
  const [targetRole, setTargetRole] = useState("");
  const [focusQuestion, setFocusQuestion] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [requests, setRequests] = useState<ReviewRequestRecord[]>(initialRequests);
  const [reports, setReports] = useState<ReportData[]>(initialReports);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(() => {
    const running = initialRequests.find(
      (r) => r.status === "New" || r.status === "Reviewing"
    );
    return running?.id ?? null;
  });

  useEffect(() => {
    if (!magicTokenFromUrl || userEmail) return;
    let cancelled = false;
    (async () => {
      setAuthBusy(true);
      const res = await signIn("email-link", {
        token: magicTokenFromUrl,
        redirect: false,
      });
      if (!cancelled) {
        if (res?.error) {
          setAuthError("That sign-in link has expired or was already used.");
          setAuthBusy(false);
        } else {
          router.replace("/submit");
          router.refresh();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [magicTokenFromUrl, userEmail, router]);

  useEffect(() => {
    if (!activeRequestId || !userEmail) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/reviews/${activeRequestId}`);
        if (!res.ok) return;
        const data = (await res.json()) as { request: ReviewRequestRecord };
        const updated = data.request;

        setRequests((prev) => {
          const exists = prev.some((r) => r.id === updated.id);
          return exists
            ? prev.map((r) => (r.id === updated.id ? updated : r))
            : [updated, ...prev];
        });

        if (updated.status === "Completed" && updated.reportSlug) {
          setActiveRequestId(null);
          const listRes = await fetch("/api/reviews");
          if (listRes.ok) {
            const listData = (await listRes.json()) as {
              requests: ReviewRequestRecord[];
              reports: ReportData[];
            };
            setRequests(listData.requests);
            setReports(listData.reports);
          }
          router.push(`/r/${updated.reportSlug}`);
        } else if (updated.status === "Failed") {
          setActiveRequestId(null);
        }
      } catch {
        // retry on next tick
      }
    }, 1200);

    return () => clearInterval(timer);
  }, [activeRequestId, userEmail, router]);

  async function handleGoogleSignIn() {
    setAuthError(null);
    setAuthBusy(true);
    if (hasGoogleAuth) {
      await signIn("google", { callbackUrl: "/submit" });
      return;
    }
    const res = await signIn("email-link", {
      mode: "demo-google",
      demoEmail: "varun@sitescope.local",
      redirect: false,
    });
    if (res?.error) {
      setAuthError("Could not complete local Google sign-in.");
      setAuthBusy(false);
    } else {
      router.refresh();
    }
  }

  async function handleMagicLinkSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setMagicStatus(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailInput }),
      });
      const data = (await res.json()) as {
        error?: string;
        message?: string;
        devLink?: string;
      };
      if (!res.ok) {
        setAuthError(data.error || "Could not send sign-in link.");
      } else {
        setMagicStatus({
          message: data.message || "Sign-in link created.",
          devLink: data.devLink,
        });
      }
    } catch {
      setAuthError("Network error while creating sign-in link.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          siteCategory,
          targetRole,
          focusQuestion,
          previousReportSlug: initialRereviewSlug,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        request?: ReviewRequestRecord;
      };
      if (!res.ok || !data.request) {
        setFormError(data.error || "Could not start review.");
        return;
      }
      setRequests((prev) => [data.request!, ...prev]);
      if (data.request.status === "Completed" && data.request.reportSlug) {
        router.push(`/r/${data.request.reportSlug}`);
        return;
      }
      setActiveRequestId(data.request.id);
      setFocusQuestion("");
    } catch {
      setFormError("Could not submit review request.");
    } finally {
      setSubmitting(false);
    }
  }

  const activeJob = requests.find((r) => r.id === activeRequestId);

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-[23px] border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="no-underline">
          <BrandMark />
        </Link>

        <div className="flex items-center gap-6 text-[14px]">
          <Link
            href="/r/portfolio-review-varun-sehgal#review"
            className="hover:underline underline-offset-4"
          >
            Sample report ↗
          </Link>
          {userEmail && (
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/submit" })}
              className="text-[#4a5572] hover:text-[#141b33] underline underline-offset-4 cursor-pointer"
            >
              Sign out
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 wrap-landing py-14 lg:py-20">
        {!userEmail ? (
          <div className="max-w-[440px] mx-auto pt-6 border-t-2 border-[#141b33] space-y-6">
            <div className="space-y-3">
              <p className="font-eyebrow text-[#394982]">
                OPEN PILOT · 01 OF 02
              </p>
              <h1 className="editorial-h1 text-[44px] text-[#141b33]">
                Sign in to <em className="editorial-em">start a review.</em>
              </h1>
              <p className="text-[15px] leading-[1.6] text-[#4a5572]">
                Sign in to submit any website URL or open your past reports.
                Reports stay private to your account.
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded-[10px] border border-[#963c29]/30 bg-[#963c29]/5 px-4 py-3 text-[14px] text-[#963c29]"
              >
                {authError}
              </div>
            )}

            <button
              type="button"
              disabled={authBusy}
              onClick={handleGoogleSignIn}
              className="w-full rounded-full border border-[#141b33] bg-[#fffefa] px-5 py-3 text-[15px] font-medium text-[#141b33] hover:bg-[#eef1f8] transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
            >
              <span>
                {hasGoogleAuth
                  ? "Continue with Google"
                  : "Continue with Google (Local Dev Account)"}
              </span>
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[#d4d8e4]" />
              <span className="mx-3 font-mono-meta text-[11px] uppercase tracking-wider text-[#4a5572]">
                or use an email link
              </span>
              <div className="flex-grow border-t border-[#d4d8e4]" />
            </div>

            <form onSubmit={handleMagicLinkSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-email"
                  className="block font-eyebrow text-[#394982]"
                >
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                />
              </div>

              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-full bg-[#141b33] px-6 py-3 text-[15px] font-medium text-[#faf9f4] hover:bg-[#1f2a4d] transition-colors cursor-pointer disabled:opacity-60"
              >
                {authBusy ? "Preparing link..." : "Send sign-in link"}
              </button>
            </form>

            {magicStatus && (
              <div className="rounded-[12px] border border-[#b9c3dc] bg-[#e8ecf5] p-4 space-y-2 text-[14px]">
                <p className="text-[#141b33] font-medium">{magicStatus.message}</p>
                {magicStatus.devLink && (
                  <a
                    href={magicStatus.devLink}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#141b33] text-[#f5d565] px-4 py-2 text-[13px] font-medium"
                  >
                    Verify email & sign in ↗
                  </a>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5 space-y-8">
              <div className="space-y-4">
                <p className="font-eyebrow text-[#394982]">
                  SITE REVIEW / 02 OF 02
                </p>
                <h1 className="editorial-h1 text-[48px] sm:text-[58px] text-[#141b33]">
                  Share your <em className="editorial-em">work.</em>
                </h1>
                <p className="text-[16px] leading-[1.6] text-[#4a5572]">
                  Paste any live URL. Headless Chromium opens the site across
                  Desktop (1440×900) and Mobile (390×844), checks keyboard and
                  accessibility, compares 4 AI crawl modes, and builds your
                  annotated report.
                </p>
              </div>

              {activeJob && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-[14px] border border-[#394982] bg-[#e8ecf5] p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-eyebrow text-[#394982]">
                      LIVE AUDIT · {activeJob.status}
                    </span>
                    <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#e36d43] animate-pulse" />
                  </div>
                  <div className="font-editorial text-[22px] text-[#141b33] break-all">
                    {activeJob.url}
                  </div>
                  <p className="text-[14px] text-[#4a5572]">
                    {activeJob.progressStage}…
                  </p>
                </div>
              )}

              {requests.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-[#d4d8e4]">
                  <h2 className="font-eyebrow text-[#394982]">
                    Your review history ({requests.length})
                  </h2>
                  <div className="space-y-2.5">
                    {requests.slice(0, 6).map((req) => {
                      const matchedReport = reports.find(
                        (rep) => rep.slug === req.reportSlug
                      );
                      return (
                        <div
                          key={req.id}
                          className="rounded-[12px] border border-[#d4d8e4] bg-[#fffefa] p-4 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-[14px] font-medium text-[#141b33] truncate">
                              {req.url}
                            </div>
                            <div className="font-mono-meta text-[11px] text-[#4a5572]">
                              {req.siteCategory.toUpperCase()} · v{req.version} ·{" "}
                              {req.status === "Completed"
                                ? "Review complete"
                                : req.status === "Failed"
                                  ? req.errorMessage || "Failed"
                                  : req.progressStage}
                            </div>
                          </div>

                          {req.status === "Completed" && req.reportSlug && (
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/r/${req.reportSlug}`}
                                className="rounded-full bg-[#141b33] text-[#f5d565] px-3.5 py-1.5 text-[12px] font-medium hover:bg-[#1f2a4d]"
                              >
                                Open report ↗
                              </Link>
                              {matchedReport && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUrl(matchedReport.targetUrl);
                                    setSiteCategory(matchedReport.siteCategory);
                                    setTargetRole(matchedReport.targetRole);
                                  }}
                                  className="rounded-full border border-[#cbd0de] px-3 py-1.5 text-[12px] text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
                                >
                                  Fill URL
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-7">
              <form
                onSubmit={handleReviewSubmit}
                className="rounded-[18px] border border-[#cbd0de] bg-[#fffefa] p-6 sm:p-9 space-y-6 shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#e5e8f1]">
                  <span className="font-eyebrow text-[#394982]">
                    {initialRereviewSlug
                      ? "FOLLOW-UP RE-REVIEW"
                      : "NEW SITE AUDIT"}
                  </span>
                  <span className="font-mono-meta text-[12px] text-[#4a5572]">
                    Signed in as {userEmail}
                  </span>
                </div>

                {formError && (
                  <div
                    role="alert"
                    className="rounded-[10px] border border-[#963c29]/30 bg-[#963c29]/5 px-4 py-3 text-[14px] text-[#963c29]"
                  >
                    {formError}
                  </div>
                )}

                <div className="space-y-2">
                  <label
                    htmlFor="site-url"
                    className="block font-eyebrow text-[#394982]"
                  >
                    Website URL
                  </label>
                  <input
                    id="site-url"
                    name="url"
                    type="text"
                    required
                    maxLength={500}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://your-site.com"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                  />
                </div>

                <div className="space-y-2">
                  <span className="block font-eyebrow text-[#394982]">
                    Site type
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {CATEGORIES.map((cat) => {
                      const active = siteCategory === cat.value;
                      return (
                        <button
                          key={cat.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSiteCategory(cat.value)}
                          className={`rounded-full px-4 py-1.5 text-[13px] font-medium border transition-colors cursor-pointer ${
                            active
                              ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                              : "bg-[#faf9f4] text-[#141b33] border-[#cbd0de] hover:bg-[#eef1f8]"
                          }`}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="target-role"
                    className="block font-eyebrow text-[#394982]"
                  >
                    Target role or audience
                  </label>
                  <input
                    id="target-role"
                    name="role"
                    type="text"
                    maxLength={80}
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value)}
                    placeholder="e.g. Product designer, Hiring manager, or B2B teams"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                  />
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="focus-question"
                    className="block font-eyebrow text-[#394982]"
                  >
                    What should we focus on? (Optional)
                  </label>
                  <textarea
                    id="focus-question"
                    name="focus"
                    rows={4}
                    maxLength={500}
                    value={focusQuestion}
                    onChange={(e) => setFocusQuestion(e.target.value)}
                    placeholder="Is my contribution clear in the first case study? Does the pricing section make sense?"
                    className="w-full rounded-[10px] border border-[#cbd0de] bg-[#faf9f4] px-4 py-3 text-[15px] text-[#141b33] placeholder:text-[#8690a9]"
                  />
                </div>

                <div className="pt-2 flex flex-wrap items-center justify-between gap-4">
                  <p className="text-[13px] text-[#4a5572]">
                    Playwright opens the live site and runs dual-lens checks.
                  </p>
                  <button
                    type="submit"
                    disabled={submitting || Boolean(activeJob)}
                    className="inline-flex items-center gap-2 rounded-full bg-[#141b33] px-7 py-3.5 text-[15px] font-medium text-[#faf9f4] hover:bg-[#1f2a4d] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <span>
                      {submitting || activeJob
                        ? "Analyzing live site..."
                        : "Submit request"}
                    </span>
                    <span className="text-[#f5d565]" aria-hidden="true">
                      →
                    </span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
