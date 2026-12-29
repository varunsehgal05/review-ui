import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { checkSafeText } from "@/lib/moderation";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import { getReportBySlug, saveReport } from "@/lib/storage";
import type { IssueManagementMeta } from "@/types/review";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { slug } = await context.params;
  const report = await getReportBySlug(slug);
  if (!report) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }
  const isOwnerOrAdmin =
    isAdminEmail(email) || report.ownerEmail.toLowerCase() === email;
  if (!isOwnerOrAdmin) {
    return NextResponse.json(
      { error: "Only the report owner or an admin can update issue tracking." },
      { status: 403 }
    );
  }

  let body: {
    noteIndex?: string;
    status?: IssueManagementMeta["status"];
    priority?: IssueManagementMeta["priority"];
    assignee?: string;
    dueDate?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body) || !body.noteIndex) {
    return NextResponse.json({ error: "Missing noteIndex." }, { status: 400 });
  }

  const status: IssueManagementMeta["status"] =
    body.status && ["open", "in_progress", "resolved"].includes(body.status)
      ? body.status
      : "open";
  const priority: IssueManagementMeta["priority"] =
    body.priority && ["critical", "high", "medium", "low"].includes(body.priority)
      ? body.priority
      : "medium";
  const assignee = (body.assignee || "").trim().slice(0, 80);
  const dueDate = (body.dueDate || "").trim().slice(0, 24);
  if (assignee) {
    const safe = checkSafeText(assignee, "assignee");
    if (!safe.safe) {
      return NextResponse.json({ error: safe.reason }, { status: 400 });
    }
  }

  const now = new Date().toISOString();
  let updatedCount = 0;
  const nextNotes = report.review.notes.map((n) => {
    if (String(n.index) !== String(body.noteIndex)) return n;
    updatedCount += 1;
    const issueMeta: IssueManagementMeta = {
      status,
      priority,
      ...(assignee ? { assignee } : {}),
      ...(dueDate ? { dueDate } : {}),
      updatedAt: now,
    };
    return {
      ...n,
      resolved: status === "resolved",
      issueMeta,
    };
  });

  if (updatedCount === 0) {
    return NextResponse.json({ error: "Issue note not found." }, { status: 404 });
  }

  await saveReport({
    ...report,
    review: {
      ...report.review,
      notes: nextNotes,
    },
  });

  return NextResponse.json({ ok: true, notes: nextNotes });
}
