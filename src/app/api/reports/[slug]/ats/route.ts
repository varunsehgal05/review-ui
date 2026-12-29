import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import {
  buildEvidenceSkillMatrix,
  buildSixDimensionScorecard,
  extractStructuredJd,
} from "@/lib/ats-scoring";
import {
  evaluateAtsAgainstJobDescription,
  fetchResumeTextFromUrl,
} from "@/lib/resume-analyzer";
import {
  checkDistributedRateLimit,
  getClientIp,
  hasDangerousObjectKey,
  verifySameOrigin,
} from "@/lib/security";
import { SAMPLE_REPORT_SLUG } from "@/lib/seed-sample";
import { checkSafeText } from "@/lib/moderation";
import { getRedisClient, getReportBySlug, saveReport } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 30;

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
    key: `ats:${userEmail || getClientIp(request)}`,
    limit: 40,
    windowMs: 60 * 60 * 1000,
    redisClient: getRedisClient(),
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Rate limit reached for ATS checks. Please wait before trying again." },
      { status: 429 }
    );
  }

  const report = await getReportBySlug(slug);
  if (!report) {
    return NextResponse.json({ error: "Report not found." }, { status: 404 });
  }

  const visibility = report.visibility ?? (report.isPublicSample ? "public" : "private");
  const isOwnerOrAdmin =
    Boolean(userEmail) &&
    (isAdminEmail(userEmail!) || report.ownerEmail.toLowerCase() === userEmail);
  const isShared =
    Boolean(userEmail) &&
    (report.sharedWith ?? []).map((e) => e.toLowerCase()).includes(userEmail!);
  const canView =
    slug === SAMPLE_REPORT_SLUG ||
    visibility === "public" ||
    (visibility === "authenticated" && Boolean(userEmail)) ||
    isOwnerOrAdmin ||
    isShared;

  if (!canView) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: { jobDescription?: string };
  try {
    body = (await request.json()) as { jobDescription?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (hasDangerousObjectKey(body)) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const jobDescription = (body.jobDescription || "").trim().slice(0, 10000);
  const jdSafety = checkSafeText(jobDescription, "job description");
  if (!jdSafety.safe) {
    return NextResponse.json({ error: jdSafety.reason }, { status: 400 });
  }
  if (jobDescription.length < 25) {
    return NextResponse.json(
      {
        error:
          "Never run ATS without a Job Description. Paste the full target role JD (at least 25 characters).",
      },
      { status: 400 }
    );
  }

  const existingResume = report.diagnostics.resumeReview;
  let resumeText = existingResume?.extractedResumeText?.trim() || "";

  if (!resumeText && existingResume?.resumeUrl) {
    const fetched = await fetchResumeTextFromUrl(existingResume.resumeUrl);
    if (fetched?.text && fetched.text.trim().length >= 60) {
      resumeText = fetched.text.trim();
    }
  }

  if (!resumeText || resumeText.length < 40) {
    return NextResponse.json(
      {
        error:
          "No extracted Résumé file text is stored on this report yet. Re-audit this site (so SiteScope downloads its PDF résumé) or upload your Résumé on /submit first.",
      },
      { status: 400 }
    );
  }

  const atsReview = evaluateAtsAgainstJobDescription({
    resumeText,
    resumeSource: existingResume?.source ?? "site_pdf",
    resumeUrl: existingResume?.resumeUrl,
    jobDescription,
    targetRole: report.targetRole,
  });

  if (!atsReview) {
    return NextResponse.json(
      { error: "Please provide a complete Job Description to compute an ATS score." },
      { status: 400 }
    );
  }

  const jdStructured = extractStructuredJd(jobDescription);
  const portfolioTxt = [
    report.hero.intro,
    report.hero.lead,
    report.hero.reviewerNote,
    ...(report.agents?.modes?.rendered?.facts?.map((f) => `${f.label} ${f.evidence || ""}`) || []),
  ]
    .filter(Boolean)
    .join(" ");
  const skillEvidenceMatrix = buildEvidenceSkillMatrix({
    resumeText,
    jdText: jobDescription,
    portfolioText: portfolioTxt,
  });
  const updatedSix = existingResume?.sixDimensions
    ? buildSixDimensionScorecard({
        atsParsabilityPct: atsReview.breakdown.atsParsabilityPct,
        jdMatchPct: atsReview.atsScore,
        techSkillsPct: existingResume.sixDimensions.technicalSkills,
        experienceImpactPct: atsReview.breakdown.impactEvidencePct,
        projectsEvidencePct: existingResume.sixDimensions.projectsEvidence,
        readabilityPct: existingResume.sixDimensions.presentationReadability,
      })
    : undefined;

  const canPersist = isOwnerOrAdmin || isShared;
  if (canPersist && existingResume) {
    await saveReport({
      ...report,
      diagnostics: {
        ...report.diagnostics,
        resumeReview: {
          ...existingResume,
          extractedResumeText: resumeText,
          atsReview,
          jdStructured,
          skillEvidenceMatrix,
          ...(updatedSix ? { sixDimensions: updatedSix } : {}),
        },
      },
    });
  }

  return NextResponse.json({
    atsReview,
    jdStructured,
    skillEvidenceMatrix,
    ...(updatedSix ? { sixDimensions: updatedSix } : {}),
    persisted: canPersist,
  });
}
