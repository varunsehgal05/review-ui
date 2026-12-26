import { auth } from "@/lib/auth";
import { SAMPLE_REPORT } from "@/lib/seed-sample";
import { listPublicReports } from "@/lib/storage";
import { ExploreClient } from "@/components/ExploreClient";

export const dynamic = "force-dynamic";

export default async function ExplorePage() {
  const [session, publicReports] = await Promise.all([
    auth(),
    listPublicReports(48),
  ]);

  const seen = new Set<string>();
  const combined = [...publicReports, SAMPLE_REPORT].filter((r) => {
    if (seen.has(r.slug)) return false;
    seen.add(r.slug);
    return true;
  });

  return (
    <ExploreClient
      reports={combined}
      userEmail={session?.user?.email ?? null}
    />
  );
}
