import crypto from "node:crypto";
import { safeServerFetch } from "@/lib/security";
import { listUserWebhooksByEmail, saveUserWebhook } from "@/lib/storage";
import type { UserWebhookRecord, WebhookEventType } from "@/types/review";

export function signUserWebhookPayload(secret: string, rawBody: string): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

export async function deliverSingleUserWebhook(
  hook: UserWebhookRecord,
  event: WebhookEventType | "webhook.test",
  payload: Record<string, unknown>
): Promise<{ ok: boolean; status: number | null; error?: string }> {
  const deliveryId = `del_${crypto.randomBytes(6).toString("hex")}`;
  const rawBody = JSON.stringify({
    event,
    deliveryId,
    timestamp: new Date().toISOString(),
    ...payload,
  });

  const secret = hook.signingSecret || hook.secretHash || hook.id;
  const sig = signUserWebhookPayload(secret, rawBody);

  try {
    const { response: res } = await safeServerFetch(
      hook.targetUrl,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "SiteScope-Webhooks/1.0",
          "X-SiteScope-Event": event,
          "X-SiteScope-Delivery": deliveryId,
          "X-SiteScope-Signature": sig,
        },
        body: rawBody,
      },
      { maxRedirects: 2, timeoutMs: 5000 }
    );
    const updated: UserWebhookRecord = {
      ...hook,
      lastDeliveredAt: new Date().toISOString(),
      lastStatus: res.status,
      lastError: res.ok ? undefined : `HTTP ${res.status}`,
      updatedAt: new Date().toISOString(),
    };
    await saveUserWebhook(updated).catch(() => {});
    return { ok: res.ok, status: res.status, error: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message.slice(0, 140) : "Delivery failed";
    const updated: UserWebhookRecord = {
      ...hook,
      lastDeliveredAt: new Date().toISOString(),
      lastStatus: null,
      lastError: errMsg,
      updatedAt: new Date().toISOString(),
    };
    await saveUserWebhook(updated).catch(() => {});
    return { ok: false, status: null, error: errMsg };
  }
}

export async function dispatchUserWebhooksForEvent(
  ownerEmail: string,
  event: WebhookEventType,
  payload: Record<string, unknown>
): Promise<{ attempted: number; delivered: number }> {
  const hooks = await listUserWebhooksByEmail(ownerEmail);
  const matching = hooks.filter((h) => h.enabled && h.events.includes(event));
  if (matching.length === 0) return { attempted: 0, delivered: 0 };

  const results = await Promise.all(
    matching.map((h) => deliverSingleUserWebhook(h, event, payload))
  );
  return {
    attempted: matching.length,
    delivered: results.filter((r) => r.ok).length,
  };
}
