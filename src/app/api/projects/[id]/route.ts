import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { verifySameOrigin } from "@/lib/security";
import {
  assignReportToProject,
  deleteProjectById,
  getProjectById,
  getReportBySlug,
  listBatchesByEmail,
  listReportsByEmail,
} from "@/lib/storage";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const project = await getProjectById(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  if (
    project.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const [reports, batches] = await Promise.all([
    listReportsByEmail(project.ownerEmail),
    listBatchesByEmail(project.ownerEmail),
  ]);

  const projectReports = reports.filter(
    (r) =>
      r.projectId === project.id ||
      (project.primaryDomain &&
        r.siteHost.toLowerCase() === project.primaryDomain.toLowerCase())
  );

  return NextResponse.json({
    project,
    reports: projectReports,
    batches: batches.filter((b) => b.projectId === project.id),
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const project = await getProjectById(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  if (
    project.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    assignReportSlug?: string;
    unassignReportSlug?: string;
  };

  if (body.assignReportSlug) {
    const rep = await getReportBySlug(body.assignReportSlug);
    if (!rep || (rep.ownerEmail.toLowerCase() !== email.toLowerCase() && !isAdminEmail(email))) {
      return NextResponse.json({ error: "Report not found or forbidden." }, { status: 404 });
    }
    await assignReportToProject(rep.slug, project.id);
    return NextResponse.json({ ok: true });
  }

  if (body.unassignReportSlug) {
    const rep = await getReportBySlug(body.unassignReportSlug);
    if (!rep || (rep.ownerEmail.toLowerCase() !== email.toLowerCase() && !isAdminEmail(email))) {
      return NextResponse.json({ error: "Report not found or forbidden." }, { status: 404 });
    }
    await assignReportToProject(rep.slug, undefined);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unsupported update action." }, { status: 400 });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const project = await getProjectById(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  if (
    project.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  await deleteProjectById(project.id);
  return NextResponse.json({ ok: true, id: project.id });
}
