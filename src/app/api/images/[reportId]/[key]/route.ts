import { NextResponse } from "next/server";
import { renderSampleSvgImage } from "@/lib/seed-sample";
import { getReportImageBuffer } from "@/lib/storage";

export async function GET(
  _request: Request,
  context: { params: Promise<{ reportId: string; key: string }> }
) {
  const { reportId, key } = await context.params;

  if (reportId === "sample") {
    const svg = renderSampleSvgImage(key);
    return new NextResponse(svg, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  const buffer = await getReportImageBuffer(reportId, key);
  if (!buffer) {
    return new NextResponse("Image not found", { status: 404 });
  }

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
