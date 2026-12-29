import { getMongoDb } from "@/lib/mongo";
import type { CategoryBenchmarkSummary, ReportData, SiteCategory } from "@/types/review";

const BASELINE_MEDIANS: Record<
  SiteCategory,
  { desktopScore: number; mobileScore: number; aiScore: number; lcpMs: number }
> = {
  portfolio: { desktopScore: 7.4, mobileScore: 7.0, aiScore: 5.5, lcpMs: 2200 },
  saas: { desktopScore: 7.8, mobileScore: 7.5, aiScore: 6.2, lcpMs: 1900 },
  landing: { desktopScore: 7.6, mobileScore: 7.4, aiScore: 6.0, lcpMs: 2000 },
  webapp: { desktopScore: 7.2, mobileScore: 6.9, aiScore: 4.5, lcpMs: 2400 },
  other: { desktopScore: 7.2, mobileScore: 7.0, aiScore: 5.2, lcpMs: 2100 },
};

function computePercentile(value: number, peers: number[]): number {
  if (peers.length === 0) return 50;
  const beaten = peers.filter((p) => p <= value).length;
  return Math.max(5, Math.min(99, Math.round((beaten / peers.length) * 100)));
}

function medianOf(sorted: number[], fallback: number): number {
  if (sorted.length === 0) return fallback;
  return Number(sorted[Math.floor(sorted.length / 2)].toFixed(1));
}

export async function computeCategoryBenchmark(params: {
  category: SiteCategory;
  desktopScore: number;
  mobileScore: number;
  aiScore: number;
  lcpMs: number;
}): Promise<CategoryBenchmarkSummary> {
  const { category, desktopScore, mobileScore, aiScore, lcpMs } = params;
  const baseline = BASELINE_MEDIANS[category] ?? BASELINE_MEDIANS.other;

  const mongo = await getMongoDb().catch(() => null);
  let peerDocs: Array<Pick<ReportData, "diagnostics">> = [];
  if (mongo) {
    peerDocs = await mongo
      .collection<ReportData>("sitescope_reports")
      .find(
        { siteCategory: category, "diagnostics.scores": { $exists: true } },
        { projection: { _id: 0, "diagnostics.scores": 1, "diagnostics.webVitals.lcpMs": 1 } }
      )
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray()
      .catch(() => []);
  }

  const MIN_COHORT_SIZE = 5;
  if (peerDocs.length >= MIN_COHORT_SIZE) {
    const desktops = peerDocs
      .map((d) => d.diagnostics.scores?.desktopScore)
      .filter((v): v is number => typeof v === "number")
      .sort((a, b) => a - b);
    const mobiles = peerDocs
      .map((d) => d.diagnostics.scores?.mobileScore)
      .filter((v): v is number => typeof v === "number")
      .sort((a, b) => a - b);
    const ais = peerDocs
      .map((d) => d.diagnostics.scores?.aiScore)
      .filter((v): v is number => typeof v === "number")
      .sort((a, b) => a - b);
    const lcps = peerDocs
      .map((d) => d.diagnostics.webVitals?.lcpMs)
      .filter((v): v is number => typeof v === "number" && v > 0)
      .sort((a, b) => a - b);

    const desktopPercentile = computePercentile(desktopScore, desktops);
    const mobilePercentile = computePercentile(mobileScore, mobiles);
    const aiPercentile = computePercentile(aiScore, ais);
    const medD = medianOf(desktops, baseline.desktopScore);

    return {
      category,
      sampleSize: peerDocs.length,
      source: "live_cohort",
      desktopPercentile,
      mobilePercentile,
      aiPercentile,
      categoryMedians: {
        desktopScore: medD,
        mobileScore: medianOf(mobiles, baseline.mobileScore),
        aiScore: medianOf(ais, baseline.aiScore),
        lcpMs: Math.round(medianOf(lcps, baseline.lcpMs)),
      },
      headline: `Your Desktop UX (${desktopScore}/10) ranks in the ${desktopPercentile}th percentile of ${peerDocs.length} ${category} audits (cohort median ${medD}/10).`,
    };
  }

  const estDesktopPct = Math.max(10, Math.min(98, Math.round(50 + (desktopScore - baseline.desktopScore) * 14)));
  const estMobilePct = Math.max(10, Math.min(98, Math.round(50 + (mobileScore - baseline.mobileScore) * 14)));
  const estAiPct = Math.max(10, Math.min(98, Math.round(50 + (aiScore - baseline.aiScore) * 12)));

  return {
    category,
    sampleSize: peerDocs.length,
    source: "baseline_reference",
    desktopPercentile: estDesktopPct,
    mobilePercentile: estMobilePct,
    aiPercentile: estAiPct,
    categoryMedians: baseline,
    headline: `Compared against ${category} baseline medians (Desktop ${baseline.desktopScore}/10 · Mobile ${baseline.mobileScore}/10 · AI ${baseline.aiScore}/9). Live cohort percentiles activate automatically at ${MIN_COHORT_SIZE}+ audits in this category.`,
  };
}
