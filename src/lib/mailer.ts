import nodemailer from "nodemailer";

export const isEmailDeliveryConfigured = Boolean(
  process.env.RESEND_API_KEY || process.env.EMAIL_SERVER
);

export async function sendNotificationEmail(params: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<{ sent: boolean; provider?: string }> {
  const from =
    process.env.EMAIL_FROM || "SiteScope <noreply@sitescope.local>";

  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [params.to],
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
      });
      if (res.ok) {
        return { sent: true, provider: "resend" };
      }
    } catch {
      // fall through
    }
  }

  if (process.env.EMAIL_SERVER) {
    try {
      const transporter = nodemailer.createTransport(process.env.EMAIL_SERVER);
      await transporter.sendMail({
        from,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      return { sent: true, provider: "smtp" };
    } catch {
      // fall through
    }
  }

  return { sent: false };
}
