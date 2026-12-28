import crypto from "node:crypto";

export function getWorkerSharedSecret(): string {
  return (
    process.env.RENDER_WORKER_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    ""
  );
}

export function signWsToken(requestId: string): string {
  const secret = getWorkerSharedSecret();
  if (!secret) return "dev-open";
  return crypto
    .createHmac("sha256", secret)
    .update(`ws:${requestId}`)
    .digest("hex");
}

export function signWebhookBody(rawBody: string): string {
  const secret = getWorkerSharedSecret();
  if (!secret) return "";
  return `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

export function verifyWebhookSignature(
  rawBody: string,
  incomingSignature?: string | null,
  incomingSecretHeader?: string | null
): boolean {
  const secret = getWorkerSharedSecret();
  if (!secret) return true;

  if (incomingSignature && incomingSignature.startsWith("sha256=")) {
    const expected = Buffer.from(signWebhookBody(rawBody), "utf8");
    const actual = Buffer.from(incomingSignature.trim(), "utf8");
    if (
      expected.length === actual.length &&
      crypto.timingSafeEqual(expected, actual)
    ) {
      return true;
    }
  }

  if (incomingSecretHeader) {
    const expected = Buffer.from(secret, "utf8");
    const actual = Buffer.from(incomingSecretHeader.trim(), "utf8");
    if (
      expected.length === actual.length &&
      crypto.timingSafeEqual(expected, actual)
    ) {
      return true;
    }
  }

  return false;
}

export function getWorkerWsUrl(requestId: string): string | null {
  const raw = process.env.RENDER_WORKER_URL?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const u = new URL(raw);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    u.pathname = "/ws";
    u.searchParams.set("id", requestId);
    u.searchParams.set("token", signWsToken(requestId));
    return u.toString();
  } catch {
    return null;
  }
}
