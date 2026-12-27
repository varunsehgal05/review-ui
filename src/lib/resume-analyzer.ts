import { extractText } from "unpdf";
import type {
  ResumeReviewData,
  ResumeSkillComparison,
  ReviewLevel,
  SiteCategory,
} from "@/types/review";

export interface ResumeArtifacts {
  found: boolean;
  source:
    | "site_pdf"
    | "site_page"
    | "site_modal"
    | "user_provided"
    | "portfolio_fallback";
  resumeUrl?: string;
  text: string;
  charCount: number;
}

const SKILL_CATALOG: Array<{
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

type RoleTrack = "designer" | "frontend_fullstack" | "backend_systems" | "ai_engineer" | "general";

interface BenchmarkSpec {
  roleLabel: string;
  coreSkills: Array<{ skill: string; match: RegExp; reason: string }>;
  aiSkills: Array<{ skill: string; match: RegExp; reason: string }>;
  recommendedAiPractices: string[];
}

const BENCHMARK_BY_ROLE: Record<RoleTrack, BenchmarkSpec> = {
  designer: {
    roleLabel: "Product & UI/UX Designer",
    coreSkills: [
      { skill: "Design Systems & Tokens", match: /\bdesign systems?\b|\bdesign tokens?\b|\bvariables?\b/i, reason: "Standard across 2026 product teams for scalable multi-surface UI" },
      { skill: "Figma & Auto-Layout", match: /\bfigma\b/i, reason: "Industry baseline for interactive design & developer handoff" },
      { skill: "WCAG Accessibility & Contrast", match: /\bwcag\b|\baccessibility\b|\ba11y\b|\bcontrast\b/i, reason: "Required in production design critiques and compliance reviews" },
      { skill: "User Research & Measurable Impact", match: /\buser research\b|\busability\b|\b\d+%\b/i, reason: "Connects visual work directly to task speed and conversion" },
      { skill: "Code Fluency (HTML / CSS / React / Tailwind)", match: /\breact\b|\btailwind\b|\bhtml\b|\bcss\b|\bnext\.?js\b/i, reason: "High-leverage designers increasingly ship or inspect real UI code" },
    ],
    aiSkills: [
      { skill: "AI Prototyping (v0 / Cursor / Figma Make)", match: /\bv0\b|\bcursor\b|\bfigma make\b|\blovable\b|\bai\b/i, reason: "Live interactive AI prototypes replace static slide decks" },
      { skill: "Designing AI UX (Streaming, Evals & Trust States)", match: /\bai\b|\bllm\b|\bprompt\b|\bagent\b|\beval\b/i, reason: "Core product skill: loading states, citations, and human-in-the-loop controls" },
      { skill: "AI-Assisted Research Synthesis", match: /\bresearch\b.*\bai\b|\bai\b.*\bresearch\b/i, reason: "Accelerates usability synthesis and insight clustering" },
    ],
    recommendedAiPractices: [
      "Include at least one live AI-assisted prototype workflow (Cursor, v0, or Figma Make) in your résumé skills.",
      "Document how you design AI product states: streaming skeletons, confidence/source citations, and human override controls.",
      "Show tokenized Figma-to-CSS variables + WCAG accessibility audits alongside aesthetics.",
    ],
  },
  frontend_fullstack: {
    roleLabel: "Frontend / Full-Stack Engineer",
    coreSkills: [
      { skill: "TypeScript & React / Next.js", match: /\btypescript\b|\breact\b|\bnext\.?js\b/i, reason: "Dominant production web stack for full-stack shipping" },
      { skill: "Automated E2E & Unit Testing (Playwright / Vitest)", match: /\bplaywright\b|\bvitest\b|\bjest\b|\btesting\b/i, reason: "Proves engineering discipline beyond demo apps" },
      { skill: "Databases & State (PostgreSQL / MongoDB / Redis)", match: /\bpostgres\b|\bsql\b|\bmongodb\b|\bredis\b/i, reason: "Expected on modern full-stack roles using serverless data" },
      { skill: "Accessibility & Core Web Vitals", match: /\bwcag\b|\ba11y\b|\blcp\b|\bperformance\b/i, reason: "Measurable UX quality directly valued by product teams" },
      { skill: "CI/CD & Cloud Deployment (Vercel / Docker)", match: /\bci\/?cd\b|\bvercel\b|\bdocker\b|\bgithub actions\b/i, reason: "Signals end-to-end production ownership" },
    ],
    aiSkills: [
      { skill: "LLM Integration & Streaming SDKs (OpenAI / Gemini / AI SDK)", match: /\bopenai\b|\bgemini\b|\bclaude\b|\bllm\b|\bai sdk\b/i, reason: "Most 2026 full-stack apps ship at least one AI workflow" },
      { skill: "RAG / Embeddings / Vector Retrieval", match: /\brag\b|\bembeddings?\b|\bvector\b|\bpgvector\b/i, reason: "High-demand skill for grounding apps on private data" },
      { skill: "AI Agents, Tool Calling & Evals", match: /\bagent\b|\bmcp\b|\btool calling\b|\beval\b/i, reason: "Separates casual API wrappers from reliable production AI engineers" },
    ],
    recommendedAiPractices: [
      "Highlight concrete AI engineering work: streaming structured outputs, tool calling/MCP, or RAG pipelines with eval metrics.",
      "Note modern AI dev tooling mastery (Cursor, Claude Code, Copilot) paired with automated verification tests.",
      "Pair frontend features with measurable Web Vitals (LCP, CLS) and Playwright regression coverage.",
    ],
  },
  backend_systems: {
    roleLabel: "Backend & Systems Engineer",
    coreSkills: [
      { skill: "PostgreSQL / Relational Data & Multi-Tenancy", match: /\bpostgres\b|\bsql\b|\btenant\b/i, reason: "Core requirement for reliable scalable backends" },
      { skill: "Redis / Queues & Background Workers", match: /\bredis\b|\bqueue\b|\bworker\b|\bbullmq\b/i, reason: "Essential for async reliability and throughput" },
      { skill: "Containers & Cloud Runtime (Docker / Linux / CI)", match: /\bdocker\b|\bkubernetes\b|\bci\/?cd\b|\blinux\b/i, reason: "Expected across distributed service teams" },
      { skill: "Observability, Tracing & Benchmarking", match: /\bopentelemetry\b|\btracing\b|\blogging\b|\breq\/s\b|\blatency\b/i, reason: "Quantifies reliability and p95/p99 latency wins" },
      { skill: "Auth, Security & Rate Limiting", match: /\bauth\b|\boauth\b|\bjwt\b|\bsecurity\b|\brate limit/i, reason: "Foundational for production API stewardship" },
    ],
    aiSkills: [
      { skill: "AI Gateways, Routing & Structured Inference", match: /\bopenai\b|\bgemini\b|\bllm\b|\bgateway\b/i, reason: "Backend teams increasingly manage multi-model latency, cost & fallbacks" },
      { skill: "pgvector / Hybrid Retrieval & Durable Workflows", match: /\bpgvector\b|\bvector\b|\brag\b|\bagent\b|\bworkflow\b/i, reason: "Combines core DB systems knowledge with modern AI workloads" },
      { skill: "AI Observability, Token Cost & Evals", match: /\beval\b|\btelemetry\b|\bguardrails?\b|\btoken\b/i, reason: "Critical for trustworthy enterprise AI deployments" },
    ],
    recommendedAiPractices: [
      "Showcase how your systems foundations apply to AI infrastructure: model gateways, rate limits, durable queues, or pgvector isolation.",
      "Include latency/throughput benchmarks (req/s, p95 ms) alongside AI eval/reliability checks.",
      "Document experience with structured outputs, retries, and guardrails for production LLM services.",
    ],
  },
  ai_engineer: {
    roleLabel: "AI / ML Engineer",
    coreSkills: [
      { skill: "Python / TypeScript AI Runtimes", match: /\bpython\b|\btypescript\b|\bfastapi\b/i, reason: "Primary languages powering AI orchestration and inference APIs" },
      { skill: "RAG, Chunking & Vector Search", match: /\brag\b|\bvector\b|\bembeddings?\b|\bpgvector\b/i, reason: "Foundational architecture for grounded enterprise AI" },
      { skill: "Agent Orchestration & Tool Calling (MCP)", match: /\bagent\b|\bmcp\b|\btool calling\b|\blanggraph\b/i, reason: "Top hiring priority in 2026 applied AI roles" },
      { skill: "Automated Evals & Benchmarks", match: /\beval\b|\bbenchmark\b|\baccuracy\b|\blatency\b/i, reason: "Differentiates rigorous engineering from prompt guesswork" },
    ],
    aiSkills: [
      { skill: "Multi-Model Routing & Structured Output", match: /\bopenai\b|\bgemini\b|\bclaude\b|\bstructured output\b/i, reason: "Standard production reliability pattern" },
      { skill: "Fine-Tuning / LoRA / Cost Optimization", match: /\bfine-?tun|\blora\b|\bpytorch\b|\btoken\b/i, reason: "Demonstrates depth when smaller/custom models are needed" },
    ],
    recommendedAiPractices: [
      "Publish reproducible eval numbers (precision/recall, pass@k, latency, cost per run) on every AI project.",
      "Highlight MCP servers, deterministic tool schemas, and safety guardrails.",
    ],
  },
  general: {
    roleLabel: "Software & Digital Builder",
    coreSkills: [
      { skill: "Web Fundamentals (HTML / CSS / JS / TS)", match: /\btypescript\b|\bjavascript\b|\breact\b|\bhtml\b/i, reason: "Core building blocks across product and engineering roles" },
      { skill: "End-to-End Shipped Projects & Metrics", match: /\b\d+%\b|\busers\b|\bshipped\b|\bdeployed\b/i, reason: "Proves real execution with measurable results" },
      { skill: "Accessibility & Responsive UX", match: /\bresponsive\b|\baccessibility\b|\bwcag\b|\ba11y\b/i, reason: "Baseline craft bar for public products" },
    ],
    aiSkills: [
      { skill: "Modern AI Features (LLM / OpenAI / Gemini)", match: /\bai\b|\bllm\b|\bgemini\b|\bopenai\b|\bclaude\b/i, reason: "AI literacy is expected across almost all 2026 tech roles" },
      { skill: "AI Productivity Tools (Cursor / v0 / Copilot)", match: /\bcursor\b|\bv0\b|\bcopilot\b|\bclaude code\b/i, reason: "Demonstrates high shipping velocity with modern tooling" },
    ],
    recommendedAiPractices: [
      "Call out the specific AI tools and SDKs you use to build faster or embed intelligence directly into user workflows.",
      "Add 1–2 quantified project outcomes (speedup %, active users, or reliability metrics).",
    ],
  },
};

export function normalizeResumeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const driveMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (driveMatch) {
    return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  }
  const ghMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
  if (ghMatch) {
    return `https://raw.githubusercontent.com/${ghMatch[1]}/${ghMatch[2]}/${ghMatch[3]}`;
  }
  return trimmed;
}

