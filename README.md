# SiteScope (`review-ui`)

**SiteScope** is a dual-lens UX, accessibility, performance, and AI-readability auditor + curated portfolio community built with **Next.js (App Router + Turbopack)**, **Playwright**, **Render**, **Vercel**, **MongoDB**, **Neon PostgreSQL**, and **Firebase**.

Paste any public (or post-login) website URL — `portfolio`, `saas`, `landing`, `webapp`, or `other` — and SiteScope launches a real headless Chromium browser to inspect how human visitors actually navigate your site *and* what AI crawlers/agents extract from it, returning an annotated interactive report at `/r/[slug]`.

---

## Architecture & How It Works

```mermaid
flowchart LR
  User["Browser / Client"] -->|"1. Submit URL & options"| NextAPI["Next.js App Router (Vercel)"]
  NextAPI -->|"after() background job"| Pipeline["src/lib/pipeline.ts"]
  Pipeline -->|"Primary (HTTP + x-worker-secret)"| RenderWorker["Render Docker Playwright Worker (render-worker/server.mjs)"]
  Pipeline -->|"Fallback on failure / local dev"| LocalChromium["@sparticuz/chromium / Playwright (src/lib/auditor.ts)"]
  RenderWorker -->|"Screenshots + Telemetry JSON"| Pipeline
  LocalChromium -->|"Screenshots + Telemetry JSON"| Pipeline
  Pipeline -->|"Multimodal Critique + Scoring"| Critic["Gemini / OpenAI / Heuristic Critic (src/lib/llm-critic.ts)"]
  Critic -->|"Save Screenshots"| Blob["Vercel Blob / Firebase Storage / /api/images"]
  Critic -->|"Persist Report & Profile"| DB["MongoDB Atlas + Neon PostgreSQL"]
  Pipeline -->|"Notify when done (or failed)"| Mailer["Nodemailer (Gmail / SMTP) / Resend"]
```

### 1. Background Audit Execution & Timing
1. **Validation & Reachability ([src/lib/security.ts](src/lib/security.ts), [src/app/api/reviews/route.ts](src/app/api/reviews/route.ts))**:
   - Validates public `http://` / `https://` URLs, blocks loopback, private CIDRs, and cloud metadata IPs (`169.254.169.254`) via DNS resolution checks (`assertResolvedPublicHost`), and verifies the target URL responds live before queuing.
   - Tracks real-time progress stages and estimated time remaining (`estimatedDurationSec`). Using Next.js `after()`, audits keep running in the background even if the user closes their tab — sending an email notification once completed (or if an audit fails).

2. **Two-Phase Browser Audit ([render-worker/server.mjs](render-worker/server.mjs) & [src/lib/auditor.ts](src/lib/auditor.ts))**:
   - **Phase A — Loading Screen vs. Main Site Handoff**: Opens Desktop (`1440×900`) with animations enabled first (`reducedMotion: "no-preference"`) to capture boot/splash overlays (`desktoploading`), measures transition duration, attempts skip controls if present, and waits until the primary interactive content mounts cleanly before grading (`good`, `needs_work`, or `bad`) and capturing `desktop10` / `desktop30`.
   - **Phase B — A–Z Interactive Controls Audit**: Discovers and clicks visible dock apps, tabs, buttons, navigation routes, and social/external links (spying on `window.open` popups and `<a>` navigation while excluding decorative window-chrome controls). Checks external destinations with HTTP `HEAD` + `GET` fallback (handling anti-bot `405` hosts like LinkedIn).
   - **Phase C — Projects & Inside-Project Case Study Review**: Detects project cards/folders, opens each project view, tests internal tabs/buttons inside the project, scores each project `0–10`, and captures individual project + inside-view screenshots.
   - **4 Retrieval Depths (`AI Access`)**: Audits what facts are readable at `Initial HTML (raw)`, `Scripts disabled (nojs)`, `Loaded page (rendered)`, and `Interactive browser (interactive)`, plus checks `/llms.txt`, `/robots.txt` AI bot rules, `/sitemap.xml`, Schema.org `JSON-LD`, semantic text ratio, and `axe-core` WCAG accessibility violations across Desktop (`1440×900`) and Mobile (`390×844`).
   - **Render Worker Concurrency & Memory Guard**: [render-worker/server.mjs](render-worker/server.mjs) serializes active browser launches via `renderAuditLock` and adapts crawl/screenshot deadlines when `RENDER=true` so free-tier `512MB` containers stay reliable without `502`/OOM crashes; `launchBrowser()` in [src/lib/auditor.ts](src/lib/auditor.ts) also serializes `@sparticuz/chromium` startups with isolated `/tmp` copy retry on `ETXTBSY`/`EBUSY`.

