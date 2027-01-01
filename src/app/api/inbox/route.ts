import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { verifySameOrigin } from "@/lib/security";
import {
  acknowledgeChangeInboxItem,
  listChangeInboxByEmail,
} from "@/lib/storage";

export async function GET() {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const items = await listChangeInboxByEmail(email, 100);
  return NextResponse.json({ items });
}

export async function PATCH(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    acknowledged?: boolean;
  };
  if (!body.id) {
    return NextResponse.json({ error: "Missing inbox item id." }, { status: 400 });
  }
  const updated = await acknowledgeChangeInboxItem(
    body.id,
    email,
    typeof body.acknowledged === "boolean" ? body.acknowledged : true
  );
  if (!updated) {
    return NextResponse.json({ error: "Inbox item not found." }, { status: 404 });
  }
  return NextResponse.json({ item: updated });
}
