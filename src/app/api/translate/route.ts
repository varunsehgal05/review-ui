import { NextResponse } from "next/server";
import { VALID_LANGUAGE_CODES } from "@/lib/i18n";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import { getRedisClient } from "@/lib/storage";

const DELIM = "\n@@SS_TR_SEP@@\n";

async function translateBatchViaGtx(
  texts: string[],
  targetLang: string
): Promise<string[] | null> {
  if (texts.length === 0) return [];
  const joined = texts.join(DELIM);
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
    targetLang
  )}&dt=t&q=${encodeURIComponent(joined)}`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(9000),
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<Array<[string, string]>>;
    const segs = Array.isArray(data?.[0]) ? data[0] : [];
    const combined = segs.map((s) => (Array.isArray(s) ? String(s[0] || "") : "")).join("");
    const split = combined.split(/\s*@@SS_TR_SEP@@\s*/);
    if (split.length === texts.length) {
      return split.map((s, idx) => s.trim() || texts[idx]);
    }
    return null;
  } catch {
    return null;
  }
}

async function translateSingleViaGtx(
  text: string,
  targetLang: string
): Promise<string> {
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
      targetLang
    )}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return text;
    const data = (await res.json()) as Array<Array<[string, string]>>;
    const segs = Array.isArray(data?.[0]) ? data[0] : [];
    const translated = segs.map((s) => (Array.isArray(s) ? String(s[0] || "") : "")).join("").trim();
    return translated || text;
  } catch {
    return text;
  }
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const allowed = await checkDistributedRateLimit({
    key: `translate:${getClientIp(request)}`,
    limit: 160,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "Translation rate limit reached." }, { status: 429 });
  }

  let body: { targetLang?: string; texts?: unknown };
  try {
    body = (await request.json()) as { targetLang?: string; texts?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const targetLang = String(body.targetLang || "en").trim();
  if (!VALID_LANGUAGE_CODES.has(targetLang)) {
    return NextResponse.json({ error: "Unsupported language code." }, { status: 400 });
  }

  const rawTexts = Array.isArray(body.texts) ? body.texts : [];
  const texts = rawTexts
    .slice(0, 60)
    .map((t) => String(t ?? "").slice(0, 1000));

  if (targetLang === "en" || texts.length === 0) {
    return NextResponse.json({ translations: texts });
  }

  const batchResult = await translateBatchViaGtx(texts, targetLang);
  if (batchResult) {
    return NextResponse.json({ translations: batchResult });
  }

  // Parallel individual fallback if batch separator got altered for a specific script
  const singles = await Promise.all(
    texts.map((t) => translateSingleViaGtx(t, targetLang))
  );
  return NextResponse.json({ translations: singles });
}
