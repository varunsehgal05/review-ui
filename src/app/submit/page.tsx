import { auth, hasGoogleAuth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  listReportsByEmail,
  listRequestsByEmail,
  listSharedReportsForEmail,
} from "@/lib/storage";
import { SubmitClient } from "@/components/SubmitClient";

export const dynamic = "force-dynamic";

export default async function SubmitPage({
  searchParams,
}: {
  searchParams: Promise<{
    magicToken?: string;
    rereviewUrl?: string;
    previousSlug?: string;
    callbackUrl?: string;
  }>;
}) {
  const session = await auth();
  const params = await searchParams;
  const email = session?.user?.email ?? null;

  const [requests, reports, sharedReports] = email
    ? await Promise.all([
        listRequestsByEmail(email),
        listReportsByEmail(email),
        listSharedReportsForEmail(email),
      ])
    : [[], [], []];

  return (
    <SubmitClient
      userEmail={email}
      userName={session?.user?.name ?? null}
      isAdmin={isAdminEmail(email)}
      hasGoogleAuth={hasGoogleAuth}
      magicTokenFromUrl={params.magicToken}
      callbackUrl={params.callbackUrl}
      initialRequests={requests}
      initialReports={reports}
      initialSharedReports={sharedReports}
      initialRereviewUrl={params.rereviewUrl}
      initialRereviewSlug={params.previousSlug}
    />
  );
}