export async function extractResumeTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength < 64 || bytes.byteLength > 5 * 1024 * 1024) {
    throw new Error("PDF file must be between 64 bytes and 5 MB.");
  }
  const extracted = await extractText(bytes, { mergePages: true });
  return String(extracted.text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 12000);
}

export async function fetchResumeTextFromUrl(
  rawUrl: string
): Promise<{ text: string; isPdf: boolean; finalUrl: string } | null> {
  try {
    const fetchUrl = normalizeResumeUrl(rawUrl);
    const res = await fetch(fetchUrl, {
      signal: AbortSignal.timeout(9000),
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SiteScopeResumeReader/1.0)",
        Accept: "application/pdf, text/html, text/plain, */*",
      },
    });
    if (!res.ok) return null;

    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const len = Number(res.headers.get("content-length") || "0");
    if (len > 5 * 1024 * 1024) return null;

    if (ct.includes("application/pdf") || /\.pdf(?:$|[?#])/i.test(res.url || fetchUrl)) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > 5 * 1024 * 1024 || ab.byteLength < 64) return null;
      const text = await extractResumeTextFromPdfBytes(new Uint8Array(ab));
      return { text, isPdf: true, finalUrl: res.url || rawUrl };
    }

    if (ct.includes("text/html") || ct.includes("text/plain") || !ct) {
      const rawHtml = await res.text();
      const text = rawHtml
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 12000);
      return { text, isPdf: false, finalUrl: res.url || rawUrl };
    }

    return null;
  } catch {
    return null;
  }
}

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

