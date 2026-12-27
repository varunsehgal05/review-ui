import { NextResponse } from "next/server";
import { isAdminEmail } from "@/lib/admin";
import { auth } from "@/lib/auth";
import { runWeeklyLeaderboardRankDigest } from "@/lib/rank-digest";
import { verifySameOrigin } from "@/lib/security";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email || !isAdminEmail(email)) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  let body: { force?: boolean; onlyEmail?: string } = {};
  try {
    body = (await request.json()) as { force?: boolean; onlyEmail?: string };
  } catch {
    body = {};
  }

  try {
    const summary = await runWeeklyLeaderboardRankDigest({
      force: Boolean(body.force),
      onlyEmail: body.onlyEmail?.trim() || undefined,
    });
    return NextResponse.json({
      ok: true,
      ...summary,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not send weekly leaderboard rank emails.",
      },
      { status: 500 }
    );
  }
}
