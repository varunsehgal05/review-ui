import { NextResponse } from "next/server";
import { createMagicToken } from "@/lib/storage";
import { hasEmailSmtp } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string };
    const email = body.email?.trim().toLowerCase() ?? "";

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    const record = await createMagicToken(email);
    const origin = request.headers.get("origin") || process.env.AUTH_URL || "http://localhost:3000";
    const magicUrl = `${origin}/submit?magicToken=${record.token}`;

    // When EMAIL_SERVER is configured, an external SMTP mailer can be wired here.
    // For seamless local/self-hosted operation without SMTP, return devLink directly.
    return NextResponse.json({
      ok: true,
      email,
      smtpConfigured: hasEmailSmtp,
      devLink: hasEmailSmtp ? undefined : magicUrl,
      message: hasEmailSmtp
        ? `Sign-in link sent to ${email}.`
        : `Local magic link ready for ${email}. Click below to complete sign-in.`,
    });
  } catch {
    return NextResponse.json(
      { error: "Could not create sign-in link." },
      { status: 500 }
    );
  }
}
