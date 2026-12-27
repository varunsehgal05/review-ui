import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ADMIN_EMAIL, isAdminEmail } from "@/lib/admin";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import {
  generateId,
  listAllFeedback,
  saveFeedback,
  saveFeedbackImage,
} from "@/lib/storage";
import type { FeedbackCategory, UserFeedbackRecord } from "@/types/review";

const VALID_CATEGORIES: FeedbackCategory[] = [
  "bug",
  "feature",
  "review_quality",
  "ux",
  "general",
];

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

const ipRate = new Map<string, number[]>();

function allowFeedbackFromIp(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const hits = (ipRate.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= 20) return false;
  hits.push(now);
  ipRate.set(ip, hits);
  return true;
}

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const all = await listAllFeedback(200);
  if (isAdminEmail(email)) {
    return NextResponse.json({ feedback: all });
  }

  const normalized = email.trim().toLowerCase();
  return NextResponse.json({
    feedback: all.filter((f) => f.userEmail?.toLowerCase() === normalized),
  });
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!allowFeedbackFromIp(ip)) {
    return NextResponse.json(
      { error: "Too many feedback submissions. Please try again later." },
      { status: 429 }
    );
  }

  try {
    const session = await auth();
    const sessionEmail = session?.user?.email?.trim().toLowerCase() || null;
    const sessionName = session?.user?.name?.trim() || "";

    const contentType = request.headers.get("content-type") || "";
    let rawCategory: unknown;
    let rawRating: unknown;
    let rawMessage = "";
    let rawName = "";
    let rawEmail = "";
    let rawPageUrl = "";
    let rawReportSlug = "";
    let uploadedImage: { buffer: Buffer; mimeType: string } | null = null;

    if (contentType.includes("multipart/form-data")) {
      const fd = await request.formData();
      rawCategory = fd.get("category");
      rawRating = fd.get("rating");
      rawMessage = String(fd.get("message") || "");
      rawName = String(fd.get("name") || "");
      rawEmail = String(fd.get("email") || "");
      rawPageUrl = String(fd.get("pageUrl") || "");
      rawReportSlug = String(fd.get("reportSlug") || "");

      const file = fd.get("image");
      if (file && file instanceof File && file.size > 0) {
        const mime = (file.type || "").toLowerCase();
        if (!ALLOWED_IMAGE_TYPES.has(mime)) {
          return NextResponse.json(
            { error: "Image must be PNG, JPG, WebP, or GIF." },
            { status: 400 }
          );
        }
        if (file.size > MAX_IMAGE_BYTES) {
          return NextResponse.json(
            { error: "Attached image must be 4 MB or smaller." },
            { status: 400 }
          );
        }
        const ab = await file.arrayBuffer();
        uploadedImage = {
          buffer: Buffer.from(ab),
          mimeType: mime === "image/jpg" ? "image/jpeg" : mime,
        };
      }
    } else {
      const body = (await request.json()) as {
        category?: FeedbackCategory;
        rating?: number;
        message?: string;
        name?: string;
        email?: string;
        pageUrl?: string;
        reportSlug?: string;
      };
      rawCategory = body.category;
      rawRating = body.rating;
      rawMessage = body.message || "";
      rawName = body.name || "";
      rawEmail = body.email || "";
      rawPageUrl = body.pageUrl || "";
      rawReportSlug = body.reportSlug || "";
    }

    const message = rawMessage.trim();
    if (message.length < 4 || message.length > 2000) {
      return NextResponse.json(
        { error: "Please write between 4 and 2000 characters of feedback." },
        { status: 400 }
      );
    }

    const parsedRating = Number(rawRating ?? 5);
    const rating = Number.isFinite(parsedRating)
      ? Math.max(1, Math.min(5, Math.round(parsedRating)))
      : 5;

    const category: FeedbackCategory = VALID_CATEGORIES.includes(
      rawCategory as FeedbackCategory
    )
      ? (rawCategory as FeedbackCategory)
      : "general";

    const guestEmailRaw = rawEmail.trim().toLowerCase();
    const validGuestEmail =
      !sessionEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmailRaw)
        ? guestEmailRaw
        : null;
    const finalEmail = sessionEmail || validGuestEmail;

    const guestName = rawName.trim().slice(0, 80);
    const finalName =
      sessionName ||
      guestName ||
      (finalEmail ? finalEmail.split("@")[0] : "Guest visitor");

    const id = generateId(5);
    let imageUrl: string | undefined;
    if (uploadedImage) {
      imageUrl = await saveFeedbackImage(
        id,
        uploadedImage.buffer,
        uploadedImage.mimeType
      );
    }

    const now = new Date().toISOString();
    const record: UserFeedbackRecord = {
      id,
      userEmail: finalEmail,
      userName: finalName,
      category,
      rating,
      message,
      ...(imageUrl ? { imageUrl } : {}),
      pageUrl: rawPageUrl.trim().slice(0, 300) || undefined,
      reportSlug: rawReportSlug.trim().slice(0, 140) || undefined,
      status: "new",
      createdAt: now,
      updatedAt: now,
    };

    await saveFeedback(record);

    if (hasEmailDelivery()) {
      const appUrl = getPublicAppUrl(request.headers.get("origin"));
      await sendNotificationEmail({
        to: ADMIN_EMAIL,
        subject: `New SiteScope feedback (${rating}★ · ${category}) from ${finalName}`,
        text: `New user feedback received on SiteScope.\n\nFrom: ${finalName}${finalEmail ? ` (${finalEmail})` : " (Guest)"}\nRating: ${rating}/5\nCategory: ${category}\nPage: ${record.pageUrl || "/"}\n${imageUrl ? "Screenshot attached: Yes\n" : ""}\nMessage:\n${message}\n\nOpen Admin Desk: ${appUrl}/admin`,
        html: renderSiteScopeEmailHtml({
          eyebrow: `USER FEEDBACK · ${rating}/5 ★`,
          title: `New ${category.replace("_", " ")} feedback from ${finalName}`,
          paragraphs: [message],
          highlightBox: [
            {
              label: "Sender",
              value: finalEmail ? `${finalName} (${finalEmail})` : `${finalName} (Guest)`,
            },
            { label: "Rating", value: `${rating} / 5 stars` },
            { label: "Page context", value: record.pageUrl || "/" },
            ...(imageUrl ? [{ label: "Attachment", value: "Screenshot image attached (view in Admin Desk)" }] : []),
          ],
          ctaLabel: "Open Admin Feedback Inbox →",
          ctaUrl: `${appUrl}/admin`,
        }),
      }).catch(() => {});
    }

    return NextResponse.json({ ok: true, feedback: record }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Could not save your feedback." },
      { status: 500 }
    );
  }
}
