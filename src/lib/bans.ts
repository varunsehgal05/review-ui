import crypto from "node:crypto";
import { ADMIN_EMAIL, isAdminEmail } from "@/lib/admin";
import { getClientIp } from "@/lib/security";
import {
  deleteLeaderboardEntriesByOwnerEmail,
  generateId,
  getTelemetryByEmail,
  listAllBans,
  listAllTelemetry,
  saveBanRecord,
  saveTelemetryRecord,
} from "@/lib/storage";
import type {
  BanScope,
  UserBanRecord,
  UserTelemetryRecord,
} from "@/types/review";

export function deriveWifiSubnet(rawIp?: string | null): string | null {
  const ip = (rawIp || "").trim().replace(/^::ffff:/i, "");
  if (!ip || ip === "local" || ip === "::1" || ip === "127.0.0.1") return null;

  // IPv4 /24 prefix (first 3 octets)
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    if (v4[1] === "10" || v4[1] === "127") return `${v4[1]}.${v4[2]}.${v4[3]}.*`;
    return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  }

  // IPv6 /48 prefix
  if (ip.includes(":")) {
    const groups = ip.split(":").filter(Boolean).slice(0, 3);
    if (groups.length >= 2) {
      return `${groups.join(":")}::/48`;
    }
  }
  return null;
}

export function extractSignalsFromRequest(
  request: Request,
  explicitEmail?: string | null
): {
  email: string | null;
  ip: string | null;
  wifiSubnet: string | null;
  systemFingerprint: string | null;
  deviceTokenId: string | null;
  userAgent: string;
} {
  const rawIp = getClientIp(request);
  const ip = rawIp && rawIp !== "local" ? rawIp : null;
  const wifiSubnet = deriveWifiSubnet(ip);

  const cookieHeader = request.headers.get("cookie") || "";
  const parseCookie = (name: string): string | null => {
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? decodeURIComponent(match[1]).trim() : null;
  };

  const fpHeader = request.headers.get("x-sitescope-fp")?.trim() || null;
  const systemFingerprint = (fpHeader || parseCookie("ss_fp"))?.slice(0, 96) || null;
  const deviceTokenId = parseCookie("ss_sys_id")?.slice(0, 96) || null;
  const email = explicitEmail ? explicitEmail.trim().toLowerCase() : null;
  const userAgent = (request.headers.get("user-agent") || "").slice(0, 260);

  return {
    email,
    ip,
    wifiSubnet,
    systemFingerprint,
    deviceTokenId,
    userAgent,
  };
}

export function buildDeviceSummaryLabel(ua: string, platform?: string, screen?: string): string {
  const os = /Windows/i.test(ua)
    ? "Windows"
    : /Mac OS X|Macintosh/i.test(ua)
      ? "macOS"
      : /Android/i.test(ua)
        ? "Android"
        : /iPhone|iPad|iOS/i.test(ua)
          ? "iOS"
          : /Linux/i.test(ua)
            ? "Linux"
            : platform || "Unknown OS";
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Chrome\//i.test(ua) && !/Chromium/i.test(ua)
      ? "Chrome"
      : /Firefox\//i.test(ua)
        ? "Firefox"
        : /Safari\//i.test(ua) && !/Chrome/i.test(ua)
          ? "Safari"
          : "Browser";
  return [os, browser, screen].filter(Boolean).join(" · ");
}

function uniqueAppend(existing: string[] | undefined, value?: string | null, limit = 16): string[] {
  const arr = Array.isArray(existing) ? [...existing] : [];
  const clean = (value || "").trim();
  if (!clean) return arr;
  if (!arr.includes(clean)) {
    arr.unshift(clean);
  }
  return arr.slice(0, limit);
}

export async function recordUserTelemetry(params: {
  email: string;
  name?: string;
  ip?: string | null;
  wifiSubnet?: string | null;
  systemFingerprint?: string | null;
  deviceTokenId?: string | null;
  userAgent?: string;
  deviceLabel?: string;
}): Promise<UserTelemetryRecord> {
  const email = params.email.trim().toLowerCase();
  const prev = await getTelemetryByEmail(email);
  const next: UserTelemetryRecord = {
    email,
    name: params.name || prev?.name,
    lastIp: params.ip || prev?.lastIp,
    allIps: uniqueAppend(prev?.allIps, params.ip, 20),
    lastWifiSubnet: params.wifiSubnet || prev?.lastWifiSubnet,
    allWifiSubnets: uniqueAppend(prev?.allWifiSubnets, params.wifiSubnet, 20),
    lastSystemFingerprint: params.systemFingerprint || prev?.lastSystemFingerprint,
    allSystemFingerprints: uniqueAppend(prev?.allSystemFingerprints, params.systemFingerprint, 20),
    lastDeviceTokenId: params.deviceTokenId || prev?.lastDeviceTokenId,
    allDeviceTokenIds: uniqueAppend(prev?.allDeviceTokenIds, params.deviceTokenId, 20),
    lastUserAgent: params.userAgent || prev?.lastUserAgent,
    lastDeviceLabel: params.deviceLabel || prev?.lastDeviceLabel,
    lastSeenAt: new Date().toISOString(),
  };
  await saveTelemetryRecord(next);
  return next;
}

