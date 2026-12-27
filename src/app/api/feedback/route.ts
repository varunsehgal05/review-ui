import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ADMIN_EMAIL, isAdminEmail } from "@/lib/admin";
import { enforceRequestNotBanned } from "@/lib/bans";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifyImageMagicBytes,
  verifySameOrigin,
} from "@/lib/security";
import { moderateUploadedImage } from "@/lib/image-moderation";
import { checkSafeFields } from "@/lib/moderation";
import {
  generateId,
  getRedisClient,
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
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const allowed = await checkDistributedRateLimit({
    key: `feedback:${getClientIp(request)}`,
    limit: 20,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many feedback submissions. Please try again later." },
      { status: 429 }
    );
  }

  try {
    const session = await auth();
    const sessionEmail = session?.user?.email?.trim().toLowerCase() || null;
    const banCheck = await enforceRequestNotBanned(request, sessionEmail);
    if (banCheck.blocked) {
      return NextResponse.json({ error: banCheck.reason }, { status: 403 });
    }
    const sessionName = session?.user?.name?.trim() || "";

    const contentType = request.headers.get("content-type") || "";
    let rawCategory: unknown;
    let rawRating: unknown;
    let rawMessage = "";
    let rawName = "";
    let rawEmail = "";
    let rawPageUrl = "";
    let rawReportSlug = "";
    let uploadedImage: { buffer: Buffer; mimeType: string; fileName: string } | null = null;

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
        const buf = Buffer.from(ab);
        if (!verifyImageMagicBytes(buf, mime)) {
          return NextResponse.json(
            { error: "Image file contents do not match a valid PNG, JPG, WebP, or GIF signature." },
            { status: 400 }
          );
        }
        uploadedImage = {
          buffer: buf,
          mimeType: mime === "image/jpg" ? "image/jpeg" : mime,
          fileName: file.name || "feedback.png",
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
      if (hasDangerousObjectKey(body)) {
        return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
      }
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
    const textSafety = checkSafeFields([
      { label: "feedback message", value: message },
      { label: "name", value: rawName },
    ]);
    if (!textSafety.safe) {
      return NextResponse.json({ error: textSafety.reason }, { status: 400 });
    }
    if (uploadedImage) {
      const imgSafety = await moderateUploadedImage({
        buffer: uploadedImage.buffer,
        mimeType: uploadedImage.mimeType,
        fileName: uploadedImage.fileName,
      });
      if (!imgSafety.safe) {
        return NextResponse.json(
          { error: imgSafety.reason || "Attached image failed 18+ safety checks." },
          { status: 400 }
        );
      }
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
