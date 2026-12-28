import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  deleteReportByIdOrSlug,
  deleteRequestById,
  getRequest,
} from "@/lib/storage";
import { getWorkerWsUrl } from "@/lib/worker-auth";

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
  const record = await getRequest(id);
  if (!record) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (
    record.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const wsUrl = getWorkerWsUrl(record.id);
  return NextResponse.json({
    request: record,
    liveTransport: {
      mode: wsUrl ? "websocket" : "sse",
      wsUrl,
      streamUrl: `/api/reviews/${record.id}/stream`,
    },
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const record = await getRequest(id);
  if (!record) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (
    record.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  await deleteReportByIdOrSlug(record.id, record.reportSlug);
  await deleteRequestById(record.id);

  revalidatePath("/submit");
  revalidatePath("/compare");
  revalidatePath("/explore");
  revalidatePath("/admin");

  return NextResponse.json({ ok: true, id: record.id });
}
