# SiteScope — Complete Platform & Engineering Guide

> **Live Production App:** `https://sitescope.runs-on.dev` (Vercel alias: `https://review-ui-phi.vercel.app`)  
> **Remote Playwright & WebSocket Worker:** `https://sitescope-audit-worker-xl4i.onrender.com`  
> **Co-Admin Accounts:** `varun.sehgal02@gmail.com` & `sitescope.review@gmail.com`

---

## 1. What SiteScope Is

**SiteScope** is a full-stack **Dual-Lens Website Review, A–Z Interactive QA Explorer, Web AI Readiness & Portfolio/Resume Benchmarking Platform**.  
For any submitted URL, SiteScope runs a real headless Chromium session across **Desktop (`1440×900`)** and **Mobile (`390×844`)** viewports, explores interactive controls **A–Z** (dock apps, modals, tabs, dropdowns, forms, and sub-routes), captures before/after screenshots with coordinate pins, grades loading screens separately, audits project case studies & downloaded PDF résumés against Job Descriptions (ATS), and compares how the page appears to human visitors versus **4 AI crawler lenses** (`Initial HTML`, `Scripts disabled`, `Loaded page`, and `Interactive browser`).

---

## 2. Cloud Stack & Architecture

| Layer | Provider / Runtime | Purpose |
| :--- | :--- | :--- |
| **Web App & APIs** | **Vercel** (`Next.js 16` App Router, React, TypeScript) | UI pages, NextAuth v5 authentication, REST APIs, signed webhook receiver, SSE fallback stream |
| **Browser + Real-Time Worker** | **Render** (`Node.js` + `Express` + `Playwright` Chromium + `ws`) | Runs headless Chromium audits off-Vercel, manages `wss://.../ws` WebSocket push rooms, signs HMAC webhooks |
| **Primary Database** | **MongoDB Atlas** (`Project 0`) | Stores users, profiles, review requests, reports, comments, leaderboard entries, feedback, bans, monitors, API keys |
| **OAuth & Cloud Auth** | **Firebase Authentication** + Google Sign-In | Interactive Google Sign-In verified server-side via Firebase Identity Toolkit (`accounts:lookup`) |
| **Asset Storage** | **Vercel Blob** (with local/DB fallback) | Stores optimized JPEG screenshots (`desktop10`, `atoz_*`, `proj_*`, `mobile3`, etc.), avatars, feedback images |
| **Email Alerts** | **Nodemailer / Gmail SMTP** (`sitescope.review@gmail.com`) | Magic-link login emails, audit completion & plain-English failure emails, shared-report invites, comment & weekly leaderboard digests |

### Real-Time Audit Lifecycle (WebSockets + Signed Webhooks + SSE Fallback)
1. Client submits `POST /api/reviews` on `/submit`.
2. Next.js creates the `ReviewRequestRecord` in MongoDB, dispatches `POST /audit-async` (`202 Accepted`) to the Render worker with a `webhookUrl`, and returns `{ request, liveTransport: { mode: "websocket", wsUrl, streamUrl } }`.
3. Browser (`SubmitClient.tsx`) opens a persistent WebSocket to `wss://sitescope-audit-worker-xl4i.onrender.com/ws?id=<requestId>&token=<hmac>`, showing live stages and adaptive ETA (`● WebSocket Push`), with automatic exponential-backoff reconnect and seamless fallback to Server-Sent Events (`/api/reviews/[id]/stream`).
4. As Render advances stages (`Launching` -> `Vitals & Loading` -> `A–Z Crawl` -> `Projects & Links` -> `Mobile 390×844`), it broadcasts events to connected WebSocket clients AND sends HMAC-SHA256 signed progress webhooks (`x-worker-signature`) to `/api/webhooks/worker`.
5. Even if the user closes the tab mid-audit, Render finishes in the background, delivers the `completed_audit` (or `failed`) webhook to Vercel, saves the `/r/<slug>` report, and emails the user. If the user checked **Auto-open report when finished**, `/submit` automatically navigates to `/r/<slug>`.

---

## 3. Core Audit Engines & Report Sections

1. **Overview & 4-Tile Scorecard (`#overview`)**:
   - **Grades**: `A`, `B`, `C`, or `D` calibrated by review bar (`Beginner`, `Mid-Level`, `Senior`, `Flagship`).
   - **Tiles**: `Desktop UX (/10)`, `Mobile UX (/10)`, `AI Access (/9)`, `LCP Speed`, plus Web AI %, A–Z pass count, Project score, Résumé/ATS pills, and version-to-version deltas (`v2 vs v1`).
