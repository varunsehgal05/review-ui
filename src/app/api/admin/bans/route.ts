import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  issueComprehensiveBan,
  listBanAndTelemetryDirectory,
} from "@/lib/bans";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import {
  deactivateBanById,
  deleteBanById,
  listAllBans,
  saveBanRecord,
} from "@/lib/storage";
import type { BanScope } from "@/types/review";

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }
  const data = await listBanAndTelemetryDirectory();
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const adminEmail = session?.user?.email;
  if (!isAdminEmail(adminEmail)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  let body: {
    targetEmail?: string;
    ip?: string;
    wifiSubnet?: string;
    systemFingerprint?: string;
    scopes?: BanScope[];
    reason?: string;
    durationHours?: number | null;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  if (
    !body.targetEmail?.trim() &&
    !body.ip?.trim() &&
    !body.wifiSubnet?.trim() &&
    !body.systemFingerprint?.trim()
  ) {
    return NextResponse.json(
      { error: "Provide at least an email, IP, WiFi subnet, or system fingerprint to ban." },
      { status: 400 }
    );
  }

  try {
    const ban = await issueComprehensiveBan({
      targetEmail: body.targetEmail,
      ip: body.ip,
      wifiSubnet: body.wifiSubnet,
      systemFingerprint: body.systemFingerprint,
      scopes: Array.isArray(body.scopes) && body.scopes.length > 0 ? body.scopes : ["full"],
      reason: body.reason || "Suspended by SiteScope administrator.",
      bannedBy: adminEmail || undefined,
      durationHours: body.durationHours ?? null,
    });
    return NextResponse.json({ ok: true, ban }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not issue ban." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  if (!isAdminEmail(session?.user?.email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    active?: boolean;
  };
  if (!body.id) {
    return NextResponse.json({ error: "Missing ban ID." }, { status: 400 });
  }

  if (body.active === false) {
    const updated = await deactivateBanById(body.id);
    if (!updated) {
      return NextResponse.json({ error: "Ban record not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, ban: updated });
  }

  const all = await listAllBans(300);
  const existing = all.find((b) => b.id === body.id);
  if (!existing) {
    return NextResponse.json({ error: "Ban record not found." }, { status: 404 });
  }
  const updated = {
    ...existing,
    active: true,
    updatedAt: new Date().toISOString(),
  };
  await saveBanRecord(updated);
  return NextResponse.json({ ok: true, ban: updated });
}

export async function DELETE(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  if (!isAdminEmail(session?.user?.email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing ban ID." }, { status: 400 });
  }
  await deleteBanById(id);
  return NextResponse.json({ ok: true });
}
