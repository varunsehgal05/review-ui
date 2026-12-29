import crypto from "node:crypto";
import dns from "node:dns/promises";
import { safeServerFetch } from "@/lib/security";

export function normalizeDomainHost(rawUrlOrHost: string): string {
  const trimmed = rawUrlOrHost.trim().toLowerCase();
  if (!trimmed) throw new Error("Domain or URL is required.");
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const u = new URL(withProto);
  return u.hostname.replace(/^www\./, "");
}

export function buildOwnershipVerificationToken(email: string, host: string): string {
  const secret =
    process.env.AUTH_SECRET?.trim() || "sitescope-ownership-fallback-salt";
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`${email.trim().toLowerCase()}:${host.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 20);
  return `sitescope-verify=${digest}`;
}

export async function verifyDomainOwnershipLive(params: {
  host: string;
  expectedToken: string;
  method: "dns_txt" | "well_known";
}): Promise<{ verified: boolean; detail: string }> {
  const host = normalizeDomainHost(params.host);

  if (params.method === "dns_txt") {
    try {
      const txtRecords = await dns.resolveTxt(host);
      const flattened = txtRecords.map((parts) => parts.join("").trim());
      if (flattened.some((val) => val.includes(params.expectedToken))) {
        return {
          verified: true,
          detail: `Verified DNS TXT record containing ${params.expectedToken} on ${host}.`,
        };
      }
      return {
        verified: false,
        detail: `No TXT record on ${host} matched "${params.expectedToken}". (Found ${flattened.length} TXT record(s); DNS propagation can take a few minutes.)`,
      };
    } catch (err) {
      return {
        verified: false,
        detail: `DNS TXT lookup failed for ${host}: ${
          err instanceof Error ? err.message : "no TXT records"
        }`,
      };
    }
  }

  // .well-known/sitescope-verify.txt check (SSRF-safe)
  const targetUrl = `https://${host}/.well-known/sitescope-verify.txt`;
  try {
    const { response: res } = await safeServerFetch(
      targetUrl,
      { method: "GET", headers: { "User-Agent": "SiteScope-Verifier/1.0" } },
      { maxRedirects: 2, timeoutMs: 6000 }
    );
    if (!res.ok) {
      return {
        verified: false,
        detail: `${targetUrl} returned HTTP ${res.status}. Upload a plain-text file containing "${params.expectedToken}".`,
      };
    }
    const text = (await res.text()).trim();
    if (text.includes(params.expectedToken)) {
      return {
        verified: true,
        detail: `Verified ownership token cleanly at ${targetUrl}.`,
      };
    }
    return {
      verified: false,
      detail: `${targetUrl} is reachable, but did not contain "${params.expectedToken}".`,
    };
  } catch (err) {
    return {
      verified: false,
      detail: `Could not fetch ${targetUrl}: ${
        err instanceof Error ? err.message : "unreachable"
      }`,
    };
  }
}