2. **Standalone Loading Screen Grader (`#loading`)**:
   - Detects preloader/splash overlays separately, measures wait time (`ms`) and Skip button availability, then captures main paint only after the loader clears.
3. **Human Review: Motion & Control (`#arrival`)**:
   - Compares **Desktop**, **With Skip**, and **Mobile** arrival frames alongside Core Web Vitals (`TTFB`, `FCP`, `LCP`, `CLS`), transfer weight, runtime console/network errors, and broken images/links.
4. **Annotated Design Review (`#review`)**:
   - **Top Wins vs Priority Fixes** scannable showcase strip above the split pane.
   - **Sticky Annotated Stage (`Desktop pins`, `Mobile pins`, `Full page`, `Live preview`)**: stays pinned on desktop while scrolling through notes, with `Prev / Next` controls, quick `01..08` pills, pin category filters, and mobile `View Figure ⤢` modal.
   - **Segmented Note Details (`Summary`, `In Easy Words`, `Code Fix`, `Discuss`)**: avoids walls of repetitive text while providing plain-English UX vs UI explanations, copyable HTML/CSS/ARIA fixes, thread comments, and resolve toggles.
5. **Project Case Study & Inside-Project Audit (`#projects`)**:
   - Opens project cards/folders/windows, captures screenshots, tests inside-project tabs/links, and scores Problem Statement, Role & Process, Metrics/Outcomes, Visual Proof, and Live/Repo links.
6. **Motion & Animation Advisor (`#motion`)**:
   - Recommends tailored micro-interactions and reduced-motion-safe improvements grounded in the audited UI.
7. **Web AI Readiness & 4-Mode Comparison (`#agents`)**:
   - Compares `Initial HTML`, `Scripts disabled`, `Loaded page`, and `Interactive browser`.
   - Checks `/llms.txt`, `robots.txt` AI bot blocks, `sitemap.xml`, JSON-LD schemas, heading hierarchy, landmarks, and includes an interactive **Ask SiteScope Web AI** Q&A drawer.
8. **A–Z Interactive Explorer (`#atoz`)**:
   - Filters out decorative `aria-hidden="true"`, `inert`, `pointer-events: none`, and hidden mockup elements to avoid false clicks.
   - Waits until lazy loaders/spinners settle (`waitForInteractiveSettle`) before capturing before/after JPEGs, records hitbox sizes (`44×44px`), hover & keyboard focus rings, latency, DOM state diffs, CSS fixes, **`whatChanged`**, and **`aiInsight`** (`GOOD`, `POLISH`, `BROKEN`), plus **Conversion Funnel**, **Form Validation**, and deduplicated **Sub-Page `#Anchor` Sweep**.
   - Includes per-control timeout + multi-stall recovery + soft global cutoff so heavy or slow sites finish gracefully instead of hanging.
9. **Résumé, 2026 + AI Skills & ATS Benchmark (`#resume`)**:
   - Benchmarks uploaded or site-discovered PDF résumés against 2026 core, tooling, and AI skills, detects portfolio/résumé mismatches, and enforces Job Description presence before computing custom **ATS match scores (`/100`)**.

---

## 4. Platform Pages & User Flows

| Route | Description |
| :--- | :--- |
| `/` | Editorial landing page + instant URL quick audit bar |
| `/submit` | Sign-in / Register / Google Login / Magic Link, New Audit form (Site Type, Review Bar, Quick vs A–Z Full, Résumé upload, Post-login auth session), live WebSocket audit card, history, shared reviews, scheduled monitors, CI API keys |
| `/r/[slug]` | Full interactive dual-lens report + Share dialog + Export (`Print/PDF`, `.md`, `.json`, GitHub issue) + Leaderboard publish card |
| `/leaderboard` | Domain-filtered (`UI/UX`, `Frontend`, `Full-Stack`, `AI / ML`, etc.) 1,000-point weekly showcase with LinkedIn & social links + Follow buttons |
| `/explore` | Public benchmark gallery with search, category filter, and grade/LCP/AI sorting |
| `/compare` | Side-by-side 11-metric comparison between any two reports |
| `/profile` & `/u/[handle]` | Creator profile editor, avatar upload, followers/following counts, and published reviews |
| `/settings` | Cloud-synced preferences: 48 UI languages, density (`cozy` / `compact`), default level/depth/domain, résumé defaults, email toggles |
| `/admin` | Restricted to `varun.sehgal02@gmail.com` & `sitescope.review@gmail.com`: user dossiers, report studio editor, job/monitor oversight, feedback inbox, email/digest testers, unified Access/IP/Wi-Fi/System/Leaderboard ban controls |
| `/banned` | Enforcement notice page for banned accounts/IPs/devices |

