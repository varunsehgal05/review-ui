import { NextResponse } from "next/server";
import { checkDistributedRateLimit, getClientIp, hasDangerousObjectKey } from "@/lib/security";
import {
  generateId,
  getRedisClient,
  getRumSummaryByHost,
  saveRumMetricSample,
} from "@/lib/storage";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const host = searchParams.get("host")?.trim();
  if (!host) {
    return NextResponse.json(
      { error: "Missing host parameter." },
      { status: 400, headers: CORS_HEADERS }
    );
  }
  const summary = await getRumSummaryByHost(host);
  return NextResponse.json(summary, { headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  const allowed = await checkDistributedRateLimit({
    key: `rum_beacon:${getClientIp(request)}`,
    limit: 120,
    windowMs: 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limited" },
      { status: 429, headers: CORS_HEADERS }
    );
  }

  let body: {
    host?: string;
    path?: string;
    lcpMs?: number;
    cls?: number;
    inpMs?: number;
    deviceCategory?: "desktop" | "mobile" | "tablet";
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON" },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  if (hasDangerousObjectKey(body) || !body.host) {
    return NextResponse.json(
      { error: "Missing host" },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const host = String(body.host)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "")
    .slice(0, 120);
  if (!host || !host.includes(".")) {
    return NextResponse.json(
      { error: "Invalid host" },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const lcpMs =
    typeof body.lcpMs === "number" && body.lcpMs > 0 && body.lcpMs < 60000
      ? Math.round(body.lcpMs)
      : undefined;
  const cls =
    typeof body.cls === "number" && body.cls >= 0 && body.cls < 5
      ? Number(body.cls.toFixed(3))
      : undefined;
  const inpMs =
    typeof body.inpMs === "number" && body.inpMs > 0 && body.inpMs < 15000
      ? Math.round(body.inpMs)
      : undefined;

  if (lcpMs === undefined && cls === undefined && inpMs === undefined) {
    return NextResponse.json(
      { error: "At least one Web Vital metric (lcpMs, cls, inpMs) is required." },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const deviceCategory =
    body.deviceCategory === "mobile" || body.deviceCategory === "tablet"
      ? body.deviceCategory
      : "desktop";

  await saveRumMetricSample({
    id: `rum_${generateId(6)}`,
    host,
    path: String(body.path || "/").slice(0, 160),
    lcpMs,
    cls,
    inpMs,
    deviceCategory,
    createdAt: new Date().toISOString(),
  });

  return NextResponse.json({ ok: true }, { status: 202, headers: CORS_HEADERS });
}
