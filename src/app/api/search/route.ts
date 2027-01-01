import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getDomainShortLabel } from "@/lib/leaderboard";
import { checkSafeText } from "@/lib/moderation";
import {
  listLeaderboardEntries,
  listPublicReports,
  listReportsByEmail,
} from "@/lib/storage";

const QUICK_PAGES = [
  { title: "Home · SiteScope", subtitle: "Landing & quick audit", href: "/" },
  { title: "Priority Dashboard", subtitle: "What should I fix next? Issues, monitors & RUM", href: "/dashboard" },
  { title: "Fleet & Continuous Guardian", subtitle: "Website Fleet, Journey Monitors, Change Inbox, Release Guardian & Chrome Companion", href: "/fleet" },
  { title: "Review Desk · Submit a Site", subtitle: "Launch a full A–Z, Audit Recipe, Safe Mode, or Batch audit", href: "/submit" },
  { title: "Audit Projects & Batches", subtitle: "Group page audits & monitor batch progress", href: "/projects" },
  { title: "Usage & Quotas", subtitle: "Rate limits, concurrent slots & Redis status", href: "/usage" },
  { title: "Domain Leaderboard 🏆", subtitle: "Ranked portfolios & 1,000-pt leaderboard", href: "/leaderboard" },
  { title: "Explore Gallery", subtitle: "Browse public dual-lens site reviews", href: "/explore" },
  { title: "Compare Two Sites ⇄", subtitle: "Side-by-side UX, Vitals & AI comparison", href: "/compare" },
  { title: "My Creator Profile", subtitle: "Followers, following, bio & showcase", href: "/profile" },
  { title: "Settings ⚙", subtitle: "Language, search, defaults & email alerts", href: "/settings" },
  { title: "Sample Report", subtitle: "Built-in annotated report showcase", href: "/r/portfolio-review-varun-sehgal#review" },
];

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawQuery = (searchParams.get("q") || "").trim().slice(0, 120);

  if (rawQuery) {
    const safe = checkSafeText(rawQuery, "search query");
    if (!safe.safe) {
      return NextResponse.json({ error: safe.reason }, { status: 400 });
    }
  }

  const q = rawQuery.toLowerCase();
  const session = await auth();
  const userEmail = session?.user?.email?.trim().toLowerCase() ?? null;

  const [publicReports, leaderboardEntries, ownReports] = await Promise.all([
    listPublicReports(60),
    listLeaderboardEntries(100),
    userEmail ? listReportsByEmail(userEmail) : Promise.resolve([]),
  ]);

  const seenSlugs = new Set<string>();
  const combinedReports = [...ownReports, ...publicReports].filter((r) => {
    if (seenSlugs.has(r.slug)) return false;
    seenSlugs.add(r.slug);
    return true;
  });

  const matchingPages = (
    q
      ? QUICK_PAGES.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.subtitle.toLowerCase().includes(q) ||
            p.href.toLowerCase().includes(q)
        )
      : QUICK_PAGES
  ).slice(0, 5);

  const matchingReviews = combinedReports
    .filter((r) => {
      if (!q) return true;
      return (
        r.siteTitle.toLowerCase().includes(q) ||
        r.siteHost.toLowerCase().includes(q) ||
        r.hero.lead.toLowerCase().includes(q) ||
        r.targetRole.toLowerCase().includes(q) ||
        r.siteCategory.toLowerCase().includes(q)
      );
    })
    .slice(0, 5)
    .map((r) => ({
      slug: r.slug,
      siteTitle: r.siteTitle,
      siteHost: r.siteHost,
      grade: r.diagnostics.scores?.grade ?? "B",
      category: r.siteCategory,
      href: `/r/${r.slug}`,
    }));

  const matchingLeaderboard = leaderboardEntries
    .filter((e) => {
      if (!q) return true;
      return (
        e.headline.toLowerCase().includes(q) ||
        e.siteHost.toLowerCase().includes(q) ||
        e.ownerName.toLowerCase().includes(q) ||
        e.ownerHandle.toLowerCase().includes(q) ||
        getDomainShortLabel(e.domain).toLowerCase().includes(q)
      );
    })
    .slice(0, 5)
    .map((e) => ({
      id: e.id,
      headline: e.headline,
      ownerName: e.ownerName,
      ownerHandle: e.ownerHandle,
      points: e.points,
      domainLabel: getDomainShortLabel(e.domain),
      href: `/r/${e.reportSlug}`,
    }));

  const seenHandles = new Set<string>();
  const matchingCreators = leaderboardEntries
    .filter((e) => {
      if (seenHandles.has(e.ownerHandle)) return false;
      seenHandles.add(e.ownerHandle);
      if (!q) return true;
      return (
        e.ownerName.toLowerCase().includes(q) ||
        e.ownerHandle.toLowerCase().includes(q) ||
        e.roleTag.toLowerCase().includes(q)
      );
    })
    .slice(0, 4)
    .map((e) => ({
      handle: e.ownerHandle,
      name: e.ownerName,
      domainLabel: getDomainShortLabel(e.domain),
      href: `/u/${e.ownerHandle}`,
    }));

  return NextResponse.json({
    pages: matchingPages,
    reviews: matchingReviews,
    leaderboard: matchingLeaderboard,
    creators: matchingCreators,
  });
}
