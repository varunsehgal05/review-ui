import { auth, hasGoogleAuth } from "@/lib/auth";
import { listReportsByEmail, listRequestsByEmail } from "@/lib/storage";
import { SubmitClient } from "@/components/SubmitClient";

export const dynamic = "force-dynamic";

export default async function SubmitPage({
  searchParams,
}: {
  searchParams: Promise<{
    magicToken?: string;
    rereviewUrl?: string;
    previousSlug?: string;
  }>;
}) {
  const session = await auth();
  const params = await searchParams;
  const email = session?.user?.email ?? null;

  const [requests, reports] = email
    ? await Promise.all([listRequestsByEmail(email), listReportsByEmail(email)])
    : [[], []];

  return (
    <SubmitClient
      userEmail={email}
      hasGoogleAuth={hasGoogleAuth}
      magicTokenFromUrl={params.magicToken}
      initialRequests={requests}
      initialReports={reports}
      initialRereviewUrl={params.rereviewUrl}
      initialRereviewSlug={params.previousSlug}
    />
  );
}
