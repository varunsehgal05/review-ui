import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { SAMPLE_REPORT_SLUG } from "@/lib/seed-sample";
import {
  addNoteComment,
  getReportBySlug,
  listCommentsBySlug,
  toggleNoteResolved,
} from "@/lib/storage";

async function canAccessSlug(slug: string, userEmail: string | null): Promise<boolean> {
  if (slug === SAMPLE_REPORT_SLUG) return true;
  const report = await getReportBySlug(slug);
  if (!report) return false;
  const visibility = report.visibility ?? "private";
  if (visibility === "public") return true;
  if (!userEmail) return false;
  const norm = userEmail.toLowerCase();
  if (visibility === "authenticated") return true;
  if (isAdminEmail(norm)) return true;
  if (report.ownerEmail.toLowerCase() === norm) return true;
  return (report.sharedWith ?? []).map((e) => e.toLowerCase()).includes(norm);
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const session = await auth();
  const userEmail = session?.user?.email ?? null;
  const allowed = await canAccessSlug(slug, userEmail);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const comments = await listCommentsBySlug(slug);
  return NextResponse.json({ comments });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const session = await auth();
  const userEmail = session?.user?.email;
  if (!userEmail) {
    return NextResponse.json({ error: "Sign in required to comment." }, { status: 401 });
  }

  const { slug } = await context.params;
  const allowed = await canAccessSlug(slug, userEmail);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as { noteIndex?: string; body?: string };
    const text = (body.body || "").trim();
    const noteIndex = body.noteIndex || "01";
    if (!text) {
      return NextResponse.json({ error: "Comment cannot be empty." }, { status: 400 });
    }

    const comment = await addNoteComment({
      reportSlug: slug,
      noteIndex,
      authorEmail: userEmail,
      authorName: session.user?.name || userEmail.split("@")[0],
      body: text,
    });

    return NextResponse.json({ comment }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Failed to post comment." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const session = await auth();
  const userEmail = session?.user?.email;
  if (!userEmail) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const { slug } = await context.params;
  if (slug === SAMPLE_REPORT_SLUG) {
    return NextResponse.json({ error: "Sample report is read-only." }, { status: 400 });
  }

  const allowed = await canAccessSlug(slug, userEmail);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as { noteIndex?: string; resolved?: boolean };
    if (!body.noteIndex || typeof body.resolved !== "boolean") {
      return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
    }

    const updated = await toggleNoteResolved({
      slug,
      noteIndex: body.noteIndex,
      resolved: body.resolved,
    });

    if (!updated) {
      return NextResponse.json({ error: "Report not found." }, { status: 404 });
    }

    return NextResponse.json({
      noteIndex: body.noteIndex,
      resolved: body.resolved,
    });
  } catch {
    return NextResponse.json({ error: "Failed to update note status." }, { status: 500 });
  }
}
