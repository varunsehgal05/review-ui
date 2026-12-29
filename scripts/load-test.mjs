#!/usr/bin/env node
/**
 * Staged concurrency & backpressure load test for SiteScope (staging or owned local environments).
 * Default stage sequence: 10 -> 25 -> 50 -> 100 -> 250 -> 500 concurrent requests.
 *
 * Usage examples:
 *   node scripts/load-test.mjs --baseUrl http://localhost:3000 --workerUrl http://localhost:10000
 *   node scripts/load-test.mjs --baseUrl https://staging.example.com --stages 10,25,50
 *   node scripts/load-test.mjs --baseUrl http://localhost:3000 --cookie "authjs.session-token=..." --target https://example.com
 */

function parseArgs(argv) {
  const out = {
    baseUrl: process.env.SITESCOPE_BASE_URL || "http://localhost:3000",
    workerUrl: process.env.RENDER_WORKER_URL || "",
    target: "",
    cookie: "",
    stages: [10, 25, 50, 100, 250, 500],
  };
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    const val = argv[i + 1];
    if (key === "--baseUrl" && val) { out.baseUrl = val.replace(/\/$/, ""); i++; }
    else if (key === "--workerUrl" && val) { out.workerUrl = val.replace(/\/$/, ""); i++; }
    else if (key === "--target" && val) { out.target = val; i++; }
    else if (key === "--cookie" && val) { out.cookie = val; i++; }
    else if (key === "--stages" && val) {
      out.stages = val.split(",").map((n) => Number(n.trim())).filter((n) => Number.isFinite(n) && n > 0);
      i++;
    }
  }
  return out;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

async function runStage(concurrency, fn) {
  const latencies = [];
  let ok = 0;
  let rateLimited = 0;
  let backpressure = 0;
  let errors = 0;

  await Promise.all(
    Array.from({ length: concurrency }, async (_, idx) => {
      const t0 = Date.now();
      try {
        const status = await fn(idx);
        latencies.push(Date.now() - t0);
        if (status >= 200 && status < 400) ok += 1;
        else if (status === 429) rateLimited += 1;
        else if (status === 503) backpressure += 1;
        else errors += 1;
      } catch {
        latencies.push(Date.now() - t0);
        errors += 1;
      }
    })
  );

  latencies.sort((a, b) => a - b);
  return {
    concurrency,
    ok,
    rateLimited,
    backpressure,
    errors,
    p50Ms: percentile(latencies, 0.5),
    p95Ms: percentile(latencies, 0.95),
    maxMs: latencies[latencies.length - 1] ?? 0,
  };
}

async function main() {
  const cfg = parseArgs(process.argv);
  console.log(`SiteScope Staged Load Test -> ${cfg.baseUrl}`);
  if (cfg.workerUrl) console.log(`Worker health target -> ${cfg.workerUrl}`);
  console.log(`Stages: ${cfg.stages.join(" -> ")}\n`);

  const rows = [];
  for (const n of cfg.stages) {
    const res = await runStage(n, async (idx) => {
      if (cfg.target && cfg.cookie) {
        const r = await fetch(`${cfg.baseUrl}/api/reviews`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cfg.cookie,
            Origin: cfg.baseUrl,
          },
          body: JSON.stringify({
            url: `${cfg.target}${cfg.target.includes("?") ? "&" : "?"}loadRun=${Date.now()}-${idx}`,
            siteCategory: "landing",
            auditDepth: "standard",
          }),
          signal: AbortSignal.timeout(15000),
        });
        return r.status;
      }
      const probeUrl = idx % 2 === 0 || !cfg.workerUrl
        ? `${cfg.baseUrl}/api/leaderboard`
        : `${cfg.workerUrl}/health`;
      const r = await fetch(probeUrl, { signal: AbortSignal.timeout(15000) });
      return r.status;
    });
    rows.push(res);
    console.log(
      `Stage ${String(n).padStart(3)} | ok=${res.ok} | 429=${res.rateLimited} | 503=${res.backpressure} | err=${res.errors} | p50=${res.p50Ms}ms | p95=${res.p95Ms}ms`
    );
  }

  console.table(rows);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
