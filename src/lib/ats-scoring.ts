import type {
  AtsMatchResult,
  AtsParsabilityCheck,
  ReviewLevel,
  SiteCategory,
} from "@/types/review";

export const SKILL_CATALOG: Array<{
  name: string;
  pattern: RegExp;
  category: "core" | "ai" | "tooling";
}> = [
  // Design & UX
  { name: "Figma", pattern: /\bfigma\b/i, category: "core" },
  { name: "Design Systems", pattern: /\bdesign systems?\b|\bdesign tokens?\b/i, category: "core" },
  { name: "UI/UX Design", pattern: /\bui\/?ux\b|\bproduct design\b|\buser experience\b/i, category: "core" },
  { name: "Prototyping & Wireframing", pattern: /\bprototyp(?:e|ing)\b|\bwirefram(?:e|ing)\b/i, category: "core" },
  { name: "User Research & Usability Testing", pattern: /\buser research\b|\busability testing?\b/i, category: "core" },
  { name: "WCAG / Accessibility (a11y)", pattern: /\bwcag\b|\baccessibility\b|\ba11y\b|\baria\b/i, category: "core" },
  { name: "Framer / Motion Design", pattern: /\bframer\b|\bmotion design\b|\bmicro-?interactions?\b/i, category: "tooling" },
  // Frontend & Web
  { name: "React", pattern: /\breact(?:\.?js)?\b/i, category: "core" },
  { name: "Next.js", pattern: /\bnext\.?js\b/i, category: "core" },
  { name: "TypeScript", pattern: /\btypescript\b/i, category: "core" },
  { name: "JavaScript", pattern: /\bjavascript\b|\bes6\b/i, category: "core" },
  { name: "Tailwind CSS", pattern: /\btailwind\b/i, category: "tooling" },
  { name: "HTML / CSS", pattern: /\bhtml5?\b|\bcss3?\b/i, category: "core" },
  { name: "Responsive / Mobile UX", pattern: /\bresponsive\b|\bmobile-first\b/i, category: "core" },
  { name: "Playwright / E2E Testing", pattern: /\bplaywright\b|\bcypress\b|\bpuppeteer\b/i, category: "tooling" },
  { name: "Vitest / Jest / Automated Testing", pattern: /\bvitest\b|\bjest\b|\bunit test(?:s|ing)\b/i, category: "tooling" },
  { name: "Core Web Vitals / Performance", pattern: /\bcore web vitals\b|\bperformance optimi[sz]ation\b|\blcp\b/i, category: "tooling" },
  // Backend & Infra
  { name: "Node.js", pattern: /\bnode\.?js\b|\bexpress\b/i, category: "core" },
  { name: "Python", pattern: /\bpython\b|\bfastapi\b|\bdjango\b/i, category: "core" },
  { name: "Go", pattern: /\bgolang\b|\bgo\b(?=\s+(?:backend|services|api|systems))/i, category: "core" },
  { name: "Rust", pattern: /\brust\b/i, category: "core" },
  { name: "PostgreSQL / SQL", pattern: /\bpostgres(?:ql)?\b|\bsql\b|\bneon\b/i, category: "core" },
  { name: "MongoDB", pattern: /\bmongodb\b/i, category: "core" },
  { name: "Redis / Caching", pattern: /\bredis\b|\bupstash\b|\bcaching\b/i, category: "tooling" },
  { name: "Docker / Containers", pattern: /\bdocker\b|\bkubernetes\b|\bk8s\b/i, category: "tooling" },
  { name: "CI/CD & GitHub Actions", pattern: /\bci\/?cd\b|\bgithub actions\b/i, category: "tooling" },
  { name: "Observability / OpenTelemetry", pattern: /\bopentelemetry\b|\bobservability\b|\bsentry\b|\bprometheus\b/i, category: "tooling" },
  { name: "Cloud (Vercel / AWS / GCP / Render)", pattern: /\bvercel\b|\baws\b|\bgcp\b|\bcloudflare\b|\bfirebase\b|\brender\b/i, category: "tooling" },
  // Modern AI / LLM Skills (2025-2026 ongoing)
  { name: "LLM APIs (OpenAI / Gemini / Claude)", pattern: /\bopenai\b|\bgpt-?4\b|\bgemini\b|\bclaude\b|\banthropic\b|\bllm\b/i, category: "ai" },
  { name: "Vercel AI SDK / Streaming UI", pattern: /\bai sdk\b|\bstreaming ui\b|\bstructured output\b/i, category: "ai" },
  { name: "AI Agents & Tool Calling / MCP", pattern: /\bagentic\b|\bai agents?\b|\bmcp\b|\bmodel context protocol\b|\btool calling\b|\bfunction calling\b/i, category: "ai" },
  { name: "RAG / Embeddings / Vector DB", pattern: /\brag\b|\bretrieval-?augmented\b|\bvector\b|\bembeddings?\b|\bpgvector\b|\bpinecone\b/i, category: "ai" },
  { name: "Prompt Engineering & Evals", pattern: /\bprompt engineering\b|\bevals?\b|\bevaluation\b|\bguardrails?\b/i, category: "ai" },
  { name: "AI Dev / Design Tools (Cursor / v0 / Copilot)", pattern: /\bcursor\b|\bcopilot\b|\bv0\b|\bfigma make\b|\blovable\b|\bclaude code\b/i, category: "ai" },
  { name: "PyTorch / ML Modeling", pattern: /\bpytorch\b|\btensorflow\b|\bfine-?tun(?:e|ing)\b|\bhugging ?face\b/i, category: "ai" },
];

