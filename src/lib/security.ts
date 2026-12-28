import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

const MAX_MEMORY_RATE_KEYS = 5000;
const memoryRateWindows = new Map<string, number[]>();

export function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "local";
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10/8, 127/8
  if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const ipType = net.isIP(ip);
  if (ipType === 4) {
    return isPrivateIpv4(ip);
  }
  if (ipType === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("::ffff:")) {
      return isPrivateIpv4(ip.slice(7));
    }
    if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) {
      return true;
    }
    return false;
  }
  return false;
}

export function isDisallowedTargetHostname(
  rawHostname: string,
  allowLoopback = false
): boolean {
  const host = rawHostname.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return true;

  const isLoopbackName =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1";

  if (isLoopbackName) {
    return !allowLoopback;
  }

  if (
    host === "metadata.google.internal" ||
    host === "metadata" ||
    host.endsWith(".internal") ||
    host.endsWith(".local")
  ) {
    return true;
  }

  if (net.isIP(host) !== 0) {
    return isPrivateOrReservedIp(host);
  }

  return false;
}

export function validatePublicHttpUrl(
  rawUrl: string,
  options?: { allowLoopback?: boolean }
): string {
  const allowLoopback =
    options?.allowLoopback ?? process.env.NODE_ENV !== "production";
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Please enter a website URL.");
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error("That does not look like a valid http:// or https:// URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed.");
  }
  if (isDisallowedTargetHostname(parsed.hostname, allowLoopback)) {
    throw new Error("Private, local, or metadata network URLs are not allowed.");
  }
  return parsed.toString();
}

export async function assertResolvedPublicHost(
  urlStr: string,
  allowLoopback = process.env.NODE_ENV !== "production"
): Promise<string> {
  const normalized = validatePublicHttpUrl(urlStr, { allowLoopback });
  const parsed = new URL(normalized);
  const host = parsed.hostname.replace(/^\[|\]$/g, "");

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host) && !(allowLoopback && (host === "127.0.0.1" || host === "::1"))) {
      throw new Error("Resolved IP address belongs to a restricted network.");
    }
    return normalized;
  }

  if (allowLoopback && (host === "localhost" || host.endsWith(".localhost"))) {
    return normalized;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      throw new Error("Domain DNS resolution returned no addresses.");
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error("Resolved IP address belongs to a restricted network.");
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("restricted network")) {
      throw err;
    }
    // Allow external fetch/Playwright to surface clean domain error when DNS lookup fails transiently
  }

  return normalized;
}

export async function safeServerFetch(
  rawUrl: string,
  init: RequestInit = {},
  options?: { allowLoopback?: boolean; timeoutMs?: number; maxRedirects?: number }
): Promise<{ response: Response; finalUrl: string }> {
  const allowLoopback =
    options?.allowLoopback ?? process.env.NODE_ENV !== "production";
  const timeoutMs = options?.timeoutMs ?? 8000;
  const maxRedirects = options?.maxRedirects ?? 3;

  let currentUrl = await assertResolvedPublicHost(rawUrl, allowLoopback);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: "manual",
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });

    if (
      res.status >= 300 &&
      res.status < 400 &&
      res.headers.get("location")
    ) {
      if (hop === maxRedirects) {
        throw new Error("Too many redirects while fetching external resource.");
      }
      const nextUrl = new URL(res.headers.get("location")!, currentUrl).toString();
      currentUrl = await assertResolvedPublicHost(nextUrl, allowLoopback);
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error("Redirect limit exceeded.");
}

export function verifyImageMagicBytes(
  bytes: Uint8Array,
  declaredMime: string
): boolean {
  const mime = declaredMime.trim().toLowerCase();
  if (bytes.length < 12) return false;

  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const headerAscii4 = Buffer.from(bytes.subarray(0, 4)).toString("ascii");
  const isGif = headerAscii4 === "GIF8";
  const isWebp =
    headerAscii4 === "RIFF" &&
    Buffer.from(bytes.subarray(8, 12)).toString("ascii") === "WEBP";

  if (mime === "image/png") return isPng;
  if (mime === "image/jpeg" || mime === "image/jpg") return isJpeg;
  if (mime === "image/gif") return isGif;
  if (mime === "image/webp") return isWebp;
  return false;
}

export function verifyPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 1024))).toString("latin1");
  return head.includes("%PDF-");
}

export function verifySameOrigin(request: Request): boolean {
  const originHeader = request.headers.get("origin");
  if (!originHeader) return true;

  let originHost: string;
  try {
    originHost = new URL(originHeader).host.toLowerCase();
  } catch {
    return false;
  }

  const allowedHosts = new Set<string>();
  const reqHost = request.headers.get("host")?.toLowerCase();
  if (reqHost) allowedHosts.add(reqHost);

  const envUrls = [
    process.env.AUTH_URL,
    process.env.NEXTAUTH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];
  for (const raw of envUrls) {
    if (!raw?.trim()) continue;
    try {
      allowedHosts.add(new URL(raw.trim()).host.toLowerCase());
    } catch {
      // ignore invalid env URL
    }
  }

  return allowedHosts.has(originHost);
}

