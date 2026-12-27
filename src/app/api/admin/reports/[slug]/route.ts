import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  deleteReportBySlug,
  deleteRequestById,
  deleteRequestByReportSlug,
  getReportBySlug,
  saveReport,
} from "@/lib/storage";
import type { ReportData, ReportVisibility } from "@/types/review";

const VALID_VISIBILITY: ReportVisibility[] = ["private", "authenticated", "public"];

function clampPin(val: unknown, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(5, Math.min(95, Math.round(n)));
}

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
        pinX?: number;
        pinY?: number;
      }>;
    };

    const nextNotes = existing.review.notes.map((n, idx) => {
      const incoming = body.notes?.[idx];
      if (!incoming) return n;
      const existingPin = n.pins[0];
      const nextPins = existingPin
        ? [
            {
              ...existingPin,
              x:
                incoming.pinX !== undefined
                  ? clampPin(incoming.pinX, existingPin.x)
                  : existingPin.x,
              y:
                incoming.pinY !== undefined
                  ? clampPin(incoming.pinY, existingPin.y)
                  : existingPin.y,
              label: incoming.title?.trim() || existingPin.label,
            },
          ]
        : n.pins;

      return {
        ...n,
        title: incoming.title?.trim() || n.title,
        body: incoming.body?.trim() || n.body,
        recommendation: incoming.recommendation?.trim() || n.recommendation,
        pins: nextPins,
      };
    });

    const nextHeroPins = existing.hero.pins.map((hp, idx) => {
      const targetIdx = hp.noteIndex ?? idx;
      const targetNote = nextNotes[targetIdx];
      const targetPin = targetNote?.pins[0];
      if (!targetPin) return hp;
      return {
        ...hp,
        x: targetPin.x,
        y: targetPin.y,
        label: `Note ${targetIdx + 1} — ${targetNote.title}`,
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
        pins: nextHeroPins,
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
  const existing = await getReportBySlug(slug);
  await deleteReportBySlug(slug);
  await deleteRequestByReportSlug(slug);
  if (existing?.id) {
    await deleteRequestById(existing.id);
  }

  revalidatePath("/submit");
  revalidatePath("/compare");
  revalidatePath("/explore");
  revalidatePath("/admin");

  return NextResponse.json({ ok: true });
}
