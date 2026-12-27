import { NextResponse } from "next/server";
import {
  checkDistributedRateLimit,
  getClientIp,
  verifyLiveWebsiteReachable,
} from "@/lib/security";
import { getRedisClient } from "@/lib/storage";

export async function GET(request: Request) {
  const allowed = await checkDistributedRateLimit({
    key: `link-check:${getClientIp(request)}`,
    limit: 60,
    windowMs: 10 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { valid: false, error: "Too many link checks. Please wait a minute." },
      { status: 429 }
    );
  }

  const { searchParams } = new URL(request.url);
  const rawUrl = searchParams.get("url") || "";
  if (!rawUrl.trim()) {
    return NextResponse.json(
      { valid: false, error: "Enter a website URL to verify." },
      { status: 400 }
    );
  }

  const result = await verifyLiveWebsiteReachable(rawUrl);
  return NextResponse.json(result, { status: result.valid ? 200 : 400 });
}
