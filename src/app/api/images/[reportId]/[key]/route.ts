import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { renderSampleSvgImage } from "@/lib/seed-sample";
import { getReportById, getReportImageBuffer } from "@/lib/storage";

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

  const session = await auth();
  const userEmail = session?.user?.email?.trim().toLowerCase() ?? null;

  if (reportId === "feedback") {
    if (!isAdminEmail(userEmail)) {
      return new NextResponse("Forbidden", { status: 403 });
    }
  } else if (reportId === "avatars") {
    // Public profile avatars
  } else {
    const report = await getReportById(reportId);
    if (report) {
      const visibility = report.visibility ?? (report.isPublicSample ? "public" : "private");
      const isOwner = Boolean(userEmail && report.ownerEmail.toLowerCase() === userEmail);
      const isShared = Boolean(
        userEmail && (report.sharedWith ?? []).map((e) => e.toLowerCase()).includes(userEmail)
      );
      const allowed =
        visibility === "public" ||
        (visibility === "authenticated" && Boolean(userEmail)) ||
        isOwner ||
        isShared ||
        isAdminEmail(userEmail);
      if (!allowed) {
        return new NextResponse("Forbidden", { status: 403 });
      }
    } else if (!userEmail) {
      return new NextResponse("Unauthorized", { status: 401 });
    }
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
      "X-Content-Type-Options": "nosniff",
    },
  });
}
