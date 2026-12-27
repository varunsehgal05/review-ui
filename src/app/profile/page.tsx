import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ensureUserProfile } from "@/lib/storage";

export const dynamic = "force-dynamic";

export default async function MyProfileRedirectPage() {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) {
    redirect("/submit?callbackUrl=/profile");
  }

  const profile = await ensureUserProfile(
    email,
    session?.user?.name || undefined
  );
  redirect(`/u/${profile.handle}`);
}
