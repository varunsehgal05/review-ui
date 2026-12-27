import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { moderateUploadedImage } from "@/lib/image-moderation";
import { checkDistributedRateLimit, getClientIp, verifySameOrigin } from "@/lib/security";
import {
  ensureUserProfile,
  getRedisClient,
  saveAvatarImage,
  updateUserProfile,
} from "@/lib/storage";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);
const MAX_AVATAR_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const allowed = await checkDistributedRateLimit({
    key: `avatar:${email || getClientIp(request)}`,
    limit: 20,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many avatar uploads. Please wait before trying again." },
      { status: 429 }
    );
  }

  try {
    const fd = await request.formData();
    const file = fd.get("avatar");
    if (!file || !(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Please attach an image file." }, { status: 400 });
    }

    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.has(mime)) {
      return NextResponse.json(
        { error: "Avatar must be PNG, JPG, WebP, or GIF." },
        { status: 400 }
      );
    }
    if (file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: "Avatar must be 4 MB or smaller." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const safety = await moderateUploadedImage({
      buffer,
      mimeType: mime,
      fileName: file.name,
    });
    if (!safety.safe) {
      return NextResponse.json(
        {
          error:
            safety.reason ||
            "Uploaded avatar image violates SiteScope 18+ safety policy.",
        },
        { status: 400 }
      );
    }

    const existing = await ensureUserProfile(email, session?.user?.name || undefined);
    const customUrlRaw = String(fd.get("firebaseUrl") || "").trim();
    const useFirebaseUrl =
      customUrlRaw.startsWith("https://firebasestorage.googleapis.com/") ||
      customUrlRaw.startsWith("https://storage.googleapis.com/");

    const avatarUrl = useFirebaseUrl
      ? customUrlRaw
      : await saveAvatarImage(
          existing.handle,
          buffer,
          mime === "image/jpg" ? "image/jpeg" : mime
        );

    const updated = await updateUserProfile(email, { avatarUrl });
    return NextResponse.json({ ok: true, avatarUrl, profile: updated });
  } catch {
    return NextResponse.json(
      { error: "Could not upload profile photo." },
      { status: 500 }
    );
  }
}
