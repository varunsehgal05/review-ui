import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { checkSafeFields } from "@/lib/moderation";
import {
  assertResolvedPublicHost,
  hasDangerousObjectKey,
  validatePublicHttpUrl,
  verifySameOrigin,
} from "@/lib/security";
import {
  deleteUserWebhookById,
  generateId,
  listUserWebhooksByEmail,
  saveUserWebhook,
} from "@/lib/storage";
import { inferIntegrationChannel } from "@/lib/integrations";
import { deliverSingleUserWebhook } from "@/lib/user-webhooks";
import type { IntegrationChannel, UserWebhookRecord, WebhookEventType } from "@/types/review";

const ALLOWED_CHANNELS = new Set<IntegrationChannel>([
  "webhook",
  "slack",
  "discord",
  "teams",
  "linear",
]);

const ALLOWED_EVENTS = new Set<WebhookEventType>([
  "audit.completed",
  "audit.failed",
  "audit.regression",
]);

function maskWebhookForClient(hook: UserWebhookRecord) {
  return {
    id: hook.id,
    ownerEmail: hook.ownerEmail,
    label: hook.label,
    channel: hook.channel ?? inferIntegrationChannel(hook.targetUrl),
    targetUrl: hook.targetUrl,
    secretPreview: hook.secretPreview,
    events: hook.events,
    enabled: hook.enabled,
    lastDeliveredAt: hook.lastDeliveredAt,
    lastStatus: hook.lastStatus,
    lastError: hook.lastError,
    createdAt: hook.createdAt,
    updatedAt: hook.updatedAt,
  };
}

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const hooks = await listUserWebhooksByEmail(email);
  return NextResponse.json({ webhooks: hooks.map(maskWebhookForClient) });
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

  let body: {
    label?: string;
    channel?: IntegrationChannel;
    targetUrl?: string;
    events?: WebhookEventType[];
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const label = (body.label || "").trim().slice(0, 60) || "Custom Alert Webhook";
  const safeCheck = checkSafeFields([{ label: "webhook label", value: label }]);
  if (!safeCheck.safe) {
    return NextResponse.json({ error: safeCheck.reason }, { status: 400 });
  }

  let validatedUrl: string;
  try {
    const parsed = validatePublicHttpUrl(body.targetUrl || "");
    await assertResolvedPublicHost(parsed.toString());
    validatedUrl = parsed.toString();
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Webhook URL must be a reachable public http/https endpoint.",
      },
      { status: 400 }
    );
  }

  const existing = await listUserWebhooksByEmail(email);
  if (existing.length >= 10) {
    return NextResponse.json(
      { error: "Maximum 10 custom webhooks per account." },
      { status: 400 }
    );
  }

  const events = Array.isArray(body.events)
    ? body.events.filter((e): e is WebhookEventType => ALLOWED_EVENTS.has(e))
    : [];
  const finalEvents: WebhookEventType[] =
    events.length > 0 ? events : ["audit.completed", "audit.regression"];

  const rawSecret = `whsec_${crypto.randomBytes(20).toString("hex")}`;
  const now = new Date().toISOString();
  const channel: IntegrationChannel =
    body.channel && ALLOWED_CHANNELS.has(body.channel)
      ? body.channel
      : inferIntegrationChannel(validatedUrl);
  const hook: UserWebhookRecord = {
    id: `wh_${generateId(5)}`,
    ownerEmail: email.toLowerCase(),
    label,
    channel,
    targetUrl: validatedUrl,
    secretPreview: `${rawSecret.slice(0, 10)}…${rawSecret.slice(-4)}`,
    secretHash: crypto.createHash("sha256").update(rawSecret).digest("hex"),
    signingSecret: rawSecret,
    events: finalEvents,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };

  await saveUserWebhook(hook);

  return NextResponse.json(
    {
      webhook: maskWebhookForClient(hook),
      rawSecret,
    },
    { status: 201 }
  );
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
    action?: "toggle" | "test";
    enabled?: boolean;
  };
  if (!body.id) {
    return NextResponse.json({ error: "Missing webhook ID." }, { status: 400 });
  }

  const hooks = await listUserWebhooksByEmail(email);
  const hook = hooks.find((h) => h.id === body.id);
  if (!hook) {
    return NextResponse.json({ error: "Webhook not found." }, { status: 404 });
  }

  if (body.action === "test") {
    const ping = await deliverSingleUserWebhook(hook, "webhook.test", {
      message: "SiteScope webhook connection test",
      webhookId: hook.id,
      label: hook.label,
    });
    const refreshed = (await listUserWebhooksByEmail(email)).find((h) => h.id === hook.id);
    return NextResponse.json({
      ok: ping.ok,
      status: ping.status,
      error: ping.error,
      webhook: refreshed ? maskWebhookForClient(refreshed) : maskWebhookForClient(hook),
    });
  }

  const updated: UserWebhookRecord = {
    ...hook,
    enabled: typeof body.enabled === "boolean" ? body.enabled : !hook.enabled,
    updatedAt: new Date().toISOString(),
  };
  await saveUserWebhook(updated);
  return NextResponse.json({ webhook: maskWebhookForClient(updated) });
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

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing webhook ID." }, { status: 400 });
  }

  const hooks = await listUserWebhooksByEmail(email);
  if (!hooks.some((h) => h.id === id)) {
    return NextResponse.json({ error: "Webhook not found." }, { status: 404 });
  }
  await deleteUserWebhookById(id);
  return NextResponse.json({ ok: true, id });
}
