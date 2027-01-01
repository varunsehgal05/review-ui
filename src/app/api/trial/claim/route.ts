import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/security";
import { claimGuestTrialByRequestId, getRequest } from "@/lib/storage";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }
  const req = await getRequest(id);
  if (!req || !req.guestTrialId) {
    return NextResponse.json({ error: "Guest trial not found." }, { status: 404 });
  }
  return NextResponse.json({
    id: req.id,
    status: req.status,
    progressStage: req.progressStage,
    reportSlug: req.reportSlug,
    errorEasySummary: req.errorEasySummary,
  });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in to claim this report." }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as { requestId?: string };
  if (!body.requestId) {
    return NextResponse.json({ error: "Missing requestId." }, { status: 400 });
  }
  const res = await claimGuestTrialByRequestId({
    requestId: body.requestId,
    userEmail: email,
  });
  return NextResponse.json(res);
}
