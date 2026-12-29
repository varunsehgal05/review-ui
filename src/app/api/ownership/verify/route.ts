import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  buildOwnershipVerificationToken,
  normalizeDomainHost,
  verifyDomainOwnershipLive,
} from "@/lib/ownership";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import {
  deleteVerifiedDomainById,
  generateId,
  getRedisClient,
  listVerifiedDomainsByEmail,
  saveVerifiedDomain,
} from "@/lib/storage";

export async function GET(request: Request) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const rawHost = searchParams.get("host")?.trim();
  const domains = await listVerifiedDomainsByEmail(email);

  let challenge: { host: string; token: string } | null = null;
  if (rawHost) {
    try {
      const host = normalizeDomainHost(rawHost);
      challenge = {
        host,
        token: buildOwnershipVerificationToken(email, host),
      };
    } catch {
      // ignore invalid host preview
    }
  }

  return NextResponse.json({ domains, challenge });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const allowed = await checkDistributedRateLimit({
    key: `verify_domain:${email}:${getClientIp(request)}`,
    limit: 20,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many verification attempts. Please wait a bit." },
      { status: 429 }
    );
  }

  let body: { host?: string; method?: "dns_txt" | "well_known" };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  let host: string;
  try {
    host = normalizeDomainHost(body.host || "");
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid host." },
      { status: 400 }
    );
  }

  const method: "dns_txt" | "well_known" =
    body.method === "well_known" ? "well_known" : "dns_txt";
  const token = buildOwnershipVerificationToken(email, host);
  const check = await verifyDomainOwnershipLive({
    host,
    expectedToken: token,
    method,
  });

  if (!check.verified) {
    return NextResponse.json(
      {
        verified: false,
        host,
        token,
        detail: check.detail,
      },
      { status: 200 }
    );
  }

  const now = new Date().toISOString();
  const record = {
    id: `dom_${generateId(6)}`,
    ownerEmail: email.toLowerCase(),
    host,
    token,
    method,
    verified: true,
    verifiedAt: now,
    createdAt: now,
  };
  await saveVerifiedDomain(record);

  return NextResponse.json({
    verified: true,
    domain: record,
    detail: check.detail,
  });
}

export async function DELETE(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing domain id." }, { status: 400 });
  }
  const existing = await listVerifiedDomainsByEmail(email);
  if (!existing.some((d) => d.id === id)) {
    return NextResponse.json({ error: "Domain not found." }, { status: 404 });
  }
  await deleteVerifiedDomainById(id);
  return NextResponse.json({ deleted: true });
}