---

## 5. Key API Endpoints

- **Audits & Realtime**: `POST/GET /api/reviews`, `GET/DELETE /api/reviews/[id]`, `GET /api/reviews/[id]/stream` (SSE), `POST /api/webhooks/worker` (HMAC signed), `POST/GET /api/v1/audit` (CI API key)
- **Reports**: `POST /api/reports/[slug]/share`, `POST /api/reports/[slug]/ask`, `POST /api/reports/[slug]/ats`, `GET/POST/PATCH /api/reports/[slug]/comments`
- **Community & User**: `GET/POST /api/leaderboard`, `GET/PATCH /api/profile`, `POST /api/profile/avatar`, `GET /api/profile/[handle]`, `POST /api/profile/[handle]/follow`, `GET/PATCH /api/settings`, `POST /api/feedback`, `GET /api/search`, `POST /api/translate`
- **Utilities & Automation**: `GET /api/link-check`, `GET /api/embed-check`, `POST /api/resume/parse`, `GET/POST/PATCH/DELETE /api/monitors`, `GET/POST/DELETE /api/keys`, `GET /api/cron/monitors`, `POST /api/security/telemetry`
- **Admin**: `GET /api/admin/overview`, `GET/POST/PATCH/DELETE /api/admin/bans`, `PATCH/DELETE /api/admin/reports/[slug]`, `DELETE /api/admin/requests/[id]`, `PATCH/DELETE /api/admin/feedback/[id]`, `POST /api/admin/test-emails`, `POST /api/admin/rank-digest`

---

## 6. Key Source Files

- `src/lib/admin.ts` — Co-admin allowlist (`varun.sehgal02@gmail.com`, `sitescope.review@gmail.com`) & scrypt password verification
- `src/lib/auth.ts` — NextAuth v5 configuration (Google OAuth, Firebase Google Sign-In, credentials, magic email link)
- `src/lib/auditor.ts` — Full-featured Playwright audit engine (local/Vercel fallback, kept in sync with Render worker)
- `render-worker/server.mjs` — Remote Express + WebSocket + Playwright Chromium audit worker (`boot.mjs` entrypoint)
- `src/lib/pipeline.ts` — Async worker dispatch, artifact finalization, screenshot storage, completion/failure email notifications
- `src/lib/llm-critic.ts` — Dual-lens critique synthesizer (OpenAI/Gemini + calibrated deterministic engine)
- `src/lib/worker-auth.ts` — HMAC-SHA256 WebSocket token & webhook payload signing/verification
- `src/lib/storage.ts` & `src/lib/mongo.ts` — MongoDB Atlas primary store (with Windows SRV DNS fallback), Postgres & local JSON fallbacks, stale-audit recovery (`reconcileStaleRequest`)
- `src/lib/bans.ts` & `src/lib/security.ts` & `src/lib/moderation.ts` — Access/IP/fingerprint bans, SSRF URL validation, same-origin checks, distributed rate limits, profanity/NSFW guards
- `src/components/ReportView.tsx`, `src/components/SubmitClient.tsx`, `src/components/AdminClient.tsx` — Primary UI views

---

## 7. Environment Variables Reference

| Variable | Where Set | Purpose |
| :--- | :--- | :--- |
| `MONGODB_URI`, `MONGODB_DB_NAME` | Vercel | MongoDB Atlas connection string & database (`sitescope`) |
| `AUTH_SECRET`, `AUTH_URL` | Vercel | NextAuth JWT encryption & canonical public app URL (`https://sitescope.runs-on.dev`) |
| `NEXT_PUBLIC_FIREBASE_*` | Vercel | Firebase Web SDK config & server-side Firebase Google ID-token lookup |
| `RENDER_WORKER_URL`, `RENDER_WORKER_SECRET` | Vercel & Render | Links Next.js to Render worker (`https://sitescope-audit-worker-xl4i.onrender.com`) & HMAC secret |
| `BLOB_READ_WRITE_TOKEN` | Vercel | Vercel Blob screenshot & asset storage |
| `EMAIL_SERVER`, `EMAIL_FROM` | Vercel | Nodemailer SMTP URL (`sitescope.review@gmail.com`) |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | Vercel | Optional LLM enrichment for critiques and Ask SiteScope Web AI |
| `CRON_SECRET`, `ADMIN_PASSWORD_HASH` | Vercel | Scheduled monitor/digest cron auth & fallback admin password hash |
| `RENDER`, `PLAYWRIGHT_BROWSERS_PATH`, `PORT` | Render | Enables 512 MB low-RAM Chromium mode, bundled browser resolution (`boot.mjs`), port `10000` |
