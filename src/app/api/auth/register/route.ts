import { NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/admin";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";
import { createUserAccount } from "@/lib/storage";

const regAttempts = new Map<string, number[]>();

function checkIpLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const recent = (regAttempts.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= 15) return false;
  recent.push(now);
  regAttempts.set(ip, recent);
  return true;
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!checkIpLimit(ip)) {
    return NextResponse.json(
      { error: "Too many sign-up attempts from this IP. Please try again later." },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      name?: string;
      email?: string;
      password?: string;
    };

    const name = (body.name || "").trim().slice(0, 80);
    const email = (body.email || "").trim().toLowerCase();
    const password = body.password || "";

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    if (isAdminEmail(email)) {
      return NextResponse.json(
        {
          error:
            "This email is reserved for Admin Desk. Sign in using Google or your admin password.",
        },
        { status: 403 }
      );
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters." },
        { status: 400 }
      );
    }

    const user = await createUserAccount({
      email,
      name: name || email.split("@")[0],
      password,
    });

    if (hasEmailDelivery()) {
      const appUrl = getPublicAppUrl(request.headers.get("origin"));
      await sendNotificationEmail({
        to: user.email,
        subject: "Welcome to SiteScope",
        text: `Hi ${user.name},\n\nYour SiteScope account is ready. Submit any URL to receive a dual-lens human UX and AI readability audit.\n\nOpen Submit Desk: ${appUrl}/submit`,
        html: renderSiteScopeEmailHtml({
          eyebrow: "ACCOUNT CREATED",
          title: `Welcome to SiteScope, ${user.name}!`,
          paragraphs: [
            "Your SiteScope account is active. You can submit any live website URL for a headless browser UX, accessibility, Core Web Vitals, A–Z interactive explorer, and AI readiness review.",
          ],
          highlightBox: [
            { label: "Account email", value: user.email },
          ],
          ctaLabel: "Open Submit Desk →",
          ctaUrl: `${appUrl}/submit`,
        }),
      }).catch(() => {});
    }

    return NextResponse.json(
      { ok: true, user: { email: user.email, name: user.name } },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not create account.";
    const status = message.includes("already exists") ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
