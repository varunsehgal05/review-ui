import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { deleteReportBySlug, getReportBySlug, saveReport } from "@/lib/storage";
import type { ReportData, ReportVisibility } from "@/types/review";

const VALID_VISIBILITY: ReportVisibility[] = ["private", "authenticated", "public"];

export async function PATCH(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const { slug } = await context.params;
  const existing = await getReportBySlug(slug);
  if (!existing) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }

  try {
    const body = (await request.json()) as {
      lead?: string;
      intro?: string;
      reviewerNote?: string;
      visibility?: ReportVisibility;
      sharedWith?: string[];
      promptText?: string;
      notes?: Array<{
        index: string;
        title: string;
        body: string;
        recommendation: string;
      }>;
    };

    const nextNotes = existing.review.notes.map((n, idx) => {
      const incoming = body.notes?.[idx];
      if (!incoming) return n;
      return {
        ...n,
        title: incoming.title?.trim() || n.title,
        body: incoming.body?.trim() || n.body,
        recommendation: incoming.recommendation?.trim() || n.recommendation,
      };
    });

    const updated: ReportData = {
      ...existing,
      visibility:
        body.visibility && VALID_VISIBILITY.includes(body.visibility)
          ? body.visibility
          : (existing.visibility ?? "private"),
      sharedWith: Array.isArray(body.sharedWith)
        ? Array.from(
            new Set(
              body.sharedWith
                .map((e) => e.trim().toLowerCase())
                .filter((e) => e && e !== existing.ownerEmail.toLowerCase())
            )
          )
        : existing.sharedWith,
      hero: {
        ...existing.hero,
        lead: body.lead !== undefined ? body.lead.trim() : existing.hero.lead,
        intro: body.intro !== undefined ? body.intro.trim() : existing.hero.intro,
        reviewerNote:
          body.reviewerNote !== undefined
            ? body.reviewerNote.trim() || undefined
            : existing.hero.reviewerNote,
      },
      review: {
        ...existing.review,
        notes: nextNotes,
      },
      prompt: {
        ...existing.prompt,
        promptText:
          body.promptText !== undefined ? body.promptText : existing.prompt.promptText,
      },
    };

    await saveReport(updated);
    return NextResponse.json({ report: updated });
  } catch {
    return NextResponse.json(
      { error: "Failed to save Studio edits." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const { slug } = await context.params;
  await deleteReportBySlug(slug);
  return NextResponse.json({ ok: true });
}
