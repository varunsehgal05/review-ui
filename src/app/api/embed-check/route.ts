import { NextResponse } from "next/server";
import { detectIframeBlockFromHeaders, validateTargetUrl } from "@/lib/auditor";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawUrl = searchParams.get("url") || "";
  if (!rawUrl) {
    return NextResponse.json({ blocked: false });
  }

  let normalizedUrl: string;
  try {
    normalizedUrl = validateTargetUrl(rawUrl);
  } catch {
    return NextResponse.json({ blocked: false });
  }

  try {
    let res = await fetch(normalizedUrl, {
      method: "HEAD",
      signal: AbortSignal.timeout(4000),
      redirect: "follow",
    });
    if (res.status === 405 || res.status === 403) {
      res = await fetch(normalizedUrl, {
        method: "GET",
        signal: AbortSignal.timeout(4000),
        redirect: "follow",
      });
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
