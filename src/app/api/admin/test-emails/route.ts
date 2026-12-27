import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ADMIN_EMAIL, isAdminEmail } from "@/lib/admin";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import { verifySameOrigin } from "@/lib/security";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const session = await auth();
  const userEmail = session?.user?.email?.trim().toLowerCase();
  if (!isAdminEmail(userEmail)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  if (!hasEmailDelivery()) {
    return NextResponse.json(
      { error: "Email delivery is not configured (missing GMAIL_APP_PASSWORD / EMAIL_SERVER / RESEND_API_KEY)." },
      { status: 503 }
    );
  }

  let body: { recipient?: string } = {};
  try {
    body = (await request.json()) as { recipient?: string };
  } catch {
    body = {};
  }

  const rawRecipient = (body.recipient || "").trim().toLowerCase();
  const recipient = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawRecipient)
    ? rawRecipient
    : ADMIN_EMAIL;

  const appUrl = getPublicAppUrl(request.headers.get("origin"));
  const sampleReportUrl = `${appUrl}/r/portfolio-review-varun-sehgal#review`;
  const leaderboardUrl = `${appUrl}/leaderboard`;
  const timestamp = new Date().toISOString();

  const templates = [
    {
      id: "magic_link",
      label: "1. Sign-In Magic Link",
      subject: "[SiteScope Test 1/6] Your sign-in link for SiteScope",
      text: `Sign in to SiteScope using this one-time test link: ${appUrl}/submit\nTimestamp: ${timestamp}`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "EMAIL TEST 1 OF 6 · ACCOUNT SIGN-IN",
        title: "Your SiteScope sign-in link",
        paragraphs: [
          "This test confirms authentication & magic-link sign-in emails are delivering cleanly.",
          `Sent at ${timestamp}`,
        ],
        ctaLabel: "Open SiteScope Desk →",
        ctaUrl: `${appUrl}/submit`,
      }),
    },
    {
      id: "review_completed",
      label: "2. Audit Completed Report Ready",
      subject: "[SiteScope Test 2/6] Your SiteScope review is ready: Varun Sehgal Portfolio",
      text: `Your SiteScope audit is ready! View your dual-lens report, pin hover notes, and ATS breakdown: ${sampleReportUrl}`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "EMAIL TEST 2 OF 6 · AUDIT COMPLETE",
        title: "Your SiteScope review is ready",
        paragraphs: [
          "Even if you close the tab mid-audit, SiteScope finishes in the background and mails you as soon as the report is published.",
        ],
        highlightBox: [
          { label: "Target Site", value: "varunsehgal.runs-on.dev" },
          { label: "Grade & Points", value: "Grade A · 845 / 1000 Leaderboard Pts" },
          { label: "Recipient", value: recipient },
        ],
        ctaLabel: "Open Full Report →",
        ctaUrl: sampleReportUrl,
      }),
    },
    {
      id: "review_failed",
      label: "3. Audit Failed Alert",
      subject: "[SiteScope Test 3/6] SiteScope review failed alert check",
      text: `This test confirms failure alerts arrive cleanly when a target URL blocks headless browsers or times out.\nReview Desk: ${appUrl}/submit`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "EMAIL TEST 3 OF 6 · FAILURE NOTIFICATION",
        title: "Sample audit failure alert",
        paragraphs: [
          "This confirms background error alerts deliver properly to users if an unreachable URL or timeout occurs.",
        ],
        highlightBox: [
          { label: "Target URL", value: "https://example.com" },
          { label: "Status", value: "Test Delivery Verification OK" },
        ],
        ctaLabel: "Back to Review Desk →",
        ctaUrl: `${appUrl}/submit`,
      }),
    },
    {
      id: "report_shared",
      label: "4. Shared Review Invitation",
      subject: "[SiteScope Test 4/6] Varun Sehgal shared a SiteScope review with you",
      text: `You were invited to inspect a SiteScope portfolio & UX audit: ${sampleReportUrl}`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "EMAIL TEST 4 OF 6 · REPORT SHARED",
        title: "Someone shared a SiteScope review with you",
        paragraphs: [
          "This confirms invited collaborators receive direct email links to inspect shared private reports.",
        ],
        ctaLabel: "Inspect Shared Report →",
        ctaUrl: sampleReportUrl,
      }),
    },
    {
      id: "note_comment",
      label: "5. Design Note Comment Alert",
      subject: "[SiteScope Test 5/6] New comment on Note 01 of your SiteScope report",
      text: `A teammate left feedback on Note 01 of your report: ${sampleReportUrl}`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "EMAIL TEST 5 OF 6 · DISCUSSION ALERT",
        title: "New comment on Design Note 01",
        paragraphs: [
          '"Loved the spotlight OS UX — consider adding staggered fade-in animations on project cards."',
        ],
        ctaLabel: "Reply on Report →",
        ctaUrl: sampleReportUrl,
      }),
    },
    {
      id: "feedback_inbox",
      label: "6. User Feedback / Leaderboard Digest",
      subject: "[SiteScope Test 6/6] Admin feedback inbox & leaderboard notification",
      text: `User feedback & leaderboard status notification test.\nAdmin Desk: ${appUrl}/admin\nLeaderboard: ${leaderboardUrl}`,
      html: renderSiteScopeEmailHtml({
        eyebrow: "EMAIL TEST 6 OF 6 · ADMIN & LEADERBOARD",
        title: "Feedback inbox & domain leaderboard alert",
        paragraphs: [
          "All 6 SiteScope transactional email pipelines have been tested and delivered from sitescope.review@gmail.com.",
        ],
        highlightBox: [
          { label: "Verified Mailer", value: "sitescope.review@gmail.com" },
          { label: "Target Inbox", value: recipient },
        ],
        ctaLabel: "Open Admin Desk →",
        ctaUrl: `${appUrl}/admin`,
      }),
    },
  ];

  const results: Array<{
    id: string;
    label: string;
    sent: boolean;
    provider?: string;
    error?: string;
  }> = [];

  for (const tpl of templates) {
    const res = await sendNotificationEmail({
      to: recipient,
      subject: tpl.subject,
      text: tpl.text,
      html: tpl.html,
    });
    results.push({
      id: tpl.id,
      label: tpl.label,
      sent: res.sent,
      provider: res.provider,
      error: res.error,
    });
  }

  const sentCount = results.filter((r) => r.sent).length;
  return NextResponse.json({
    ok: sentCount === results.length,
    recipient,
    sentCount,
    totalCount: results.length,
    results,
  });
}
