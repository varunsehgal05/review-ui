import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { validateTargetUrl } from "@/lib/auditor";
import { enforceRequestNotBanned } from "@/lib/bans";
import { checkSafeFields } from "@/lib/moderation";
import { sanitizeCustomScenarios } from "@/lib/scenarios";
import {
  assertResolvedPublicHost,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import {
  deleteJourneyMonitorById,
  generateId,
  getJourneyMonitorById,
  listJourneyMonitorsByEmail,
  saveJourneyMonitor,
} from "@/lib/storage";
import type { JourneyMonitorRecord, SiteCategory } from "@/types/review";

const VALID_CATS = new Set<SiteCategory>(["portfolio", "saas", "landing", "webapp", "other"]);

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const journeys = await listJourneyMonitorsByEmail(email);
  return NextResponse.json({ journeys });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const ban = await enforceRequestNotBanned(request, email);
  if (ban.blocked) {
    return NextResponse.json({ error: ban.reason }, { status: 403 });
  }

  let body: {
    name?: string;
    url?: string;
    siteCategory?: SiteCategory;
    clientName?: string;
    frequency?: "every_6h" | "daily" | "weekly";
    steps?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  let normalizedUrl: string;
  try {
    normalizedUrl = validateTargetUrl(body.url || "");
    await assertResolvedPublicHost(normalizedUrl);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid website URL." },
      { status: 400 }
    );
  }

  const name = (body.name || "").trim().slice(0, 80);
  const clientName = (body.clientName || "").trim().slice(0, 60) || undefined;
  if (!name) {
    return NextResponse.json({ error: "Journey name is required." }, { status: 400 });
  }

  const mod = checkSafeFields([
    { label: "journey name", value: name },
    ...(clientName ? [{ label: "client name", value: clientName }] : []),
  ]);
  if (!mod.safe) {
    return NextResponse.json({ error: mod.reason }, { status: 400 });
  }

  const cleaned = sanitizeCustomScenarios(
    [{ name, steps: body.steps }],
    normalizedUrl
  );
  const steps = cleaned[0]?.steps ?? [];
  if (steps.length === 0) {
    return NextResponse.json(
      { error: "Add at least 1 valid journey step (click, fill, verify_text, or navigate)." },
      { status: 400 }
    );
  }

  const existing = await listJourneyMonitorsByEmail(email);
  if (existing.length >= 15) {
    return NextResponse.json(
      { error: "Maximum 15 active journey monitors per account (keeps Redis under free limits)." },
      { status: 400 }
    );
  }

  const freq =
    body.frequency === "every_6h" || body.frequency === "weekly"
      ? body.frequency
      : "daily";

  const journey: JourneyMonitorRecord = {
    id: `jrn_${generateId(5)}`,
    ownerEmail: email.toLowerCase(),
    name,
    url: normalizedUrl,
    siteCategory:
      body.siteCategory && VALID_CATS.has(body.siteCategory)
        ? body.siteCategory
        : "webapp",
    ...(clientName ? { clientName } : {}),
    frequency: freq,
    enabled: true,
    steps,
    createdAt: new Date().toISOString(),
  };

  await saveJourneyMonitor(journey);
  return NextResponse.json({ journey }, { status: 201 });
}

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    enabled?: boolean;
  };
  if (!body.id) {
    return NextResponse.json({ error: "Missing journey id." }, { status: 400 });
  }
  const existing = await getJourneyMonitorById(body.id);
  if (!existing || existing.ownerEmail.toLowerCase() !== email.toLowerCase()) {
    return NextResponse.json({ error: "Journey not found." }, { status: 404 });
  }
  const updated: JourneyMonitorRecord = {
    ...existing,
    enabled: typeof body.enabled === "boolean" ? body.enabled : !existing.enabled,
  };
  await saveJourneyMonitor(updated);
  return NextResponse.json({ journey: updated });
}

export async function DELETE(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }
  const ok = await deleteJourneyMonitorById(id, email);
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Journey not found." }, { status: 404 });
}
