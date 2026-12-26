const DEFAULT_ADMINS = [
  "varun@sitescope.local",
  "varun.sehgal02@gmail.com",
  "varunsehgal02@gmail.com",
];

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const envAdmins = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ADMINS, ...envAdmins]);
  return allowed.has(normalized);
}
