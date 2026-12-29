import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { getCloudStackStatus } from "@/lib/cloud-status";
import { dispatchAsyncWorkerAudit, sendAuditCancellationToWorker } from "@/lib/pipeline";
import {
  cancelBullMqJob,
  getBullMqControlCenterSnapshot,
  retryBullMqJob,
} from "@/lib/queue";
import { verifySameOrigin } from "@/lib/security";
import {
  getRequest,
  listPendingOutboxRequests,
  updateRequest,
} from "@/lib/storage";

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const [controlCenter, pendingOutbox, cloudStatus] = await Promise.all([
    getBullMqControlCenterSnapshot(),
    listPendingOutboxRequests(5000),
    getCloudStackStatus(true),
  ]);

  return NextResponse.json({
    controlCenter,
    pendingOutbox,
    workerMetrics: cloudStatus.workerMetrics ?? { reachable: false },
  });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  let body: {
    action?: "cancel_job" | "retry_job" | "sweep_outbox";
    requestId?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.action === "cancel_job" && body.requestId) {
    const reqId = body.requestId.trim();
    const [bullCancel] = await Promise.all([
      cancelBullMqJob(reqId),
      sendAuditCancellationToWorker(reqId),
    ]);
    await updateRequest(reqId, {
      status: "Declined",
      progressStage: "Cancelled by admin",
      dispatchStatus: "cancelled",
      cancelledAt: new Date().toISOString(),
    }).catch(() => {});
    return NextResponse.json({ ok: true, ...bullCancel });
  }

  if (body.action === "retry_job" && body.requestId) {
    const reqId = body.requestId.trim();
    const bullRetry = await retryBullMqJob(reqId);
    if (bullRetry.retried) {
      await updateRequest(reqId, {
        status: "Reviewing",
        progressStage: "Re-queued via Queue Control Center",
        dispatchStatus: "queued",
        errorMessage: undefined,
        errorEasySummary: undefined,
      }).catch(() => {});
      return NextResponse.json({ ok: true, mode: "bullmq_retry" });
    }
    const existing = await getRequest(reqId);
    if (existing) {
      const dispatch = await dispatchAsyncWorkerAudit(existing, undefined, undefined, 8000);
      if (dispatch.dispatched) {
        await updateRequest(reqId, {
          status: "Reviewing",
          progressStage: "Re-dispatched from Queue Control Center",
          dispatchStatus: "queued",
          errorMessage: undefined,
          errorEasySummary: undefined,
        }).catch(() => {});
        return NextResponse.json({ ok: true, mode: "redispatch" });
      }
    }
    return NextResponse.json(
      { ok: false, error: bullRetry.reason || "Could not retry job." },
      { status: 400 }
    );
  }

  if (body.action === "sweep_outbox") {
    const pending = await listPendingOutboxRequests(5000);
    let recovered = 0;
    for (const rec of pending) {
      const d = await dispatchAsyncWorkerAudit(rec, undefined, undefined, 6000);
      if (d.dispatched) {
        recovered += 1;
        await updateRequest(rec.id, {
          status: "Reviewing",
          dispatchStatus: "queued",
          progressStage: "Recovered from MongoDB outbox -> BullMQ",
        }).catch(() => {});
      }
    }
    return NextResponse.json({ ok: true, checked: pending.length, recovered });
  }

  return NextResponse.json({ error: "Unsupported queue action." }, { status: 400 });
}
