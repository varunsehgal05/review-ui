import {
  allowDemoAuth,
  auth,
  hasFirebaseGoogleAuth,
  hasGoogleAuth,
} from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  listApiKeysByEmail,
  listBatchesByEmail,
  listMonitorsByEmail,
  listProjectsByEmail,
  listReportsByEmail,
  listRequestsByEmail,
  listSharedReportsForEmail,
  listUserWebhooksByEmail,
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
    mode?: string;
    projectId?: string;
  }>;
}) {
  const session = await auth();
  const params = await searchParams;
  const email = session?.user?.email ?? null;

  const [requests, rawReports, sharedReports, monitors, apiKeys, projects, batches, rawWebhooks] = email
    ? await Promise.all([
        listRequestsByEmail(email),
        listReportsByEmail(email),
        listSharedReportsForEmail(email),
        listMonitorsByEmail(email),
        listApiKeysByEmail(email),
        listProjectsByEmail(email),
        listBatchesByEmail(email),
        listUserWebhooksByEmail(email),
      ])
    : [[], [], [], [], [], [], [], []];

  const webhooks = rawWebhooks.map((w) => ({
    id: w.id,
    ownerEmail: w.ownerEmail,
    label: w.label,
    targetUrl: w.targetUrl,
    secretPreview: w.secretPreview,
    events: w.events,
    enabled: w.enabled,
    lastDeliveredAt: w.lastDeliveredAt,
    lastStatus: w.lastStatus,
    lastError: w.lastError,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  }));

  const activeIds = new Set(requests.map((r) => r.id));
  const activeSlugs = new Set(requests.map((r) => r.reportSlug).filter(Boolean));
  const reports = rawReports.filter(
    (rep) => activeIds.has(rep.id) || activeSlugs.has(rep.slug)
  );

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
      initialWebhooks={webhooks}
      initialProjects={projects}
      initialBatches={batches}
      initialProjectId={params.projectId}
      initialSubmitMode={params.mode === "batch" ? "batch" : "single"}
      initialRereviewUrl={params.rereviewUrl || params.url}
      initialRereviewSlug={params.previousSlug}
      initialAuditDepth={params.auditDepth === "standard" ? "standard" : "full"}
    />
  );
}
