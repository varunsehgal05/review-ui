import { NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/admin";
import { createMagicToken } from "@/lib/storage";
import { isEmailDeliveryConfigured, sendNotificationEmail } from "@/lib/mailer";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      email?: string;
      callbackUrl?: string;
    };
    const email = body.email?.trim().toLowerCase() ?? "";

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    if (isAdminEmail(email) && !isEmailDeliveryConfigured) {
      return NextResponse.json(
        {
          error:
            "Admin access requires Google Sign-In or your email & password.",
        },
        { status: 403 }
      );
    }

    const record = await createMagicToken(email);
    const origin =
      request.headers.get("origin") ||
      process.env.AUTH_URL ||
      "http://localhost:3000";
    const cbParam =
      body.callbackUrl && body.callbackUrl.startsWith("/")
        ? `&callbackUrl=${encodeURIComponent(body.callbackUrl)}`
        : "";
    const magicUrl = `${origin}/submit?magicToken=${record.token}${cbParam}`;

    let emailSent = false;
    if (isEmailDeliveryConfigured) {
      const result = await sendNotificationEmail({
        to: email,
        subject: "Your SiteScope sign-in link",
        text: `Click to sign in to SiteScope:\n\n${magicUrl}\n\nThis link expires in 30 minutes.`,
      });
      emailSent = result.sent;
    }

    return NextResponse.json({
      ok: true,
      email,
      smtpConfigured: emailSent,
      devLink: emailSent ? undefined : magicUrl,
      message: emailSent
        ? `Sign-in link sent to ${email}. Check your inbox.`
        : `Magic sign-in link ready for ${email}. Click below to verify and sign in.`,
    });
  } catch {
    return NextResponse.json(
      { error: "Could not create sign-in link." },
      { status: 500 }
    );
  }
}
