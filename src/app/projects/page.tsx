import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  listBatchesByEmail,
  listProjectsByEmail,
  listReportsByEmail,
} from "@/lib/storage";
import { ProjectsClient } from "@/components/ProjectsClient";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const session = await auth();
  const email = session?.user?.email ?? null;

  const [projects, reports, batches] = email
    ? await Promise.all([
        listProjectsByEmail(email),
        listReportsByEmail(email),
        listBatchesByEmail(email),
      ])
    : [[], [], []];

  return (
    <ProjectsClient
      userEmail={email}
      isAdmin={isAdminEmail(email)}
      initialProjects={projects}
      initialReports={reports}
      initialBatches={batches}
    />
  );
}
