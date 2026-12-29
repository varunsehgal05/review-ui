import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { checkSafeText } from "@/lib/moderation";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
  wrapUntrustedPromptContent,
} from "@/lib/security";
import { SAMPLE_REPORT_SLUG } from "@/lib/seed-sample";
import { getRedisClient, getReportBySlug } from "@/lib/storage";

export const maxDuration = 30;

type ImproveMode = "wording" | "technical" | "impact";

function buildDeterministicBulletImprovement(params: {
  bullet: string;
  mode: ImproveMode;
}): {
  original: string;
  identifiedProblem: string;
  improvedVersion: string;
  explanation: string;
  questionToConfirm: string;
} {
  const clean = params.bullet.trim().replace(/^[\s•*\-]+/, "");
  const hasWeakStart = /^(worked on|helped with|responsible for|assisted with|made|did)\b/i.test(
    clean
  );
  const hasMetric = /\b\d+(?:\.\d+)?%|\b\d+x\b|\b\d+\s*(?:ms|s|users|pages|components|teams)\b/i.test(
    clean
  );

  const rewrittenBody = clean
    .replace(/^worked on\s+/i, "Developed and maintained ")
    .replace(/^helped with\s+/i, "Contributed to building and refining ")
    .replace(/^responsible for\s+/i, "Owned end-to-end implementation of ")
    .replace(/^assisted with\s+/i, "Collaborated to deliver ");

  let improvedVersion = rewrittenBody;
  if (params.mode === "technical" && !/architecture|responsive|state|api|component/i.test(rewrittenBody)) {
    improvedVersion = `${rewrittenBody.replace(/\.$/, "")}, implementing modular components, type-safe state flows, and responsive layouts.`;
  } else if (params.mode === "impact" && !hasMetric) {
    improvedVersion = `${rewrittenBody.replace(/\.$/, "")}, measurably improving [confirm exact % / latency / user outcome] across target workflows.`;
  } else if (!/^[A-Z]/.test(improvedVersion)) {
    improvedVersion = improvedVersion.charAt(0).toUpperCase() + improvedVersion.slice(1);
  }

  return {
    original: clean,
    identifiedProblem: hasWeakStart
      ? "Opens with a passive duty phrase instead of a concrete engineering or design action verb."
      : !hasMetric
        ? "Describes activity without a concrete technical scope or measurable outcome."
        : "Phrasing can be tightened for faster 6-second recruiter scanning.",
    improvedVersion,
    explanation:
      params.mode === "technical"
        ? "Replaces passive phrasing with concrete architectural, component, and state-management ownership."
        : params.mode === "impact"
          ? "Highlights outcome-focused structure while leaving an explicit placeholder for your verified real metric."
          : "Replaces weak opening verbs with strong action-oriented phrasing without inventing unverified claims.",
    questionToConfirm: hasMetric
      ? "Double-check that the scope, tools, and existing numbers reflect your direct contribution."
      : "Do you have a genuine measurement you can fill in (such as load-time reduction, users reached, or delivery time)?",
  };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden origin." }, { status: 403 });
  }
  const { slug } = await context.params;
  const session = await auth();
  const userEmail = session?.user?.email?.toLowerCase() ?? null;

  const allowed = await checkDistributedRateLimit({
    key: `resume_improve:${userEmail || getClientIp(request)}`,
    limit: 30,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "Too many rewrite requests." }, { status: 429 });
  }

  const report = await getReportBySlug(slug);
  if (!report) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }
  const visibility = report.visibility ?? (report.isPublicSample ? "public" : "private");
  const canView =
    slug === SAMPLE_REPORT_SLUG ||
    visibility === "public" ||
    (visibility === "authenticated" && Boolean(userEmail)) ||
    (Boolean(userEmail) &&
      (isAdminEmail(userEmail!) ||
        report.ownerEmail.toLowerCase() === userEmail ||
        (report.sharedWith ?? []).map((e) => e.toLowerCase()).includes(userEmail!)));
  if (!canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: { bullet?: string; mode?: ImproveMode; jobDescription?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const bullet = String(body.bullet || "").trim().slice(0, 600);
  if (bullet.length < 10) {
    return NextResponse.json(
      { error: "Provide a résumé bullet point (at least 10 characters)." },
      { status: 400 }
    );
  }
  const safe = checkSafeText(bullet, "résumé bullet");
  if (!safe.safe) {
    return NextResponse.json({ error: safe.reason }, { status: 400 });
  }

  const mode: ImproveMode =
    body.mode === "technical" || body.mode === "impact" ? body.mode : "wording";
  const jdContext = String(body.jobDescription || "").trim().slice(0, 1200);

  const systemPrompt =
    "You improve a single candidate résumé bullet truthfully. NEVER invent metrics, percentages, company results, or tools not already mentioned. If measurable results are missing, keep a placeholder or ask the candidate in questionToConfirm. Return ONLY compact JSON with keys: original, identifiedProblem, improvedVersion, explanation, questionToConfirm.";
  const userPrompt = wrapUntrustedPromptContent(
    "resume_bullet_rewrite",
    `Mode: ${mode}\nRole context: ${report.targetRole}\nOriginal bullet: ${bullet}\n${jdContext ? `Job description excerpt: ${jdContext}` : ""}`
  );

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();

  if (openaiKey) {
    try {
      const client = new OpenAI({ apiKey: openaiKey });
      const completion = await client.chat.completions.create({
        model: "gpt-4o-mini",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      });
      const raw = completion.choices[0]?.message?.content;
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        if (parsed.improvedVersion) {
          return NextResponse.json({ ...parsed, engine: "openai" });
        }
      }
    } catch {
      // fallback cleanly
    }
  }

  if (geminiKey) {
    try {
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const resp = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: `${systemPrompt}\n\n${userPrompt}`,
      });
      const raw = resp.text?.replace(/```json|```/gi, "").trim();
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        if (parsed.improvedVersion) {
          return NextResponse.json({ ...parsed, engine: "gemini" });
        }
      }
    } catch {
      // fallback cleanly
    }
  }

  return NextResponse.json({
    ...buildDeterministicBulletImprovement({ bullet, mode }),
    engine: "deterministic-safe",
  });
}
