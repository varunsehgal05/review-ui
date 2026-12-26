import {
  allowDemoAuth,
  auth,
  hasFirebaseGoogleAuth,
  hasGoogleAuth,
} from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  listApiKeysByEmail,
  listMonitorsByEmail,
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
    url?: string;
    previousSlug?: string;
    callbackUrl?: string;
    auditDepth?: string;
  }>;
}) {
  const session = await auth();
  const params = await searchParams;
  const email = session?.user?.email ?? null;

  const [requests, reports, sharedReports, monitors, apiKeys] = email
    ? await Promise.all([
        listRequestsByEmail(email),
        listReportsByEmail(email),
        listSharedReportsForEmail(email),
        listMonitorsByEmail(email),
        listApiKeysByEmail(email),
      ])
    : [[], [], [], [], []];

  return (
    <SubmitClient
      userEmail={email}
      userName={session?.user?.name ?? null}
      isAdmin={isAdminEmail(email)}
      hasGoogleAuth={hasGoogleAuth}
      hasFirebaseGoogleAuth={hasFirebaseGoogleAuth}
      allowDemoAuth={allowDemoAuth}
      magicTokenFromUrl={params.magicToken}
      callbackUrl={params.callbackUrl}
      initialRequests={requests}
      initialReports={reports}
      initialSharedReports={sharedReports}
      initialMonitors={monitors}
      initialApiKeys={apiKeys}
      initialRereviewUrl={params.rereviewUrl || params.url}
      initialRereviewSlug={params.previousSlug}
      initialAuditDepth={params.auditDepth === "standard" ? "standard" : "full"}
    />
  );
}
