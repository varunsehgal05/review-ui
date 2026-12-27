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

  let contentType = "image/jpeg";
  if (buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50) {
    contentType = "image/png";
  } else if (buffer.length >= 4 && buffer.subarray(0, 4).toString("ascii") === "GIF8") {
    contentType = "image/gif";
  } else if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    contentType = "image/webp";
  }

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
