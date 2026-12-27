import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { enforceRequestNotBanned } from "@/lib/bans";
import {
  checkDistributedRateLimit,
  getClientIp,
  verifySameOrigin,
} from "@/lib/security";
import {
  getRawProfileByHandle,
  getRedisClient,
  toggleFollowUser,
} from "@/lib/storage";

export async function POST(
  request: Request,
  context: { params: Promise<{ handle: string }> }
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const session = await auth();
  const viewerEmail = session?.user?.email?.trim().toLowerCase();
  if (!viewerEmail) {
    return NextResponse.json(
      { error: "Please sign in to follow creators." },
      { status: 401 }
    );
  }
  const banCheck = await enforceRequestNotBanned(request, viewerEmail);
  if (banCheck.blocked) {
    return NextResponse.json({ error: banCheck.reason }, { status: 403 });
  }

  const allowed = await checkDistributedRateLimit({
    key: `follow:${viewerEmail || getClientIp(request)}`,
    limit: 60,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many follow requests. Please wait a moment." },
      { status: 429 }
    );
  }

  const { handle } = await context.params;
  const target = await getRawProfileByHandle(handle);
  if (!target) {
    return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  }

  try {
    const result = await toggleFollowUser(viewerEmail, target.email);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update follow state." },
      { status: 400 }
    );
  }
}
