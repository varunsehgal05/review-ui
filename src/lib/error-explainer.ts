export interface ExplainedAuditFailure {
  headline: string;
  easyReason: string;
  whatToDo: string;
  technicalDetail: string;
}

export function explainAuditFailure(
  rawError?: string | null,
  targetUrl?: string
): ExplainedAuditFailure {
  const err = (rawError || "").trim();
  const low = err.toLowerCase();
  const site = targetUrl || "that website";

  if (/err_name_not_resolved|enotfound|could not be resolved|no addresses/i.test(low)) {
    return {
      headline: "Website address not found online",
      easyReason: `We couldn't find ${site} on the internet (DNS lookup failed). The domain may be typed incorrectly, expired, or not published yet.`,
      whatToDo: "Double-check the spelling of your URL (e.g. https://yoursite.vercel.app) and open it in a browser tab first.",
      technicalDetail: err,
    };
  }

  if (/err_connection_refused|econnrefused|unreachable/i.test(low)) {
    return {
      headline: "Server refused the connection",
      easyReason: `${site} did not answer our browser request — the server might be sleeping, turned off, or blocking incoming traffic.`,
      whatToDo: "Make sure your site is deployed and awake before starting the audit.",
      technicalDetail: err,
    };
  }

  if (/timeout|timed out|exceeded/i.test(low)) {
    return {
      headline: "Website took too long to load",
      easyReason: `${site} took too long to finish loading initial bundles, heavy videos/3D graphics, or server requests within the browser budget.`,
      whatToDo: "If the site has large videos or 3D assets, try Quick Focus Scan first, or check that the page opens smoothly in a normal browser tab.",
      technicalDetail: err,
    };
  }

  if (/403|forbidden|cloudflare|captcha|cf-mitigated|access denied|bot/i.test(low)) {
    return {
      headline: "Blocked by website bot protection",
      easyReason: `${site} has strict anti-bot / Cloudflare firewall security turned on, so automated browsers were blocked from opening it.`,
      whatToDo: "Allow Playwright/User-Agent checks or run SiteScope against a staging/preview URL without a CAPTCHA wall.",
      technicalDetail: err,
    };
  }

  if (/ssl|cert|err_cert|unable_to_verify_leaf_signature/i.test(low)) {
    return {
      headline: "Website SSL (HTTPS) certificate issue",
      easyReason: `Your browser security check flagged an invalid or expired HTTPS certificate on ${site}.`,
      whatToDo: "Renew or fix your domain SSL certificate in Vercel/Cloudflare/DNS settings.",
      technicalDetail: err,
    };
  }

  if (/etxtbsy|ebusy|chromium|browsertype\.launch/i.test(low)) {
    return {
      headline: "Temporary browser worker startup hiccup",
      easyReason: "Our cloud browser worker ran into a temporary file-busy/memory limit while starting Chrome.",
      whatToDo: "Wait 10 seconds and click Retry — our backup browser worker will pick it right up.",
      technicalDetail: err,
    };
  }

  if (/not allowed|private|local|metadata|restricted network/i.test(low)) {
    return {
      headline: "Private or localhost URL cannot be audited remotely",
      easyReason: "Localhost (`127.0.0.1`) or private network addresses only exist on your computer, so our cloud servers can't reach them.",
      whatToDo: "Deploy a preview URL (Vercel, Netlify, Cloudflare Pages, or Render) and paste that public link.",
      technicalDetail: err,
    };
  }

  return {
    headline: "Browser audit could not complete cleanly",
    easyReason: `In easy words: our browser ran into an unexpected error while inspecting ${site} (${err ? err.slice(0, 140) : "connection dropped"}).`,
    whatToDo: "Verify your site loads normally in a private browser tab and try again cleanly.",
    technicalDetail: err || "Unknown audit failure",
  };
}
