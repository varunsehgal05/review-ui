import { auth } from "@/lib/auth";
import { ensureUserProfile } from "@/lib/storage";
import { DEFAULT_USER_SETTINGS } from "@/app/api/settings/route";
import { SettingsClient } from "@/components/SettingsClient";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase() ?? null;

  const profile = email
    ? await ensureUserProfile(email, session?.user?.name || undefined).catch(() => null)
    : null;

  return (
    <SettingsClient
      signedIn={Boolean(email)}
      userEmail={email}
      userHandle={profile?.handle ?? null}
      initialSettings={{
        ...DEFAULT_USER_SETTINGS,
        ...(profile?.settings || {}),
      }}
      initialLinks={{
        linkedinUrl: profile?.linkedinUrl || "",
        githubUrl: profile?.githubUrl || "",
        websiteUrl: profile?.websiteUrl || "",
      }}
    />
  );
}
