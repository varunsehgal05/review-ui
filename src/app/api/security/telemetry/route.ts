import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  buildDeviceSummaryLabel,
  checkAccessBan,
  extractSignalsFromRequest,
  generateDeviceTokenCookieValue,
  recordUserTelemetry,
} from "@/lib/bans";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const session = await auth();
  const sessionEmail = session?.user?.email?.trim().toLowerCase() ?? null;
  const sessionName = session?.user?.name?.trim() ?? undefined;

  let body: {
    systemFingerprint?: string;
    screen?: string;
    platform?: string;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const extracted = extractSignalsFromRequest(request, sessionEmail);
  const systemFingerprint =
    body.systemFingerprint?.trim().slice(0, 96) || extracted.systemFingerprint;
  const deviceTokenId =
    extracted.deviceTokenId || (await generateDeviceTokenCookieValue());

  if (sessionEmail && !isAdminEmail(sessionEmail)) {
    const deviceLabel = buildDeviceSummaryLabel(
      extracted.userAgent,
      body.platform,
      body.screen
    );
    await recordUserTelemetry({
      email: sessionEmail,
      name: sessionName,
      ip: extracted.ip,
      wifiSubnet: extracted.wifiSubnet,
      systemFingerprint,
      deviceTokenId,
      userAgent: extracted.userAgent,
      deviceLabel,
    }).catch(() => {});
  }

  const banCheck = await checkAccessBan({
    email: sessionEmail,
    ip: extracted.ip,
    wifiSubnet: extracted.wifiSubnet,
    systemFingerprint,
    deviceTokenId,
  });

  const response = NextResponse.json({
    ok: true,
    banned: banCheck.banned,
    leaderboardBanned: banCheck.leaderboardBanned,
    ban: banCheck.ban
      ? {
          id: banCheck.ban.id,
          reason: banCheck.ban.reason,
          scopes: banCheck.ban.scopes,
          expiresAt: banCheck.ban.expiresAt || null,
          matchedBy: banCheck.matchedBy || [],
        }
      : null,
  });

  // Persist HttpOnly device token & fingerprint cookies so clearing localStorage alone won't erase ID
  response.cookies.set("ss_sys_id", deviceTokenId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    secure: process.env.NODE_ENV === "production",
  });
  if (systemFingerprint) {
    response.cookies.set("ss_fp", systemFingerprint, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      secure: process.env.NODE_ENV === "production",
    });
  }

  return response;
}