export type RoleTrack =
  | "designer"
  | "frontend_fullstack"
  | "backend_systems"
  | "ai_engineer"
  | "general";

export function detectCandidateRole(
  combinedText: string,
  targetRole: string,
  category: SiteCategory
): RoleTrack {
  const hay = `${targetRole} ${combinedText.slice(0, 2200)}`.toLowerCase();
  if (/\b(ai engineer|ml engineer|machine learning|llm engineer)\b/.test(hay)) {
    return "ai_engineer";
  }
  if (/\b(backend|systems engineer|distributed systems|infrastructure|devops|sre)\b/.test(hay)) {
    return "backend_systems";
  }
  if (/\b(ui\/?ux|product designer|visual designer|ux designer|interaction designer)\b/.test(hay)) {
    return "designer";
  }
  if (/\b(full-?stack|frontend|software engineer|web developer|react|next\.js|typescript)\b/.test(hay)) {
    return "frontend_fullstack";
  }
  if (category === "portfolio") {
    return /\bfigma\b|\bdesign systems?\b/.test(hay) ? "designer" : "frontend_fullstack";
  }
  return "general";
}

export function extractSkillsFromText(text: string): {
  detectedSkills: string[];
  detectedAiTools: string[];
} {
  const detectedSkills: string[] = [];
  const detectedAiTools: string[] = [];
  for (const item of SKILL_CATALOG) {
    if (item.pattern.test(text)) {
      detectedSkills.push(item.name);
      if (item.category === "ai") {
        detectedAiTools.push(item.name);
      }
    }
  }
  return { detectedSkills, detectedAiTools };
}

const ATS_DOMAIN_KEYWORDS: Array<{ label: string; pattern: RegExp }> = [
  ...SKILL_CATALOG.map((s) => ({ label: s.name, pattern: s.pattern })),
  { label: "Design Tokens", pattern: /\bdesign tokens?\b/i },
  { label: "Interaction Design", pattern: /\binteraction design\b/i },
  { label: "Information Architecture", pattern: /\binformation architecture\b/i },
  { label: "User Flows", pattern: /\buser flows?\b/i },
  { label: "A/B Testing & Experimentation", pattern: /\ba\/b test|\bexperimentation\b/i },
  { label: "SaaS / B2B Product", pattern: /\bsaas\b|\bb2b\b/i },
  { label: "Agile / Cross-functional Collaboration", pattern: /\bagile\b|\bscrum\b|\bcross-?functional\b/i },
  { label: "REST / GraphQL APIs", pattern: /\brest(?:ful)?\b|\bgraphql\b|\bapi design\b/i },
  { label: "GraphQL", pattern: /\bgraphql\b/i },
  { label: "Mobile App Design (iOS / Android)", pattern: /\bios\b|\bandroid\b|\breact native\b|\bmobile app\b/i },
  { label: "Data Visualization / Dashboards", pattern: /\bdata viz|\bdata visuali[sz]ation\b|\bdashboards?\b/i },
  { label: "Conversion / Retention Metrics", pattern: /\bconversion\b|\bretention\b|\bengagement\b|\bdrop-?off\b/i },
  { label: "Microservices / Distributed Systems", pattern: /\bmicroservices?\b|\bdistributed systems?\b/i },
  { label: "Security / Auth (OAuth / JWT / RBAC)", pattern: /\boauth\b|\bjwt\b|\brbac\b|\bauthentication\b/i },
  { label: "HTML5 / CSS3", pattern: /\bhtml5?\b|\bcss3?\b/i },
  { label: "Git / Version Control", pattern: /\bgit\b|\bgithub\b/i },
];

