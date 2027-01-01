import crypto from "node:crypto";

export const ADMIN_EMAIL = "varun.sehgal02@gmail.com";
export const SECONDARY_ADMIN_EMAIL = "sitescope.review@gmail.com";
export const EXTRA_CO_ADMIN_EMAILS = ["sahil12345work@gmail.com"] as const;

export const ADMIN_EMAILS: readonly string[] = Array.from(
  new Set([
    ADMIN_EMAIL,
    SECONDARY_ADMIN_EMAIL,
    ...EXTRA_CO_ADMIN_EMAILS,
    ...(process.env.ADMIN_EMAILS_EXTRA || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  ])
);

// Scrypt salt:derived hash for the configured admin credential
const DEFAULT_ADMIN_PASSWORD_HASH =
  "9f4a2b7c81e04d3a6f5c2b910e84d3a7:96e6e9fdb3a53f42181f287fc26df3f664449041c484fa94d948823d6326ac8350e8b2c25a985a42fd41c6d1993399e31a5de5e109add132a62e7288f5476bfa";

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email.trim().toLowerCase());
}

export function verifyAdminPassword(password: string): boolean {
  if (!password) return false;
  const envPlain = process.env.ADMIN_PASSWORD;
  if (envPlain && envPlain.length > 0) {
    const a = Buffer.from(password, "utf8");
    const b = Buffer.from(envPlain, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const storedHash =
    process.env.ADMIN_PASSWORD_HASH?.trim() || DEFAULT_ADMIN_PASSWORD_HASH;
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, "hex");
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}