export interface BanCheckResult {
  banned: boolean;
  leaderboardBanned: boolean;
  ban?: UserBanRecord;
  matchedBy?: ("email" | "ip" | "wifi" | "system" | "cookie")[];
}

function isBanActiveNow(ban: UserBanRecord): boolean {
  if (!ban.active) return false;
  if (ban.expiresAt) {
    const ms = Date.parse(ban.expiresAt);
    if (Number.isFinite(ms) && ms <= Date.now()) {
      return false;
    }
  }
  return true;
}

export async function checkAccessBan(signals: {
  email?: string | null;
  ip?: string | null;
  wifiSubnet?: string | null;
  systemFingerprint?: string | null;
  deviceTokenId?: string | null;
}): Promise<BanCheckResult> {
  // Admin account is always safeguarded against self-lockout
  if (signals.email && isAdminEmail(signals.email)) {
    return { banned: false, leaderboardBanned: false };
  }

  const allBans = await listAllBans(300);
  const emailNorm = signals.email ? signals.email.trim().toLowerCase() : null;
  const wifiSub = signals.wifiSubnet || deriveWifiSubnet(signals.ip);

  for (const ban of allBans) {
    if (!isBanActiveNow(ban)) continue;

    const matchedBy: ("email" | "ip" | "wifi" | "system" | "cookie")[] = [];
    if (emailNorm && ban.targetEmail && ban.targetEmail.toLowerCase() === emailNorm) {
      matchedBy.push("email");
    }
    if (signals.ip && ban.ips.includes(signals.ip)) {
      matchedBy.push("ip");
    }
    if (wifiSub && ban.wifiSubnets.includes(wifiSub)) {
      matchedBy.push("wifi");
    }
    if (signals.systemFingerprint && ban.systemFingerprints.includes(signals.systemFingerprint)) {
      matchedBy.push("system");
    }
    if (signals.deviceTokenId && ban.deviceTokenIds.includes(signals.deviceTokenId)) {
      matchedBy.push("cookie");
    }

    if (matchedBy.length === 0) continue;

    const isFullOrSystemBan = ban.scopes.some((s) =>
      ["full", "account", "ip", "wifi", "system"].includes(s)
    );
    const isLeaderboardOnly = !isFullOrSystemBan && ban.banLeaderboard;

    // Anti-evasion: automatically absorb newly seen IP, WiFi subnet, browser cookie,
    // or hardware fingerprint onto an active full/system ban so browser/account switching fails.
    if (isFullOrSystemBan) {
      let mutated = false;
      const updated: UserBanRecord = { ...ban };
      if (signals.ip && !updated.ips.includes(signals.ip)) {
        updated.ips = uniqueAppend(updated.ips, signals.ip, 40);
        mutated = true;
      }
      if (wifiSub && !updated.wifiSubnets.includes(wifiSub)) {
        updated.wifiSubnets = uniqueAppend(updated.wifiSubnets, wifiSub, 40);
        mutated = true;
      }
      if (
        signals.systemFingerprint &&
        !updated.systemFingerprints.includes(signals.systemFingerprint)
      ) {
        updated.systemFingerprints = uniqueAppend(
          updated.systemFingerprints,
          signals.systemFingerprint,
          40
        );
        mutated = true;
      }
      if (signals.deviceTokenId && !updated.deviceTokenIds.includes(signals.deviceTokenId)) {
        updated.deviceTokenIds = uniqueAppend(
          updated.deviceTokenIds,
          signals.deviceTokenId,
          40
        );
        mutated = true;
      }
      if (mutated) {
        updated.updatedAt = new Date().toISOString();
        void saveBanRecord(updated);
      }
    }

    return {
      banned: isFullOrSystemBan,
      leaderboardBanned: isFullOrSystemBan || ban.banLeaderboard || isLeaderboardOnly,
      ban,
      matchedBy,
    };
  }

  return { banned: false, leaderboardBanned: false };
}