const JD_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "you", "your", "our", "are",
  "will", "have", "has", "been", "work", "working", "team", "teams", "role", "ability",
  "experience", "years", "year", "strong", "skills", "skill", "using", "across", "build",
  "building", "create", "creating", "design", "looking", "candidate", "requirements",
  "responsibilities", "preferred", "required", "plus", "bonus", "including", "such",
  "other", "within", "into", "their", "they", "about", "what", "when", "where", "well",
  "must", "should", "need", "needs", "help", "make", "good", "great", "high", "new",
  "more", "most", "some", "many", "both", "each", "every", "all", "can", "who",
]);

function extractYearsRequirement(text: string): number | null {
  const matches = Array.from(
    text.matchAll(/\b(\d{1,2})\s*(?:\+|plus)?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+\w+){0,2}\s*(?:experience)?/gi)
  );
  if (matches.length === 0) return null;
  const nums = matches.map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n >= 0 && n <= 25);
  return nums.length > 0 ? Math.max(...nums) : null;
}

export function buildBenchmarkJobDescription(
  roleTrack: RoleTrack,
  reviewLevel: ReviewLevel = "intermediate"
): { title: string; jdText: string } {
  const yearsPhrase =
    reviewLevel === "beginner"
      ? "0-1+ years"
      : reviewLevel === "senior" || reviewLevel === "flagship"
        ? "4+ years"
        : "2+ years";

  switch (roleTrack) {
    case "designer":
      return {
        title: "2026 UI/UX & Product Designer Standard Benchmark",
        jdText: `UI/UX & Product Designer (${yearsPhrase} experience)\nRequired: Figma, Design Systems, Prototyping, Wireframing, User Research, Usability Testing, UI/UX Design, Responsive Mobile UX, SaaS, Data Visualization.\nPreferred: React, Tailwind CSS, HTML5, CSS3, WCAG Accessibility, Cursor, LLM AI UX.`,
      };
    case "frontend_fullstack":
      return {
        title: "2026 Full-Stack / Frontend Engineer Standard Benchmark",
        jdText: `Full-Stack Software Engineer (${yearsPhrase} experience)\nRequired: TypeScript, React, Next.js, Node.js, JavaScript, HTML5, CSS3, Tailwind CSS, REST APIs, PostgreSQL, Git.\nPreferred: MongoDB, Redis, Playwright, Vitest, Docker, CI/CD, OpenAI Gemini LLM, AI SDK.`,
      };
    case "backend_systems":
      return {
        title: "2026 Backend & Systems Engineer Standard Benchmark",
        jdText: `Backend & Systems Engineer (${yearsPhrase} experience)\nRequired: PostgreSQL, SQL, Node.js, Python, Docker, Redis, REST APIs, Security Auth OAuth JWT, CI/CD, Git.\nPreferred: Go, Rust, Kubernetes, OpenTelemetry, Observability, LLM AI Gateway, RAG.`,
      };
    case "ai_engineer":
      return {
        title: "2026 Applied AI / ML Engineer Standard Benchmark",
        jdText: `Applied AI / ML Engineer (${yearsPhrase} experience)\nRequired: Python, TypeScript, OpenAI Gemini Claude LLM APIs, AI Agents Tool Calling MCP, RAG Vector Embeddings, Prompt Engineering Evals.\nPreferred: Next.js, FastAPI, PostgreSQL, Docker, PyTorch, Vercel AI SDK, Observability.`,
      };
    default:
      return {
        title: "2026 Software & Product Builder Standard Benchmark",
        jdText: `Product & Software Builder (${yearsPhrase} experience)\nRequired: HTML5, CSS3, JavaScript, TypeScript, React, Responsive UX, Git, Cloud Vercel.\nPreferred: Next.js, Node.js, SQL, Cursor, OpenAI Gemini LLM AI Workflows.`,
      };
  }
}

