import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  createApiKey,
  deleteApiKeyById,
  listApiKeysByEmail,
} from "@/lib/storage";

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const keys = await listApiKeysByEmail(email);
  return NextResponse.json({ keys });
}

export async function POST(request: Request) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as { label?: string };
    const { record, rawKey } = await createApiKey({
      ownerEmail: email,
      label: body.label || "CI / PR Bot",
    });

    return NextResponse.json({ key: record, rawKey }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Could not generate API key." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") || "";
  if (!id) {
    return NextResponse.json({ error: "Missing key id" }, { status: 400 });
  }

  await deleteApiKeyById(id, email);
  return NextResponse.json({ ok: true });
}
