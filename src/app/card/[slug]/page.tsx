import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { BrandMark } from "@/components/BrandMark";
import { QualityCardCopy } from "@/components/QualityCardCopy";
import { getPublicAppUrl } from "@/lib/mailer";
import { SAMPLE_REPORT, SAMPLE_REPORT_SLUG } from "@/lib/seed-sample";
import { getReportBySlug } from "@/lib/storage";

export const dynamic = "force-dynamic";

export default async function QualityCardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await auth();
  const userEmail = session?.user?.email?.trim().toLowerCase() ?? null;

  const report =
    slug === SAMPLE_REPORT_SLUG ? SAMPLE_REPORT : await getReportBySlug(slug);
  if (!report) {
    notFound();
  }

  const visibility = report.visibility ?? "private";
  const isOwner = Boolean(
    userEmail && userEmail === report.ownerEmail.toLowerCase()
  );
  const isInvited = Boolean(
    userEmail &&
      (report.sharedWith ?? [])
        .map((e) => e.toLowerCase())
        .includes(userEmail)
  );
  const authorized =
    slug === SAMPLE_REPORT_SLUG ||
    visibility === "public" ||
    (visibility === "authenticated" && Boolean(userEmail)) ||
    isOwner ||
    isInvited ||
    isAdminEmail(userEmail);

  if (!authorized) {
    notFound();
  }

  const origin = getPublicAppUrl();
  const cardUrl = `${origin}/card/${report.slug}`;
  const badgeUrl = `${origin}/api/card/${report.slug}/badge.svg`;

  const d = report.diagnostics.scores?.desktopScore ?? 7;
  const m = report.diagnostics.scores?.mobileScore ?? 7;
  const ai = report.diagnostics.scores?.aiScore ?? 6;
  const grade = report.diagnostics.scores?.grade ?? "B";
  const pct = Math.min(100, Math.round(((d + m + (ai / 9) * 10) / 30) * 100));
  const a11yScore = report.diagnostics.a11yScorecard?.score;
  const secScore = report.diagnostics.securityAudit?.score;
  const coverage = report.diagnostics.auditCoverage?.coveragePct;
  const lcpSec = report.diagnostics.webVitals?.lcpMs
    ? (report.diagnostics.webVitals.lcpMs / 1000).toFixed(2)
    : (report.diagnostics.loadTimeMs / 1000).toFixed(2);
  const auditedDate = new Date(report.createdAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  return (
    <div className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      <header className="wrap-landing py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="no-underline">
          <BrandMark />
        </Link>
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <Link href={`/r/${report.slug}`} className="font-medium underline underline-offset-4">
            Open Full Report ↗
          </Link>
          <Link
            href="/submit"
            className="rounded-full bg-[#141b33] text-[#f5d565] px-4 py-1.5 font-medium"
          >
            Audit your site
          </Link>
        </div>
      </header>

      <main className="flex-1 wrap-landing py-10 sm:py-14">
        <div className="max-w-2xl mx-auto space-y-6">
          {slug !== SAMPLE_REPORT_SLUG && visibility !== "public" && (
            <div className="rounded-[12px] border border-[#cbd0de] bg-[#eef1f8] px-4 py-2.5 text-[12.5px] text-[#394982]">
              <strong>Private preview:</strong> This report is currently <code>{visibility}</code>. Open the{" "}
              <Link href={`/r/${report.slug}`} className="underline font-medium">
                full report → Share ↗
              </Link>{" "}
              and set visibility to <strong>Public</strong> before embedding this Quality Card on GitHub or LinkedIn.
            </div>
          )}
          <div className="rounded-[20px] border-2 border-[#141b33] bg-[#fffefa] overflow-hidden shadow-sm">
            <div className="bg-[#141b33] text-[#faf9f4] p-6 sm:p-7 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="font-mono-meta text-[11px] uppercase tracking-wider text-[#f5d565]">
                  SITESCOPE · VERIFIED QUALITY CARD (V{report.version})
                </div>
                <h1 className="editorial-h2 text-[28px] sm:text-[34px] text-[#faf9f4]">
                  {report.siteHost}
                </h1>
                <p className="text-[12.5px] text-[#cbd0de]">
                  Last audited: {auditedDate} · Category: {report.siteCategory.toUpperCase()}
                  {typeof coverage === "number" ? ` · Coverage ${coverage}%` : ""}
                </p>
              </div>

              <div className="rounded-[14px] border border-[#394982] bg-[#1e2645] px-5 py-3 text-center">
                <div className="font-mono-meta text-[10px] uppercase text-[#cbd0de]">
                  QUALITY GRADE
                </div>
                <div className="font-editorial text-[34px] leading-tight text-[#f5d565]">
                  {grade} · {pct}/100
                </div>
              </div>
            </div>

            {report.hero.heroImage && (
              <div className="border-b border-[#d4d8e4] bg-[#eef1f8]">
                <img
                  src={report.hero.heroImage}
                  alt={`Screenshot of ${report.siteHost}`}
                  className="w-full max-h-[280px] object-cover object-top"
                />
              </div>
            )}

            <div className="p-6 space-y-5">
              <p className="text-[15px] leading-[1.6] text-[#141b33]">
                {report.hero.lead}
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    Desktop UX
                  </div>
                  <div className="font-editorial text-[24px]">{d}/10</div>
                </div>
                <div className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    Mobile UX
                  </div>
                  <div className="font-editorial text-[24px]">{m}/10</div>
                </div>
                <div className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    LCP Speed
                  </div>
                  <div className="font-editorial text-[24px]">{lcpSec}s</div>
                </div>
                <div className="rounded-[12px] border border-[#dce1ee] bg-[#faf9f4] p-3">
                  <div className="font-mono-meta text-[10px] uppercase text-[#4a5572]">
                    {typeof a11yScore === "number" ? "Accessibility" : "AI Access"}
                  </div>
                  <div className="font-editorial text-[24px]">
                    {typeof a11yScore === "number" ? `${a11yScore}/100` : `${ai}/9`}
                  </div>
                </div>
              </div>

              <div className="rounded-[10px] border border-[#e5e8f1] bg-[#eef1f8]/60 p-3.5 text-[12px] text-[#4a5572] space-y-1">
                <div>
                  <strong>Scope &amp; Limitations Notice:</strong> This card reflects an automated Chromium inspection ({report.diagnostics.environmentManifest?.desktopViewport || "1440×900"} &amp; {report.diagnostics.environmentManifest?.mobileViewport || "390×844"}) captured on {auditedDate}.
                  {typeof secScore === "number" ? ` HTTP hygiene score observed: ${secScore}/100.` : ""} It does not constitute a permanent accessibility or security compliance certification.
                </div>
              </div>
            </div>
          </div>

          <QualityCardCopy
            badgeUrl={badgeUrl}
            cardUrl={cardUrl}
            siteTitle={report.siteTitle}
          />
        </div>
      </main>
    </div>
  );
}
