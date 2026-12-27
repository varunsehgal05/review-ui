import { NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/admin";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import { createMagicToken, getRedisClient } from "@/lib/storage";
import {
  getPublicAppUrl,
  hasEmailDelivery,
  renderSiteScopeEmailHtml,
  sendNotificationEmail,
} from "@/lib/mailer";

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }

  const redisClient = getRedisClient();
  const ipAllowed = await checkDistributedRateLimit({
    key: `magic:ip:${getClientIp(request)}`,
    limit: 12,
    windowMs: 15 * 60 * 1000,
    redisClient,
  });
  if (!ipAllowed) {
    return NextResponse.json(
      { error: "Too many sign-in link requests. Please wait a few minutes." },
      { status: 429 }
    );
  }

  try {
    const body = (await request.json()) as {
      email?: string;
      callbackUrl?: string;
    };
    if (hasDangerousObjectKey(body)) {
      return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
    }
    const email = body.email?.trim().toLowerCase() ?? "";

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    const emailAllowed = await checkDistributedRateLimit({
      key: `magic:email:${email}`,
      limit: 5,
      windowMs: 15 * 60 * 1000,
      redisClient,
    });
    if (!emailAllowed) {
      return NextResponse.json(
        { error: "Too many sign-in links requested for this address. Wait 15 minutes." },
        { status: 429 }
      );
    }

    const emailConfigured = hasEmailDelivery();
    if (isAdminEmail(email) && !emailConfigured) {
      return NextResponse.json(
        {
          error:
            "Admin access requires Google Sign-In or your email & password.",
        },
        { status: 403 }
      );
    }

    const record = await createMagicToken(email);
    const origin = getPublicAppUrl(request.headers.get("origin"));
    const cbParam =
      body.callbackUrl && body.callbackUrl.startsWith("/")
        ? `&callbackUrl=${encodeURIComponent(body.callbackUrl)}`
        : "";
    const magicUrl = `${origin}/submit?magicToken=${record.token}${cbParam}`;

    let emailSent = false;
    if (emailConfigured) {
      const result = await sendNotificationEmail({
        to: email,
        subject: "Your SiteScope sign-in link",
        text: `Click the link below to sign in to SiteScope:\n\n${magicUrl}\n\nThis sign-in link expires in 30 minutes. If you didn't request this, you can safely ignore this email.`,
        html: renderSiteScopeEmailHtml({
          eyebrow: "SIGN-IN LINK",
          title: "Sign in to SiteScope",
          paragraphs: [
            "Use the button below to verify your email and sign in to your SiteScope account.",
            "For your security, this one-time link expires in 30 minutes.",
          ],
          ctaLabel: "Verify email & sign in →",
          ctaUrl: magicUrl,
          footerNote: "If you did not request this link, you can safely ignore this message.",
        }),
      });
      emailSent = result.sent;
      if (!emailSent) {
        return NextResponse.json(
          {
            error:
              result.error ||
              "Could not send the sign-in email right now. Try Google or password sign-in.",
          },
          { status: 502 }
        );
      }
    }

    if (!emailSent && isAdminEmail(email)) {
      return NextResponse.json(
        { error: "Admin sign-in link could not be delivered via email." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      email,
      smtpConfigured: emailSent,
      devLink: emailSent ? undefined : magicUrl,
      message: emailSent
        ? `Sign-in link sent to ${email} from sitescope.review@gmail.com. Check your inbox (or spam folder).`
        : `Magic sign-in link ready for ${email}. Click below to verify and sign in.`,
    });
  } catch {
    return NextResponse.json(
      { error: "Could not create sign-in link." },
      { status: 500 }
    );
  }
}
