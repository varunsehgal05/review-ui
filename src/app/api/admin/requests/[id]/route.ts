import { revalidatePath } from "next/cache";
import { after, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { runReviewPipeline } from "@/lib/pipeline";
import {
  deleteReportByIdOrSlug,
  deleteRequestById,
  getRequest,
  updateRequest,
} from "@/lib/storage";
import type { ReviewStatus } from "@/types/review";

export const maxDuration = 300;

const VALID_STATUSES: ReviewStatus[] = [
  "New",
  "Reviewing",
  "Completed",
  "Failed",
  "Declined",
];

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const { id } = await context.params;
  const existing = await getRequest(id);
  if (!existing) {
    return NextResponse.json({ error: "Request not found." }, { status: 404 });
  }

  try {
    const body = (await request.json()) as {
      action?: "rerun";
      status?: ReviewStatus;
      progressStage?: string;
    };

    if (body.action === "rerun") {
      const reset = await updateRequest(id, {
        status: "New",
        progressStage: "Re-queued by admin",
        errorMessage: undefined,
      });
      if (reset) {
        after(async () => {
          await runReviewPipeline(reset);
        });
      }
      return NextResponse.json({ request: reset });
    }

    const nextStatus =
      body.status && VALID_STATUSES.includes(body.status)
        ? body.status
        : existing.status;

    const updated = await updateRequest(id, {
      status: nextStatus,
      progressStage: body.progressStage ?? existing.progressStage,
    });

    return NextResponse.json({ request: updated });
  } catch {
    return NextResponse.json(
      { error: "Failed to update request." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const { id } = await context.params;
  const existing = await getRequest(id);
  await deleteReportByIdOrSlug(id, existing?.reportSlug);
  await deleteRequestById(id);

  revalidatePath("/submit");
  revalidatePath("/compare");
  revalidatePath("/explore");
  revalidatePath("/admin");

  return NextResponse.json({ ok: true });
}
