import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { deleteFeedbackById, updateFeedbackById } from "@/lib/storage";
import type { FeedbackStatus } from "@/types/review";

const VALID_STATUSES: FeedbackStatus[] = ["new", "reviewed", "resolved"];

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      status?: FeedbackStatus;
      adminNote?: string;
    };

    const nextStatus =
      body.status && VALID_STATUSES.includes(body.status)
        ? body.status
        : undefined;

    const updated = await updateFeedbackById(id, {
      status: nextStatus,
      adminNote: body.adminNote,
    });
    if (!updated) {
      return NextResponse.json({ error: "Feedback not found." }, { status: 404 });
    }
    return NextResponse.json({ feedback: updated });
  } catch {
    return NextResponse.json(
      { error: "Could not update feedback." },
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
  await deleteFeedbackById(id);
  return NextResponse.json({ ok: true });
}