3. **Résume Extraction & Direct / JD-Matched ATS Scoring ([src/lib/resume-analyzer.ts](src/lib/resume-analyzer.ts), [src/lib/ats-scoring.ts](src/lib/ats-scoring.ts))**
   - Extracts résumés from uploaded files (`/api/resume/parse` supporting `.pdf`, `.txt`, `.md`), downloadable résumé PDF links (guarded against SPA HTML catch-all responses via MIME + `%PDF` magic-byte verification), or on-site OS résumé modals.
   - Displays an immediate **Your ATS Score (0–100)** benchmarked against 2026 role standards *and* allows pasting any specific Job Description (`POST /api/reports/[slug]/ats`) for keyword, impact, and role-gap analysis.

4. **Interactive Report UI ([src/components/ReportView.tsx](src/components/ReportView.tsx))**
   - Sections: **Overview**, **First visit** (Desktop/Skip/Mobile arrival timelines + Loading Screen audit), **Human UX** (rubric + Design Notes + clickable/hoverable screenshot pins with tooltip cards), **Projects** (with lightbox viewer), **AI access** (4 retrieval modes, `llms.txt` / JSON-LD generator, **Ask SiteScope AI** interactive advisor), **A–Z** (filterable control-by-control results + screenshots), **Résumé** (skills vs. 2026 trends + ATS matcher), and **Next** (action checklist + copyable fix prompt).
   - Exportable to **PDF (Print)**, **Markdown (`.md`)**, **JSON (`.json`)**, or **GitHub Issue format**, plus private/authenticated/email-invited sharing (`POST /api/reports/[slug]/share`) and version-to-version diffs (`v1 → v2`).

---

## Community, Leaderboard & Safety Systems

- **Domain Leaderboard (`/leaderboard`) & Post-Review Publishing ([src/components/LeaderboardPublishCard.tsx](src/components/LeaderboardPublishCard.tsx), [src/app/api/leaderboard/route.ts](src/app/api/leaderboard/route.ts))**:
  - After a review completes, owners are asked whether to **Publish to Leaderboard** (choosing their Domain, entering a validated LinkedIn URL, optional GitHub/X URLs, skills, and pitch) or **Keep Private / Skip**.
  - **Scoring (0–1,000 Points)**: Deterministic points calculated from verified Human UX (`300`), Web AI Readiness (`200`), Core Web Vitals Speed & CLS (`120`), Accessibility & Clean Console (`120`), A–Z Working Rate (`100`), Projects Depth (`100`), and Entry Polish (`60`).
  - **Curated Weekly Limit**: Enforces a strict **1 published project per week** (`7-day` cooldown) per user to prevent spam while allowing updates to an already-published entry.
- **Public Creator Profiles & Follow Graph (`/u/[handle]`, `/profile`)**:
  - Public profiles display the creator's avatar, domain, total/best leaderboard points, bio, skills, social links, published leaderboard entries, and public reviews.
  - Logged-in visitors can **Follow / Unfollow** creators (`POST /api/profile/[handle]/follow`) and inspect Followers / Following lists. Creators can edit their `@handle`, details, and upload a profile photo (`POST /api/profile/avatar`).
- **18+ / Profanity Text & Vision Image Moderation ([src/lib/moderation.ts](src/lib/moderation.ts), [src/lib/image-moderation.ts](src/lib/image-moderation.ts))**:
  - Rejects explicit/18+/NSFW/profane text (including obfuscated patterns without false-positiving normal engineering terms like `class`, `asset`, `password`) across **Ask SiteScope AI**, **Comments**, **Feedback**, **Leaderboard**, **Profiles**, **ATS JD**, and **Review submissions**.
  - Uploaded feedback screenshots & profile avatars undergo magic-byte validation, filename screening, and multimodal AI safety screening (Gemini / OpenAI vision when keys are present) before persistence.

---

