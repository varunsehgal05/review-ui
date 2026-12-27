import nodemailer from "nodemailer";

export function hasEmailDelivery(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() ||
      process.env.EMAIL_SERVER?.trim() ||
      (process.env.GMAIL_USER?.trim() && process.env.GMAIL_APP_PASSWORD?.trim())
  );
}

export const isEmailDeliveryConfigured = hasEmailDelivery();

export function getPublicAppUrl(requestOrigin?: string | null): string {
  if (requestOrigin && /^https?:\/\//i.test(requestOrigin)) {
    return requestOrigin.replace(/\/$/, "");
  }
  if (process.env.AUTH_URL?.trim()) {
    return process.env.AUTH_URL.trim().replace(/\/$/, "");
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`;
  }
  return "https://review-ui-tau.vercel.app";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderSiteScopeEmailHtml(params: {
  eyebrow: string;
  title: string;
  paragraphs: string[];
  highlightBox?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const safeEyebrow = escapeHtml(params.eyebrow);
  const safeTitle = escapeHtml(params.title);
  const paragraphsHtml = params.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#333d58;">${escapeHtml(p)}</p>`
    )
    .join("");

  const boxHtml =
    params.highlightBox && params.highlightBox.length > 0
      ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:18px 0;background:#f4f5fa;border:1px solid #d4d8e4;border-radius:10px;">
          <tr><td style="padding:14px 16px;">
            ${params.highlightBox
              .map(
                (item) =>
                  `<div style="margin:4px 0;font-size:13px;color:#141b33;"><strong style="color:#394982;">${escapeHtml(
                    item.label
                  )}:</strong> ${escapeHtml(item.value)}</div>`
              )
              .join("")}
          </td></tr>
        </table>`
      : "";

  const ctaHtml =
    params.ctaLabel && params.ctaUrl
      ? `<div style="margin:24px 0 10px;">
          <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background:#141b33;color:#f5d565;text-decoration:none;padding:12px 24px;border-radius:999px;font-size:14px;font-weight:600;">
            ${escapeHtml(params.ctaLabel)}
          </a>
        </div>`
      : "";

  const footer = escapeHtml(
    params.footerNote ||
      "Sent by SiteScope · Dual-lens human UX & AI readability reviews"
  );

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px 12px;background:#faf9f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#141b33;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #cbd0de;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="background:#141b33;padding:20px 24px;border-bottom:3px solid #f5d565;">
          <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#f5d565;font-weight:700;">
            SITESCOPE
          </div>
          <div style="font-size:12px;color:#cad2e6;margin-top:2px;">
            Dual-lens website audit &amp; portfolio review
          </div>
        </td>
      </tr>
      <tr>
        <td style="padding:26px 24px;">
          <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#394982;font-weight:700;margin-bottom:8px;">
            ${safeEyebrow}
          </div>
          <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:#141b33;">
            ${safeTitle}
          </h1>
          ${paragraphsHtml}
          ${boxHtml}
          ${ctaHtml}
        </td>
      </tr>
      <tr>
        <td style="padding:14px 24px;background:#faf9f4;border-top:1px solid #e5e8f1;font-size:12px;color:#4a5572;">
          ${footer}
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendNotificationEmail(params: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<{ sent: boolean; provider?: string; error?: string }> {
  const from =
    process.env.EMAIL_FROM?.trim() || "SiteScope <sitescope.review@gmail.com>";

  if (process.env.RESEND_API_KEY?.trim()) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY.trim()}`,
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

  const emailServer = process.env.EMAIL_SERVER?.trim();
  const gmailUser = process.env.GMAIL_USER?.trim();
  const gmailAppPassword = process.env.GMAIL_APP_PASSWORD?.trim();

  if (emailServer || (gmailUser && gmailAppPassword)) {
    try {
      const transporter = emailServer
        ? nodemailer.createTransport(emailServer)
        : nodemailer.createTransport({
            host: "smtp.gmail.com",
            port: 465,
            secure: true,
            auth: {
              user: gmailUser,
              pass: gmailAppPassword!.replace(/\s+/g, ""),
            },
          });

      await transporter.sendMail({
        from,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      return { sent: true, provider: "smtp" };
    } catch (err) {
      return {
        sent: false,
        error: err instanceof Error ? err.message : "SMTP send failed",
      };
    }
  }

  return { sent: false, error: "No email provider configured" };
}
