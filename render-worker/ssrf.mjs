import dns from "node:dns/promises";
import net from "node:net";

const DNS_CACHE_TTL_MS = 30_000;
const dnsResolutionCache = new Map();

function normalizeHost(rawHost) {
  return String(rawHost || "").replace(/^\[|\]$/g, "").trim().toLowerCase();
}

export function isPrivateOrReservedIp(ip) {
  const clean = normalizeHost(ip).split("%")[0];
  if (!clean) return true;

  const ipType = net.isIP(clean);
  if (ipType === 4) {
    const parts = clean.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8 "this network"
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
    if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
    if (a >= 224) return true; // 224.0.0.0+ multicast & reserved
    return false;
  }

  if (ipType === 6) {
    if (clean === "::" || clean === "::1") return true;
    const mappedV4 = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mappedV4) return isPrivateOrReservedIp(mappedV4[1]);
    const mappedHex = clean.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateOrReservedIp(ipv4);
    }
    if (/^fe[89ab][0-9a-f]?:/i.test(clean)) return true; // fe80::/10 link-local
    if (/^(?:fc|fd)[0-9a-f]{0,2}:/i.test(clean)) return true; // fc00::/7 unique local
    if (/^ff[0-9a-f]{0,2}:/i.test(clean)) return true; // ff00::/8 multicast
    if (/^2001:db8:/i.test(clean)) return true; // documentation prefix
    return false;
  }

  return false;
}

export function isDisallowedTargetHost(hostname) {
  const host = normalizeHost(hostname);
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata" ||
    host === "metadata.google.internal" ||
    host === "host.docker.internal" ||
    host === "gateway.docker.internal" ||
    host === "kubernetes.default.svc"
  ) {
    return true;
  }
  if (net.isIP(host)) {
    return isPrivateOrReservedIp(host);
  }
  return false;
}

export function validateTargetUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) throw new Error("Missing URL.");
  const hasExplicitScheme =
    /^(?:[a-z][a-z0-9+.-]*:\/\/|javascript:|data:|vbscript:|file:|about:|blob:)/i.test(
      trimmed
    );
  const withScheme = hasExplicitScheme ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are supported.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed.");
  }
  if (isDisallowedTargetHost(parsed.hostname)) {
    throw new Error("Private, loopback, or metadata hosts cannot be audited by the remote worker.");
  }
  return parsed.toString();
}

async function resolveWithCache(hostname, lookupFn) {
  const customLookup = typeof lookupFn === "function";
  const now = Date.now();
  if (!customLookup) {
    const cached = dnsResolutionCache.get(hostname);
    if (cached && now - cached.ts < DNS_CACHE_TTL_MS) {
      return cached.records;
    }
  }
  const fn = lookupFn ?? ((h) => dns.lookup(h, { all: true }));
  const records = await fn(hostname);
  const normalized = Array.isArray(records) ? records : records ? [records] : [];
  if (!customLookup && normalized.length > 0) {
    dnsResolutionCache.set(hostname, { ts: now, records: normalized });
    if (dnsResolutionCache.size > 512) {
      const oldestKey = dnsResolutionCache.keys().next().value;
      if (oldestKey) dnsResolutionCache.delete(oldestKey);
    }
  }
  return normalized;
}

export async function assertPublicResolvedHost(rawUrl, options = {}) {
  const normalizedUrl = validateTargetUrl(rawUrl);
  const parsed = new URL(normalizedUrl);
  const host = normalizeHost(parsed.hostname);

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error("Private network IP addresses are blocked by worker SSRF policy.");
    }
    return { normalizedUrl, hostname: host, addresses: [host] };
  }

  let records = [];
  try {
    records = await resolveWithCache(host, options.lookupFn);
  } catch {
    throw new Error(`Could not resolve public DNS records for ${host}.`);
  }

  const ips = records
    .map((r) => (typeof r === "string" ? r : r?.address))
    .filter(Boolean);
  if (ips.length === 0) {
    throw new Error(`No public DNS A/AAAA records resolved for ${host}.`);
  }
  for (const ip of ips) {
    if (isPrivateOrReservedIp(ip)) {
      throw new Error("Target host resolved to a private or internal network address.");
    }
  }
  return { normalizedUrl, hostname: host, addresses: ips };
}

export async function safeWorkerFetch(rawUrl, init = {}, maxRedirects = 4, options = {}) {
  let currentUrl = String(rawUrl || "").trim();
  const fetchImpl = options.fetchFn ?? fetch;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const resolved = await assertPublicResolvedHost(currentUrl, options);
    currentUrl = resolved.normalizedUrl;

    const response = await fetchImpl(currentUrl, {
      ...init,
      redirect: "manual",
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        return response;
      }
      if (hop === maxRedirects) {
        throw new Error("Too many HTTP redirects while verifying target URL.");
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return response;
  }

  throw new Error("Redirect resolution exceeded safety bounds.");
}

export async function attachSsrfRouteGuard(context, options = {}) {
  const { isBlockedRequest, getExtraHeaders } = options;

  await context.route("**/*", async (route) => {
    const req = route.request();
    const reqUrl = req.url();

    if (/^(?:data:|blob:|about:)/i.test(reqUrl)) {
      return route.continue().catch(() => {});
    }
    if (!/^https?:/i.test(reqUrl)) {
      return route.abort().catch(() => {});
    }

    try {
      await assertPublicResolvedHost(reqUrl);
    } catch {
      return route.abort("accessdenied").catch(() => {});
    }

    if (typeof isBlockedRequest === "function") {
      try {
        if (isBlockedRequest(route, req)) {
          return route.abort().catch(() => {});
        }
      } catch {}
    }

    const extraHeaders = typeof getExtraHeaders === "function" ? getExtraHeaders(req) : null;
    if (extraHeaders) {
      return route.continue({ headers: { ...req.headers(), ...extraHeaders } }).catch(() => {});
    }
    return route.continue().catch(() => {});
  });
}
