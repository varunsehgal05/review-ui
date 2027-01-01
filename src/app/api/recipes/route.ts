import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { checkSafeFields } from "@/lib/moderation";
import { BUILTIN_AUDIT_RECIPES } from "@/lib/recipes";
import { sanitizeCustomScenarios } from "@/lib/scenarios";
import { hasDangerousObjectKey, verifySameOrigin } from "@/lib/security";
import {
  deleteAuditRecipeById,
  generateId,
  listAuditRecipesForUser,
  saveAuditRecipe,
} from "@/lib/storage";
import type {
  AuditMode,
  AuditRecipeRecord,
  AuditSimulationOptions,
  ReviewLevel,
  SiteCategory,
} from "@/types/review";

const VALID_CATS = new Set<SiteCategory>(["portfolio", "saas", "landing", "webapp", "other"]);
const VALID_LEVELS = new Set<ReviewLevel>(["beginner", "intermediate", "senior", "flagship"]);

export async function GET() {
  const session = await auth();
  const custom = await listAuditRecipesForUser(session?.user?.email ?? null);
  return NextResponse.json({
    builtin: BUILTIN_AUDIT_RECIPES,
    custom,
    recipes: [...custom, ...BUILTIN_AUDIT_RECIPES],
  });
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in to save custom recipes." }, { status: 401 });
  }

  let body: {
    name?: string;
    description?: string;
    siteCategory?: SiteCategory;
    reviewLevel?: ReviewLevel;
    auditDepth?: "standard" | "full";
    auditMode?: AuditMode;
    simulationOptions?: AuditSimulationOptions;
    focusQuestion?: string;
    targetRole?: string;
    customScenarios?: unknown;
    tags?: string[];
    isPublic?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const name = (body.name || "").trim().slice(0, 70);
  const description =
    (body.description || "").trim().slice(0, 220) || "Custom reusable SiteScope recipe.";
  const focusQuestion = (body.focusQuestion || "").trim().slice(0, 300);
  const targetRole = (body.targetRole || "").trim().slice(0, 100) || "Primary Visitor";

  if (!name) {
    return NextResponse.json({ error: "Recipe name is required." }, { status: 400 });
  }
  const mod = checkSafeFields([
    { label: "recipe name", value: name },
    { label: "description", value: description },
    { label: "focus question", value: focusQuestion },
    { label: "target role", value: targetRole },
  ]);
  if (!mod.safe) {
    return NextResponse.json({ error: mod.reason }, { status: 400 });
  }

  const existing = await listAuditRecipesForUser(email);
  const ownCount = existing.filter(
    (r) => r.ownerEmail.toLowerCase() === email.toLowerCase()
  ).length;
  if (ownCount >= 20) {
    return NextResponse.json(
      { error: "Maximum 20 custom audit recipes per account." },
      { status: 400 }
    );
  }

  const recipe: AuditRecipeRecord = {
    id: `rec_${generateId(5)}`,
    ownerEmail: email.toLowerCase(),
    name,
    description,
    siteCategory:
      body.siteCategory && VALID_CATS.has(body.siteCategory)
        ? body.siteCategory
        : "landing",
    reviewLevel:
      body.reviewLevel && VALID_LEVELS.has(body.reviewLevel)
        ? body.reviewLevel
        : "intermediate",
    auditDepth: body.auditDepth === "standard" ? "standard" : "full",
    auditMode:
      body.auditMode === "readonly" || body.auditMode === "verified_owner"
        ? body.auditMode
        : "interactive",
    ...(body.simulationOptions ? { simulationOptions: body.simulationOptions } : {}),
    focusQuestion,
    targetRole,
    customScenarios: sanitizeCustomScenarios(body.customScenarios, "https://example.com"),
    tags: Array.isArray(body.tags)
      ? body.tags.map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 5)
      : ["custom"],
    isPublic: Boolean(body.isPublic),
    createdAt: new Date().toISOString(),
  };

  await saveAuditRecipe(recipe);
  return NextResponse.json({ recipe }, { status: 201 });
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
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }
  const ok = await deleteAuditRecipeById(id, email);
  return ok
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "Recipe not found." }, { status: 404 });
}
