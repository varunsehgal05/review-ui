import zlib from "node:zlib";
import { extractText } from "unpdf";
import { safeServerFetch, verifyPdfMagicBytes } from "@/lib/security";
import {
  buildBenchmarkJobDescription,
  buildEvidenceSkillMatrix,
  buildRecruiterImpressionReview,
  buildSixDimensionScorecard,
  detectCandidateRole,
  diagnoseResumeParsing,
  evaluateAtsAgainstJobDescription,
  extractCandidateBullets,
  extractSkillsFromText,
  extractStructuredJd,
} from "@/lib/ats-scoring";
import type {
  ResumeIdentityMismatch,
  ResumeReviewData,
  ResumeSkillComparison,
  ReviewLevel,
  SiteCategory,
} from "@/types/review";

export { detectCandidateRole, evaluateAtsAgainstJobDescription, extractSkillsFromText };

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
  siteInfoText?: string;
}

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

function extractRawPdfStringsFallback(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  const chunks: string[] = [];

  const collectTextOperators = (source: string) => {
    const litMatches = source.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g);
    for (const m of litMatches) {
      const cleaned = m[1]
        .replace(/\\n|\\r/g, " ")
        .replace(/\\([()\\])/g, "$1")
        .replace(/[^\x20-\x7E]/g, " ")
        .trim();
      if (cleaned.length >= 2) chunks.push(cleaned);
    }
    const tjArrayMatches = source.matchAll(/\[([\s\S]{1,1200}?)\]\s*TJ/g);
    for (const m of tjArrayMatches) {
      const inner = Array.from(m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g))
        .map((x) => x[1].replace(/\\([()\\])/g, "$1"))
        .join("");
      const cleaned = inner.replace(/[^\x20-\x7E]/g, " ").trim();
      if (cleaned.length >= 2) chunks.push(cleaned);
    }
  };

  const latin = buf.toString("latin1");
  collectTextOperators(latin);

  // Decompress FlateDecode content streams for PDFs whose text operators are compressed
  let searchPos = 0;
  let inflatedStreams = 0;
  while (inflatedStreams < 40) {
    const sIdx = buf.indexOf("stream", searchPos, "latin1");
    if (sIdx === -1) break;
    let dataStart = sIdx + 6;
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) dataStart += 1;
    const eIdx = buf.indexOf("endstream", dataStart, "latin1");
    if (eIdx === -1 || eIdx <= dataStart) break;
    const rawStream = buf.subarray(dataStart, eIdx);
    if (rawStream.length > 8 && rawStream.length < 2 * 1024 * 1024) {
      try {
        const inflated = zlib.inflateSync(rawStream);
        collectTextOperators(inflated.toString("latin1"));
        inflatedStreams += 1;
      } catch {}
    }
    searchPos = eIdx + 9;
  }

  return chunks.join(" ").replace(/\s+/g, " ").trim().slice(0, 12000);
}

export async function extractResumeTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.byteLength < 32 || bytes.byteLength > 5 * 1024 * 1024) {
    throw new Error("PDF file must be between 32 bytes and 5 MB.");
  }
  if (!verifyPdfMagicBytes(bytes)) {
    throw new Error("Uploaded file does not have a valid %PDF header signature.");
  }
  // Copy bytes before passing to unpdf/pdf.js because pdf.js may detach the input ArrayBuffer
  const stableCopy = new Uint8Array(bytes);
  let unpdfText = "";
  try {
    const extracted = await extractText(bytes.slice(), { mergePages: true });
    unpdfText = String(extracted.text || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 12000);
  } catch {
    unpdfText = "";
  }
  if (unpdfText.length >= 40) {
    return unpdfText;
  }
  const fallbackText = extractRawPdfStringsFallback(stableCopy);
  return (fallbackText.length > unpdfText.length ? fallbackText : unpdfText).slice(0, 12000);
}

