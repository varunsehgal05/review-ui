import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { SAMPLE_REPORT } from "@/lib/seed-sample";
import {
  listAllReports,
  listPublicReports,
  listReportsByEmail,
  listSharedReportsForEmail,
} from "@/lib/storage";
import { CompareClient } from "@/components/CompareClient";
import type { ReportData } from "@/types/review";

export const dynamic = "force-dynamic";

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ left?: string; right?: string }>;
}) {
  const [session, params, publicReports] = await Promise.all([
    auth(),
    searchParams,
    listPublicReports(30),
  ]);

  const email = session?.user?.email ?? null;
  let userReports: ReportData[] = [];

  if (email) {
    if (isAdminEmail(email)) {
      userReports = await listAllReports(50);
    } else {
      const [own, shared] = await Promise.all([
        listReportsByEmail(email),
        listSharedReportsForEmail(email),
      ]);
      userReports = [...own, ...shared];
    }
  }

  const seen = new Set<string>();
  const available = [...userReports, ...publicReports, SAMPLE_REPORT].filter((r) => {
    if (seen.has(r.slug)) return false;
    seen.add(r.slug);
    return true;
  });

  const initialLeft =
    params.left && available.some((r) => r.slug === params.left)
      ? params.left
      : available[0]?.slug || SAMPLE_REPORT.slug;
  const initialRight =
    params.right && available.some((r) => r.slug === params.right)
      ? params.right
      : available[1]?.slug || available[0]?.slug || SAMPLE_REPORT.slug;

  return (
    <CompareClient
      reports={available}
      initialLeftSlug={initialLeft}
      initialRightSlug={initialRight}
    />
  );
}