export async function issueComprehensiveBan(params: {
  targetEmail?: string;
  ip?: string;
  wifiSubnet?: string;
  systemFingerprint?: string;
  scopes: BanScope[];
  reason: string;
  bannedBy?: string;
  durationHours?: number | null;
}): Promise<UserBanRecord> {
  const emailNorm = params.targetEmail?.trim().toLowerCase() || undefined;
  if (emailNorm && isAdminEmail(emailNorm)) {
    throw new Error("Admin account cannot be banned.");
  }

  const telemetry = emailNorm ? await getTelemetryByEmail(emailNorm) : null;
  const scopes = params.scopes.length > 0 ? params.scopes : (["full"] as BanScope[]);
  const isFull = scopes.includes("full");

  const ips = new Set<string>();
  const wifiSubnets = new Set<string>();
  const systemFingerprints = new Set<string>();
  const deviceTokenIds = new Set<string>();

  if (params.ip?.trim()) ips.add(params.ip.trim());
  if (params.wifiSubnet?.trim()) wifiSubnets.add(params.wifiSubnet.trim());
  if (params.systemFingerprint?.trim()) systemFingerprints.add(params.systemFingerprint.trim());

  if (telemetry) {
    if (isFull || scopes.includes("ip")) {
      for (const i of telemetry.allIps) ips.add(i);
    }
    if (isFull || scopes.includes("wifi")) {
      for (const w of telemetry.allWifiSubnets) wifiSubnets.add(w);
    }
    if (isFull || scopes.includes("system")) {
      for (const f of telemetry.allSystemFingerprints) systemFingerprints.add(f);
      for (const t of telemetry.allDeviceTokenIds) deviceTokenIds.add(t);
    }
  }

  // Derive WiFi subnets from any provided IPs
  if (isFull || scopes.includes("wifi")) {
    for (const i of ips) {
      const sub = deriveWifiSubnet(i);
      if (sub) wifiSubnets.add(sub);
    }
  }

  const banLeaderboard = isFull || scopes.includes("leaderboard");
  const now = new Date().toISOString();
  const expiresAt =
    params.durationHours && params.durationHours > 0
      ? new Date(Date.now() + params.durationHours * 3600 * 1000).toISOString()
      : null;

  // Reuse existing active ban for same email if present so rules merge cleanly
  const existingBans = await listAllBans(300);
  const existing = emailNorm
    ? existingBans.find((b) => b.active && b.targetEmail?.toLowerCase() === emailNorm)
    : undefined;

  const record: UserBanRecord = {
    id: existing?.id || generateId(6),
    targetEmail: emailNorm ?? existing?.targetEmail,
    ips: Array.from(new Set([...(existing?.ips ?? []), ...ips])),
    wifiSubnets: Array.from(new Set([...(existing?.wifiSubnets ?? []), ...wifiSubnets])),
    systemFingerprints: Array.from(
      new Set([...(existing?.systemFingerprints ?? []), ...systemFingerprints])
    ),
    deviceTokenIds: Array.from(
      new Set([...(existing?.deviceTokenIds ?? []), ...deviceTokenIds])
    ),
    scopes: Array.from(new Set([...(existing?.scopes ?? []), ...scopes])),
    banLeaderboard: Boolean(existing?.banLeaderboard || banLeaderboard),
    reason: params.reason.trim().slice(0, 300) || "Violated SiteScope community & usage policy.",
    bannedBy: params.bannedBy || ADMIN_EMAIL,
    active: true,
    expiresAt,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  await saveBanRecord(record);

  if (banLeaderboard && emailNorm) {
    await deleteLeaderboardEntriesByOwnerEmail(emailNorm);
  }

  return record;
}

export async function generateDeviceTokenCookieValue(): Promise<string> {
  return crypto.randomBytes(18).toString("hex");
}

export async function listBanAndTelemetryDirectory() {
  const [bans, telemetry] = await Promise.all([
    listAllBans(300),
    listAllTelemetry(400),
  ]);
  return { bans, telemetry };
}

export async function enforceRequestNotBanned(
  request: Request,
  explicitEmail?: string | null,
  options?: { checkLeaderboard?: boolean }
): Promise<{
  blocked: boolean;
  reason?: string;
  banId?: string;
  leaderboardBlocked?: boolean;
}> {
  const signals = extractSignalsFromRequest(request, explicitEmail);
  const res = await checkAccessBan(signals);
  if (res.banned && res.ban) {
    return {
      blocked: true,
      leaderboardBlocked: true,
      banId: res.ban.id,
      reason: `Access suspended (${res.ban.reason}). Reference ID: ${res.ban.id}.`,
    };
  }
  if (options?.checkLeaderboard && res.leaderboardBanned && res.ban) {
    return {
      blocked: true,
      leaderboardBlocked: true,
      banId: res.ban.id,
      reason: `Leaderboard access is restricted for this account (${res.ban.reason}).`,
    };
  }
  return { blocked: false };
}