## Multi-Cloud Persistence & Auth

- **Authentication ([src/lib/auth.ts](src/lib/auth.ts))**: NextAuth v5 supporting **Firebase Google Sign-In**, standard Google OAuth, Email & Password (`scrypt` hashed), and Magic Email Links.
- **Storage Layer ([src/lib/storage.ts](src/lib/storage.ts), [src/lib/mongo.ts](src/lib/mongo.ts))**:
  - **MongoDB Atlas** + **Neon PostgreSQL** (`DATABASE_URL`) store users, profiles, reviews, reports, comments, leaderboard entries, follow edges, API keys, scheduled monitors, and feedback (with local JSON filesystem fallback during local dev).
  - **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`) & **Firebase Storage / Firestore** ([src/lib/firebase-client.ts](src/lib/firebase-client.ts)) handle images and optional Firestore mirroring.
  - **Upstash Redis** handles distributed sliding-window rate limiting and report caching.
- **Email & Feedback Desk**: **Nodemailer** (Gmail App Password / SMTP) or **Resend** sends completion/failure notifications, comment alerts, magic links, and Admin inbox feedback emails (with attached screenshots viewable in `/admin`).
- **Scheduled Monitors & Developer API**: Daily Vercel Cron (`/api/cron/monitors` configured in [vercel.json](vercel.json)) and authenticated `POST /api/v1/audit` using user-generated API keys (`/api/keys`).

---

## Key App Routes & APIs

| Route | Purpose |
| :--- | :--- |
| `/` | Editorial landing page with quick audit launch bar |
| `/submit` | Auth portal, review desk (Standard vs. Full A–Z, Beginner → Flagship strictness, optional post-login auth, résumé/JD upload), scheduled monitors, and API keys |
| `/r/[slug]` | Full dual-lens interactive report, pin hover tooltips, Ask SiteScope AI, ATS matcher, share modal, and Leaderboard publish prompt |
| `/leaderboard` | Domain-filtered Leaderboard ranked by 1,000-pt rubric with creator links & Follow buttons |
| `/profile` & `/u/[handle]` | Own profile redirect & public creator profile with Follow/Following graph and portfolio showcase |
| `/explore` & `/compare` | Public gallery and side-by-side site comparison tool |
| `/admin` | Admin operations desk (`ADMIN_EMAILS`) for user reviews, diagnostics, cloud status, and feedback inbox |
| `/api/reviews`, `/api/v1/audit` | Create and poll background browser audits |
| `/api/leaderboard` | List, publish (weekly 1-post limit), decline, or remove leaderboard entries |
| `/api/profile/*` | Get/edit profile, upload moderated avatar, toggle Follow/Unfollow |
| `/api/reports/[slug]/*` | AI advisor (`ask`), custom JD ATS (`ats`), discussions (`comments`), visibility sharing (`share`) |
| `/api/feedback` | Submit categorized ratings + moderated screenshot attachments |

---

## Local Development

```bash
npm install
npx playwright install chromium
cp .env.example .env.local
npm run dev
```

Run tests, typechecks, and production build:

```bash
npm test              # Vitest suite (moderation, ATS, scoring, SSRF/CSRF security, leaderboard rules)
npx tsc --noEmit      # TypeScript validation
npm run build         # Next.js production build
```

---

## Deployment

- **Main App (Vercel)**:
  - Set environment variables from `.env.example` (`AUTH_SECRET`, `AUTH_URL`, `MONGODB_URI`, `DATABASE_URL`, `BLOB_READ_WRITE_TOKEN`, `GEMINI_API_KEY`, `NEXT_PUBLIC_FIREBASE_*`, `RENDER_WORKER_URL`, `RENDER_WORKER_SECRET`, `EMAIL_FROM`, `GMAIL_USER` / `GMAIL_APP_PASSWORD` or `EMAIL_SERVER`, `ADMIN_EMAILS`, `CRON_SECRET`).
  - Deploy with `vercel deploy --prod`.
- **Playwright Audit Worker (Render)**:
  - Configured in [render.yaml](render.yaml) using `render-worker/Dockerfile` and [render-worker/server.mjs](render-worker/server.mjs).
  - Exposes `GET /health` and `POST /audit` protected by the `x-worker-secret` header (`RENDER_WORKER_SECRET`).
