import type { IntegrationChannel, WebhookEventType } from "@/types/review";

export function inferIntegrationChannel(targetUrl: string): IntegrationChannel {
  const lower = targetUrl.trim().toLowerCase();
  if (lower.includes("hooks.slack.com")) return "slack";
  if (lower.includes("discord.com/api/webhooks") || lower.includes("discordapp.com/api/webhooks")) {
    return "discord";
  }
  if (lower.includes("webhook.office.com") || lower.includes("logic.azure.com")) {
    return "teams";
  }
  if (lower.includes("linear.app") || lower.includes("api.linear.app")) {
    return "linear";
  }
  return "webhook";
}

export function formatChannelWebhookPayload(params: {
  channel?: IntegrationChannel;
  event: WebhookEventType | "webhook.test";
  deliveryId: string;
  timestamp: string;
  payload: Record<string, unknown>;
}): Record<string, unknown> {
  const channel = params.channel ?? "webhook";
  const p = params.payload;
  const siteUrl = String(p.url || p.host || "SiteScope Monitor");
  const reportUrl = String(p.reportUrl || "https://sitescope.runs-on.dev/submit");
  const summary = String(
    p.summary || p.reason || p.error || `Event ${params.event} triggered.`
  );
  const grade = p.grade ? ` (Grade ${String(p.grade)})` : "";

  if (channel === "slack") {
    return {
      text: `SiteScope Alert [${params.event}] — ${siteUrl}${grade}`,
      blocks: [
        {
          type: "header",
          text: {
            type: "plain_text",
            text: `SiteScope · ${params.event.replace(".", " ").toUpperCase()}`,
          },
        },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `*Website:* ${siteUrl}${grade}\n*Summary:* ${summary}\n*Report:* <${reportUrl}|Open SiteScope Evidence>`,
          },
        },
      ],
    };
  }

  if (channel === "discord") {
    const isDanger =
      params.event === "audit.failed" || params.event === "audit.regression";
    return {
      username: "SiteScope Quality Guardian",
      embeds: [
        {
          title: `SiteScope Alert · ${siteUrl}${grade}`,
          url: reportUrl,
          description: summary,
          color: isDanger ? 14904643 : 2382923,
          fields: [
            { name: "Event", value: params.event, inline: true },
            { name: "Report", value: `[Open Report](${reportUrl})`, inline: true },
          ],
          timestamp: params.timestamp,
        },
      ],
    };
  }

  if (channel === "teams") {
    return {
      "@type": "MessageCard",
      "@context": "http://schema.org/extensions",
      themeColor: params.event === "audit.completed" ? "245C4B" : "E36D43",
      summary: `SiteScope: ${siteUrl}`,
      sections: [
        {
          activityTitle: `SiteScope · ${params.event}${grade}`,
          activitySubtitle: siteUrl,
          text: summary,
        },
      ],
      potentialAction: [
        {
          "@type": "OpenUri",
          name: "Open SiteScope Report",
          targets: [{ os: "default", uri: reportUrl }],
        },
      ],
    };
  }

  if (channel === "linear") {
    return {
      event: params.event,
      deliveryId: params.deliveryId,
      timestamp: params.timestamp,
      title: `SiteScope: ${siteUrl}${grade} — ${params.event}`,
      description: `${summary}\n\nEvidence Report: ${reportUrl}`,
      priority: params.event === "audit.regression" ? 1 : 2,
      ...params.payload,
    };
  }

  return {
    event: params.event,
    deliveryId: params.deliveryId,
    timestamp: params.timestamp,
    ...params.payload,
  };
}
