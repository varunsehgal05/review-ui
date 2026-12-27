export interface EasyTermInfo {
  title: string;
  inEasyWords: string;
  whyItMatters: string;
  quickTip: string;
}

const GLOSSARY_ENTRIES: Array<{ match: RegExp; info: EasyTermInfo }> = [
  {
    match: /python\s*\/\s*typescript|ai\s*runtimes/i,
    info: {
      title: "Python / TypeScript AI Runtimes",
      inEasyWords:
        "The two main coding languages used to talk to AI models (like ChatGPT or Gemini) and run AI features inside apps.",
      whyItMatters:
        "Almost every AI team uses Python for data/ML backends or TypeScript/Next.js for user-facing AI web apps.",
      quickTip:
        "Build one small app in Next.js or FastAPI calling Gemini/OpenAI API and show the repo link on your portfolio.",
    },
  },
  {
    match: /\brag\b|chunking|vector search/i,
    info: {
      title: "RAG, Chunking & Vector Search",
      inEasyWords:
        "Teaching an AI to look up YOUR own documents/PDFs first before answering, so it uses real facts instead of guessing.",
      whyItMatters:
        "Companies don't want AI making things up — RAG is the #1 pattern used in real company chatbots and search.",
      quickTip:
        "Split a PDF/portfolio into small chunks, store embeddings in a vector DB (Pinecone/pgvector), and retrieve the top 3 matches for your prompt.",
    },
  },
  {
    match: /agent orchestration|tool calling|\bmcp\b/i,
    info: {
      title: "Agent Orchestration & Tool Calling (MCP)",
      inEasyWords:
        "Letting an AI safely press buttons or call real tools (like searching a database, checking weather, or reading files) instead of only typing chat replies.",
      whyItMatters:
        "In 2026, hiring managers look for engineers who build AI that can complete multi-step tasks reliably.",
      quickTip:
        "Add 2–3 structured JSON functions/tools (or an MCP server) that an AI agent can call step-by-step with clear schemas.",
    },
  },
  {
    match: /evals|benchmarks/i,
    info: {
      title: "Automated Evals & Benchmarks",
      inEasyWords:
        "Writing automated test cases for your AI (just like unit tests) to score whether answers stayed accurate after prompt or model changes.",
      whyItMatters:
        "Proves your AI project works consistently across 50+ test inputs instead of just looking good in a 1-clip demo.",
      quickTip:
        "Save 20 sample questions + expected answers in JSON and run a quick script that grades pass/fail rate and latency.",
    },
  },
  {
    match: /multi-model routing|structured output/i,
    info: {
      title: "Multi-Model Routing & Structured Output",
      inEasyWords:
        "Automatically sending simple tasks to a fast/cheap AI model, hard tasks to a stronger model, and forcing the reply into clean JSON so UI code never breaks.",
      whyItMatters:
        "Saves API cost by 60–80% in production and prevents crashes caused by unpredictable AI text formatting.",
      quickTip:
        "Use Zod / JSON Schema `responseMimeType: 'application/json'` plus a fallback model (`gemini-2.5-flash` -> `gpt-4o-mini`).",
    },
  },
  {
    match: /fine-tuning|lora|cost optimization/i,
    info: {
      title: "Fine-Tuning / LoRA & Cost Optimization",
      inEasyWords:
        "Training a smaller AI model specifically on your style or domain examples so it runs faster and cheaper than a giant general model.",
      whyItMatters:
        "Shows deep engineering control when prompts alone aren't cheap or consistent enough at scale.",
      quickTip:
        "Track token counts per request, add prompt caching, or document how a compact model matched large-model quality.",
    },
  },
  {
    match: /design system|tokens|figma/i,
    info: {
      title: "Design Systems & Tokens",
      inEasyWords:
        "A shared rulebook of reusable colors, font sizes, spacing, and components (buttons, cards) so every screen looks unified and builds 3× faster.",
      whyItMatters:
        "Product teams hire designers and frontend devs who think in repeatable systems rather than one-off screens.",
      quickTip:
        "Showcase a small Figma/CSS token table (`--radius`, `--surface`, `--accent`) and before/after engineering handoff speed.",
    },
  },
  {
    match: /accessibility|wcag|a11y/i,
    info: {
      title: "Accessibility (WCAG) & Keyboard UX",
      inEasyWords:
        "Making sure everyone — including keyboard-only and screen-reader users — can read text contrast, tab through buttons, and understand icons.",
      whyItMatters:
        "Clean contrast, `aria-label`s on icon buttons, and visible focus rings signal senior product polish.",
      quickTip:
        "Hit `Tab` through your whole site and fix any invisible focus ring or unlabeled icon button.",
    },
  },
  {
    match: /\blcp\b|largest contentful paint/i,
    info: {
      title: "LCP (Largest Contentful Paint)",
      inEasyWords:
        "How fast the biggest hero headline or main image shows up on screen after someone opens your link. Under 2.5 seconds feels snappy!",
      whyItMatters:
        "Slow heroes cause visitors and recruiters to bounce before seeing your work.",
      quickTip:
        "Render your main headline in server HTML and compress heavy hero images to WebP/AVIF.",
    },
  },
  {
    match: /\bcls\b|cumulative layout shift/i,
    info: {
      title: "CLS (Layout Shift / Jumping)",
      inEasyWords:
        "Whether buttons or text unexpectedly jump around while the page finishes loading. Lower is better (aim for <= 0.10).",
      whyItMatters:
        "Jumping pages feel buggy and cause accidental mis-clicks on mobile.",
      quickTip:
        "Give images and cards fixed `width`/`height` or `aspect-ratio` so space is reserved before they load.",
    },
  },
  {
    match: /initial html|web ai|readability/i,
    info: {
      title: "Initial HTML & Web AI Score",
      inEasyWords:
        "How much of your portfolio/product information an AI bot (ChatGPT Search, Perplexity, Googlebot) can read right away without clicking buttons.",
      whyItMatters:
        "If key text is locked inside JS clicks, AI search engines treat your page as nearly empty.",
      quickTip:
        "Keep your name, bio, role, projects summary, and Schema.org JSON-LD in initial HTML (`llms.txt` too!).",
    },
  },
  {
    match: /\bats\b/i,
    info: {
      title: "ATS Score (Applicant Tracking System)",
      inEasyWords:
        "How easily automated hiring software reads your résumé text, matches job keywords, and spots measurable results (like '40% faster').",
      whyItMatters:
        "Many companies scan résumés automatically before a human recruiter opens them.",
      quickTip:
        "Use a clean selectable-text PDF, add concrete metrics (% / users / ms), and mirror key skills from your target JD.",
    },
  },
];

export function explainTermInEasyWords(
  term: string,
  fallbackNote?: string
): EasyTermInfo {
  for (const item of GLOSSARY_ENTRIES) {
    if (item.match.test(term)) {
      return item.info;
    }
  }
  return {
    title: term,
    inEasyWords:
      fallbackNote && fallbackNote.length > 10
        ? `In simple words: ${fallbackNote}`
        : `An important modern engineering or design skill that helps teams ship faster, clearer, and more reliable products in 2026.`,
    whyItMatters:
      "Hiring managers scan portfolios and résumés for practical proof you've shipped real work using this skill.",
    quickTip:
      "Add 1 real example or metric showing how you used it in a project instead of only listing the keyword.",
  };
}
