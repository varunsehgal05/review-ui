# SiteScope (`review-ui`)

Dual-lens UX & AI readability site reviewer built with Next.js, Playwright, and Vercel Fluid Compute.

Paste any website URL (`portfolio`, `saas`, `landing`, `webapp`, or `other`) to run an automated browser audit across Desktop (`1440×900`) and Mobile (`390×844`), test 4 retrieval depths (`Initial HTML`, `Scripts disabled`, `Loaded page`, `Interactive browser`), run **axe-core** accessibility & keyboard checks, and generate an annotated report at `/r/<slug>`.

## Getting Started

```bash
npm install
npx playwright install chromium
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000):

- `/` — Editorial landing page
- `/r/portfolio-review-varun-sehgal#review` — Built-in interactive sample report
- `/submit` — Auth-gated review desk & live site analyzer

## Deployment on Vercel

- Uses `@sparticuz/chromium` + `playwright-core` on Vercel Serverless / Fluid Compute (`maxDuration = 300`).
- Persists requests & reports in **Upstash Redis** (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) and screenshots in **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`), with automatic local filesystem fallback during `npm run dev`.
