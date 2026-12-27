import { NextResponse } from "next/server";
import { detectIframeBlockFromHeaders } from "@/lib/auditor";
import {
  checkDistributedRateLimit,
  getClientIp,
  safeServerFetch,
} from "@/lib/security";
import { getRedisClient } from "@/lib/storage";

export async function GET(request: Request) {
  const allowed = await checkDistributedRateLimit({
    key: `embed-check:${getClientIp(request)}`,
    limit: 60,
    windowMs: 10 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json({ blocked: false, rateLimited: true }, { status: 429 });
  }

  const { searchParams } = new URL(request.url);
  const rawUrl = searchParams.get("url") || "";
  if (!rawUrl) {
    return NextResponse.json({ blocked: false });
  }

  try {
    let { response: res } = await safeServerFetch(
      rawUrl,
      { method: "HEAD" },
      { timeoutMs: 4000, maxRedirects: 3 }
    );
    if (res.status === 405 || res.status === 403) {
      ({ response: res } = await safeServerFetch(
        rawUrl,
        { method: "GET" },
        { timeoutMs: 4000, maxRedirects: 3 }
      ));
    }
    const result = detectIframeBlockFromHeaders({
      xFrameOptions: res.headers.get("x-frame-options"),
      csp: res.headers.get("content-security-policy"),
    });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ blocked: false });
  }
}