export function buildBaselineResumeReview(params: {
  resumeArtifacts?: ResumeArtifacts;
  siteText: string;
  targetRole: string;
  category: SiteCategory;
  reviewLevel?: ReviewLevel;
}): ResumeReviewData {
  const { resumeArtifacts, siteText, targetRole, category, reviewLevel = "intermediate" } = params;
  const source = resumeArtifacts?.found ? resumeArtifacts.source : "portfolio_fallback";
  const primaryText =
    resumeArtifacts?.found && resumeArtifacts.text.length >= 80
      ? `${resumeArtifacts.text}\n${siteText}`
      : siteText;

  const roleTrack = detectCandidateRole(primaryText, targetRole, category);
  const spec = BENCHMARK_BY_ROLE[roleTrack];
  const { detectedSkills, detectedAiTools } = extractSkillsFromText(primaryText);

  const skillComparison: ResumeSkillComparison[] = [
    ...spec.coreSkills.map((item) => ({
      skill: item.skill,
      status: item.match.test(primaryText) ? ("matched" as const) : ("missing" as const),
      category: "core" as const,
      note: item.reason,
    })),
    ...spec.aiSkills.map((item) => ({
      skill: item.skill,
      status: item.match.test(primaryText) ? ("matched" as const) : ("emerging" as const),
      category: "ai" as const,
      note: item.reason,
    })),
  ];

  const matchedCore = skillComparison.filter((s) => s.category === "core" && s.status === "matched").length;
  const totalCore = Math.max(1, spec.coreSkills.length);
  const matchedAi = skillComparison.filter((s) => s.category === "ai" && s.status === "matched").length;
  const totalAi = Math.max(1, spec.aiSkills.length);

  const hasQuantImpact = /\b\d+(?:\.\d+)?%|\b\d+x\b|\$\d[\d,.]*|\b\d+\s*(?:ms|req\/s|users|customers|projects)\b/i.test(
    primaryText
  );
  const hasLinks = /https?:\/\/|github\.com|linkedin\.com|mailto:/i.test(primaryText);
  const hasSections = /\b(experience|projects|skills|education|work)\b/i.test(primaryText);

  let resumeScore = Math.round((matchedCore / totalCore) * 50);
  resumeScore += hasQuantImpact ? 18 : 6;
  resumeScore += hasSections ? 12 : 4;
  resumeScore += hasLinks ? 10 : 3;
  resumeScore += detectedSkills.length >= 6 ? 10 : detectedSkills.length >= 3 ? 6 : 2;
  if (!resumeArtifacts?.found) {
    resumeScore = Math.max(35, resumeScore - 8);
  }
  resumeScore = Math.max(15, Math.min(98, resumeScore));

  let aiSkillsScore = Math.round((matchedAi / totalAi) * 70);
  if (detectedAiTools.length >= 3) aiSkillsScore += 25;
  else if (detectedAiTools.length >= 1) aiSkillsScore += 15;
  aiSkillsScore = Math.max(10, Math.min(98, aiSkillsScore));

  const missingCore = skillComparison.filter((s) => s.category === "core" && s.status === "missing");
  const missingAi = skillComparison.filter((s) => s.category === "ai" && s.status !== "matched");

  const strengths: string[] = [];
  if (detectedSkills.length > 0) {
    strengths.push(`Identified ${detectedSkills.length} verified skills (${detectedSkills.slice(0, 6).join(", ")}).`);
  }
  if (hasQuantImpact) {
    strengths.push("Includes concrete quantified impact (%, latency, throughput, or user counts).");
  }
  if (detectedAiTools.length > 0) {
    strengths.push(`Shows modern AI adoption (${detectedAiTools.slice(0, 4).join(", ")}).`);
  }
  if (resumeArtifacts?.found) {
    strengths.push(
      source === "site_pdf"
        ? "Direct downloadable PDF résumé discovered and parsed cleanly."
        : source === "site_modal"
          ? "Interactive Résumé modal opened and read successfully."
          : "Dedicated résumé view discovered and analyzed."
    );
  }

  const improvements: string[] = [];
  if (!resumeArtifacts?.found) {
    improvements.push(
      "Expose a direct crawlable PDF or /resume URL in an <a href> link so recruiters and ATS bots can read it without clicks."
    );
  }
  if (!hasQuantImpact) {
    improvements.push(
      "Add measurable metrics (e.g. % speedup, conversion lift, latency, or user scale) to your top experience bullets."
    );
  }
  if (missingCore.length > 0) {
    improvements.push(
      `Strengthen ongoing 2026 core benchmarks for ${spec.roleLabel}: ${missingCore.map((m) => m.skill).slice(0, 3).join(", ")}.`
    );
  }
  if (missingAi.length > 0) {
    improvements.push(
      `Add evidence of ongoing AI workflows: ${missingAi.map((m) => m.skill).slice(0, 2).join(", ")}.`
    );
  }

  const aiVerdict =
    aiSkillsScore >= 75
      ? `Strong 2026 AI readiness (${aiSkillsScore}/100) — shows real AI building or workflow adoption.`
      : aiSkillsScore >= 45
        ? `Partial AI visibility (${aiSkillsScore}/100) — list concrete AI tools, SDKs, or agent/eval workflows explicitly.`
        : `Low AI signal (${aiSkillsScore}/100) — modern hiring bars expect explicit AI tooling or AI product fluency.`;

  const levelLabel =
    reviewLevel === "beginner"
      ? "Entry / Student benchmark"
      : reviewLevel === "senior"
        ? "Senior / Staff benchmark"
        : reviewLevel === "flagship"
          ? "Top-1% Production benchmark"
          : "2026 Mid-Level market benchmark";

  const summarySourcePrefix =
    source === "site_pdf"
      ? "Parsed the linked PDF résumé"
      : source === "site_page"
        ? "Reviewed the linked Résumé page"
        : source === "site_modal"
          ? "Extracted the interactive Résumé dialog"
          : source === "user_provided"
            ? "Analyzed the submitted Résumé"
            : "Evaluated skills & experience directly from the portfolio copy (no separate PDF URL was exposed)";

  return {
    found: Boolean(resumeArtifacts?.found),
    source,
    resumeUrl: resumeArtifacts?.resumeUrl,
    candidateRole: spec.roleLabel,
    experienceLevelLabel: levelLabel,
    resumeScore,
    aiSkillsScore,
    summary: `${summarySourcePrefix} against ${spec.roleLabel} expectations: ${matchedCore}/${totalCore} ongoing core benchmarks matched and ${aiSkillsScore}/100 AI workflow readiness.`,
    detectedSkills,
    detectedAiTools,
    skillComparison,
    aiUsageInsights: {
      verdict: aiVerdict,
      adoptedPractices:
        detectedAiTools.length > 0
          ? detectedAiTools.map((t) => `Verified "${t}" in résumé/site experience`)
          : ["No explicit modern AI SDKs, agent workflows, or AI coding/design tools detected yet."],
      recommendedAiUpgrades: spec.recommendedAiPractices,
    },
    strengths: strengths.length > 0 ? strengths : ["Core role focus is identifiable from the page copy."],
    improvements:
      improvements.length > 0
        ? improvements
        : ["Keep tailoring bullet points with measurable impact metrics and current 2026 AI workflows."],
    extractedCharCount: primaryText.length,
  };
}
