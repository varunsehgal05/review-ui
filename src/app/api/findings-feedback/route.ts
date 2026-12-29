import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { checkSafeText } from "@/lib/moderation";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import {
  generateId,
  getRedisClient,
  listAllFindingFeedback,
  saveFindingFeedback,
} from "@/lib/storage";

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const items = await listAllFindingFeedback(300);
  const byRule = new Map<
    string,
    { ruleId: string; accurateCount: number; falsePositiveCount: number; reasons: string[] }
  >();

  for (const it of items) {
    const bucket = byRule.get(it.ruleId) ?? {
      ruleId: it.ruleId,
      accurateCount: 0,
      falsePositiveCount: 0,
      reasons: [],
    };
    if (it.accurate) bucket.accurateCount += 1;
    else {
      bucket.falsePositiveCount += 1;
      if (it.reason && bucket.reasons.length < 4) bucket.reasons.push(it.reason);
    }
    byRule.set(it.ruleId, bucket);
  }

  const ruleSummary = Array.from(byRule.values()).sort(
    (a, b) => b.falsePositiveCount - a.falsePositiveCount
  );

  return NextResponse.json({ items, ruleSummary });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in to submit finding accuracy feedback." }, { status: 401 });
  }

  const allowed = await checkDistributedRateLimit({
    key: `finding_fb:${email}:${getClientIp(request)}`,
    limit: 60,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "Too many feedback submissions." }, { status: 429 });
  }

  let body: {
    reportSlug?: string;
    ruleId?: string;
    findingTitle?: string;
    accurate?: boolean;
    reason?: string;
    engineVersion?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body) || !body.reportSlug || !body.ruleId) {
    return NextResponse.json({ error: "Missing reportSlug or ruleId." }, { status: 400 });
  }

  const reason = (body.reason || "").trim().slice(0, 120);
  const findingTitle = (body.findingTitle || "").trim().slice(0, 140) || body.ruleId;
  if (reason) {
    const safe = checkSafeText(reason, "feedback reason");
    if (!safe.safe) {
      return NextResponse.json({ error: safe.reason }, { status: 400 });
    }
  }

  const record = {
    id: `ffb_${generateId(6)}`,
    reportSlug: String(body.reportSlug).trim().slice(0, 120),
    userEmail: email.toLowerCase(),
    ruleId: String(body.ruleId).trim().slice(0, 80),
    findingTitle,
    accurate: Boolean(body.accurate),
    ...(reason ? { reason } : {}),
    engineVersion: (body.engineVersion || "sitescope-2.4").trim().slice(0, 40),
    createdAt: new Date().toISOString(),
  };

  await saveFindingFeedback(record);
  return NextResponse.json({ ok: true, id: record.id });
}
