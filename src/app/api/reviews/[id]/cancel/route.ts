import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { sendAuditCancellationToWorker } from "@/lib/pipeline";
import { cancelBullMqJob } from "@/lib/queue";
import { verifySameOrigin } from "@/lib/security";
import { getRequest, updateRequest } from "@/lib/storage";

export async function POST(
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
  const record = await getRequest(id);
  if (!record) {
    return NextResponse.json({ error: "Audit request not found." }, { status: 404 });
  }

  if (
    record.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (record.status === "Completed") {
    return NextResponse.json(
      { error: "This audit has already completed." },
      { status: 400 }
    );
  }

  const [bullCancel] = await Promise.all([
    cancelBullMqJob(record.id),
    sendAuditCancellationToWorker(record.id),
  ]);

  const now = new Date().toISOString();
  const updated = await updateRequest(record.id, {
    status: "Declined",
    progressStage: "Cancelled by user",
    dispatchStatus: "cancelled",
    cancelledAt: now,
  });

  return NextResponse.json({
    ok: true,
    request: updated,
    removedFromQueue: bullCancel.removedFromQueue,
    signaledActiveCancel: bullCancel.signaledActiveCancel,
  });
}