export async function fetchResumeTextFromUrl(
  rawUrl: string
): Promise<{ text: string; isPdf: boolean; finalUrl: string } | null> {
  try {
    const fetchUrl = normalizeResumeUrl(rawUrl);
    const { response: res, finalUrl } = await safeServerFetch(
      fetchUrl,
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; SiteScopeResumeReader/1.0)",
          Accept: "application/pdf, text/html, text/plain, */*",
        },
      },
      { timeoutMs: 9000, maxRedirects: 3 }
    );
    if (!res.ok) return null;

    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const len = Number(res.headers.get("content-length") || "0");
    if (len > 5 * 1024 * 1024) return null;

    if (!ct.includes("text/html") && (ct.includes("application/pdf") || /\.pdf(?:$|[?#])/i.test(finalUrl || fetchUrl))) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > 5 * 1024 * 1024 || ab.byteLength < 64) return null;
      const text = await extractResumeTextFromPdfBytes(new Uint8Array(ab));
      return { text, isPdf: true, finalUrl: finalUrl || rawUrl };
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
      return { text, isPdf: false, finalUrl: finalUrl || rawUrl };
    }

    return null;
  } catch {
    return null;
  }
}

export function detectResumeIdentityMismatch(params: {
  resumeText: string;
  resumeSource?: ResumeReviewData["source"];
  siteTitle?: string;
  siteHost?: string;
  siteText?: string;
  targetUrl?: string;
}): ResumeIdentityMismatch | undefined {
  const {
    resumeText,
    resumeSource,
    siteTitle = "",
    siteHost = "",
    siteText = "",
    targetUrl = "",
  } = params;
  const trimmed = (resumeText || "").trim();
  if (!trimmed || resumeSource === "portfolio_fallback") return undefined;

  const hasResumeSectionSignals =
    /\b(experience|education|skills|projects|summary|work history|intern|internship|university|college|b\.tech|bachelor|master|gpa|cgpa|certifications)\b/i.test(
      trimmed
    );
  const nonResumeSignals =
    /\b(invoice\s*#|total amount due|bill to|tax id|privacy policy|terms of service|Lorem ipsum|cookie policy|flight itinerary|boarding pass|receipt number|select \* from)\b/i.test(
      trimmed
    );

  if (nonResumeSignals && !hasResumeSectionSignals) {
    return {
      mismatch: true,
      kind: "not_a_resume",
      portfolioIdentity: siteHost || siteTitle || "Audited site",
      resumeIdentity: "Non-résumé document",
      headline: "Notice: Uploaded document does not appear to be a résumé",
      reason:
        "The uploaded file lacks standard résumé sections (Experience, Education, Skills, Projects) and reads like a different document type, so the score and ATS feedback below may not reflect your actual CV.",
      suggestion:
        "Upload your actual CV / résumé (PDF, DOCX, or TXT) or paste your résumé text directly.",
    };
  }

  if (!hasResumeSectionSignals && trimmed.length < 220) {
    return {
      mismatch: true,
      kind: "not_a_resume",
      portfolioIdentity: siteHost || siteTitle || "Audited site",
      resumeIdentity: "Unrecognized file text",
      headline: "Notice: Minimal résumé signals found in uploaded file",
      reason:
        "Very little CV structure (Experience, Skills, Education) was detected in the file you provided. Double-check that you uploaded the right résumé document.",
      suggestion:
        "Export a clean searchable PDF or DOCX version of your résumé and re-run.",
    };
  }

  const normalizedSiteHost = siteHost
    .toLowerCase()
    .replace(/^www\./, "")
    .split("/")[0]
    .trim();
  const resumeHead = trimmed.slice(0, 2400);
  const resumeLower = trimmed.toLowerCase();
  const siteCorpus = `${siteTitle} ${siteText.slice(0, 2800)}`;
  const siteCorpusLower = siteCorpus.toLowerCase();

  // Extract explicit GitHub/LinkedIn handles from both site and résumé
  const ghRegex = /github\.com\/([a-z0-9-]{2,39})/gi;
  const liRegex = /linkedin\.com\/in\/([a-z0-9-]{2,60})/gi;
  const collectHandles = (src: string, re: RegExp) =>
    Array.from(src.matchAll(re))
      .map((m) => m[1].toLowerCase())
      .filter((h) => !/^(sharearticle|company|school|topics|features|about|login)$/i.test(h));

  const siteGh = collectHandles(siteCorpus, ghRegex);
  const resGh = collectHandles(trimmed, ghRegex);
  const siteLi = collectHandles(siteCorpus, liRegex);
  const resLi = collectHandles(trimmed, liRegex);

  // Extract probable owner name tokens from site title / intro / host
  const nameBlocklist = new Set([
    "portfolio",
    "website",
    "personal",
    "developer",
    "engineer",
    "designer",
    "studio",
    "welcome",
    "about",
    "hello",
    "home",
    "work",
    "projects",
    "resume",
    "vercel",
    "netlify",
    "github",
    "pages",
    "app",
    "dev",
    "com",
    "org",
    "runs",
  ]);

  const ownerTokens = new Set<string>();
  const introMatch = siteCorpus.match(
    /(?:hi,?\s*i['’]?m|hello,?\s*i['’]?m|i['’]?m|my name is)\s+([A-Z][a-z]{2,18}(?:\s+[A-Z][a-z]{2,18})?)/i
  );
  if (introMatch) {
    for (const part of introMatch[1].toLowerCase().split(/\s+/)) {
      if (part.length >= 3 && !nameBlocklist.has(part)) ownerTokens.add(part);
    }
  }
  const cleanTitle = siteTitle.split(/[|\-–—·:]/)[0] || "";
  for (const w of cleanTitle.split(/[^a-zA-Z]+/)) {
    const low = w.toLowerCase();
    if (low.length >= 3 && !nameBlocklist.has(low)) ownerTokens.add(low);
  }
  const hostStem = normalizedSiteHost.split(".")[0]?.replace(/portfolio|site|app|dev|os/gi, "") || "";
  if (hostStem.length >= 4 && !nameBlocklist.has(hostStem)) {
    ownerTokens.add(hostStem);
  }
  for (const h of [...siteGh, ...siteLi]) {
    if (h.length >= 3) ownerTokens.add(h);
  }

  // Extract résumé candidate header name tokens (first ~8 words before email/headings)
  const resumeHeaderMatch = resumeHead
    .slice(0, 140)
    .match(/^\s*([A-Z][a-zA-Z'-]{1,20}\s+[A-Z][a-zA-Z'-]{1,20}(?:\s+[A-Z][a-zA-Z'-]{1,20})?)/);
  const resumeName = resumeHeaderMatch ? resumeHeaderMatch[1].trim() : "";

  // Extract personal website URLs inside résumé
  const resUrls = Array.from(
    trimmed.matchAll(/\bhttps?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)
  )
    .map((m) => m[1].toLowerCase().replace(/^www\./, ""))
    .filter(
      (h) =>
        !/^(github\.com|linkedin\.com|twitter\.com|x\.com|leetcode\.com|kaggle\.com|medium\.com|youtube\.com|coursera\.org|udemy\.com|fonts\.googleapis\.com)$/i.test(
          h
        )
    );

  // Check if any owner identity clue appears in the résumé
  const tokenMatchesResume = Array.from(ownerTokens).some(
    (tok) => tok.length >= 3 && resumeLower.includes(tok)
  );
  const handleShared =
    siteGh.some((h) => resGh.includes(h)) ||
    siteLi.some((h) => resLi.includes(h)) ||
    (normalizedSiteHost && resUrls.some((u) => u === normalizedSiteHost || u.includes(hostStem || "__none__")));

  // 1) Explicit GitHub/LinkedIn handle mismatch when neither handle appears in resume and handles actively differ
  if (
    siteGh.length > 0 &&
    resGh.length > 0 &&
    !siteGh.some((h) => resGh.includes(h)) &&
    !tokenMatchesResume
  ) {
    return {
      mismatch: true,
      kind: "wrong_person",
      portfolioIdentity: normalizedSiteHost || `github.com/${siteGh[0]}`,
      resumeIdentity: resumeName ? `${resumeName} (github.com/${resGh[0]})` : `github.com/${resGh[0]}`,
      headline: "Notice: Portfolio link and uploaded résumé do not match",
      reason: `The portfolio references github.com/${siteGh[0]}, whereas the uploaded résumé belongs to github.com/${resGh[0]}${resumeName ? ` (${resumeName})` : ""}.`,
      suggestion: "Attach the résumé belonging to this portfolio owner, or verify you audited the intended website URL.",
    };
  }

  // 2) Explicit personal portfolio URL in résumé points to a completely different website domain
  if (
    normalizedSiteHost &&
    resUrls.length > 0 &&
    !handleShared &&
    !tokenMatchesResume &&
    resUrls.every((u) => u !== normalizedSiteHost)
  ) {
    return {
      mismatch: true,
      kind: "wrong_domain",
      portfolioIdentity: normalizedSiteHost,
      resumeIdentity: resUrls[0],
      headline: "Notice: Portfolio link and résumé website URL do not match",
      reason: `You audited ${normalizedSiteHost || targetUrl}, while the résumé lists ${resUrls[0]}${resumeName ? ` (${resumeName})` : ""}. Make sure you attached the résumé matching this portfolio.`,
      suggestion: `Update the link on your résumé to https://${normalizedSiteHost} or re-upload the matching CV.`,
    };
  }

  // 3) Distinct candidate name on résumé vs distinct owner identity on portfolio
  if (
    resumeName &&
    ownerTokens.size > 0 &&
    !tokenMatchesResume &&
    !handleShared
  ) {
    const firstResumeTok = resumeName.toLowerCase().split(/\s+/)[0] || "";
    const siteMentionsResumeName =
      firstResumeTok.length >= 3 && siteCorpusLower.includes(firstResumeTok);
    if (!siteMentionsResumeName) {
      const portfolioLabel =
        cleanTitle.trim() || normalizedSiteHost || Array.from(ownerTokens)[0];
      return {
        mismatch: true,
        kind: "wrong_person",
        portfolioIdentity: portfolioLabel,
        resumeIdentity: resumeName,
        headline: "Notice: Your portfolio link and résumé appear to belong to different people",
        reason: `The portfolio (${portfolioLabel}) does not match the name on the uploaded résumé (${resumeName}). Check if you uploaded the wrong file or audited someone else's link.`,
        suggestion: `Make sure the uploaded résumé belongs to ${portfolioLabel} before relying on this scorecard.`,
      };
    }
  }

  return undefined;
}

export function buildBaselineResumeReview(params: {
  resumeArtifacts?: ResumeArtifacts;
  siteText: string;
  siteTitle?: string;
  siteHost?: string;
  targetUrl?: string;
  targetRole: string;
  category: SiteCategory;
  reviewLevel?: ReviewLevel;
  jobDescription?: string;
}): ResumeReviewData {
  const {
    resumeArtifacts,
    siteText,
    siteTitle,
    siteHost,
    targetUrl,
    targetRole,
    category,
    reviewLevel = "intermediate",
    jobDescription,
  } = params;
  const source = resumeArtifacts?.found ? resumeArtifacts.source : "portfolio_fallback";
  // STRICT RULE: When a downloaded PDF / dedicated resume was extracted, evaluate THAT file ONLY (do NOT mix portfolio site chrome!)
  const hasDedicatedResume = Boolean(resumeArtifacts?.found && resumeArtifacts.text.length >= 60);
  const primaryText = hasDedicatedResume ? resumeArtifacts!.text : siteText;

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
  const hasLinks = /https?:\/\/|github\.com|linkedin\.com|mailto:|behance\.net|portfolio/i.test(primaryText);
  const hasSections = /\b(experience|projects|skills|education|work)\b/i.test(primaryText);

  let resumeScore = Math.round((matchedCore / totalCore) * 50);
  resumeScore += hasQuantImpact ? 18 : 6;
  resumeScore += hasSections ? 12 : 4;
  resumeScore += hasLinks ? 10 : 3;
  resumeScore += detectedSkills.length >= 6 ? 10 : detectedSkills.length >= 3 ? 6 : 2;
  if (!hasDedicatedResume) {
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
  if (hasDedicatedResume) {
    strengths.push(
      source === "site_pdf"
        ? "Evaluated directly from the downloadable PDF résumé file only (clean ATS text layer)."
        : source === "site_modal"
          ? "Interactive in-app Résumé modal opened and inspected."
          : source === "user_provided"
            ? "Evaluated directly from your submitted/uploaded résumé only."
            : "Dedicated résumé view discovered and analyzed."
    );
  }

  const improvements: string[] = [];
  if (!hasDedicatedResume) {
    improvements.push(
      "Expose a direct crawlable PDF or /resume URL in an <a href> link so recruiters and ATS parsers can read your résumé directly."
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
      ? "Parsed the downloadable PDF résumé file only"
      : source === "site_page"
        ? "Reviewed the linked Résumé page"
        : source === "site_modal"
          ? "Extracted the interactive Résumé dialog on the site"
          : source === "user_provided"
            ? "Analyzed your uploaded/submitted Résumé only"
            : "Evaluated portfolio site copy for role info (no separate downloadable PDF was extracted)";

  const inSiteResumeNote =
    source === "site_pdf" && resumeArtifacts?.siteInfoText && resumeArtifacts.siteInfoText.length >= 80
      ? `In-app portfolio résumé preview (${resumeArtifacts.siteInfoText.length} chars) was also inspected as site context, while this review & any ATS check strictly read only the downloaded PDF (${resumeArtifacts.text.length} chars).`
      : undefined;

  // Always compute direct ATS score (custom JD when provided, or 2026 Role Standard Benchmark automatically)
  const atsReview = evaluateAtsAgainstJobDescription({
    resumeText: primaryText,
    resumeSource: source,
    resumeUrl: resumeArtifacts?.resumeUrl,
    jobDescription,
    targetRole,
    category,
    reviewLevel,
    allowBenchmarkFallback: true,
  });

  const identityMismatch = detectResumeIdentityMismatch({
    resumeText: primaryText,
    resumeSource: source,
    siteTitle,
    siteHost,
    siteText,
    targetUrl,
  });

  const parsingDiagnostics = diagnoseResumeParsing(primaryText);
  const effectiveJd =
    jobDescription && jobDescription.trim().length >= 25
      ? jobDescription
      : buildBenchmarkJobDescription(roleTrack, reviewLevel).jdText;
  const jdStructured = extractStructuredJd(effectiveJd);
  const skillEvidenceMatrix = buildEvidenceSkillMatrix({
    resumeText: primaryText,
    jdText: effectiveJd,
    portfolioText: siteText,
  });
  const recruiterReview = buildRecruiterImpressionReview(primaryText, spec.roleLabel);
  const candidateBullets = extractCandidateBullets(primaryText);

  const demonstratedCount = skillEvidenceMatrix.filter(
    (s) => s.status === "demonstrated"
  ).length;
  const projectsEvidencePct = Math.min(
    100,
    35 + demonstratedCount * 14 + (parsingDiagnostics.projectsDetected ? 15 : 0)
  );
  const readabilityPct = Math.min(
    100,
    60 +
      (recruiterReview.whatWorks.length * 12) -
      recruiterReview.weakBulletsCount * 8
  );
  const sixDimensions = buildSixDimensionScorecard({
    atsParsabilityPct: atsReview?.breakdown.atsParsabilityPct ?? 70,
    jdMatchPct: atsReview?.atsScore ?? resumeScore,
    techSkillsPct: Math.round((matchedCore / totalCore) * 70 + aiSkillsScore * 0.3),
    experienceImpactPct: atsReview?.breakdown.impactEvidencePct ?? (hasQuantImpact ? 78 : 48),
    projectsEvidencePct,
    readabilityPct: Math.max(30, readabilityPct),
  });

  return {
    found: Boolean(resumeArtifacts?.found),
    source,
    resumeUrl: resumeArtifacts?.resumeUrl,
    extractedResumeText: hasDedicatedResume ? resumeArtifacts!.text.slice(0, 12000) : undefined,
    inSiteResumeNote,
    identityMismatch,
    candidateRole: spec.roleLabel,
    experienceLevelLabel: levelLabel,
    resumeScore,
    aiSkillsScore,
    summary: `${summarySourcePrefix} against ${spec.roleLabel} 2026 expectations: ${matchedCore}/${totalCore} core benchmarks matched and ${aiSkillsScore}/100 AI workflow readiness.${atsReview ? ` ATS Match vs Job Description: ${atsReview.atsScore}/100.` : ""}`,
    detectedSkills,
    detectedAiTools,
    skillComparison,
    aiUsageInsights: {
      verdict: aiVerdict,
      adoptedPractices:
        detectedAiTools.length > 0
          ? detectedAiTools.map((t) => `Verified "${t}" in résumé experience`)
          : ["No explicit modern AI SDKs, agent workflows, or AI coding/design tools detected yet."],
      recommendedAiUpgrades: spec.recommendedAiPractices,
    },
    strengths: strengths.length > 0 ? strengths : ["Core role focus is identifiable from the page copy."],
    improvements:
      improvements.length > 0
        ? improvements
        : ["Keep tailoring bullet points with measurable impact metrics and current 2026 AI workflows."],
    extractedCharCount: primaryText.length,
    ...(atsReview ? { atsReview } : {}),
    sixDimensions,
    parsingDiagnostics,
    recruiterReview,
    skillEvidenceMatrix,
    jdStructured,
    candidateBullets,
  };
}