export function evaluateAtsAgainstJobDescription(params: {
  resumeText: string;
  resumeSource: AtsMatchResult["checkedSource"];
  resumeUrl?: string;
  jobDescription?: string;
  targetRole?: string;
  category?: SiteCategory;
  reviewLevel?: ReviewLevel;
  allowBenchmarkFallback?: boolean;
}): AtsMatchResult | undefined {
  const customJdRaw = (params.jobDescription || "").trim();
  const hasCustomJd = customJdRaw.length >= 25;
  if (!hasCustomJd && !params.allowBenchmarkFallback) {
    return undefined;
  }

  const resumeClean = (params.resumeText || "").trim();
  const roleTrack = detectCandidateRole(
    resumeClean,
    params.targetRole || "",
    params.category || "portfolio"
  );
  const benchmark = buildBenchmarkJobDescription(roleTrack, params.reviewLevel || "intermediate");
  const jdRaw = hasCustomJd ? customJdRaw : benchmark.jdText;

  const prefSplit = jdRaw.split(
    /\b(?:preferred|nice to have|bonus|good to have|desired qualifications)\b[:\s]*/i
  );
  const jdRequiredPart = prefSplit[0] || jdRaw;
  const jdPreferredPart = prefSplit.slice(1).join(" ");

  const matchedKeywords: string[] = [];
  const missingRequiredKeywords: string[] = [];
  const missingPreferredKeywords: string[] = [];
  const seenLabels = new Set<string>();

  for (const kw of ATS_DOMAIN_KEYWORDS) {
    if (!kw.pattern.test(jdRaw)) continue;
    if (seenLabels.has(kw.label)) continue;
    seenLabels.add(kw.label);

    const inResume = kw.pattern.test(resumeClean);
    if (inResume) {
      matchedKeywords.push(kw.label);
    } else if (
      jdPreferredPart &&
      kw.pattern.test(jdPreferredPart) &&
      !kw.pattern.test(jdRequiredPart)
    ) {
      missingPreferredKeywords.push(kw.label);
    } else {
      missingRequiredKeywords.push(kw.label);
    }
  }

  if (matchedKeywords.length + missingRequiredKeywords.length + missingPreferredKeywords.length < 6) {
    const tokenCounts = new Map<string, number>();
    const rawTokens = jdRaw.match(/\b[A-Za-z][A-Za-z0-9.+#/-]{2,22}\b/g) || [];
    for (const t of rawTokens) {
      const low = t.toLowerCase().replace(/[.,;:]+$/, "");
      if (low.length < 3 || JD_STOPWORDS.has(low) || /^\d+$/.test(low)) continue;
      tokenCounts.set(low, (tokenCounts.get(low) || 0) + 1);
    }
    const extraTerms = Array.from(tokenCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([w]) => w);

    const resumeLower = resumeClean.toLowerCase();
    for (const term of extraTerms) {
      if (Array.from(seenLabels).some((l) => l.toLowerCase().includes(term))) continue;
      seenLabels.add(term);
      if (resumeLower.includes(term)) {
        matchedKeywords.push(term);
      } else {
        missingRequiredKeywords.push(term);
      }
    }
  }

  const totalReqKw = matchedKeywords.length + missingRequiredKeywords.length;
  const keywordMatchPct =
    totalReqKw > 0
      ? Math.round(
          (matchedKeywords.length / (totalReqKw + missingPreferredKeywords.length * 0.45)) * 100
        )
      : 55;
  const clampedKwPct = Math.max(0, Math.min(100, keywordMatchPct));

  const jdLines = jdRaw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const jobTitleDetected = hasCustomJd
    ? jdLines[0]?.length <= 80
      ? jdLines[0].replace(/^(job title|role|position)\s*:\s*/i, "").trim()
      : params.targetRole || undefined
    : benchmark.title;

  const jdRoleWords = (jobTitleDetected || "")
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter(
      (w) =>
        w.length >= 2 &&
        !JD_STOPWORDS.has(w) &&
        !["senior", "junior", "intern", "lead", "staff", "2026", "standard", "benchmark"].includes(w)
    );
  const resumeLower = resumeClean.toLowerCase();
  const roleHits = jdRoleWords.filter((w) => resumeLower.includes(w)).length;
  const titleRatio = jdRoleWords.length > 0 ? roleHits / jdRoleWords.length : 0.6;

  const jdYears = extractYearsRequirement(jdRaw);
  const resYears = extractYearsRequirement(resumeClean);
  let yearsScore = 1.0;
  if (jdYears !== null && jdYears > 0) {
    if (resYears !== null) {
      yearsScore = resYears >= jdYears ? 1.0 : resYears >= jdYears - 1 ? 0.75 : 0.4;
    } else if (/\bintern\b|\bfresher\b|\bstudent\b/i.test(resumeClean) && jdYears >= 3) {
      yearsScore = 0.45;
    } else {
      yearsScore = 0.65;
    }
  }
  const roleSeniorityPct = Math.round(Math.min(100, (titleRatio * 0.6 + yearsScore * 0.4) * 100));

  const isDownloadedPdf =
    params.resumeSource === "site_pdf" ||
    (params.resumeSource === "user_provided" && /\.pdf(?:$|[?#])/i.test(params.resumeUrl || ""));
  const hasExtractableText = resumeClean.length >= 500;
  const hasContactParseable =
    /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(resumeClean) &&
    (/\+?\d[\d\s()-]{7,}/.test(resumeClean) || /linkedin\.com|github\.com/i.test(resumeClean));
  const hasAtsSections =
    /\b(experience|work history|employment)\b/i.test(resumeClean) &&
    /\b(skills|technologies|tools)\b/i.test(resumeClean) &&
    /\b(education|projects)\b/i.test(resumeClean);
  const hasCleanText =
    !/[\uFFFD]/.test(resumeClean) && !/Page \d+\s*\/\s*\d+/i.test(resumeClean.slice(0, 150));

  const parsabilityChecks: AtsParsabilityCheck[] = [
    {
      label: "Downloaded PDF / Direct File Source",
      passed: isDownloadedPdf || params.resumeSource === "user_provided",
      detail: isDownloadedPdf
        ? `Evaluated directly from downloadable PDF (${resumeClean.length} parsed chars).`
        : params.resumeSource === "user_provided"
          ? `Evaluated from your uploaded/provided résumé (${resumeClean.length} chars).`
          : `No direct downloadable PDF file found (${params.resumeSource.replace("_", " ")} used); expose a real PDF file for strict ATS parsing.`,
    },
    {
      label: "Machine-Readable Text Layer",
      passed: hasExtractableText,
      detail: hasExtractableText
        ? `Extracted ${resumeClean.length} searchable characters cleanly without OCR loss.`
        : `Only ${resumeClean.length} chars extracted — scanned/image PDFs often score 0 in automated ATS parsers.`,
    },
    {
      label: "Standard ATS Section Headings",
      passed: hasAtsSections,
      detail: hasAtsSections
        ? "Found standard Experience, Skills, and Education/Projects sections."
        : "Add standard headers (Professional Experience, Skills, Education) so ATS parsers bucket fields correctly.",
    },
    {
      label: "Parseable Email & Profile Links",
      passed: hasContactParseable,
      detail: hasContactParseable
        ? "Detected parseable email and phone/LinkedIn/GitHub identifiers."
        : "Include plain-text email, phone, and full portfolio/LinkedIn URL inside the PDF body (not icons only).",
    },
    {
      label: "No PDF Encoding Artifacts",
      passed: hasCleanText,
      detail: hasCleanText
        ? "Text layer is free of replacement characters and modal chrome artifacts."
        : "Detected PDF encoding noise or non-résumé header artifacts; export a clean text-selectable PDF.",
    },
  ];
  const passedParsabilityCount = parsabilityChecks.filter((c) => c.passed).length;
  const atsParsabilityPct = Math.round((passedParsabilityCount / parsabilityChecks.length) * 100);

  const metricMatches =
    resumeClean.match(
      /\b\d+(?:\.\d+)?%|\b\d+x\b|\$\d[\d,.]*|\b\d+\s*(?:ms|users|customers|projects|screens|components|teams)\b/gi
    ) || [];
  const actionVerbCount = (
    resumeClean.match(
      /\b(designed|built|shipped|led|architected|drove|increased|reduced|improved|owned|launched|created|developed|optimized|automated)\b/gi
    ) || []
  ).length;
  const impactScore = Math.min(60, metricMatches.length * 15) + Math.min(40, actionVerbCount * 8);
  const impactEvidencePct = Math.max(15, Math.min(100, impactScore));

  let atsScore = Math.round(
    clampedKwPct * 0.45 +
      roleSeniorityPct * 0.2 +
      atsParsabilityPct * 0.2 +
      impactEvidencePct * 0.15
  );
  if (resumeClean.length < 150) atsScore = Math.min(atsScore, 30);
  atsScore = Math.max(5, Math.min(99, atsScore));

  const verdictLabel =
    atsScore >= 78
      ? "Strong ATS Score — Likely passes automated screening"
      : atsScore >= 58
        ? "Moderate ATS Score — Add missing keywords & metrics"
        : "Low ATS Score — Missing key role requirements or PDF text";

  const tailoringSuggestions: string[] = [];
  if (missingRequiredKeywords.length > 0) {
    tailoringSuggestions.push(
      `Add missing core keywords truthfully where you have experience: ${missingRequiredKeywords.slice(0, 5).join(", ")}.`
    );
  }
  if (missingPreferredKeywords.length > 0) {
    tailoringSuggestions.push(
      `Boost ranking above other applicants by weaving in preferred/AI terms: ${missingPreferredKeywords.slice(0, 4).join(", ")}.`
    );
  }
  if (!isDownloadedPdf && params.resumeSource !== "user_provided") {
    tailoringSuggestions.push(
      "Upload or link a direct ATS-friendly PDF résumé file rather than relying on in-app site HTML previews."
    );
  }
  if (metricMatches.length < 3) {
    tailoringSuggestions.push(
      "Quantify at least 3 achievements using %, user scale, conversion, or speed improvements."
    );
  }
  if (jdYears !== null && resYears !== null && resYears < jdYears) {
    tailoringSuggestions.push(
      `Note that the role benchmark expects ~${jdYears}+ years of experience vs ${resYears} detected — emphasize shipped production scope.`
    );
  }
  if (tailoringSuggestions.length === 0) {
    tailoringSuggestions.push(
      "Strong ATS readiness — keep tailoring your headline and bullets when targeting a specific company JD below."
    );
  }

  return {
    hasJobDescription: hasCustomJd,
    mode: hasCustomJd ? "custom_jd" : "auto_benchmark",
    atsScore,
    verdictLabel,
    checkedSource: params.resumeSource,
    checkedPdfUrl: params.resumeUrl,
    jobTitleDetected,
    jobDescriptionPreview: hasCustomJd
      ? customJdRaw.slice(0, 220) + (customJdRaw.length > 220 ? "…" : "")
      : `Auto-evaluated against ${benchmark.title}. Paste a specific Job Description below to compare role-by-role.`,
    breakdown: {
      keywordMatchPct: clampedKwPct,
      roleSeniorityPct,
      atsParsabilityPct,
      impactEvidencePct,
    },
    matchedKeywords: matchedKeywords.slice(0, 24),
    missingRequiredKeywords: missingRequiredKeywords.slice(0, 14),
    missingPreferredKeywords: missingPreferredKeywords.slice(0, 10),
    parsabilityChecks,
    tailoringSuggestions: tailoringSuggestions.slice(0, 5),
    analyzedAt: new Date().toISOString(),
  };
}

export function extractStructuredJd(jdText: string): {
  requiredSkills: string[];
  preferredSkills: string[];
  responsibilities: string[];
  experienceRequirement?: string;
} {
  const clean = jdText.trim();
  const prefSplit = clean.split(
    /\b(?:preferred|nice to have|bonus|good to have|desired qualifications)\b[:\s]*/i
  );
  const reqPart = prefSplit[0] || clean;
  const prefPart = prefSplit.slice(1).join(" ");

  const requiredSkills: string[] = [];
  const preferredSkills: string[] = [];
  for (const kw of ATS_DOMAIN_KEYWORDS) {
    if (kw.pattern.test(reqPart)) {
      if (!requiredSkills.includes(kw.label)) requiredSkills.push(kw.label);
    } else if (prefPart && kw.pattern.test(prefPart)) {
      if (!preferredSkills.includes(kw.label)) preferredSkills.push(kw.label);
    }
  }

  const lines = clean
    .split(/\r?\n|•|▪|- /)
    .map((l) => l.trim())
    .filter((l) => l.length >= 16 && l.length <= 140);
  const responsibilities = lines
    .filter((l) =>
      /\b(build|design|develop|collaborate|integrate|architect|maintain|lead|ship|optimize|write)\b/i.test(
        l
      )
    )
    .slice(0, 5);

  const years = extractYearsRequirement(clean);
  const experienceRequirement = years
    ? `${years}+ years relevant experience`
    : undefined;

  return {
    requiredSkills: requiredSkills.slice(0, 12),
    preferredSkills: preferredSkills.slice(0, 8),
    responsibilities,
    ...(experienceRequirement ? { experienceRequirement } : {}),
  };
}

export function diagnoseResumeParsing(resumeText: string): {
  status: "successful" | "partial" | "needs_review";
  extractableText: boolean;
  contactDetected: boolean;
  educationDetected: boolean;
  experienceDetected: boolean;
  skillsDetected: boolean;
  projectsDetected: boolean;
  warnings: string[];
  extractedPreview: string;
} {
  const clean = resumeText.trim();
  const extractableText = clean.length >= 450;
  const contactDetected =
    /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(clean) &&
    (/\+?\d[\d\s()-]{7,}/.test(clean) || /linkedin\.com|github\.com/i.test(clean));
  const educationDetected = /\b(education|university|college|b\.?tech|b\.?sc|bachelor|master|gpa)\b/i.test(
    clean
  );
  const experienceDetected = /\b(experience|intern|engineer|developer|designer|employment|work history)\b/i.test(
    clean
  );
  const skillsDetected = /\b(skills|technologies|tech stack|tools)\b/i.test(clean);
  const projectsDetected = /\b(projects?|portfolio|built|shipped)\b/i.test(clean);

  const warnings: string[] = [];
  if (!extractableText) {
    warnings.push("Low extractable character count — document may be scanned or image-based.");
  }
  if (!contactDetected) {
    warnings.push("Missing plain-text email, phone, or LinkedIn/GitHub URL inside body text.");
  }
  if (!experienceDetected || !skillsDetected) {
    warnings.push("Standard ATS headings (Experience, Skills) were not clearly separated.");
  }
  if (/\|/.test(clean.slice(0, 600)) || /  {5,}/.test(clean)) {
    warnings.push("Multi-column spacing or tables detected — verify reading order below.");
  }

  const detectedFlags = [
    extractableText,
    contactDetected,
    educationDetected,
    experienceDetected,
    skillsDetected,
    projectsDetected,
  ].filter(Boolean).length;

  const status: "successful" | "partial" | "needs_review" =
    detectedFlags >= 5 && warnings.length === 0
      ? "successful"
      : detectedFlags >= 3
        ? "partial"
        : "needs_review";

  return {
    status,
    extractableText,
    contactDetected,
    educationDetected,
    experienceDetected,
    skillsDetected,
    projectsDetected,
    warnings,
    extractedPreview: clean.slice(0, 1800),
  };
}

export function buildEvidenceSkillMatrix(params: {
  resumeText: string;
  jdText: string;
  portfolioText?: string;
}): Array<{
  skill: string;
  status: "demonstrated" | "mentioned" | "unclear" | "not_found";
  resumeEvidence: string;
  portfolioEvidence: string;
  statusNote: string;
}> {
  const resClean = params.resumeText || "";
  const portClean = params.portfolioText || "";
  const resLines = resClean
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const matrix: Array<{
    skill: string;
    status: "demonstrated" | "mentioned" | "unclear" | "not_found";
    resumeEvidence: string;
    portfolioEvidence: string;
    statusNote: string;
  }> = [];

  for (const kw of SKILL_CATALOG) {
    if (!kw.pattern.test(params.jdText) && !kw.pattern.test(resClean)) continue;
    if (matrix.length >= 12) break;

    const matchingLines = resLines.filter((l) => kw.pattern.test(l));
    const inActionContext = matchingLines.some(
      (l) =>
        l.length >= 28 &&
        /\b(built|designed|developed|shipped|architected|implemented|led|created|deployed|used|automated|reduced|improved)\b/i.test(
          l
        ) &&
        !/\b(learning|exploring|familiar with|currently studying)\b/i.test(l)
    );
    const isLearningOnly =
      matchingLines.length > 0 &&
      matchingLines.every((l) =>
        /\b(learning|exploring|beginner|studying|basics of)\b/i.test(l)
      );

    const status: "demonstrated" | "mentioned" | "unclear" | "not_found" =
      matchingLines.length === 0
        ? "not_found"
        : isLearningOnly
          ? "unclear"
          : inActionContext
            ? "demonstrated"
            : "mentioned";

    const inPortfolio = Boolean(portClean && kw.pattern.test(portClean));
    const resumeEvidence =
      matchingLines.length === 0
        ? "No résumé reference detected"
        : isLearningOnly
          ? "Listed as learning / introductory exposure"
          : inActionContext
            ? `Demonstrated: "${matchingLines[0].slice(0, 75)}"`
            : "Listed in skills section only";

    const portfolioEvidence = !portClean
      ? "No public portfolio text inspected"
      : inPortfolio
        ? "Verified in portfolio copy/projects"
        : "Not mentioned in inspected portfolio pages";

    const statusNote =
      status === "demonstrated"
        ? inPortfolio
          ? "Backed by both résumé impact and portfolio evidence."
          : "Evidenced in résumé project/experience bullets."
        : status === "mentioned"
          ? "Listed in Skills, but lacks a project or work bullet showing how you applied it."
          : status === "unclear"
            ? "Clarify hands-on project output vs coursework/learning."
            : "Not detected in submitted evidence — add only if you have real experience.";

    matrix.push({
      skill: kw.name,
      status,
      resumeEvidence,
      portfolioEvidence,
      statusNote,
    });
  }

  return matrix;
}

export function extractCandidateBullets(resumeText: string): string[] {
  return resumeText
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[•▪*\-–]\s*/, ""))
    .filter(
      (l) =>
        l.length >= 26 &&
        l.length <= 220 &&
        !/^(education|skills|experience|projects|summary|contact|certifications)/i.test(l) &&
        !/@|https?:\/\//.test(l)
    )
    .slice(0, 6);
}

export function buildRecruiterImpressionReview(
  resumeText: string,
  targetRole: string
): {
  verdict: string;
  roleClarity: string;
  whatWorks: string[];
  whatNeedsImprovement: string[];
  suggestedPriority: string;
  weakBulletsCount: number;
} {
  const clean = resumeText.trim();
  const topBlock = clean.slice(0, 450).toLowerCase();
  const roleTokens = targetRole
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  const roleClear =
    roleTokens.length > 0 && roleTokens.some((w) => topBlock.includes(w));

  const bullets = extractCandidateBullets(clean);
  const weakBullets = bullets.filter((b) =>
    /^(worked on|helped with|responsible for|assisted with|made|did)\b/i.test(b)
  );
  const metricCount = (
    clean.match(/\b\d+(?:\.\d+)?%|\b\d+x\b|\b\d+\s*(?:ms|users|projects|teams)\b/gi) ||
    []
  ).length;

  const whatWorks: string[] = [];
  if (roleClear) whatWorks.push("Target role positioning is immediately visible near the top.");
  if (metricCount >= 2) whatWorks.push(`Quantified results appear (${metricCount} concrete metric signals).`);
  if (bullets.length >= 3) whatWorks.push("Scannable action-oriented bullet structure detected.");
  if (whatWorks.length === 0) whatWorks.push("Core background details are present in extractable text.");

  const whatNeedsImprovement: string[] = [];
  if (!roleClear) whatNeedsImprovement.push("Top headline/summary does not clearly signal target role in a 6-second scan.");
  if (weakBullets.length > 0) {
    whatNeedsImprovement.push(`${weakBullets.length} bullet(s) open with passive phrasing ("worked on / responsible for").`);
  }
  if (metricCount < 2) {
    whatNeedsImprovement.push("Projects and roles mostly describe responsibilities without measurable outcomes.");
  }

  return {
    verdict:
      whatNeedsImprovement.length === 0
        ? "Strong 6-second recruiter impression"
        : whatNeedsImprovement.length === 1
          ? "Solid foundation with 1 polish area"
          : "Needs sharper outcome framing for 6-second scanning",
    roleClarity: roleClear
      ? `Clear alignment toward ${targetRole || "target role"} at top of page.`
      : "Add a crisp role headline directly below your name.",
    whatWorks,
    whatNeedsImprovement,
    suggestedPriority:
      weakBullets.length > 0
        ? "Rewrite passive bullets below using Strong Action Verb + Scope + Confirmed Metric."
        : !roleClear
          ? "Clarify your target role and top 3 strengths in the opening summary."
          : "Quantify impact in your top project/work bullets before submitting.",
    weakBulletsCount: weakBullets.length,
  };
}

export function buildSixDimensionScorecard(params: {
  atsParsabilityPct: number;
  jdMatchPct: number;
  techSkillsPct: number;
  experienceImpactPct: number;
  projectsEvidencePct: number;
  readabilityPct: number;
}) {
  const overall = Math.round(
    params.atsParsabilityPct * 0.16 +
      params.jdMatchPct * 0.24 +
      params.techSkillsPct * 0.2 +
      params.experienceImpactPct * 0.16 +
      params.projectsEvidencePct * 0.12 +
      params.readabilityPct * 0.12
  );
  return {
    overall: Math.max(10, Math.min(99, overall)),
    atsParsing: Math.round(params.atsParsabilityPct),
    jobMatch: Math.round(params.jdMatchPct),
    technicalSkills: Math.round(params.techSkillsPct),
    experienceImpact: Math.round(params.experienceImpactPct),
    projectsEvidence: Math.round(params.projectsEvidencePct),
    presentationReadability: Math.round(params.readabilityPct),
    disclaimer:
      "SiteScope Estimated Assessment — evaluates parser friendliness, evidence depth, and job alignment. Not an official employer ATS pass/reject prediction.",
  };
}
