import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { generateId, listAllFeedback, saveFeedback } from "@/lib/storage";
import type { FeedbackCategory, UserFeedbackRecord } from "@/types/review";

const VALID_CATEGORIES: FeedbackCategory[] = [
  "bug",
  "feature",
  "review_quality",
  "ux",
  "general",
];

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

    const body = (await request.json()) as {
      category?: FeedbackCategory;
      rating?: number;
      message?: string;
      name?: string;
      email?: string;
      pageUrl?: string;
      reportSlug?: string;
    };

    const message = (body.message || "").trim();
    if (message.length < 4 || message.length > 2000) {
      return NextResponse.json(
        { error: "Please write between 4 and 2000 characters of feedback." },
        { status: 400 }
      );
    }

    const rawRating = Number(body.rating ?? 5);
    const rating = Number.isFinite(rawRating)
      ? Math.max(1, Math.min(5, Math.round(rawRating)))
      : 5;

    const category: FeedbackCategory = VALID_CATEGORIES.includes(
      body.category as FeedbackCategory
    )
      ? (body.category as FeedbackCategory)
      : "general";

    const guestEmailRaw = (body.email || "").trim().toLowerCase();
    const validGuestEmail =
      !sessionEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmailRaw)
        ? guestEmailRaw
        : null;
    const finalEmail = sessionEmail || validGuestEmail;

    const guestName = (body.name || "").trim().slice(0, 80);
    const finalName =
      sessionName ||
      guestName ||
      (finalEmail ? finalEmail.split("@")[0] : "Guest visitor");

    const now = new Date().toISOString();
    const record: UserFeedbackRecord = {
      id: generateId(5),
      userEmail: finalEmail,
      userName: finalName,
      category,
      rating,
      message,
      pageUrl: (body.pageUrl || "").trim().slice(0, 300) || undefined,
      reportSlug: (body.reportSlug || "").trim().slice(0, 140) || undefined,
      status: "new",
      createdAt: now,
      updatedAt: now,
    };

    await saveFeedback(record);
    return NextResponse.json({ ok: true, feedback: record }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Could not save your feedback." },
      { status: 500 }
    );
  }
}