export async function checkDistributedRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  redisClient?: {
    incr: (k: string) => Promise<number>;
    pexpire: (k: string, ms: number) => Promise<number>;
  } | null;
}): Promise<boolean> {
  const { key, limit, windowMs, redisClient } = params;

  if (redisClient) {
    try {
      const count = await redisClient.incr(`sitescope:rl:${key}`);
      if (count === 1) {
        await redisClient.pexpire(`sitescope:rl:${key}`, windowMs);
      }
      return count <= limit;
    } catch {
      // fallback to in-memory window if Redis transiently errors
    }
  }

  const now = Date.now();
  if (memoryRateWindows.size >= MAX_MEMORY_RATE_KEYS) {
    // Evict oldest keys to prevent memory unbounded growth
    const firstKey = memoryRateWindows.keys().next().value;
    if (firstKey) memoryRateWindows.delete(firstKey);
  }
  const active = (memoryRateWindows.get(key) ?? []).filter(
    (ts) => now - ts < windowMs
  );
  if (active.length >= limit) {
    memoryRateWindows.set(key, active);
    return false;
  }
  active.push(now);
  memoryRateWindows.set(key, active);
  return true;
}

export function sanitizePromptInput(raw: string, maxLen = 4000): string {
  return String(raw || "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, "")
    .trim()
    .slice(0, maxLen);
}

export function wrapUntrustedPromptContent(
  tagName: string,
  raw: string,
  maxLen = 4000
): string {
  const safeTag = tagName.replace(/[^a-zA-Z0-9_-]/g, "");
  const cleaned = sanitizePromptInput(raw, maxLen).replace(
    new RegExp(`<\\/?${safeTag}\\b`, "gi"),
    `[tag:${safeTag}`
  );
  return `<${safeTag}>\n${cleaned}\n</${safeTag}>`;
}

export function hasDangerousObjectKey(input: unknown): boolean {
  if (!input || typeof input !== "object") return false;
  if (Array.isArray(input)) {
    return input.some((item) => hasDangerousObjectKey(item));
  }
  const obj = input as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return true;
    }
    if (hasDangerousObjectKey(obj[key])) return true;
  }
  return false;
}

export async function verifyLiveWebsiteReachable(rawUrl: string): Promise<{
  valid: boolean;
  normalizedUrl?: string;
  status?: number;
  finalUrl?: string;
  error?: string;
}> {
  let normalizedUrl: string;
  try {
    normalizedUrl = validatePublicHttpUrl(rawUrl);
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : "Invalid website URL.",
    };
  }

  // Allow localhost test targets during non-production development without requiring a running local port on API unit checks
  const parsed = new URL(normalizedUrl);
  if (
    process.env.NODE_ENV !== "production" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return { valid: true, normalizedUrl, status: 200, finalUrl: normalizedUrl };
  }

  try {
    const reqHeaders = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    };
    const probeUrl = async (target: string) => {
      let { response: res, finalUrl } = await safeServerFetch(
        target,
        { method: "HEAD", headers: reqHeaders },
        { timeoutMs: 3800, maxRedirects: 4 }
      );
      if (res.status === 405 || res.status === 501 || res.status === 404 || res.status === 403) {
        ({ response: res, finalUrl } = await safeServerFetch(
          target,
          { method: "GET", headers: reqHeaders },
          { timeoutMs: 3800, maxRedirects: 4 }
        ));
      }
      return { res, finalUrl };
    };

    let { res, finalUrl } = await probeUrl(normalizedUrl).catch(async (firstErr) => {
      // If bare apex domain failed DNS/connect, auto-try https://www.<host>
      if (!parsed.hostname.toLowerCase().startsWith("www.")) {
        const wwwUrl = normalizedUrl.replace(
          /^(https?:\/\/)/i,
          "$1www."
        );
        try {
          return await probeUrl(wwwUrl);
        } catch {}
      }
      throw firstErr;
    });

    if (res.status === 403) {
      const cfMit = (res.headers.get("cf-mitigated") || "").toLowerCase();
      const snippet = await res.text().catch(() => "");
      if (
        cfMit.includes("challenge") ||
        (/just a moment\.\.\.|challenge-platform|cf_chl/i.test(snippet) && snippet.length < 35000)
      ) {
        return {
          valid: false,
          normalizedUrl,
          status: 403,
          finalUrl,
          error:
            "Blocked by Cloudflare security check ('Just a moment...'): this website blocks automated browsers with an anti-bot challenge.",
        };
      }
    }

    if (res.status === 404 || res.status === 410 || res.status >= 500) {
      return {
        valid: false,
        normalizedUrl,
        status: res.status,
        finalUrl,
        error: `This URL returned HTTP ${res.status}. Verify the link opens a live working page before auditing.`,
      };
    }

    return {
      valid: true,
      normalizedUrl: finalUrl || normalizedUrl,
      status: res.status,
      finalUrl,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("restricted network") || msg.includes("not allowed")) {
      return { valid: false, normalizedUrl, error: msg };
    }
    return {
      valid: false,
      normalizedUrl,
      error: `Could not reach ${normalizedUrl} — double-check the domain spelling and ensure the site is live online.`,
    };
  }
}
