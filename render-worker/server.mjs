import http from "node:http";
import crypto from "node:crypto";
import express from "express";
import { WebSocketServer } from "ws";
import { chromium } from "playwright";
import {
  validateTargetUrl,
  assertPublicResolvedHost,
  safeWorkerFetch,
  attachSsrfRouteGuard,
} from "./ssrf.mjs";

async function extractPdfTextSafe(bytes) {
  const { extractText } = await import("unpdf");
  try {
    return await extractText(bytes, { mergePages: true });
  } finally {
    if (typeof global.gc === "function") {
      try { global.gc(); } catch {}
    }
  }
}

async function runLightweightAccessibilityAudit(page) {
  return page
    .evaluate(() => {
      const violations = [];
      const imgs = Array.from(document.querySelectorAll("img"));
      const missingAlt = imgs.filter((i) => !i.hasAttribute("alt"));
      if (missingAlt.length > 0) {
        violations.push({
          id: "image-alt",
          impact: "critical",
          description: "Images must have alternative text for screen readers.",
          nodes: missingAlt.length,
          sampleTarget: missingAlt[0]?.tagName?.toLowerCase() || "img",
          sampleHtml: (missingAlt[0]?.outerHTML || "").slice(0, 140),
        });
      }
      const controls = Array.from(document.querySelectorAll("button, a[href], [role='button'], [role='tab']"));
      const unlabeled = controls.filter((el) => {
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (st.display === "none" || st.visibility === "hidden" || r.width < 4 || r.height < 4) return false;
        const txt = (el.innerText || el.textContent || "").trim();
        const aria = (el.getAttribute("aria-label") || el.getAttribute("title") || el.querySelector("img")?.getAttribute("alt") || "").trim();
        return !txt && !aria;
      });
      if (unlabeled.length > 0) {
        violations.push({
          id: "button-name",
          impact: "serious",
          description: "Interactive buttons and links must have discernible accessible names.",
          nodes: unlabeled.length,
          sampleTarget: unlabeled[0]?.tagName?.toLowerCase() || "button",
          sampleHtml: (unlabeled[0]?.outerHTML || "").slice(0, 140),
        });
      }
      const inputs = Array.from(document.querySelectorAll("input:not([type='hidden']), textarea, select"));
      const unlabeledInputs = inputs.filter((el) => {
        if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")) return false;
        if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return false;
        return !el.closest("label");
      });
      if (unlabeledInputs.length > 0) {
        violations.push({
          id: "label",
          impact: "critical",
          description: "Form elements must have associated labels.",
          nodes: unlabeledInputs.length,
          sampleTarget: unlabeledInputs[0]?.tagName?.toLowerCase() || "input",
          sampleHtml: (unlabeledInputs[0]?.outerHTML || "").slice(0, 140),
        });
      }
      if (!document.querySelector("main, [role='main']")) {
        violations.push({
          id: "landmark-one-main",
          impact: "moderate",
          description: "Document should contain a main landmark region.",
          nodes: 1,
          sampleTarget: "body",
          sampleHtml: "<body>",
        });
      }
      const hLevels = Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6")).map((h) => Number(h.tagName[1]));
      let skippedHeading = false;
      for (let i = 1; i < hLevels.length; i++) {
        if (hLevels[i] - hLevels[i - 1] > 1) { skippedHeading = true; break; }
      }
      if (skippedHeading) {
        violations.push({
          id: "heading-order",
          impact: "moderate",
          description: "Heading levels should only increase by one.",
          nodes: 1,
          sampleTarget: "h1..h6",
          sampleHtml: "",
        });
      }
      return violations;
    })
    .catch(() => []);
}

const app = express();
app.use(express.json({ limit: "6mb" }));

const PORT = Number(process.env.PORT || 10000);
const WORKER_SECRET = process.env.RENDER_WORKER_SECRET?.trim() || "";

const wsRooms = new Map();
const wsStateCache = new Map();

function verifyWsToken(requestId, token) {
  if (!requestId) return false;
  if (!WORKER_SECRET) return true;
  if (!token) return false;
  const expected = crypto
    .createHmac("sha256", WORKER_SECRET)
    .update(`ws:${requestId}`)
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(String(token).trim(), "utf8");
  return (
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

function deliverLocalWsFrame(requestId, enriched) {
  wsStateCache.set(requestId, { event: enriched, ts: Date.now() });
  const now = Date.now();
  if (wsStateCache.size > 200) {
    for (const [k, v] of wsStateCache.entries()) {
      if (now - v.ts > 20 * 60 * 1000) wsStateCache.delete(k);
    }
  }
  const room = wsRooms.get(requestId);
  if (!room || room.size === 0) return;
  const frame = JSON.stringify(enriched);
  for (const client of room) {
    if (client.readyState === 1) {
      try {
        client.send(frame);
      } catch {}
    }
  }
}

let redisPubClient = null;
let redisSubClient = null;

function broadcastWsEvent(requestId, payload) {
  if (!requestId) return;
  const enriched = {
    ...payload,
    id: requestId,
    updatedAt: new Date().toISOString(),
  };
  deliverLocalWsFrame(requestId, enriched);
  if (redisPubClient) {
    const serialized = JSON.stringify(enriched);
    redisPubClient.publish(`sitescope:ws:${requestId}`, serialized).catch(() => {});
    redisPubClient.set(`sitescope:state:${requestId}`, serialized, "EX", 1800).catch(() => {});
  }
}

async function sendSignedWebhook(webhookUrl, payload) {
  if (!webhookUrl) return null;
  const rawBody = JSON.stringify(payload);
  const sig = WORKER_SECRET
    ? `sha256=${crypto.createHmac("sha256", WORKER_SECRET).update(rawBody).digest("hex")}`
    : "";
  const isFinal = payload.event === "completed_audit" || payload.event === "failed";
  const maxAttempts = isFinal ? 3 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(sig ? { "x-worker-signature": sig } : {}),
          ...(WORKER_SECRET ? { "x-worker-secret": WORKER_SECRET } : {}),
        },
        body: rawBody,
        signal: AbortSignal.timeout(isFinal ? 45000 : 8000),
      });
      if (res.ok) {
        return await res.json().catch(() => ({ ok: true }));
      }
      if (attempt < maxAttempts && res.status >= 500) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      return null;
    } catch {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }
  return null;
}

const ANTI_BOT_SOCIAL_HOSTS = [
  "linkedin.com",
  "licdn.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "facebook.com",
  "fb.com",
  "threads.net",
  "tiktok.com",
  "medium.com",
  "substack.com",
  "dribbble.com",
  "behance.net",
  "glassdoor.com",
  "reddit.com",
  "upwork.com",
  "fiverr.com",
  "figma.com",
  "canva.com",
  "openai.com",
];

function buildButtonSuggestedFix(params) {
  const { label, selector = "button", outcome, hitboxPx, hoverFeedback, focusVisible, missingA11yLabel } = params;
  const snippets = [];
  if (outcome === "no_op") snippets.push(`/* Wire click handler or real route on "${label}" */\n${selector} { cursor: pointer; }`);
  if (hitboxPx && (hitboxPx.width < 44 || hitboxPx.height < 44)) {
    snippets.push(`/* Expand touch hitbox from ${hitboxPx.width}x${hitboxPx.height}px to >= 44x44px */\n${selector} { min-width: 44px; min-height: 44px; }`);
  }
  if (hoverFeedback === false) snippets.push(`/* Add hover feedback */\n${selector}:hover { transform: translateY(-1px); opacity: 0.92; transition: all 150ms ease; }`);
  if (focusVisible === false) snippets.push(`/* Add keyboard focus ring */\n${selector}:focus-visible { outline: 2px solid #394982; outline-offset: 2px; }`);
  if (missingA11yLabel) snippets.push(`<button aria-label="${label || "Action button"}">...</button>`);
  return snippets.length > 0 ? snippets.join("\n\n") : undefined;
}

function buildAtoZCardIntelligence({
  label,
  kind,
  outcome,
  afterTitle,
  newHeading,
  textDelta,
  urlAfter,
  hitboxPx,
  hoverFeedback,
  focusVisible,
  missingA11yLabel,
  settleTimeMs,
  sawLoaderFlash,
  parentApp,
  subControlsCount,
  linksCount,
  activeSnippet,
}) {
  const issues = [];
  if (outcome === "error") issues.push("control threw an error or timed out");
  else if (outcome === "no_op") issues.push("clicking caused zero DOM, route, or dialog change");
  if (sawLoaderFlash) issues.push("showed a temporary loading curtain before content appeared");
  if (hitboxPx && (hitboxPx.width < 44 || hitboxPx.height < 44)) {
    issues.push(`small click target (${hitboxPx.width}×${hitboxPx.height}px < 44px)`);
  }
  if (hoverFeedback === false) issues.push("no visual hover feedback");
  if (focusVisible === false) issues.push("no keyboard focus ring");
  if (missingA11yLabel) issues.push("missing accessible aria-label");

  let whatChanged = "";
  const titleLabel = afterTitle || newHeading || label;
  if (outcome === "error") {
    whatChanged = `Clicking "${label}" failed to trigger a clean response or threw an error.`;
  } else if (outcome === "no_op") {
    whatChanged = `Clicked "${label}" (${kind}), but visible page text, URL, and dialog state remained unchanged.`;
  } else if (outcome === "external_tab") {
    whatChanged = `Verified external destination for "${label}" → ${urlAfter || "new tab"}.`;
  } else if (urlAfter) {
    whatChanged = `Navigated to ${urlAfter}${newHeading ? ` ("${newHeading}")` : ""} and mounted interactive content${settleTimeMs ? ` in ${settleTimeMs}ms` : ""}.`;
  } else if (parentApp) {
    const snippetBit = activeSnippet ? ` Preview: "${activeSnippet.slice(0, 90)}${activeSnippet.length > 90 ? "…" : ""}"` : "";
    whatChanged = `Switched/triggered "${label}" inside ${parentApp}${afterTitle && afterTitle !== parentApp ? ` → ${afterTitle}` : ""}.${snippetBit}`;
  } else if (outcome === "opened_view") {
    const parts = [`Opened "${titleLabel}" view`];
    if (subControlsCount > 0) parts.push(`exposing ${subControlsCount} interactive control(s)`);
    if (linksCount > 0) parts.push(`${linksCount} link(s)`);
    if (textDelta > 20) parts.push(`+${textDelta} chars`);
    whatChanged = `${parts.join(", ")}${settleTimeMs ? ` (settled in ${settleTimeMs}ms)` : ""}.`;
  } else {
    const parts = [`Updated "${titleLabel}" state`];
    if (textDelta > 20) parts.push(`revealed +${textDelta} chars`);
    if (subControlsCount > 0) parts.push(`${subControlsCount} active controls`);
    whatChanged = `${parts.join(" · ")}.`;
  }

  let uxVerdict = "great";
  if (outcome === "error" || outcome === "no_op") {
    uxVerdict = "broken";
  } else if (issues.length > 0) {
    uxVerdict = "needs_polish";
  }

  let aiInsight = "";
  if (outcome === "error") {
    aiInsight = `Needs immediate fix: "${label}" did not open cleanly. Check z-index overlays, disabled states, or JS exceptions on click.`;
  } else if (outcome === "no_op") {
    aiInsight = `Dead control: Visitors expect "${label}" to navigate, filter, or open a modal — wire an interactive handler or remove it.`;
  } else if (sawLoaderFlash) {
    aiInsight = `Lazy-load pause (${settleTimeMs}ms): Rendered a loading state before content mounted. Show an instant skeleton or preload data so it feels instantaneous.${issues.length > 1 ? ` Also: ${issues.slice(1).join("; ")}.` : ""}`;
  } else if (issues.length > 0) {
    aiInsight = `Works functionally, but polish needed: ${issues.join("; ")}.`;
  } else {
    aiInsight = `Smooth & responsive: Worked cleanly${settleTimeMs ? ` (${settleTimeMs}ms settle)` : ""} with proper feedback and readable structure.`;
  }

  return { whatChanged, aiInsight, uxVerdict };
}

function isBrokenExternalResponse(linkUrl, status, cfMitigated) {
  if (status < 400) return false;
  if (status === 999 || status === 429) return false;
  if (cfMitigated && cfMitigated.toLowerCase().includes("challenge")) return false;
  if (status === 401 || status === 403 || status === 405 || status === 406) {
    try {
      const host = new URL(linkUrl).hostname.toLowerCase();
      if (ANTI_BOT_SOCIAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) {
        return false;
      }
    } catch {}
  }
  return true;
}

function isIgnorableFailedResponse(reqUrl, status, resourceType, hasAuthSession = false) {
  if (status < 400) return true;
  if (status === 999) return true;
  if (String(reqUrl || "").toLowerCase().includes("favicon")) return true;
  if (
    status === 401 &&
    !hasAuthSession &&
    (resourceType === "fetch" ||
      resourceType === "xhr" ||
      /\/(?:api\/)?(?:auth|session|me|user|profile|account|whoami|token|verify|login)/i.test(reqUrl))
  ) {
    return true;
  }
  return false;
}

function isIgnorableConsoleError(message, hasAuthSession = false) {
  const lower = String(message || "").toLowerCase();
  if (!hasAuthSession && lower.includes("responded with a status of 401")) return true;
  if (lower.includes("responded with a status of 999")) return true;
  return false;
}

const COOKIE_ATTRIBUTE_NAMES = new Set([
  "path",
  "domain",
  "expires",
  "max-age",
  "samesite",
  "secure",
  "httponly",
  "partitioned",
  "priority",
]);

function parseCookieHeader(rawCookie, targetUrl) {
  const trimmed = String(rawCookie || "").replace(/^cookie:\s*/i, "").trim();
  if (!trimmed) return [];
  const results = [];
  for (const pair of trimmed.split(/[\r\n;]+/)) {
    const cleanPair = pair.trim();
    if (!cleanPair) continue;
    const eq = cleanPair.indexOf("=");
    if (eq <= 0) continue;
    const name = cleanPair.slice(0, eq).trim();
    const value = cleanPair.slice(eq + 1).trim();
    if (name && value && !COOKIE_ATTRIBUTE_NAMES.has(name.toLowerCase())) {
      results.push({ name, value, url: targetUrl });
    }
  }
  return results.slice(0, 30);
}

function prepareContextCookies(cookies) {
  return cookies.map((c) => {
    if (c.name && c.name.startsWith("__Host-") && c.url) {
      try {
        return { ...c, url: `${new URL(c.url).origin}/` };
      } catch {
        return c;
      }
    }
    return c;
  });
}

async function performFormLogin(loginPage, loginTarget, loginEmail, loginPassword, allowModalFallback) {
  await loginPage.goto(loginTarget, { waitUntil: "domcontentloaded", timeout: 20000 });
  await loginPage.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});

  const pickEmailField = async () => {
    const passwordScope = loginPage.locator("form:has(input[type='password'])").first();
    const root = (await passwordScope.count().catch(() => 0)) > 0 ? passwordScope : loginPage;
    const selectors = [
      'input[type="email"]',
      'input[autocomplete="username"]',
      'input[autocomplete="email"]',
      'input[name*="email" i]',
      'input[id*="email" i]',
      'input[name*="user" i]',
      'input[id*="user" i]',
      'input[name="login" i]',
      'input[name="identifier" i]',
      'input[placeholder*="email" i]',
      'input[placeholder*="username" i]',
    ];
    for (const sel of selectors) {
      const loc = root.locator(sel).first();
      if (await loc.isVisible().catch(() => false)) return loc;
    }
    if ((await passwordScope.count().catch(() => 0)) > 0) {
      const fallback = passwordScope.locator('input[type="text"], input:not([type])').first();
      if (await fallback.isVisible().catch(() => false)) return fallback;
    }
    return null;
  };

  let emailField = await pickEmailField();
  let passField = loginPage.locator('input[type="password"]').first();
  let passVisible = await passField.isVisible().catch(() => false);

  if (!emailField && !passVisible && allowModalFallback) {
    const openLoginTrigger = loginPage
      .locator("a, button")
      .filter({ hasText: /^(sign in|log in|login)$/i })
      .first();
    if (await openLoginTrigger.isVisible().catch(() => false)) {
      await openLoginTrigger.click({ timeout: 3000 }).catch(() => {});
      await loginPage.waitForTimeout(800);
      emailField = await pickEmailField();
      passField = loginPage.locator('input[type="password"]').first();
      passVisible = await passField.isVisible().catch(() => false);
    }
  }

  if (!emailField && !passVisible) {
    return {
      foundForm: false,
      submittedForm: false,
      loginErrorText: "",
      storageOrigin: new URL(loginPage.url() || loginTarget).origin,
      localStorageData: {},
      sessionStorageData: {},
    };
  }

  if (emailField) {
    await emailField.fill(loginEmail);
  }

  if (!passVisible && emailField) {
    const emailForm = emailField.locator("xpath=ancestor::form[1]");
    const hasEmailForm = (await emailForm.count().catch(() => 0)) > 0;
    const scope = hasEmailForm ? emailForm : loginPage;
    let nextBtn = scope
      .locator("button:visible, input[type='submit']:visible")
      .filter({ hasText: /^(continue|next|proceed|sign in|log in|login)$/i })
      .first();
    if (!(await nextBtn.isVisible().catch(() => false)) && hasEmailForm) {
      nextBtn = emailForm
        .locator('button[type="submit"]:visible, input[type="submit"]:visible')
        .first();
    }
    if (await nextBtn.isVisible().catch(() => false)) {
      await nextBtn.click({ timeout: 4000 }).catch(() => {});
    } else {
      await emailField.press("Enter").catch(() => {});
    }
    passField = loginPage.locator('input[type="password"]:visible').first();
    await passField.waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
    passVisible = await passField.isVisible().catch(() => false);
  }

  if (!passVisible) {
    return {
      foundForm: true,
      submittedForm: false,
      loginErrorText: "",
      storageOrigin: new URL(loginPage.url() || loginTarget).origin,
      localStorageData: {},
      sessionStorageData: {},
    };
  }

  await passField.fill(loginPassword);

  const passForm = passField.locator("xpath=ancestor::form[1]");
  let submitBtn =
    (await passForm.count().catch(() => 0)) > 0
      ? passForm
          .locator(
            'button[type="submit"], input[type="submit"], button:not([type="button"]):not(:has-text("Google")):not(:has-text("GitHub")):not(:has-text("Apple"))'
          )
          .first()
      : null;

  if (!submitBtn || !(await submitBtn.isVisible().catch(() => false))) {
    submitBtn = loginPage
      .locator('button[type="submit"], input[type="submit"], button')
      .filter({ hasText: /^(sign in|log in|login|submit|continue|enter)$/i })
      .first();
  }

  const beforeSubmitUrl = loginPage.url();
  if (await submitBtn.isVisible().catch(() => false)) {
    await submitBtn.click({ timeout: 4000 }).catch(() => {});
  } else {
    await passField.press("Enter").catch(() => {});
  }

  await Promise.race([
    loginPage.waitForURL((u) => u.toString() !== beforeSubmitUrl, { timeout: 5500 }).catch(() => {}),
    loginPage.waitForLoadState("networkidle", { timeout: 5500 }).catch(() => {}),
  ]);
  await loginPage.waitForTimeout(1200);

  const loginState = await loginPage
    .evaluate(() => {
      const localData = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) localData[k] = localStorage.getItem(k) || "";
      }
      const sessionData = {};
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k) sessionData[k] = sessionStorage.getItem(k) || "";
      }
      const alertNode = document.querySelector('[role="alert"], [aria-live="assertive"], .error, .auth-error');
      const alertText = (alertNode?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 140);
      const bodySample = (document.body?.innerText || "").slice(0, 1500);
      const errMatch = bodySample.match(
        /(invalid credentials|invalid email|incorrect password|wrong password|authentication failed|login failed|invalid username)/i
      );
      return {
        origin: window.location.origin,
        localData,
        sessionData,
        loginErrorText: alertText || (errMatch ? errMatch[0] : ""),
      };
    })
    .catch(() => ({
      origin: new URL(loginPage.url() || loginTarget).origin,
      localData: {},
      sessionData: {},
      loginErrorText: "",
    }));

  return {
    foundForm: true,
    submittedForm: true,
    loginErrorText: loginState.loginErrorText,
    storageOrigin: loginState.origin,
    localStorageData: loginState.localData,
    sessionStorageData: loginState.sessionData,
  };
}

const AI_BOT_NAMES = ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot", "anthropic-ai", "OAI-SearchBot"];

function parseRobotsAiBotBlocks(robotsText) {
  if (!robotsText || !robotsText.trim()) return [];
  const blocked = new Set();
  let currentAgents = [];
  for (const rawLine of robotsText.split(/\r?\n/)) {
    const line = (rawLine.split("#")[0] || "").trim();
    if (!line) {
      currentAgents = [];
      continue;
    }
    const uaMatch = line.match(/^user-agent\s*:\s*(.+)$/i);
    if (uaMatch) {
      currentAgents.push(uaMatch[1].trim());
      continue;
    }
    const disallowMatch = line.match(/^disallow\s*:\s*(.+)$/i);
    if (disallowMatch && disallowMatch[1].trim() === "/") {
      for (const ua of currentAgents) {
        if (ua === "*") blocked.add("All bots (*)");
        else {
          const hit = AI_BOT_NAMES.find((b) => b.toLowerCase() === ua.toLowerCase());
          if (hit) blocked.add(hit);
        }
      }
    }
  }
  return Array.from(blocked);
}

function computeWebAiReadinessScore(input) {
  let pts = 0;
  pts += Math.round((Math.min(9, input.rawScore) / 9) * 28);
  pts += Math.round((Math.min(9, input.renderedScore) / 9) * 22);
  if (input.hasLlmsTxt) pts += 15;
  if (input.jsonLdCount > 0) pts += 15;
  if (input.landmarkCount >= 2) pts += 5;
  if (input.headingHierarchyValid) pts += 5;
  if (input.hasRobotsTxt && input.blockedAiBotsCount === 0) pts += 5;
  if (input.hasSitemapXml) pts += 5;
  if (input.metaRobots && /noindex/i.test(input.metaRobots)) pts -= 15;
  return Math.max(0, Math.min(100, pts));
}

function extractJsonLdTypes(html) {
  const types = new Set();
  const matches = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  );
  const collectType = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(collectType);
    const t = node["@type"];
    if (typeof t === "string" && t.trim()) types.add(t.trim());
    else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && types.add(x.trim()));
    if (Array.isArray(node["@graph"])) node["@graph"].forEach(collectType);
  };
  for (const m of matches.slice(0, 6)) {
    try {
      collectType(JSON.parse(m[1]));
    } catch {}
  }
  return Array.from(types).slice(0, 6);
}

function findSentenceMatch(text, regex) {
  const m = text.match(regex);
  if (!m || m.index === undefined) return "";
  const start = Math.max(0, m.index - 28);
  const end = Math.min(text.length, m.index + m[0].length + 48);
  return text.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 92);
}

function analyzeHtmlTextSignals(html, visibleText, title, metaDescription, headings, links) {
  const fullDisplay = `${headings.join(" . ")} . ${metaDescription} . ${visibleText}`;
  const combined = `${title} ${metaDescription} ${headings.join(" ")} ${visibleText}`.toLowerCase();
  const cleanText = visibleText.replace(/\s+/g, " ").trim();
  const jsonLdTypes = extractJsonLdTypes(html);

  const directProjectLinks = links.filter((l) => {
    const h = (l.href || "").toLowerCase();
    return h && !h.startsWith("#") && !h.startsWith("javascript:") && !h.startsWith("mailto:") && !h.startsWith("tel:");
  }).length;

  const contactLink = links.find((l) =>
    /mailto:|contact|get in touch|email|linkedin|github|twitter|x\.com|book a demo|talk to us/i.test(`${l.href} ${l.text}`)
  );
  const hasContact =
    Boolean(contactLink) ||
    /mailto:|contact|get in touch|email|linkedin|github|twitter|x\.com|book a demo|talk to us/i.test(html + " " + combined);

  const docsLink = links.find((l) =>
    /résumé|resume|cv\.pdf|curriculum|docs|documentation|about|changelog|guide/i.test(`${l.href} ${l.text}`)
  );
  const hasResumeOrDocs =
    Boolean(docsLink) || /résumé|resume|cv\.pdf|curriculum|docs|documentation|about|changelog/i.test(combined);

  const metricSnippet =
    findSentenceMatch(fullDisplay, /\b\d+(?:\.\d+)?%|\b\d+x\b|\$\d[\d,.]*/i) ||
    findSentenceMatch(
      fullDisplay,
      /\b(?:increased|reduced|improved|grew|saved|cut)\s+[^.]{0,36}|\b\d+\+?\s+(?:users|customers|projects|teams)/i
    );
  const hasMetricsOrNumbers = Boolean(metricSnippet);

  const actionLink = links.find((l) =>
    /pricing|free|start|try|sign up|get started|request|download|demo|case study|project|view work/i.test(l.text || "")
  );
  const hasPricingOrAction =
    Boolean(actionLink) ||
    /pricing|free|start|try|sign up|get started|request|download|demo|case study|project|view work/i.test(combined);

  const roleSnippet = findSentenceMatch(
    `${headings[0] ?? ""} ${metaDescription} ${cleanText}`,
    /\b(designer|engineer|developer|product|founder|studio|platform|teams|builders|saas|portfolio|workflow|developers|researchers|agencies)\b/i
  );
  const hasRoleOrAudience = Boolean(roleSnippet) || jsonLdTypes.length > 0;

  const problemSnippet =
    findSentenceMatch(
      fullDisplay,
      /\b(problem|challenge|why|helps|automate|simplify|built for|without|instead of|bottleneck|friction|so you can|eliminates|replaces)\b/i
    ) || (metaDescription.trim().length > 36 ? metaDescription.trim().slice(0, 92) : "");
  const hasProblemLanguage = Boolean(problemSnippet);

  const hasToolsOrStack =
    /\b(figma|react|next\.js|typescript|python|tailwind|ai|api|sdk|chrome|design system|analytics|postgres|vercel|graphql)\b/i.test(
      combined
    );

  return {
    title: title.trim(),
    metaDescription: metaDescription.trim(),
    h1: headings[0] ?? "",
    headings: headings.slice(0, 12),
    textSample: cleanText.slice(0, 1800),
    textLength: cleanText.length,
    linkCount: links.length,
    directProjectLinks,
    hasContact,
    hasResumeOrDocs,
    hasMetricsOrNumbers,
    hasPricingOrAction,
    hasRoleOrAudience,
    hasProblemLanguage,
    hasToolsOrStack,
    jsonLdTypes,
    metricSnippet,
    problemSnippet,
    roleSnippet,
    contactHref: contactLink ? `${contactLink.text || contactLink.href}`.slice(0, 52) : "",
    docsHref: docsLink ? `${docsLink.text || docsLink.href}`.slice(0, 52) : "",
    actionLabel: actionLink ? String(actionLink.text).slice(0, 40) : "",
  };
}

function buildFactsForCategory(category, signals, aiDiscovery) {
  const hasText = signals.textLength > 80;
  const hasTitle = signals.title.length > 2 || signals.h1.length > 2;
  const nameEvidence = (signals.h1 || signals.title).slice(0, 64) || undefined;

  if (category === "portfolio") {
    return [
      { label: "Name", found: hasTitle, evidence: hasTitle ? nameEvidence : undefined },
      {
        label: "Role",
        found: hasText && signals.hasRoleOrAudience,
        evidence: hasText && signals.hasRoleOrAudience ? signals.roleSnippet || signals.jsonLdTypes.join(", ") : undefined,
      },
      {
        label: "Experience",
        found: hasText && (signals.hasRoleOrAudience || signals.textLength > 400),
        evidence: hasText ? `${signals.textLength} rendered chars · ${signals.headings.length} headings` : undefined,
      },
      {
        label: "Project",
        found: hasText && (signals.directProjectLinks >= 2 || signals.hasPricingOrAction),
        evidence: hasText ? `${signals.directProjectLinks} direct links discovered` : undefined,
      },
      {
        label: "Problem",
        found: hasText && signals.hasProblemLanguage,
        evidence: hasText && signals.hasProblemLanguage ? signals.problemSnippet : undefined,
      },
      {
        label: "Result",
        found: hasText && signals.hasMetricsOrNumbers,
        evidence: hasText && signals.hasMetricsOrNumbers ? signals.metricSnippet : undefined,
      },
      { label: "Applied tools", found: hasText && signals.hasToolsOrStack },
      {
        label: "Contact",
        found: signals.hasContact,
        evidence: signals.hasContact ? signals.contactHref || "Contact or social link matched" : undefined,
      },
      {
        label: "Résumé",
        found: signals.hasResumeOrDocs,
        evidence: signals.hasResumeOrDocs ? signals.docsHref || "Résumé/about link matched" : undefined,
      },
    ];
  }

  if (category === "saas" || category === "webapp") {
    return [
      { label: "Product name", found: hasTitle, evidence: hasTitle ? nameEvidence : undefined },
      {
        label: "Value proposition",
        found: hasText && (signals.h1.length > 4 || signals.metaDescription.length > 20),
        evidence: (signals.metaDescription || signals.h1).slice(0, 80) || undefined,
      },
      {
        label: "Target users",
        found: hasText && signals.hasRoleOrAudience,
        evidence: hasText && signals.hasRoleOrAudience ? signals.roleSnippet : undefined,
      },
      {
        label: category === "webapp" ? "Core workflow" : "Core capabilities",
        found: hasText && signals.headings.length >= 2,
        evidence: signals.headings.slice(0, 3).join(" · ").slice(0, 80) || undefined,
      },
      {
        label: "Problem solved",
        found: hasText && signals.hasProblemLanguage,
        evidence: hasText && signals.hasProblemLanguage ? signals.problemSnippet : undefined,
      },
      {
        label: "Proof / Metrics",
        found: hasText && signals.hasMetricsOrNumbers,
        evidence: hasText && signals.hasMetricsOrNumbers ? signals.metricSnippet : undefined,
      },
      {
        label: category === "webapp" ? "Entry / Launch CTA" : "Pricing / CTA",
        found: hasText && signals.hasPricingOrAction,
        evidence: hasText && signals.hasPricingOrAction ? signals.actionLabel || "Action path found" : undefined,
      },
      {
        label: "Docs / Support",
        found: signals.hasResumeOrDocs || signals.hasContact,
        evidence: signals.docsHref || signals.contactHref || undefined,
      },
      {
        label: "Structured / Agent files",
        found:
          signals.jsonLdTypes.length > 0 ||
          Boolean(aiDiscovery?.hasLlmsTxt) ||
          signals.directProjectLinks >= 4,
        evidence: aiDiscovery?.hasLlmsTxt
          ? "/llms.txt available"
          : signals.jsonLdTypes.length > 0
            ? `JSON-LD: ${signals.jsonLdTypes.join(", ")}`
            : `${signals.directProjectLinks} direct links`,
      },
    ];
  }

  return [
    { label: "Brand / Name", found: hasTitle, evidence: hasTitle ? nameEvidence : undefined },
    {
      label: "Value proposition",
      found: hasText && (signals.h1.length > 4 || signals.metaDescription.length > 20),
      evidence: (signals.metaDescription || signals.h1).slice(0, 80) || undefined,
    },
    {
      label: "Target audience",
      found: hasText && signals.hasRoleOrAudience,
      evidence: hasText && signals.hasRoleOrAudience ? signals.roleSnippet : undefined,
    },
    {
      label: "Core feature",
      found: hasText && signals.headings.length >= 2,
      evidence: signals.headings.slice(0, 3).join(" · ").slice(0, 80) || undefined,
    },
    {
      label: "Problem solved",
      found: hasText && signals.hasProblemLanguage,
      evidence: hasText && signals.hasProblemLanguage ? signals.problemSnippet : undefined,
    },
    {
      label: "Proof / Metrics",
      found: hasText && signals.hasMetricsOrNumbers,
      evidence: hasText && signals.hasMetricsOrNumbers ? signals.metricSnippet : undefined,
    },
    {
      label: "Pricing / CTA",
      found: hasText && signals.hasPricingOrAction,
      evidence: hasText && signals.hasPricingOrAction ? signals.actionLabel || "Primary action matched" : undefined,
    },
    { label: "Contact / Support", found: signals.hasContact, evidence: signals.contactHref || undefined },
    { label: "Direct links", found: signals.directProjectLinks >= 3, evidence: `${signals.directProjectLinks} direct routes` },
  ];
}

function buildModeData(key, name, category, signals, reasonTitle, reasonBody, aiDiscovery) {
  const facts = buildFactsForCategory(category, signals, aiDiscovery);
  return {
    key,
    name,
    score: facts.filter((f) => f.found).length,
    total: facts.length,
    reasonTitle,
    reasonBody,
    facts,
  };
}

async function extractFromPage(page) {
  const payload = await page.evaluate(() => {
    const readClean = (el) => (el ? (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim() : "");
    const html = document.documentElement.outerHTML || "";
    const title = document.title || "";
    const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
    const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
      .map((el) => readClean(el))
      .filter(Boolean);
    const links = Array.from(document.querySelectorAll("a[href]")).map((a) => ({
      href: a.getAttribute("href") || "",
      text: readClean(a),
    }));
    const visibleText = document.body?.innerText || "";
    return { html, title, metaDesc, headings, links, visibleText };
  });

  return analyzeHtmlTextSignals(
    payload.html,
    payload.visibleText,
    payload.title,
    payload.metaDesc,
    payload.headings,
    payload.links
  );
}

function normalizeResumeUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  const driveMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (driveMatch) return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  const ghMatch = trimmed.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
  if (ghMatch) return `https://raw.githubusercontent.com/${ghMatch[1]}/${ghMatch[2]}/${ghMatch[3]}`;
  return trimmed;
}

async function fetchResumeTextFromUrl(rawUrl) {
  try {
    const fetchUrl = normalizeResumeUrl(rawUrl);
    const res = await safeWorkerFetch(fetchUrl, {
      signal: AbortSignal.timeout(9000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SiteScopeResumeReader/1.0)",
        Accept: "application/pdf, text/html, text/plain, */*",
      },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const len = Number(res.headers.get("content-length") || "0");
    if (len > 5 * 1024 * 1024) return null;

    if (!ct.includes("text/html") && (ct.includes("application/pdf") || /\.pdf(?:$|[?#])/i.test(res.url || fetchUrl))) {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > 5 * 1024 * 1024 || ab.byteLength < 64) return null;
      const bytes = new Uint8Array(ab);
      if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) return null;
      const extracted = await extractPdfTextSafe(bytes);
      const text = String(extracted.text || "").replace(/\s+/g, " ").trim().slice(0, 12000);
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

const WORKER_CONCURRENCY = Math.max(
  1,
  Math.min(4, Number(process.env.WORKER_CONCURRENCY || (process.env.RENDER ? 1 : 2)))
);
const MAX_LOCAL_QUEUE = Math.max(5, Number(process.env.WORKER_MAX_QUEUE || 25));
const WORKER_RSS_LIMIT_MB = Number(process.env.WORKER_RSS_LIMIT_MB || 445);
const workerStartTime = Date.now();

const quickJobQueue = [];
const fullJobQueue = [];
let activeJobsCount = 0;
let quickStreakCount = 0;
let bullmqActiveFlag = false;

const workerMetrics = {
  totalCompleted: 0,
  totalFailed: 0,
  wsDisconnects: 0,
  recentDurationsMs: [],
};

function recordWorkerDuration(ms, ok) {
  if (ok) workerMetrics.totalCompleted += 1;
  else workerMetrics.totalFailed += 1;
  if (Number.isFinite(ms) && ms > 0) {
    workerMetrics.recentDurationsMs.push(Math.round(ms));
    if (workerMetrics.recentDurationsMs.length > 50) {
      workerMetrics.recentDurationsMs.shift();
    }
  }
}

function getWorkerMetricsPayload() {
  const mem = process.memoryUsage();
  const sorted = [...workerMetrics.recentDurationsMs].sort((a, b) => a - b);
  const avgDurationSec =
    sorted.length > 0
      ? Math.round(sorted.reduce((s, v) => s + v, 0) / sorted.length / 1000)
      : null;
  const p95DurationSec =
    sorted.length > 0
      ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] / 1000)
      : null;
  return {
    ok: true,
    service: "sitescope-render-worker",
    wsEnabled: true,
    bullmqEnabled: bullmqActiveFlag,
    concurrency: WORKER_CONCURRENCY,
    activeJobs: activeJobsCount,
    queuedQuick: quickJobQueue.length,
    queuedFull: fullJobQueue.length,
    maxQueueDepth: MAX_LOCAL_QUEUE,
    rssMb: Math.round(mem.rss / 1024 / 1024),
    heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
    totalCompleted: workerMetrics.totalCompleted,
    totalFailed: workerMetrics.totalFailed,
    avgDurationSec,
    p95DurationSec,
    wsConnections: wss?.clients?.size ?? 0,
    wsDisconnects: workerMetrics.wsDisconnects,
    uptimeSec: Math.round((Date.now() - workerStartTime) / 1000),
    timestamp: new Date().toISOString(),
  };
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "sitescope-render-worker",
    wsEnabled: true,
    bullmqEnabled: bullmqActiveFlag,
    activeJobs: activeJobsCount,
    queuedJobs: quickJobQueue.length + fullJobQueue.length,
    timestamp: new Date().toISOString(),
  });
});

app.get("/metrics", (req, res) => {
  if (WORKER_SECRET) {
    const incoming = req.headers["x-worker-secret"];
    if (incoming !== WORKER_SECRET) {
      return res.status(401).json({ error: "Unauthorized worker metrics call." });
    }
  }
  res.json(getWorkerMetricsPayload());
});

function pickNextScheduledJob() {
  if (quickJobQueue.length > 0 && (fullJobQueue.length === 0 || quickStreakCount < 2)) {
    quickStreakCount += 1;
    return quickJobQueue.shift();
  }
  if (fullJobQueue.length > 0) {
    quickStreakCount = 0;
    return fullJobQueue.shift();
  }
  if (quickJobQueue.length > 0) {
    quickStreakCount += 1;
    return quickJobQueue.shift();
  }
  return null;
}

function drainScheduledQueue() {
  while (activeJobsCount < WORKER_CONCURRENCY) {
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    if (process.env.RENDER && activeJobsCount > 0 && rssMb >= WORKER_RSS_LIMIT_MB) {
      break;
    }
    const next = pickNextScheduledJob();
    if (!next) break;
    activeJobsCount += 1;
    const t0 = Date.now();
    Promise.resolve()
      .then(() => next.taskFn())
      .then((res) => {
        recordWorkerDuration(Date.now() - t0, true);
        next.resolve(res);
      })
      .catch((err) => {
        recordWorkerDuration(Date.now() - t0, false);
        next.reject(err);
      })
      .finally(() => {
        activeJobsCount = Math.max(0, activeJobsCount - 1);
        setImmediate(drainScheduledQueue);
      });
  }
}

function enqueueWorkerJob(taskFn, priorityLane = "full") {
  const totalQueued = quickJobQueue.length + fullJobQueue.length;
  if (totalQueued >= MAX_LOCAL_QUEUE) {
    const err = new Error("Worker queue at capacity.");
    err.statusCode = 503;
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const item = { taskFn, resolve, reject };
    if (priorityLane === "quick") quickJobQueue.push(item);
    else fullJobQueue.push(item);
    drainScheduledQueue();
  });
}

async function runHeadlessAudit({
  url,
  category = "other",
  focusQuestion = "",
  auditDepth = "full",
  auditMode = "interactive",
  simulationOptions,
  authConfig,
  resumeInput,
  customScenarios,
  onStage,
}) {
  const { normalizedUrl } = await assertPublicResolvedHost(url);
  const simulatedConditions = [];
  if (simulationOptions?.slow4g) simulatedConditions.push("Slow 4G");
  if (simulationOptions?.zoom200) simulatedConditions.push("200% Zoom");
  if (simulationOptions?.darkMode) simulatedConditions.push("Dark Mode");
  if (simulationOptions?.reducedMotion) simulatedConditions.push("Reduced Motion");
  if (simulationOptions?.tabletViewport) simulatedConditions.push("Tablet 768×1024");
  if (simulationOptions?.locale) simulatedConditions.push(`Locale ${simulationOptions.locale}`);

  const hasAuthSession = Boolean(
    authConfig &&
      ((authConfig.mode === "cookie" && String(authConfig.cookieHeader || "").trim()) ||
        (authConfig.mode === "bearer" && String(authConfig.bearerToken || "").trim()) ||
        (authConfig.mode === "form" && String(authConfig.loginEmail || "").trim() && authConfig.loginPassword))
  );

  const parsed = new URL(normalizedUrl);
  const host = parsed.hostname.replace(/^www\./, "");
  const images = {};

  let rawSignals = analyzeHtmlTextSignals("", "", "", "", [], []);
  let browser;
  const isRenderEnv = Boolean(process.env.RENDER);
  const launchArgs = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--no-zygote",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    ...(isRenderEnv ? ["--enable-low-end-device-mode"] : []),
    "--disable-features=IsolateOrigins,site-per-process,Translate,BackForwardCache,PaintHolding,MediaRouter,OptimizationHints,CanvasOopRasterization",
    "--renderer-process-limit=1",
    "--disable-extensions",
    "--disable-component-extensions-with-background-pages",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-ipc-flooding-protection",
    "--mute-audio",
    "--no-first-run",
    "--disable-background-networking",
    "--disable-sync",
    `--disk-cache-size=${isRenderEnv ? 1 : 2097152}`,
    `--media-cache-size=${isRenderEnv ? 1 : 1048576}`,
    "--disable-webgl",
    "--disable-webgl2",
    "--disable-3d-apis",
    "--disable-accelerated-2d-canvas",
    "--disable-canvas-aa",
    "--disable-2d-canvas-clip-aa",
    "--disable-software-rasterizer",
    "--aggressive-cache-discard",
    `--js-flags=--max-old-space-size=${isRenderEnv ? 72 : 256}`,
  ];
  const probeTextFile = async (filePath) => {
    try {
      const r = await safeWorkerFetch(`${parsed.origin}${filePath}`, { signal: AbortSignal.timeout(2400) });
      if (!r.ok) return { ok: false, text: "" };
      const text = await r.text().catch(() => "");
      return { ok: true, text: text.slice(0, 2000) };
    } catch {
      return { ok: false, text: "" };
    }
  };
  const llmsTxtPromise = probeTextFile("/llms.txt");
  const robotsTxtPromise = probeTextFile("/robots.txt");
  const sitemapXmlPromise = probeTextFile("/sitemap.xml");

  try {
    await onStage?.("Launching headless browser & connecting");
    const [fetchedRawSignals, launchedBrowser] = await Promise.all([
      (async () => {
        try {
          const rawRes = await safeWorkerFetch(normalizedUrl, {
            signal: AbortSignal.timeout(7000),
            headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeWorker/1.0)" },
          });
          const html = (await rawRes.text()).slice(0, 350000);
          const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
          const metaMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
          const headingMatches = Array.from(html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)).map((m) =>
            m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
          );
          const linkMatches = Array.from(html.matchAll(/<a[^>]+href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)).map((m) => ({
            href: m[1],
            text: m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
          }));
          const strippedBody = html
            .replace(/<script[\s\S]*?<\/script>/gi, " ")
            .replace(/<style[\s\S]*?<\/style>/gi, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          return analyzeHtmlTextSignals(
            html,
            strippedBody,
            titleMatch?.[1] ?? "",
            metaMatch?.[1] ?? "",
            headingMatches.filter(Boolean),
            linkMatches
          );
        } catch {
          return rawSignals;
        }
      })(),
      chromium.launch({ headless: true, args: launchArgs }),
    ]);
    rawSignals = fetchedRawSignals;
    browser = launchedBrowser;
    let noJsSignals = rawSignals;
    if (!isRenderEnv && rawSignals.textLength < 120) {
      const noJsContext = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        javaScriptEnabled: false,
      });
      await attachSsrfRouteGuard(noJsContext);
      const noJsPage = await noJsContext.newPage();
      try {
        await noJsPage.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 10000 });
        noJsSignals = await extractFromPage(noJsPage);
      } catch {} finally {
        await noJsContext.close().catch(() => {});
      }
    }

    const desktopContext = await browser.newContext({
      viewport: simulationOptions?.tabletViewport
        ? { width: 768, height: 1024 }
        : { width: 1440, height: 900 },
      reducedMotion: simulationOptions?.reducedMotion ? "reduce" : "no-preference",
      colorScheme: simulationOptions?.darkMode ? "dark" : "light",
      ...(simulationOptions?.locale ? { locale: simulationOptions.locale } : {}),
      acceptDownloads: true,
    });
    const browserVersionStr = browser?.version?.() || "Chromium";
    const shouldBlockHeavyAsset = (reqUrl, rType) => {
      if (rType === "media" || rType === "eventsource" || rType === "websocket") return true;
      if (
        isRenderEnv &&
        rType === "sub_frame" &&
        /^https?:/i.test(reqUrl) &&
        !reqUrl.startsWith(parsed.origin)
      ) {
        return true;
      }
      if (
        (rType === "script" || rType === "sub_frame" || rType === "xhr" || rType === "fetch") &&
        /(googletagmanager|google-analytics|hotjar|clarity\.ms|intercom|segment\.io|segment\.com|fullstory|mixpanel|doubleclick\.net|connect\.facebook\.net|sentry\.io|sentry-cdn|posthog\.com|hubspot\.com|crisp\.chat|drift\.com|datadoghq|bugsnag|rollbar|amplitude\.com|heapanalytics|newrelic|vimeo\.com|youtube\.com|player\.)/i.test(
          reqUrl
        )
      ) {
        return true;
      }
      return false;
    };
    let activeMainPage = null;
    let blockExternalPopupsInRender = false;
    const bearerTokenVal =
      authConfig?.mode === "bearer" && String(authConfig.bearerToken || "").trim()
        ? String(authConfig.bearerToken).trim().replace(/^Bearer\s+/i, "")
        : null;

    await attachSsrfRouteGuard(desktopContext, {
      isBlockedRequest: (route, req) => {
        const rUrl = req.url();
        if (isRenderEnv) {
          let reqPage = null;
          try {
            reqPage = req.frame()?.page() ?? null;
          } catch {
            reqPage = null;
          }
          const isOtherOrNewTabNav =
            blockExternalPopupsInRender &&
            activeMainPage &&
            (!reqPage || reqPage !== activeMainPage) &&
            /^https?:/i.test(rUrl) &&
            !rUrl.startsWith(parsed.origin);
          if (isOtherOrNewTabNav) return true;
        }
        return shouldBlockHeavyAsset(rUrl, req.resourceType());
      },
      getExtraHeaders: (req) => {
        if (!bearerTokenVal) return null;
        try {
          if (new URL(req.url()).origin === parsed.origin) {
            return { authorization: `Bearer ${bearerTokenVal}` };
          }
        } catch {}
        return null;
      },
    });

    let appliedCookieCount = 0;
    if (authConfig?.mode === "cookie" && String(authConfig.cookieHeader || "").trim()) {
      const cookies = prepareContextCookies(parseCookieHeader(authConfig.cookieHeader, normalizedUrl));
      appliedCookieCount = cookies.length;
      if (cookies.length > 0) await desktopContext.addCookies(cookies).catch(() => {});
    }

    let transferredLocalStorage = {};
    let transferredSessionStorage = {};
    let transferredStorageOrigin = parsed.origin;
    let formLoginOutcome = null;
    if (authConfig?.mode === "form" && String(authConfig.loginEmail || "").trim() && authConfig.loginPassword) {
      const { normalizedUrl: loginTarget } = await assertPublicResolvedHost(authConfig.loginUrl || normalizedUrl);
      const loginPage = await desktopContext.newPage();
      try {
        formLoginOutcome = await performFormLogin(
          loginPage,
          loginTarget,
          String(authConfig.loginEmail).trim(),
          String(authConfig.loginPassword),
          !authConfig.loginUrl
        );
        transferredStorageOrigin = formLoginOutcome.storageOrigin;
        transferredLocalStorage = formLoginOutcome.localStorageData;
        transferredSessionStorage = formLoginOutcome.sessionStorageData;
      } catch {} finally {
        await loginPage.close().catch(() => {});
      }
    }

    const desktopCookiesAfterLogin = hasAuthSession
      ? prepareContextCookies(await desktopContext.cookies().catch(() => []))
      : [];

    const page = await desktopContext.newPage();
    activeMainPage = page;
    const desktopCdp = await desktopContext.newCDPSession(page).catch(() => null);
    if (desktopCdp && simulationOptions?.slow4g) {
      await desktopCdp
        .send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 160,
          downloadThroughput: (1.6 * 1024 * 1024) / 8,
          uploadThroughput: (750 * 1024) / 8,
        })
        .catch(() => {});
    }
    let lastGoodDesktopShot = null;
    const captureViewportJpeg = async (quality = 55, scale = 1) => {
      if (desktopCdp) {
        try {
          const cdpOpts = { format: "jpeg", quality, optimizeForSpeed: true, fromSurface: true };
          if (scale > 0 && scale < 1) {
            cdpOpts.clip = { x: 0, y: 0, width: 1440, height: 900, scale };
          }
          const { data } = await Promise.race([
            desktopCdp.send("Page.captureScreenshot", cdpOpts),
            new Promise((_, rej) => setTimeout(() => rej(new Error("cdp_timeout")), 7500)),
          ]);
          if (data) {
            const buf = Buffer.from(data, "base64");
            if (buf.length > 256) lastGoodDesktopShot = buf;
            return buf;
          }
        } catch {}
      }
      try {
        const buf = await page.screenshot({ type: "jpeg", quality, animations: "disabled", timeout: 7500 });
        if (buf.length > 256) lastGoodDesktopShot = buf;
        return buf;
      } catch {}
      try {
        const buf = await page.screenshot({ type: "jpeg", quality, animations: "allow", timeout: 6000 });
        if (buf.length > 256) lastGoodDesktopShot = buf;
        return buf;
      } catch (err) {
        if (lastGoodDesktopShot) return lastGoodDesktopShot;
        throw err;
      }
    };
    if (
      Object.keys(transferredLocalStorage).length > 0 ||
      Object.keys(transferredSessionStorage).length > 0
    ) {
      await page.addInitScript(
        ({ origin, localEntries, sessionEntries }) => {
          try {
            if (window.location.origin !== origin) return;
            for (const [k, v] of Object.entries(localEntries)) localStorage.setItem(k, v);
            for (const [k, v] of Object.entries(sessionEntries)) sessionStorage.setItem(k, v);
          } catch {}
        },
        {
          origin: transferredStorageOrigin,
          localEntries: transferredLocalStorage,
          sessionEntries: transferredSessionStorage,
        }
      );
    }

    const consoleErrors = [];
    const pageErrors = [];
    const failedRequests = [];
    const oversizedImages = [];
    let totalTransferBytes = 0;
    let requestCount = 0;

    page.on("console", (msg) => {
      if (msg.type() === "error" && consoleErrors.length < 8) {
        const txt = msg.text().replace(/\s+/g, " ").trim().slice(0, 160);
        if (txt && !isIgnorableConsoleError(txt, hasAuthSession) && !consoleErrors.includes(txt)) {
          consoleErrors.push(txt);
        }
      }
    });
    page.on("pageerror", (err) => {
      if (pageErrors.length < 6) pageErrors.push(err.message.replace(/\s+/g, " ").trim().slice(0, 160));
    });
    page.on("response", (response) => {
      requestCount++;
      const status = response.status();
      const reqUrl = response.url();
      const resourceType = response.request().resourceType();
      const len = Number(response.headers()["content-length"] || "0");
      if (Number.isFinite(len) && len > 0) {
        totalTransferBytes += len;
        if (resourceType === "image" && len > 450 * 1024 && oversizedImages.length < 6) {
          oversizedImages.push({ url: reqUrl.slice(0, 120), kb: Math.round(len / 1024) });
        }
      }
      if (!isIgnorableFailedResponse(reqUrl, status, resourceType, hasAuthSession) && failedRequests.length < 8) {
        failedRequests.push({ url: reqUrl.slice(0, 120), status, resourceType });
      }
    });

    await page.addInitScript(() => {
      window.__ssLcp = 0;
      window.__ssCls = 0;
      window.__ssLcpDetail = null;
      try {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) {
            window.__ssLcp = Math.round(last.startTime);
            const el = last.element;
            const rect = el && typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
            window.__ssLcpDetail = {
              time: Math.round(last.startTime),
              tagName: el?.tagName || null,
              src: el?.currentSrc || el?.getAttribute?.("src") || null,
              loading: el?.getAttribute?.("loading") || null,
              fetchPriority: el?.getAttribute?.("fetchpriority") || null,
              width: rect ? Math.round(rect.width) : null,
              height: rect ? Math.round(rect.height) : null,
              naturalWidth: typeof el?.naturalWidth === "number" ? el.naturalWidth : null,
              naturalHeight: typeof el?.naturalHeight === "number" ? el.naturalHeight : null,
            };
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch {}
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput && typeof entry.value === "number") {
              window.__ssCls += entry.value;
            }
          }
        }).observe({ type: "layout-shift", buffered: true });
      } catch {}
    });

    const startTime = Date.now();
    let docResponse = null;
    try {
      docResponse = await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 38000 });
    } catch (gotoErr) {
      const partialLen = await page
        .evaluate(() => (document.body?.innerText || "").trim().length)
        .catch(() => 0);
      if (partialLen < 60) {
        throw gotoErr;
      }
    }
    const docHeaders = docResponse?.headers() ?? {};
    const rawHeaderPairs = (await docResponse?.headersArray?.().catch(() => [])) ?? [];
    const setCookieHeaders = rawHeaderPairs
      .filter((h) => String(h.name || "").toLowerCase() === "set-cookie")
      .map((h) => String(h.value || ""))
      .slice(0, 10);
    const securityHeadersSnapshot = {
      "strict-transport-security": String(docHeaders["strict-transport-security"] || ""),
      "content-security-policy": String(docHeaders["content-security-policy"] || ""),
      "x-content-type-options": String(docHeaders["x-content-type-options"] || ""),
      "x-frame-options": String(docHeaders["x-frame-options"] || ""),
      "referrer-policy": String(docHeaders["referrer-policy"] || ""),
      "permissions-policy": String(docHeaders["permissions-policy"] || ""),
    };
    const docStatus = docResponse?.status() ?? 200;
    const cfProbe = await page
      .evaluate(() => ({
        title: (document.title || "").trim(),
        len: (document.body?.innerText || "").trim().length,
        hasChallengeEl: Boolean(document.querySelector("#cf-wrapper, #challenge-form, [name='cf-turnstile-response'], .g-recaptcha, .h-captcha")),
      }))
      .catch(() => ({ title: "", len: 0, hasChallengeEl: false }));
    if (
      (docStatus === 403 || docStatus === 503 || cfProbe.hasChallengeEl || /^just a moment/i.test(cfProbe.title)) &&
      /just a moment|attention required.*cloudflare|verify you are human|checking your browser/i.test(cfProbe.title) &&
      cfProbe.len < 900
    ) {
      throw new Error(
        `Blocked by Cloudflare / Website Bot Protection (HTTP ${docStatus || 403} challenge). SiteScope respects security walls and does not bypass CAPTCHAs.`
      );
    }
    const xfo = String(docHeaders["x-frame-options"] || "").trim();
    const csp = String(docHeaders["content-security-policy"] || "").trim();
    const faMatch = csp.match(/frame-ancestors\s+([^;]+)/i);
    let iframeBlocked = false;
    let iframeBlockReason;
    if (xfo && (/DENY|SAMEORIGIN/i.test(xfo))) {
      iframeBlocked = true;
      iframeBlockReason = `X-Frame-Options: ${xfo}`;
    } else if (faMatch && (/('none'|'self')/i.test(faMatch[1]) || !faMatch[1].includes("*"))) {
      iframeBlocked = true;
      iframeBlockReason = `CSP frame-ancestors ${faMatch[1].trim().slice(0, 60)}`;
    }
    await page.waitForTimeout(350);
    images.desktop1 = await captureViewportJpeg(76);
    const earlyTextLength = await page.evaluate(() => (document.body?.innerText || "").trim().length).catch(() => 0);

    // Phase A: Detect Loading / Boot / Preloader curtain & wait cleanly for Main Site mount
    const readLoadingState = async () =>
      page
        .evaluate(() => {
          const vw = window.innerWidth || 1440;
          const vh = window.innerHeight || 900;
          const bodyTxt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
          const hasDock = document.querySelectorAll("[data-app-id], .dock-item, button[title='GitHub'], button[aria-label='GitHub']").length >= 3;
          const hasMainMount =
            (hasDock && !document.querySelector(".desktop-in-rebuild, .splash-flex")) ||
            (document.querySelectorAll("h1, h2, main, nav a").length >= 3 && bodyTxt.length >= 240);
          const overlays = Array.from(
            document.querySelectorAll(
              'div, section, aside, [role="progressbar"], [class*="load" i], [class*="boot" i], [class*="splash" i], [class*="preload" i], [id*="load" i], [id*="boot" i], [id*="splash" i]'
            )
          ).filter((el) => {
            const st = window.getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") < 0.15) {
              return false;
            }
            const r = el.getBoundingClientRect();
            if (r.width < vw * 0.55 || r.height < vh * 0.45) return false;
            const isOverlay = st.position === "fixed" || st.position === "absolute" || Number(st.zIndex || 0) >= 20;
            const clsId = `${el.id || ""} ${typeof el.className === "string" ? el.className : ""}`.toLowerCase();
            const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
            const looksLoader =
              /\b(boot|load|loader|loading|preload|splash|curtain|intro-overlay|desktop-in-rebuild)\b/i.test(clsId) ||
              /\b(initializing|booting|loading|assembling|workspace frame|rebuilding|press any key|click to skip)\b/i.test(txt) ||
              Boolean(el.querySelector('[role="progressbar"], [class*="spinner" i], [class*="progress" i]'));
            return isOverlay && (looksLoader || (!hasMainMount && !hasDock));
          });
          const isTextLoading =
            !hasMainMount &&
            /\b(loading|booting|initializing|assembling|workspace frame|starting os|preparing|please wait|press any key|click to skip)\b|\b\d{1,3}%\b/i.test(bodyTxt) &&
            bodyTxt.length < 480;
          const skipEl = Array.from(document.querySelectorAll("button, a")).find((el) => {
            const r = el.getBoundingClientRect();
            const t = (el.innerText || el.getAttribute("aria-label") || "").trim();
            return r.width > 16 && r.height > 16 && /^(skip|skip intro|enter|continue|skip boot|skip to case studies)$/i.test(t);
          });
          const hasClickSkipText = /\b(press any key|click to skip|click anywhere to skip)\b/i.test(bodyTxt);
          return {
            isLoading: overlays.length > 0 || isTextLoading,
            loadingText: (overlays[0]?.innerText || (isTextLoading ? bodyTxt : "")).replace(/\s+/g, " ").trim().slice(0, 140),
            hasSkipButton: Boolean(skipEl) || hasClickSkipText,
            skipText: skipEl ? (skipEl.innerText || "Skip").trim() : hasClickSkipText ? "Click anywhere / key to skip" : undefined,
            isClickAnywhereSkip: !skipEl && hasClickSkipText,
            hasMainMount,
          };
        })
        .catch(() => ({ isLoading: false, loadingText: "", hasSkipButton: false, skipText: undefined, isClickAnywhereSkip: false, hasMainMount: true }));

    const firstLoadState = await readLoadingState();
    const detectedLoadingScreen = firstLoadState.isLoading;
    let loadingHasSkip = firstLoadState.hasSkipButton;
    let loadingSkipLabel = firstLoadState.skipText;
    const loadingTextSample = firstLoadState.loadingText;
    let stuckOnLoader = false;

    if (detectedLoadingScreen) {
      images.desktoploading = images.desktop1;
      for (let wp = 0; wp < 16; wp++) {
        await page.waitForTimeout(380);
        const curState = await readLoadingState();
        if (curState.hasSkipButton) {
          loadingHasSkip = true;
          loadingSkipLabel = loadingSkipLabel || curState.skipText;
        }
        if (!curState.isLoading && (curState.hasMainMount || wp >= 3)) break;
        if (curState.isLoading && wp >= 8 && curState.hasSkipButton) {
          if (curState.isClickAnywhereSkip) {
            await page.mouse.click(700, 450).catch(() => {});
          } else {
            await page
              .locator("button, a")
              .filter({ hasText: /^(skip|skip intro|enter|continue|skip boot|skip to case studies)$/i })
              .first()
              .click({ timeout: 1200 })
              .catch(() => {});
          }
          await page.waitForTimeout(450);
          break;
        }
        if (wp === 15 && curState.isLoading) {
          stuckOnLoader = true;
          await page.mouse.click(700, 450).catch(() => {});
        }
      }
      await page.waitForTimeout(450);
    }

    const loadingDurationMs = detectedLoadingScreen
      ? Math.max(400, Date.now() - startTime)
      : Math.min(400, Math.max(120, Date.now() - startTime));

    if (detectedLoadingScreen || !isRenderEnv) {
      await page.waitForTimeout(detectedLoadingScreen ? 100 : 250);
      images.desktop3 = await captureViewportJpeg(isRenderEnv ? 72 : 78);
    } else {
      images.desktop3 = images.desktop1;
    }
    await page.waitForLoadState("networkidle", { timeout: isRenderEnv ? 600 : 950 }).catch(() => {});
    const loadTimeMs = Date.now() - startTime;
    images.desktop10 =
      images.desktop3 && !detectedLoadingScreen && isRenderEnv
        ? images.desktop3
        : await captureViewportJpeg(isRenderEnv ? 70 : 82);
    await onStage?.("Checking Core Web Vitals & loading state", images.desktop10);
    const bodyScrollH = await page.evaluate(() => document.body?.scrollHeight || 900).catch(() => 900);
    if (bodyScrollH > 1050 && !isRenderEnv) {
      images.desktopfull = await page
        .screenshot({ type: "jpeg", quality: 65, fullPage: true, animations: "disabled", timeout: 4000 })
        .catch(() => images.desktop10);
    } else {
      images.desktopfull = images.desktop10;
    }

    const computeLoaderScore = (detected, durationMs, hasSkip, stuck) => {
      if (!detected) return { score: 10, grade: "A" };
      if (stuck) return { score: 2, grade: "D" };
      if (durationMs <= 1800) return hasSkip ? { score: 9, grade: "A" } : { score: 8, grade: "B" };
      if (durationMs <= 3200) return hasSkip ? { score: 7, grade: "B" } : { score: 6, grade: "C" };
      if (durationMs <= 5500) return hasSkip ? { score: 5, grade: "C" } : { score: 4, grade: "D" };
      return hasSkip ? { score: 4, grade: "C" } : { score: 2, grade: "D" };
    };
    const loaderRating = computeLoaderScore(detectedLoadingScreen, loadingDurationMs, loadingHasSkip, stuckOnLoader);
    const postLoaderSettleMs = Math.max(300, loadTimeMs - (detectedLoadingScreen ? loadingDurationMs : 0));

    const loadingScreenReview = (() => {
      if (!detectedLoadingScreen) {
        return {
          detected: false,
          durationMs: loadingDurationMs,
          postLoaderSettleMs,
          score: loaderRating.score,
          grade: loaderRating.grade,
          hasSkipOption: false,
          stuckBlocked: false,
          verdict: "good",
          badge: "DIRECT FIRST PAINT ✓",
          summary: "Site rendered directly without blocking visitors behind a loading or boot curtain.",
          why: `Main page content mounted within ${loadingDurationMs}ms on initial load, so neither humans nor crawlers wait behind an interstitial loader.`,
          whatToImprove: ["Keep initial HTML + hero imagery lightweight as new assets are added."],
          howToFix: ["Ensure prefers-reduced-motion: reduce stays instant whenever future intro animations are introduced."],
          screenshotKey: "desktop1",
        };
      }
      if (stuckOnLoader || (loadingDurationMs > 5500 && !loadingHasSkip)) {
        return {
          detected: true,
          durationMs: loadingDurationMs,
          postLoaderSettleMs,
          score: loaderRating.score,
          grade: loaderRating.grade,
          hasSkipOption: loadingHasSkip,
          skipButtonText: loadingSkipLabel,
          stuckBlocked: stuckOnLoader,
          loadingText: loadingTextSample || undefined,
          verdict: "bad",
          badge: stuckOnLoader ? "LOADER STUCK >9s ✕" : `SLOW LOADER (${(loadingDurationMs / 1000).toFixed(1)}s) ✕`,
          summary: stuckOnLoader
            ? "Loading curtain remained blocking past 9 seconds before revealing the main UI."
            : `Boot/loading screen held the viewport for ${(loadingDurationMs / 1000).toFixed(1)}s without a Skip button.`,
          why: "Recruiters and buyers often bounce after 3–5 seconds when a full-screen loader hides navigation, projects, and value proposition.",
          whatToImprove: [
            "Cap splash/boot duration under 1.5 seconds or make it non-blocking after first paint.",
            loadingHasSkip ? "Trigger Skip automatically after initial cache/visit." : "Add a prominent Skip / Enter button from 0ms.",
            "Mount semantic <h1> and main DOM behind the overlay so bots and previews don't index loading text.",
          ],
          howToFix: [
            "Use sessionStorage to show any boot splash once per session and immediately reveal main content under @media (prefers-reduced-motion: reduce).",
            "Add <button type='button' onClick={skipBoot}>Skip intro</button> in the loader header.",
          ],
          screenshotKey: "desktoploading",
        };
      }
      if (loadingDurationMs > 2400 || !loadingHasSkip) {
        return {
          detected: true,
          durationMs: loadingDurationMs,
          postLoaderSettleMs,
          score: loaderRating.score,
          grade: loaderRating.grade,
          hasSkipOption: loadingHasSkip,
          skipButtonText: loadingSkipLabel,
          stuckBlocked: false,
          loadingText: loadingTextSample || undefined,
          verdict: "needs_work",
          badge: loadingHasSkip
            ? `BOOT OVERLAY (${(loadingDurationMs / 1000).toFixed(1)}s) ⚠`
            : "NO SKIP ON LOADER ⚠",
          summary: `Loading screen cleared in ${(loadingDurationMs / 1000).toFixed(1)}s to reveal the main site.${loadingHasSkip ? ` Skip option ("${loadingSkipLabel}") found.` : " No Skip control detected on the loading screen."}`,
          why: `Waiting ${(loadingDurationMs / 1000).toFixed(1)}s delays first meaningful reading vs direct entry, especially for repeat hiring-manager visits.`,
          whatToImprove: [
            loadingDurationMs > 2400 ? "Trim boot/preloader delay from >2.4s down to <=1.2s." : "Keep loader crisp on repeat visits via sessionStorage.",
            !loadingHasSkip ? "Provide an immediate Skip button so impatient visitors can bypass the curtain." : "Keep the Skip button visible at top-right with keyboard focus support.",
          ],
          howToFix: [
            "Bypass the preloader immediately when window.matchMedia('(prefers-reduced-motion: reduce)').matches or sessionStorage.getItem('visited').",
            "Verify main screenshots and metadata only evaluate post-load DOM state.",
          ],
          screenshotKey: "desktoploading",
        };
      }
      return {
        detected: true,
        durationMs: loadingDurationMs,
        postLoaderSettleMs,
        score: loaderRating.score,
        grade: loaderRating.grade,
        hasSkipOption: loadingHasSkip,
        skipButtonText: loadingSkipLabel,
        stuckBlocked: false,
        loadingText: loadingTextSample || undefined,
        verdict: "good",
        badge: `FAST LOADER (${(loadingDurationMs / 1000).toFixed(1)}s) ✓`,
        summary: `Loading screen completed quickly (${(loadingDurationMs / 1000).toFixed(1)}s) and transitioned smoothly into the main site.`,
        why: `Visitors see clean feedback on load and reach the full main interface rapidly without getting stuck on the splash overlay.`,
        whatToImprove: ["Ensure first-time visitors on slow 4G also see a subtle Skip control if assets stall."],
        howToFix: ["Keep hero/desktop markup server-rendered in the initial DOM underneath the splash transition."],
        screenshotKey: "desktoploading",
      };
    })();

    const postAuthLanding = hasAuthSession
      ? await page
          .evaluate(() => {
            const passInput = document.querySelector('input[type="password"]');
            const passVisible = Boolean(
              passInput &&
                passInput.getBoundingClientRect().width > 0 &&
                passInput.getBoundingClientRect().height > 0
            );
            return { finalUrl: window.location.href, passVisible };
          })
          .catch(() => ({ finalUrl: page.url(), passVisible: false }))
      : null;

    let authVerification;
    if (hasAuthSession && authConfig) {
      const finalUrl = postAuthLanding?.finalUrl || page.url() || normalizedUrl;
      const targetWasLogin = /\/(?:log-?in|sign-?in|auth)/i.test(parsed.pathname);
      const bouncedToLogin =
        !targetWasLogin && /\/(?:log-?in|sign-?in|auth)(?:[/?#]|$)/i.test(new URL(finalUrl).pathname);
      const hasPassGate = Boolean(postAuthLanding?.passVisible);
      const authApiFailed = failedRequests.some((r) => r.status === 401 || r.status === 403);
      const storageCount =
        Object.keys(transferredLocalStorage).length + Object.keys(transferredSessionStorage).length;

      if (authConfig.mode === "form") {
        if (!formLoginOutcome || !formLoginOutcome.foundForm) {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "failed",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message:
              "Could not find a visible email/password login form on the login URL. Try providing the direct Login page URL or use Session Cookie.",
          };
        } else if (!formLoginOutcome.submittedForm) {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "failed",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message:
              "Found the email/username field, but no password step appeared (site may use magic links, OAuth-only, or CAPTCHA).",
          };
        } else if (formLoginOutcome.loginErrorText || bouncedToLogin || hasPassGate) {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "failed",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message: formLoginOutcome.loginErrorText
              ? `Sign-in returned an error (${formLoginOutcome.loginErrorText}).`
              : `Submitted credentials, but the target stayed on or redirected back to a sign-in gate (${finalUrl}).`,
          };
        } else {
          authVerification = {
            attempted: true,
            mode: "form",
            status: "verified",
            finalUrl,
            cookiesApplied: desktopCookiesAfterLogin.length,
            message: `Signed in cleanly and loaded ${finalUrl} (${desktopCookiesAfterLogin.length} cookie(s), ${storageCount} storage key(s)).`,
          };
        }
      } else if (authConfig.mode === "cookie") {
        if (appliedCookieCount === 0) {
          authVerification = {
            attempted: true,
            mode: "cookie",
            status: "failed",
            finalUrl,
            cookiesApplied: 0,
            message: "No valid name=value pairs were parsed from the provided Cookie header.",
          };
        } else if (bouncedToLogin || hasPassGate || authApiFailed) {
          authVerification = {
            attempted: true,
            mode: "cookie",
            status: bouncedToLogin || hasPassGate ? "failed" : "uncertain",
            finalUrl,
            cookiesApplied: appliedCookieCount,
            message: `Applied ${appliedCookieCount} cookie(s), but ${bouncedToLogin || hasPassGate ? "the target still rendered a login wall" : "some protected requests returned 401/403"} at ${finalUrl}.`,
          };
        } else {
          authVerification = {
            attempted: true,
            mode: "cookie",
            status: "verified",
            finalUrl,
            cookiesApplied: appliedCookieCount,
            message: `Applied ${appliedCookieCount} session cookie(s) and loaded ${finalUrl}.`,
          };
        }
      } else if (authConfig.mode === "bearer") {
        if (bouncedToLogin || hasPassGate || authApiFailed) {
          authVerification = {
            attempted: true,
            mode: "bearer",
            status: bouncedToLogin || hasPassGate ? "failed" : "uncertain",
            finalUrl,
            message: `Attached Bearer token to ${parsed.origin}, but ${bouncedToLogin || hasPassGate ? "the page still rendered a sign-in gate (site may require session cookies instead of a Bearer header)" : "API calls returned 401/403"}.`,
          };
        } else {
          authVerification = {
            attempted: true,
            mode: "bearer",
            status: "verified",
            finalUrl,
            message: `Attached Bearer Authorization header for ${parsed.origin} and loaded ${finalUrl}.`,
          };
        }
      }
    }

    const renderedSignals = await extractFromPage(page);

    let hasSkipOrOverlay = false;
    let skipButtonText;
    const skipBtn = page.locator("button, a").filter({ hasText: /^(skip(?:\s+(?:intro|rebuild|boot|animation))?(?:\s*\([^)]+\))?\s*[⏭→]*|enter|continue|accept|close|got it)$/i }).first();
    if (await skipBtn.isVisible().catch(() => false)) {
      hasSkipOrOverlay = true;
      skipButtonText = ((await skipBtn.textContent()) || "Skip").trim();
      await skipBtn.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(450);
    }
    if (hasSkipOrOverlay || !isRenderEnv) {
      images.desktopskip = await captureViewportJpeg(isRenderEnv ? 68 : 78);
    } else {
      images.desktopskip = images.desktop10;
    }

    await page.emulateMedia({ reducedMotion: "reduce" }).catch(() => {});
    const prefersReducedMotionSafe = await page.evaluate(() => {
      const active = (document.getAnimations?.() ?? []).filter(
        (a) => a.playState === "running" && a.effect?.getComputedTiming?.()?.iterations === Infinity
      );
      return active.length <= 2;
    });
    await page.emulateMedia({ reducedMotion: "no-preference" }).catch(() => {});

    await page.evaluate(() => window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.42, 1100), behavior: "instant" }));
    await page.waitForTimeout(450);
    images.desktop20 = await captureViewportJpeg(78);

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(250);

    const workedLabels = [];
    let focusVisibleCount = 0;
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab").catch(() => {});
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const st = window.getComputedStyle(el);
        const hasFocusStyle = st.outlineStyle !== "none" || st.boxShadow !== "none";
        const rawLabel = el.getAttribute("aria-label") || el.textContent?.replace(/\s+/g, " ").trim() || el.tagName;
        return { label: rawLabel.slice(0, 36), hasFocusStyle };
      });
      if (info) {
        if (info.hasFocusStyle) focusVisibleCount++;
        if (info.label && !workedLabels.includes(info.label)) workedLabels.push(info.label);
      }
    }

    // A-to-Z Full Interactive Explorer (visits apps, tabs, dock icons, folders, buttons & routes)
    let interactiveSignals = renderedSignals;
    let escapeClosedModal = null;
    const journeyPages = [normalizedUrl];
    const isFullAtoZ = auditDepth !== "standard";
    await onStage?.(
      isFullAtoZ
        ? "Running A-to-Z crawl across apps, tabs & buttons"
        : "Exploring primary apps, tabs & interactive buttons"
    );

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForTimeout(250);

    const settleMaxPasses = detectedLoadingScreen ? (isRenderEnv ? 3 : 4) : isRenderEnv ? 6 : 12;
    for (let waitPass = 0; waitPass < settleMaxPasses; waitPass++) {
      const settled = await page
        .evaluate(() => {
          const animated = Array.from(
            document.querySelectorAll('[data-app-id], .dock-item, .menu-recruiter-btn')
          );
          const allControls = Array.from(
            document.querySelectorAll('a[href], button, [role="tab"], [role="button"], [data-app-id], .dock-item')
          ).filter((el) => {
            const st = window.getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0" && r.width > 8 && r.height > 8;
          });
          if (animated.length === 0) return allControls.length >= 4;
          const ready = animated.filter((el) => {
            const st = window.getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.opacity !== "0" && r.bottom > 0;
          }).length;
          return ready >= Math.max(5, Math.ceil(animated.length * 0.85)) && allControls.length >= 8;
        })
        .catch(() => true);
      if (settled) break;
      await page.waitForTimeout(350);
    }

    // Quick scroll-reveal sweep so scroll-triggered animations/tabs/CTAs below the fold mount before discovery
    await page
      .evaluate(async () => {
        const h = Math.max(document.body?.scrollHeight || 0, 1200);
        window.scrollTo({ top: Math.round(h * 0.4), behavior: "instant" });
        await new Promise((r) => setTimeout(r, 70));
        window.scrollTo({ top: Math.round(h * 0.78), behavior: "instant" });
        await new Promise((r) => setTimeout(r, 70));
        window.scrollTo({ top: 0, behavior: "instant" });
      })
      .catch(() => {});
    await page.waitForTimeout(100);

    const discoverInteractiveControls = async () => {
      return page
        .evaluate((baseOrigin) => {
          document.querySelectorAll("[data-ss-probe]").forEach((el) => el.removeAttribute("data-ss-probe"));
          const els = Array.from(
            document.querySelectorAll(
              'a[href], button, [role="tab"], [role="button"], [role="menuitem"], [role="switch"], [role="combobox"], [aria-haspopup], [data-radix-collection-item], .w-dropdown-toggle, .w-tab-link, summary, [aria-expanded], [aria-controls], [data-app], [data-app-id], .dock-item, .menu-recruiter-btn, [data-tab], [onclick], article[class*="cursor" i], div[class*="cursor-pointer" i], li[class*="cursor-pointer" i]'
            )
          );
          const rawItems = [];
          const seenKeys = new Map();
          const vw = Math.max(320, window.innerWidth || 1440);
          const vh = Math.max(400, window.innerHeight || 900);

          for (const el of els) {
            if (el.disabled) continue;
            if (el.closest('[aria-hidden="true"], [inert]')) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 10 || r.height < 10) continue;
            if (
              !/^(A|BUTTON|SUMMARY)$/.test(el.tagName) &&
              !el.hasAttribute("role") &&
              !el.hasAttribute("data-app-id") &&
              !el.hasAttribute("data-app") &&
              !el.classList.contains("dock-item") &&
              ((r.width > vw * 0.78 && r.height > vh * 0.55) || Boolean(el.querySelector("a[href], button")))
            ) {
              continue;
            }
            const isDockOrMenu =
              el.hasAttribute("data-app-id") ||
              el.classList.contains("dock-item") ||
              el.classList.contains("menu-recruiter-btn");
            const st = window.getComputedStyle(el);
            if (
              st.visibility === "hidden" ||
              st.display === "none" ||
              (!isDockOrMenu && (st.pointerEvents === "none" || st.opacity === "0")) ||
              st.clip === "rect(0px, 0px, 0px, 0px)"
            ) {
              continue;
            }
            let hiddenAncestor = false;
            let anc = el.parentElement;
            let depth = 0;
            while (anc && anc !== document.body && depth < 12) {
              const ast = window.getComputedStyle(anc);
              if (
                ast.display === "none" ||
                ast.visibility === "hidden" ||
                (!isDockOrMenu && (ast.pointerEvents === "none" || parseFloat(ast.opacity || "1") === 0))
              ) {
                hiddenAncestor = true;
                break;
              }
              anc = anc.parentElement;
              depth++;
            }
            if (hiddenAncestor) continue;
            if (
              !isDockOrMenu &&
              el.getAttribute("tabindex") === "-1" &&
              !el.closest('[role="dialog"], dialog[open], [aria-modal="true"], [role="menu"], [role="tablist"]')
            ) {
              continue;
            }
            if (!isDockOrMenu && r.bottom <= 0 && r.height < 48) continue;

            const href = (el.getAttribute("href") || "").trim();
            if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;

            const imgAlt = el.querySelector("img")?.getAttribute("alt") || "";
            const svgTitle = el.querySelector("svg title")?.textContent || "";
            const ariaOrTitle = (el.getAttribute("aria-label") || el.getAttribute("title") || "")
              .replace(/\s*\(drag vertically to reorder\)\s*/gi, "")
              .trim();
            const innerTxt = (el.innerText || "").replace(/\s+/g, " ").trim();
            const rawText =
              innerTxt ||
              ariaOrTitle ||
              el.getAttribute("data-app") ||
              el.getAttribute("data-app-id") ||
              el.getAttribute("data-tab") ||
              imgAlt ||
              svgTitle ||
              "";
            const label = rawText.replace(/\s+/g, " ").trim().slice(0, 46);
            if (!label && !href) continue;
            const missingA11yLabel = !innerTxt && !ariaOrTitle && !imgAlt && !svgTitle;
            const displayLabel = label || href.slice(0, 40) || `Icon control #${rawItems.length + 1}`;

            if (
              /^(skip|skip intro|accept cookies|accept all|close|close window|minimize|minimise|maximize|maximise|dismiss|trash|×|✕|✖|□|❐|⬜|🗕|🗖|🗗|–|—|−|-|\+|_)$/i.test(displayLabel) ||
              /^(?:dismiss|close|hide|minimize|minimise|maximize|maximise)\s+(?:announcement|banner|notice|alert|cookie|modal|popup|window)/i.test(`${displayLabel} ${ariaOrTitle}`) ||
              el.classList.contains("window-control") ||
              Boolean(el.closest(".window-controls, .mac-traffic-lights, .ubuntu-window-controls, [data-window-control]")) ||
              /^skip to\b/i.test(displayLabel) ||
              /^[█▓▒░▄▀■□●○•\s]{3,}$/.test(displayLabel) ||
              /\b(sign out|log out|logout|delete account|unsubscribe)\b/i.test(displayLabel) ||
              /\b(currently installing|coming soon|under development|installing)\b|installing…/i.test(`${displayLabel} ${ariaOrTitle}`) ||
              /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}\s+\d/i.test(displayLabel)
            ) {
              continue;
            }

            let kind = "button";
            const role = (el.getAttribute("role") || "").toLowerCase();
            const inTabList = Boolean(el.closest('[role="tablist"], aside, [class*="sidebar" i]'));
            const inDock = Boolean(
              isDockOrMenu || el.closest('[class*="dock" i], [class*="taskbar" i], [data-dock]')
            );

            if (el.tagName === "A" && href && href !== "#") {
              kind = el.href && el.href.startsWith(baseOrigin) ? "route" : "external";
            } else if (
              el.hasAttribute("data-app") ||
              el.hasAttribute("data-app-id") ||
              inDock ||
              /\b(open|inspect|code|vscode|terminal|figma|notepad|resume|résumé|pdf|folder|project|brief|music|mail|explorer|app|showcase|work|contact|reviews|settings|trash|spotlight)\b/i.test(
                `${displayLabel} ${ariaOrTitle}`
              )
            ) {
              kind = "app";
            } else if (
              role === "tab" ||
              role === "switch" ||
              el.classList.contains("w-tab-link") ||
              el.hasAttribute("aria-selected") ||
              el.hasAttribute("data-tab") ||
              (el.tagName === "BUTTON" && inTabList)
            ) {
              kind = "tab";
            }

            const isPrimaryMode = /\b(recruiter brief|simple mode|classic view|lo-fi|switch perspective|recruiter)\b/i.test(
              `${displayLabel} ${ariaOrTitle}`
            );
            const isDockApp = Boolean(
              (isDockOrMenu || inDock) &&
                !el.classList.contains("menu-recruiter-btn") &&
                !isPrimaryMode
            );
            const dedupeKey = `${kind}:${displayLabel.toLowerCase()}:${href.slice(0, 60)}`;
            const existingIdx = seenKeys.get(dedupeKey);
            if (existingIdx !== undefined) {
              if (isDockApp && !rawItems[existingIdx].isDockApp) {
                const upgradedKey = `${kind}:${displayLabel.toLowerCase().replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}:dock`;
                el.setAttribute("data-ss-probe", upgradedKey);
                rawItems[existingIdx].probeKey = upgradedKey;
                rawItems[existingIdx].isDockApp = true;
              }
              continue;
            }
            seenKeys.set(dedupeKey, rawItems.length);
            const isUtility = /\b(12h|24h|sound|volume|wi-fi|wifi|battery|95%|100%|spotlight|screensaver|replay|rebuild|previous history|next history|icons grid|columns list)\b/i.test(
              `${displayLabel} ${ariaOrTitle}`
            );
            const isResume = /\b(résumé|resume|\bcv\b)\b/i.test(`${displayLabel} ${ariaOrTitle} ${href}`);
            const stableKey = `${kind}:${displayLabel.toLowerCase().replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}:${href.replace(/[^a-z0-9:/._-]+/g, "_").slice(0, 40)}`;
            el.setAttribute("data-ss-probe", stableKey);
            const clampPct = (n) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));
            const boundsPct =
              r.top >= 0 && r.bottom <= vh
                ? {
                    x: clampPct((r.left / vw) * 100),
                    y: clampPct((r.top / vh) * 100),
                    width: clampPct((r.width / vw) * 100),
                    height: clampPct((r.height / vh) * 100),
                  }
                : undefined;
            const hitTarget = el.closest("button, a[href], [role='button']") || el;
            const hr = hitTarget.getBoundingClientRect();
            const hitboxPx = { width: Math.round(Math.max(r.width, hr.width)), height: Math.round(Math.max(r.height, hr.height)) };
            const appAttr = el.getAttribute("data-app-id") || el.getAttribute("data-app");
            const ariaSel = el.getAttribute("aria-label");
            const clsSel = String(el.className || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
            const tag = el.tagName.toLowerCase();
            const selector = el.id
              ? `${tag}#${el.id.slice(0, 32)}`
              : appAttr
                ? `${tag}[data-app-id="${appAttr.slice(0, 28)}"]`
                : ariaSel
                  ? `${tag}[aria-label="${ariaSel.slice(0, 28)}"]`
                  : clsSel
                    ? `${tag}.${clsSel.slice(0, 38)}`
                    : tag;
            rawItems.push({ probeKey: stableKey, label: displayLabel, kind, href, missingA11yLabel, isPrimaryMode, isUtility, isDockApp, isResume, boundsPct, hitboxPx, selector });
          }
          return rawItems;
        }, parsed.origin)
        .catch(() => []);
    };

    const allDiscovered = await discoverInteractiveControls();
    const resumeControls = allDiscovered.filter((i) => i.isResume && i.kind !== "external");
    const secondaryDockRe = /show\s*apps|buy\s*me\s*a\s*coffee|coffee/i;
    const dockAppsPrimary = allDiscovered.filter(
      (i) => i.isDockApp && !i.isResume && !i.isPrimaryMode && !i.isUtility && !secondaryDockRe.test(i.label)
    );
    const dockAppsSecondary = allDiscovered.filter(
      (i) => i.isDockApp && !i.isResume && !i.isPrimaryMode && !i.isUtility && secondaryDockRe.test(i.label)
    );
    const otherApps = allDiscovered.filter(
      (i) => i.kind === "app" && !i.isDockApp && !i.isResume && !i.isPrimaryMode && !i.isUtility
    );
    const tabs = allDiscovered.filter((i) => i.kind === "tab" && !i.isResume && !i.isPrimaryMode && !i.isUtility);
    const primaryModes = allDiscovered
      .filter((i) => i.isPrimaryMode && !i.isResume)
      .sort((a, b) => (/recruiter/i.test(a.label) ? 0 : 1) - (/recruiter/i.test(b.label) ? 0 : 1));
    const recruiterModes = primaryModes.filter((i) => /recruiter/i.test(i.label));
    const otherModes = primaryModes.filter((i) => !/recruiter/i.test(i.label));
    const functionalButtons = allDiscovered.filter(
      (i) => i.kind === "button" && !i.isResume && !i.isPrimaryMode && !i.isUtility
    );
    const nonLegalRoutes = allDiscovered.filter(
      (i) =>
        i.kind === "route" &&
        !i.isResume &&
        !/\b(privacy|terms|cookie|legal|gdpr|disclaimer|sitemap)\b/i.test(`${i.label} ${i.href}`)
    );
    const interactiveControlPool =
      dockAppsPrimary.length + dockAppsSecondary.length + otherApps.length + tabs.length + functionalButtons.length;
    const useLightweightRoutes = isRenderEnv && interactiveControlPool >= 8;
    const seenCanonicalRoutes = new Set();
    const normCanon = (href) => {
      try {
        const u = new URL(href, normalizedUrl);
        return `${u.origin}${u.pathname.replace(/\/+$/, "") || "/"}`;
      } catch {
        return href;
      }
    };
    const rootCanon = normCanon(normalizedUrl);
    const routeQueue = (
      nonLegalRoutes.length > 0
        ? nonLegalRoutes
        : allDiscovered.filter((i) => i.kind === "route" && !i.isResume)
    )
      .slice()
      .sort((a, b) => {
        const score = (r) =>
          /\/(pricing|customers|features|product|about|work|projects|docs)\b/i.test(r.href)
            ? 0
            : /\/(releases|blog|changelog|homepage)\b/i.test(r.href)
              ? 2
              : 1;
        return score(a) - score(b);
      })
      .filter((r) => {
        if (!r.href) return false;
        const c = normCanon(r.href);
        if (c === rootCanon || seenCanonicalRoutes.has(c)) return false;
        seenCanonicalRoutes.add(c);
        return true;
      })
      .slice(0, isFullAtoZ ? (isRenderEnv ? 4 : 7) : 2);
    const seenExternalUrls = new Set();
    const externalQueue = allDiscovered
      .filter((i) => {
        if (i.kind !== "external" || !i.href) return false;
        const c = i.href.split("#")[0];
        if (seenExternalUrls.has(c)) return false;
        seenExternalUrls.add(c);
        return true;
      })
      .slice(0, isFullAtoZ ? (isRenderEnv ? 4 : 5) : 2);

    const maxItems = auditMode === "readonly" ? 0 : isFullAtoZ ? (isRenderEnv ? 48 : 60) : 12;
    const orderedQueue = [
      ...dockAppsPrimary.slice(0, 18),
      ...resumeControls.slice(0, 1),
      ...dockAppsSecondary.slice(0, 4),
      ...otherApps.slice(0, 12),
      ...tabs.slice(0, 10),
      ...functionalButtons.slice(0, 12),
      ...tabs.slice(10, 14),
      ...functionalButtons.slice(12, 18),
      ...routeQueue,
      ...externalQueue,
      ...recruiterModes.slice(0, 2),
      ...otherModes.slice(0, 2),
    ].slice(0, maxItems);

    const aToZItems = [];
    const baselineLines = new Set(
      renderedSignals.textSample
        .split(/(?<=[.!?])\s+|\n+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 6)
    );
    const baselineHeadingSet = new Set(renderedSignals.headings);
    const baselineActiveWinTitle = await page
      .evaluate(() => {
        const w = document.querySelector(".app-window.active");
        return (w?.querySelector(".window-title, header, h1, h2, h3")?.textContent || "").replace(/\s+/g, " ").trim();
      })
      .catch(() => "");
    const aggregatedTexts = [renderedSignals.textSample.slice(0, 900)];
    const seenNewChunks = new Set();
    const aggregatedHeadings = new Set(renderedSignals.headings);
    const aggregatedLinks = [];
    let discoveredResumeUrl = "";
    const candidatePdfUrls = new Set();
    let downloadedPdfText = "";
    let downloadedPdfUrl = "";
    let resumeModalText = "";
    const aToZDeadline = Date.now() + (isFullAtoZ ? (isRenderEnv ? 115000 : 115000) : 16000);
    const maxAtoZScreenshots = isFullAtoZ ? (isRenderEnv ? 22 : 32) : 6;
    if (isRenderEnv) {
      blockExternalPopupsInRender = true;
    }

    const installExternalSpy = async () => {
      await page
        .evaluate(() => {
          if (window.__ssOpenHooked) return;
          window.__ssOpenHooked = true;
          const origOpen = window.open;
          window.__ssLastOpened = null;
          window.open = function (url, target, features) {
            try {
              if (url) window.__ssLastOpened = { url: String(url), at: Date.now() };
            } catch {}
            return origOpen ? origOpen.call(this, url, target, features) : null;
          };
          window.__ssLastAnchorClick = null;
          document.addEventListener(
            "click",
            (e) => {
              const a = e.target?.closest?.("a[href]");
              if (a && a.getAttribute("href")) {
                window.__ssLastAnchorClick = {
                  href: a.href || a.getAttribute("href") || "",
                  target: a.getAttribute("target") || "",
                  at: Date.now(),
                };
              }
            },
            true
          );
        })
        .catch(() => {});
    };
    await installExternalSpy();

    // Disable slow CSS animations & offscreen Skia blur surfaces during Render A-Z click sweep
    await page
      .addStyleTag({
        content: isRenderEnv
          ? "*, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; will-change: auto !important; }"
          : "*, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }",
      })
      .catch(() => {});
    let aToZScreenshotIdx = 0;
    let lastScreenshotSig = "";
    const seenWindowSigs = new Set();
    let nestedSubScreensTested = 0;
    let nestedViewsExplored = 0;
    let capturedProjectShot = false;
    let capturedDeepShot = false;

    const recordAtoZScreenshot = async (sig) => {
      if (aToZScreenshotIdx >= maxAtoZScreenshots || sig === lastScreenshotSig) return undefined;
      try {
        const shotBuf = await captureViewportJpeg(isRenderEnv ? 26 : 42, isRenderEnv ? 0.64 : 0.8);
        const key = `atoz_${aToZScreenshotIdx++}`;
        images[key] = shotBuf;
        lastScreenshotSig = sig;
        return key;
      } catch {
        return undefined;
      }
    };

    const verifyRouteLightweight = async (item) => {
      const t0 = Date.now();
      try {
        const absUrl = new URL(item.href, normalizedUrl).toString();
        const rRes = await safeWorkerFetch(absUrl, {
          method: "GET",
          signal: AbortSignal.timeout(2600),
          headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeRouteChecker/1.0)" },
        });
        const html = rRes.ok ? (await rRes.text()).slice(0, 65000) : "";
        const routeTitle = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim().slice(0, 54);
        const routeH1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 54);
        if (rRes.ok && !journeyPages.includes(absUrl)) journeyPages.push(absUrl);
        const rIntel = buildAtoZCardIntelligence({
          label: item.label,
          kind: "route",
          outcome: rRes.ok ? "navigated" : "error",
          newHeading: routeH1 || routeTitle,
          urlAfter: absUrl,
          hitboxPx: item.hitboxPx,
          missingA11yLabel: item.missingA11yLabel,
        });
        aToZItems.push({
          label: item.label,
          kind: "route",
          outcome: rRes.ok ? "navigated" : "error",
          detail: rRes.ok
            ? `Route verified (${absUrl.replace(parsed.origin, "") || "/"} · HTTP ${rRes.status}${routeH1 ? ` · "${routeH1}"` : routeTitle ? ` · "${routeTitle}"` : ""})`
            : `Internal route returned HTTP ${rRes.status} (${absUrl.slice(0, 68)})`,
          whatChanged: rIntel.whatChanged,
          aiInsight: rIntel.aiInsight,
          uxVerdict: rIntel.uxVerdict,
          urlAfter: absUrl,
          responsive: rRes.ok,
          latencyMs: Date.now() - t0,
          newHeading: routeH1 || routeTitle || undefined,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
          suggestedFix: buildButtonSuggestedFix({ label: item.label, selector: item.selector, outcome: rRes.ok ? "navigated" : "error", hitboxPx: item.hitboxPx, missingA11yLabel: item.missingA11yLabel }),
        });
      } catch {
        aToZItems.push({
          label: item.label,
          kind: "route",
          outcome: "error",
          detail: `Internal route check timed out (${item.href.slice(0, 64)})`,
          urlAfter: item.href,
          responsive: false,
          latencyMs: Date.now() - t0,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
        });
      }
    };

    const verifyExternalLink = async (item) => {
      const t0 = Date.now();
      try {
        const absUrl = new URL(item.href, normalizedUrl).toString();
        const extRes = await safeWorkerFetch(absUrl, {
          method: "HEAD",
          signal: AbortSignal.timeout(2500),
          headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeChecker/1.0)" },
        });
        const status = extRes.status;
        const okExt = status < 400 || !isBrokenExternalResponse(absUrl, status, extRes.headers.get("cf-mitigated"));
        if (/\b(résumé|resume|cv)\b|\.pdf(?:$|[?#])/i.test(`${item.label} ${absUrl}`) && !discoveredResumeUrl) {
          discoveredResumeUrl = absUrl;
        }
        const extIntel = buildAtoZCardIntelligence({
          label: item.label,
          kind: "external",
          outcome: okExt ? "external_tab" : "error",
          urlAfter: absUrl,
          hitboxPx: item.hitboxPx,
          missingA11yLabel: item.missingA11yLabel,
        });
        aToZItems.push({
          label: item.label,
          kind: "external",
          outcome: okExt ? "external_tab" : "error",
          detail: okExt
            ? `External link verified (${absUrl.slice(0, 68)} · HTTP ${status || 200})`
            : `External link returned HTTP ${status} (${absUrl.slice(0, 64)})`,
          whatChanged: extIntel.whatChanged,
          aiInsight: extIntel.aiInsight,
          uxVerdict: extIntel.uxVerdict,
          urlAfter: absUrl,
          responsive: okExt,
          latencyMs: Date.now() - t0,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
          suggestedFix: buildButtonSuggestedFix({ label: item.label, selector: item.selector, outcome: okExt ? "external_tab" : "error", hitboxPx: item.hitboxPx, missingA11yLabel: item.missingA11yLabel }),
        });
      } catch {
        aToZItems.push({
          label: item.label,
          kind: "external",
          outcome: "external_tab",
          detail: `External target queued (${item.href.slice(0, 68)})`,
          urlAfter: item.href,
          responsive: true,
          latencyMs: Date.now() - t0,
          missingA11yLabel: item.missingA11yLabel,
          boundsPct: item.boundsPct,
          hitboxPx: item.hitboxPx,
          selector: item.selector,
        });
      }
    };

    const waitForInteractiveSettle = async (maxWaitMs = 2200) => {
      const tStart = Date.now();
      let sawLoaderFlash = false;
      let prevSig = "";
      let stablePasses = 0;
      while (Date.now() - tStart < maxWaitMs) {
        const probe = await page
          .evaluate(() => {
            const active =
              document.querySelector(".app-window.active") ||
              document.querySelector('[role="dialog"]:not([aria-hidden="true"]), dialog[open], [aria-modal="true"]') ||
              document.querySelector("main") ||
              document.body;
            const txt = (active?.innerText || "").replace(/\s+/g, " ").trim();
            const hasSpinner = Boolean(
              active?.querySelector('[role="progressbar"], .animate-spin, [class*="spinner" i], [class*="skeleton" i]')
            );
            const hasLoadingWords =
              txt.length < 420 &&
              /\b(loading|initializing|preparing|fetching|connecting|assembling)\b/i.test(txt);
            return {
              sig: `${txt.length}:${txt.slice(0, 120)}:${txt.slice(-80)}`,
              isLoading: hasSpinner || hasLoadingWords,
            };
          })
          .catch(() => ({ sig: "", isLoading: false }));
        if (probe.isLoading) sawLoaderFlash = true;
        if (!probe.isLoading && probe.sig && probe.sig === prevSig) {
          stablePasses++;
          if (stablePasses >= 2) break;
        } else {
          stablePasses = 0;
          prevSig = probe.sig;
        }
        await page.waitForTimeout(220);
      }
      return { sawLoaderFlash, settleTimeMs: Date.now() - tStart };
    };

    let consecutiveStalls = 0;
    for (const item of orderedQueue.slice(0, maxItems)) {
      if (Date.now() > aToZDeadline) break;
      if (consecutiveStalls >= 3) {
        consecutiveStalls = 0;
        await onStage?.("Recovering from slow element — continuing A–Z exploration");
        await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 6500 }).catch(() => {});
        await page.waitForTimeout(350);
        await installExternalSpy();
        await discoverInteractiveControls();
      }

      if (item.kind === "route" && item.href && useLightweightRoutes) {
        await verifyRouteLightweight(item);
        continue;
      }

      if (item.kind === "external" && item.href) {
        await verifyExternalLink(item);
        continue;
      }

      const safeAttr = item.probeKey.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      let loc = page.locator(`[data-ss-probe="${safeAttr}"]`).first();
      if ((await loc.count().catch(() => 0)) === 0) {
        if (page.url() !== normalizedUrl) {
          await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 6500 }).catch(() => {});
          for (let wp = 0; wp < 12; wp++) {
            await page.waitForTimeout(340);
            const cur = await readLoadingState();
            if (!cur.isLoading && cur.hasMainMount) break;
            if (cur.isLoading && cur.isClickAnywhereSkip) {
              await page.mouse.click(700, 450).catch(() => {});
            }
          }
          await page.waitForTimeout(300);
        }
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" })).catch(() => {});
        await installExternalSpy();
        await discoverInteractiveControls();
        loc = page.locator(`[data-ss-probe="${safeAttr}"]`).first();
      }
      if ((await loc.count().catch(() => 0)) === 0) continue;

      const openModalClose = page
        .locator('[role="dialog"] button[aria-label*="close" i], [role="dialog"] button:has-text("Close"), [role="dialog"] button:has-text("×"), dialog[open] button:has-text("Close")')
        .first();
      if (await openModalClose.isVisible().catch(() => false)) {
        await openModalClose.click({ timeout: 600 }).catch(() => {});
        await page.waitForTimeout(120);
      }

      const canSeeOrDock =
        item.isDockApp || item.isPrimaryMode || (await loc.isVisible().catch(() => false));
      if (!canSeeOrDock) continue;

      if (!(item.isDockApp || item.isPrimaryMode)) {
        await loc.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
      }

      const beforeSnap = await page
        .evaluate(() => {
          const txt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
          const heads = Array.from(document.querySelectorAll("h1, h2, h3"))
            .map((h) => h.innerText?.trim())
            .filter(Boolean)
            .slice(0, 6)
            .join("|");
          const openDialogs = Array.from(
            document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
          ).filter((d) => {
            const rect = d.getBoundingClientRect();
            const st = window.getComputedStyle(d);
            return rect.width > 0 && rect.height > 0 && st.display !== "none" && st.visibility !== "hidden";
          });
          const activeEl = document.querySelector(".app-window.active") || openDialogs[openDialogs.length - 1] || null;
          const activeTitle =
            (
              activeEl?.querySelector(".window-title")?.textContent ||
              activeEl?.querySelector(".titlebar, header, h1, h2, h3")?.textContent ||
              ""
            )
              .replace(/\s+/g, " ")
              .trim();
          const activeWins = document.querySelectorAll(".app-window").length;
          const openMenus = Array.from(
            document.querySelectorAll('[role="menu"], [role="listbox"], [data-state="open"], [aria-expanded="true"], nav ul ul, .w-dropdown-list.w--open, .w--open, [class*="dropdown" i][class*="open" i]')
          ).filter((m) => {
            const mr = m.getBoundingClientRect();
            const mst = window.getComputedStyle(m);
            return mr.width > 40 && mr.height > 20 && mst.display !== "none" && mst.visibility !== "hidden" && parseFloat(mst.opacity || "1") > 0.1;
          }).length;
          const closeBtns = Array.from(
            document.querySelectorAll('button[title*="close" i], button[aria-label*="close" i]')
          ).filter((b) => b.getBoundingClientRect().width > 0).length;
          const midHash = (() => {
            let h = 2166136261;
            const s = txt.slice(0, 6000);
            for (let i = 0; i < s.length; i += 2) {
              h ^= s.charCodeAt(i);
              h = Math.imul(h, 16777619);
            }
            const mediaCount = document.querySelectorAll("img, svg, canvas, video").length;
            return `${h >>> 0}:${mediaCount}`;
          })();
          return { url: window.location.href, len: txt.length, sig: `${txt.slice(0, 180)}::${txt.slice(-180)}`, midHash, heads, activeTitle, dialogs: openDialogs.length + activeWins, openMenus, closeBtns };
        })
        .catch(() => null);
      if (!beforeSnap) continue;

      const beforeErrCount = consoleErrors.length + failedRequests.length;
      const beforeElFlags = await loc
        .evaluate(
          (el) => ({
            sel: el.getAttribute("aria-selected"),
            stateSig: [
              el.getAttribute("aria-selected") || "",
              el.getAttribute("aria-expanded") || "",
              el.getAttribute("aria-pressed") || "",
              el.getAttribute("aria-current") || "",
              el.getAttribute("aria-checked") || "",
              el.getAttribute("data-state") || "",
              String(el.className || "").slice(0, 80),
            ].join("|"),
          }),
          undefined,
          { timeout: 150 }
        )
        .catch(() => ({ sel: null, stateSig: "" }));
      const beforeAriaSelected = beforeElFlags.sel;
      const elementHrefHint = await loc
        .evaluate(
          (el) => {
            window.__ssLastOpened = null;
            window.__ssLastAnchorClick = null;
            const a = el.matches("a[href]") ? el : el.querySelector("a[href]") || el.closest("a[href]");
            return a?.href || el.getAttribute("data-url") || el.getAttribute("data-href") || "";
          },
          undefined,
          { timeout: 600 }
        )
        .catch(() => "");
      const skipPopupSpy = item.isDockApp && !item.href;
      const popupPromise = skipPopupSpy
        ? Promise.resolve(null)
        : desktopContext.waitForEvent("page", { timeout: 240 }).catch(() => null);

      let hoverFeedback = undefined;
      let focusVisible = undefined;
      let hoverOpenedDropdown = false;
      const maxHoverProbeCount = isRenderEnv ? 4 : 10;
      if (item.kind !== "route" && Date.now() < aToZDeadline - 12000 && aToZItems.length < maxHoverProbeCount) {
        try {
          const preStyle = await loc
            .evaluate((el) => {
              const s = window.getComputedStyle(el);
              return { cursor: s.cursor, bg: s.backgroundColor, color: s.color, transform: s.transform, shadow: s.boxShadow, border: s.borderColor, opacity: s.opacity };
            }, undefined, { timeout: 360 })
            .catch(() => null);
          if (preStyle) {
            await loc.hover({ timeout: 280, force: true }).catch(() => {});
            const postHover = await loc
              .evaluate((el) => {
                const s = window.getComputedStyle(el);
                const openCount = Array.from(
                  document.querySelectorAll('[role="menu"], [role="listbox"], [data-state="open"], [aria-expanded="true"], nav ul ul, .w-dropdown-list.w--open, .w--open')
                ).filter((m) => {
                  const mr = m.getBoundingClientRect();
                  const mst = window.getComputedStyle(m);
                  return mr.width > 40 && mr.height > 20 && mst.display !== "none" && mst.visibility !== "hidden" && parseFloat(mst.opacity || "1") > 0.1;
                }).length;
                return { cursor: s.cursor, bg: s.backgroundColor, color: s.color, transform: s.transform, shadow: s.boxShadow, border: s.borderColor, opacity: s.opacity, openCount };
              }, undefined, { timeout: 360 })
              .catch(() => null);
            if (postHover) {
              hoverFeedback =
                postHover.cursor === "pointer" ||
                postHover.bg !== preStyle.bg ||
                postHover.color !== preStyle.color ||
                postHover.transform !== preStyle.transform ||
                postHover.shadow !== preStyle.shadow ||
                postHover.border !== preStyle.border ||
                postHover.opacity !== preStyle.opacity;
              if (postHover.openCount > (beforeSnap.openMenus || 0)) {
                hoverOpenedDropdown = true;
              }
            }
            focusVisible = await loc
              .evaluate((el, baseShadow) => {
                el.focus({ preventScroll: true });
                const fs = window.getComputedStyle(el);
                return (fs.outlineStyle !== "none" && parseFloat(fs.outlineWidth || "0") >= 1) || fs.boxShadow !== baseShadow;
              }, preStyle.shadow, { timeout: 200 })
              .catch(() => false);
            if (hoverOpenedDropdown) {
              await page.mouse.move(2, 2).catch(() => {});
              await page.waitForTimeout(80);
            }
          }
        } catch {}
      }

      const clickT0 = Date.now();
      let clickErr = "";
      if (item.isDockApp || item.kind === "app") {
        // Pre-close any leftover OS window or dialog before triggering next dock app
        await page
          .evaluate((baseTitle) => {
            const closeElInside = (container) => {
              const btn = container.querySelector(
                'button[aria-label*="close" i], button[title*="close" i], [data-action="close"], .window-control-close, .close-btn, button.bg-red-500, .window-header button:first-child, .titlebar button:first-child, header button[class*="red" i]'
              );
              if (btn) { btn.click(); return true; }
              return false;
            };
            document.querySelectorAll(".app-window, [data-window], .os-window").forEach((win) => {
              const title = (win.querySelector(".window-title, .titlebar, header")?.textContent || "").replace(/\s+/g, " ").trim();
              if (!baseTitle || title !== baseTitle) closeElInside(win);
            });
            document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]').forEach((dlg) => closeElInside(dlg));
          }, baselineActiveWinTitle)
          .catch(() => {});
        const clickedInDom = await page
          .evaluate((probeAttr) => {
            const el = document.querySelector(`[data-ss-probe="${probeAttr}"]`);
            if (!el) return false;
            try { el.scrollIntoView({ block: "center", inline: "center" }); } catch {}
            el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
            if (typeof el.click === "function") el.click();
            return true;
          }, item.probeKey)
          .catch(() => false);
        // Also try native Playwright force-click fallback if DOM dispatch failed
        if (!clickedInDom) {
          try {
            await loc.click({ force: true, timeout: 450 });
          } catch {
            clickErr = "Control is covered or did not respond cleanly within timeout";
          }
        }
      } else if (item.kind === "route") {
        try {
          await loc.click({ timeout: 850 });
        } catch {
          try {
            await loc.click({ timeout: 650, force: true });
          } catch {
            const clickedRouteDom = await page
              .evaluate((probeAttr) => {
                const el = document.querySelector(`[data-ss-probe="${probeAttr}"]`);
                if (!el) return false;
                try { el.scrollIntoView({ block: "center", inline: "center" }); } catch {}
                el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
                if (typeof el.click === "function") el.click();
                return true;
              }, item.probeKey)
              .catch(() => false);
            if (!clickedRouteDom) {
              clickErr = "Navigation link could not be clicked (covered or offscreen)";
            }
          }
        }
      } else {
        try {
          await loc.click({ force: true, timeout: 850 });
        } catch {
          const clickedBtnDom = await page
            .evaluate((probeAttr) => {
              const el = document.querySelector(`[data-ss-probe="${probeAttr}"]`);
              if (!el) return false;
              try { el.scrollIntoView({ block: "center", inline: "center" }); } catch {}
              el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
              el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
              if (typeof el.click === "function") el.click();
              return true;
            }, item.probeKey)
            .catch(() => false);
          if (!clickedBtnDom) {
            clickErr = "Button did not respond within timeout (likely animated or covered)";
          }
        }
      }

      await page.waitForTimeout(item.isPrimaryMode ? 240 : item.isDockApp ? 220 : 140);
      if ((item.isDockApp || item.kind === "app") && !clickErr) {
        const afterWinCount = await page.evaluate(() => document.querySelectorAll(".app-window.active, .app-window, [role='dialog'], dialog[open]").length).catch(() => 0);
        if (afterWinCount < beforeSnap.dialogs) {
          await page
            .evaluate((probeAttr) => {
              const el = document.querySelector(`[data-ss-probe="${probeAttr}"]`);
              el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
              if (el && typeof el.click === "function") el.click();
            }, item.probeKey)
            .catch(() => {});
          await page.waitForTimeout(240);
        }
      }
      if (item.kind === "route" && page.url() === beforeSnap.url) {
        await page.waitForURL((u) => u.toString() !== beforeSnap.url, { timeout: 750 }).catch(() => {});
      }
      if (page.url() !== beforeSnap.url) {
        await page.waitForLoadState("domcontentloaded", { timeout: 1400 }).catch(() => {});
      }
      const settleInfo = await Promise.race([
        waitForInteractiveSettle(item.isDockApp || item.kind === "app" || item.kind === "route" ? 2400 : 1100),
        new Promise((resolve) => setTimeout(() => resolve({ sawLoaderFlash: false, settleTimeMs: 2400 }), 2500)),
      ]);
      const latencyMs = Math.max(15, Date.now() - clickT0);
      if (clickErr) consecutiveStalls++;
      else consecutiveStalls = 0;
      const popupPage = skipPopupSpy
        ? null
        : await Promise.race([
            popupPromise,
            new Promise((resolve) => setTimeout(() => resolve(null), 50)),
          ]);
      const spyOpened = await page
        .evaluate(() => ({
          opened: window.__ssLastOpened?.url || "",
          anchorHref: window.__ssLastAnchorClick?.href || "",
          anchorTarget: window.__ssLastAnchorClick?.target || "",
        }))
        .catch(() => ({ opened: "", anchorHref: "", anchorTarget: "" }));

      const detectedExternalUrl = (() => {
        const cand =
          popupPage?.url() ||
          spyOpened.opened ||
          (spyOpened.anchorHref && (!spyOpened.anchorHref.startsWith(parsed.origin) || spyOpened.anchorTarget === "_blank")
            ? spyOpened.anchorHref
            : "") ||
          (elementHrefHint && !elementHrefHint.startsWith(parsed.origin) && /^https?:/i.test(elementHrefHint)
            ? elementHrefHint
            : "");
        return cand && /^https?:/i.test(cand) ? cand : "";
      })();

      if (popupPage || detectedExternalUrl) {
        const extTargetUrl = detectedExternalUrl || popupPage?.url() || "";
        if (popupPage) {
          await popupPage.close().catch(() => {});
        }
        let okExt = true;
        let extStatus = 200;
        if (extTargetUrl) {
          if (/\b(résumé|resume|cv)\b|\.pdf(?:$|[?#])/i.test(`${item.label} ${extTargetUrl}`) && !discoveredResumeUrl) {
            discoveredResumeUrl = extTargetUrl;
          }
          try {
            let extRes = await safeWorkerFetch(extTargetUrl, {
              method: "HEAD",
              signal: AbortSignal.timeout(1600),
              headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeChecker/1.0)" },
            });
            if (extRes.status === 405) {
              extRes = await safeWorkerFetch(extTargetUrl, {
                method: "GET",
                signal: AbortSignal.timeout(1600),
                headers: { "User-Agent": "Mozilla/5.0 (compatible; SiteScopeChecker/1.0)" },
              });
            }
            extStatus = extRes.status;
            okExt = extStatus < 400 || !isBrokenExternalResponse(extTargetUrl, extStatus, extRes.headers.get("cf-mitigated"));
          } catch {}
        }
        aToZItems.push({
          label: item.label,
          kind: item.kind,
          outcome: okExt ? "external_tab" : "error",
          detail: extTargetUrl
            ? okExt
              ? `Opened external tab → ${extTargetUrl.slice(0, 72)} (HTTP ${extStatus})`
              : `External tab returned HTTP ${extStatus} (${extTargetUrl.slice(0, 68)})`
            : "Opened external browser tab",
          urlAfter: extTargetUrl || undefined,
          responsive: okExt,
          latencyMs,
          missingA11yLabel: item.missingA11yLabel,
        });
        continue;
      }

      const afterSnap = await page
        .evaluate(() => {
          const txt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
          const heads = Array.from(document.querySelectorAll("h1, h2, h3"))
            .map((h) => h.innerText?.trim())
            .filter(Boolean);
          const links = Array.from(document.querySelectorAll("a[href]")).map((a) => ({
            href: a.getAttribute("href") || "",
            text: (a.innerText || "").replace(/\s+/g, " ").trim(),
          }));
          const openDialogs = Array.from(
            document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
          ).filter((d) => {
            const rect = d.getBoundingClientRect();
            const st = window.getComputedStyle(d);
            return rect.width > 0 && rect.height > 0 && st.display !== "none" && st.visibility !== "hidden";
          });
          const activeEl = document.querySelector(".app-window.active") || openDialogs[openDialogs.length - 1] || null;
          const activeTitle =
            (
              activeEl?.querySelector(".window-title")?.textContent ||
              activeEl?.querySelector(".titlebar, header, h1, h2, h3")?.textContent ||
              ""
            )
              .replace(/\s+/g, " ")
              .trim();
          const activeWinText = (activeEl?.textContent || "").replace(/\s+/g, " ").trim();
          const activeWins = document.querySelectorAll(".app-window").length;
          const openMenus = Array.from(
            document.querySelectorAll('[role="menu"], [role="listbox"], [data-state="open"], [aria-expanded="true"], nav ul ul, .w-dropdown-list.w--open, .w--open, [class*="dropdown" i][class*="open" i]')
          ).filter((m) => {
            const mr = m.getBoundingClientRect();
            const mst = window.getComputedStyle(m);
            return mr.width > 40 && mr.height > 20 && mst.display !== "none" && mst.visibility !== "hidden" && parseFloat(mst.opacity || "1") > 0.1;
          }).length;
          const closeBtns = Array.from(
            document.querySelectorAll('button[title*="close" i], button[aria-label*="close" i]')
          ).filter((b) => b.getBoundingClientRect().width > 0).length;
          const openWindowTitles = Array.from(document.querySelectorAll('.app-window, [data-window], .os-window'))
            .map((w) => (w.querySelector('.window-title, .titlebar, header')?.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          const midHash = (() => {
            let h = 2166136261;
            const s = txt.slice(0, 6000);
            for (let i = 0; i < s.length; i += 2) {
              h ^= s.charCodeAt(i);
              h = Math.imul(h, 16777619);
            }
            const mediaCount = document.querySelectorAll("img, svg, canvas, video").length;
            return `${h >>> 0}:${mediaCount}`;
          })();
          return { url: window.location.href, len: txt.length, sig: `${txt.slice(0, 180)}::${txt.slice(-180)}`, midHash, headsJoined: heads.slice(0, 6).join("|"), headings: heads.slice(0, 10), links: links.slice(0, 20), txtSample: txt.slice(0, 3200), activeTitle: activeTitle.slice(0, 70), activeWinText: activeWinText.slice(0, 2400), dialogs: openDialogs.length + activeWins, openMenus, closeBtns, openWindowTitles };
        })
        .catch(() => null);

      const afterErrCount = consoleErrors.length + failedRequests.length;
      const sameOriginUrl = afterSnap && afterSnap.url === beforeSnap.url;
      const afterElStateSig = sameOriginUrl
        ? await loc
            .evaluate(
              (el) =>
                [
                  el.getAttribute("aria-selected") || "",
                  el.getAttribute("aria-expanded") || "",
                  el.getAttribute("aria-pressed") || "",
                  el.getAttribute("aria-current") || "",
                  el.getAttribute("aria-checked") || "",
                  el.getAttribute("data-state") || "",
                  String(el.className || "").slice(0, 80),
                ].join("|"),
              undefined,
              { timeout: 150 }
            )
            .catch(() => beforeElFlags.stateSig)
        : beforeElFlags.stateSig;

      let outcome = "no_op";
      let detail = "Clicked without observable URL, dialog, or text change";
      let responsive = false;
      let newHeading;
      let textDelta = 0;
      let itemImageKey;

      let itemIntel = null;
      if (clickErr && (!afterSnap || (afterSnap.url === beforeSnap.url && afterSnap.sig === beforeSnap.sig))) {
        outcome = "error";
        detail = `Click blocked or failed (${clickErr})`;
      } else if (afterErrCount > beforeErrCount && afterSnap && afterSnap.url === beforeSnap.url && afterSnap.dialogs <= beforeSnap.dialogs) {
        outcome = "error";
        detail = "Triggered a console or network >=400 error on click";
      } else if (afterSnap) {
        textDelta = Math.max(0, afterSnap.len - beforeSnap.len);
        newHeading =
          afterSnap.activeTitle && afterSnap.activeTitle !== beforeSnap.activeTitle
            ? afterSnap.activeTitle
            : afterSnap.headings.find((h) => !baselineHeadingSet.has(h)) || afterSnap.headings[0];

        const needResumeModalProbe =
          item.isResume || !discoveredResumeUrl || /resume|cv|pdf|notepad|guide/i.test(item.label);
        const modalResumeProbe = needResumeModalProbe
          ? await page
              .evaluate((baseOrigin) => {
                const activeWin = document.querySelector(".app-window.active");
                const modalEls = activeWin
                  ? [activeWin]
                  : Array.from(
                      document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
                    ).filter((d) => {
                      const rect = d.getBoundingClientRect();
                      const st = window.getComputedStyle(d);
                      return rect.width > 0 && rect.height > 0 && st.display !== "none" && st.visibility !== "hidden";
                    });
                const modalText = modalEls.map((m) => m.textContent || m.innerText || "").join(" ").replace(/\s+/g, " ").trim();
                const pdfUrls = [];
                const pdfLinks = Array.from(document.querySelectorAll("iframe[src], embed[src], object[data], a[href]"))
                  .filter((el) => {
                    const u = el.getAttribute("href") || el.getAttribute("src") || el.getAttribute("data") || "";
                    const txt = el.innerText || "";
                    return /\.pdf(?:$|[?#])/i.test(u) || /drive\.google\.com\/file/i.test(u) || /\b(download resume|download pdf|view pdf|resume pdf)\b/i.test(`${u} ${txt}`);
                  });
                for (const el of pdfLinks) {
                  const rawAttr = el.getAttribute("href") || el.getAttribute("src") || el.getAttribute("data") || "";
                  if (rawAttr) {
                    try {
                      pdfUrls.push(new URL(rawAttr, window.location.href).toString());
                    } catch {}
                  }
                }
                const filenameMatches = modalText.match(/\b([A-Za-z0-9_.-]{3,80}\.pdf)\b/gi) || [];
                for (const fn of filenameMatches) {
                  try {
                    pdfUrls.push(new URL(`/${fn.replace(/^\/+/, "")}`, baseOrigin).toString());
                  } catch {}
                }
                return { modalText, pdfUrl: pdfUrls[0] || "", pdfUrls: Array.from(new Set(pdfUrls)) };
              }, parsed.origin)
              .catch(() => ({ modalText: "", pdfUrl: "", pdfUrls: [] }))
          : { modalText: "", pdfUrl: "", pdfUrls: [] };
        const rawDialogTxt = modalResumeProbe.modalText || afterSnap.activeWinText;
        for (const u of modalResumeProbe.pdfUrls) candidatePdfUrls.add(u);
        if (modalResumeProbe.pdfUrl && !discoveredResumeUrl) {
          discoveredResumeUrl = modalResumeProbe.pdfUrl;
        }
        if (item.isResume) {
          if (!downloadedPdfText) {
            const dlTrigger = page
              .locator(
                '.app-window.active a[download], .app-window.active button[aria-label*="Download" i], .app-window.active button:has-text("Download PDF"), .app-window.active a:has-text("Download PDF"), [role="dialog"] button[aria-label*="Download" i], [role="dialog"] a:has-text("Download")'
              )
              .first();
            if (await dlTrigger.isVisible().catch(() => false)) {
              const [dl] = await Promise.all([
                page.waitForEvent("download", { timeout: 1400 }).catch(() => null),
                dlTrigger.evaluate((el) => el.click(), undefined, { timeout: 800 }).catch(() => null),
              ]);
              if (dl) {
                try {
                  const stream = await dl.createReadStream();
                  if (stream) {
                    const chunks = [];
                    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
                    const bytes = new Uint8Array(Buffer.concat(chunks));
                    const extracted = await extractPdfTextSafe(bytes);
                    const parsedPdf = String(extracted.text || "").replace(/\s+/g, " ").trim().slice(0, 12000);
                    if (parsedPdf.length >= 60) {
                      downloadedPdfText = parsedPdf;
                      downloadedPdfUrl = dl.url()?.startsWith("http")
                        ? dl.url()
                        : `${parsed.origin}/${dl.suggestedFilename()}`;
                    }
                  }
                } catch {}
              }
            }
          }

          const freshResumeChunks = (rawDialogTxt || afterSnap.txtSample)
            .split(/(?<=[.!?])\s+|\n+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 6 && !baselineLines.has(s));
          const cleanedModal = (rawDialogTxt.length >= 120
            ? rawDialogTxt
            : freshResumeChunks.join(" ").length >= 100
              ? freshResumeChunks.join(" ")
              : afterSnap.txtSample)
            .replace(/Preview\s*[—–-]\s*[A-Za-z0-9_.-]+\.pdf/gi, "")
            .replace(/\bPage \d+\s*\/\s*\d+\b/gi, "")
            .replace(/\bDownload PDF\b/gi, "")
            .replace(/\s+/g, " ")
            .trim();
          if (cleanedModal.length > resumeModalText.length) {
            resumeModalText = cleanedModal.slice(0, 8000);
          }
          if (afterSnap.url !== beforeSnap.url && !discoveredResumeUrl) {
            discoveredResumeUrl = afterSnap.url;
          }
        }

        for (const h of afterSnap.headings) aggregatedHeadings.add(h);
        for (const l of afterSnap.links) aggregatedLinks.push(l);
        if (afterSnap.url !== beforeSnap.url) {
          aggregatedTexts.push(
            `[Mode/Route "${item.label}" -> ${afterSnap.url}] ${afterSnap.headings.slice(0, 6).join(" · ")}: ${afterSnap.txtSample.slice(0, 1200)}`
          );
        } else if (afterSnap.activeWinText && afterSnap.activeTitle !== beforeSnap.activeTitle) {
          aggregatedTexts.push(`[App "${afterSnap.activeTitle || item.label}"] ${afterSnap.activeWinText.slice(0, 900)}`);
        }

        const candidateSource = rawDialogTxt || afterSnap.txtSample;
        if (candidateSource) {
          const freshParts = candidateSource
            .split(/(?<=[.!?])\s+|\n+/)
            .map((s) => s.trim())
            .filter((s) => s.length >= 6 && !baselineLines.has(s) && !seenNewChunks.has(s));
          for (const part of freshParts) {
            seenNewChunks.add(part);
            aggregatedTexts.push(part);
          }
          if (freshParts.length === 0 && afterSnap.sig !== beforeSnap.sig) {
            const compact = candidateSource.slice(0, 320);
            if (!seenNewChunks.has(compact)) {
              seenNewChunks.add(compact);
              aggregatedTexts.push(compact);
            }
          }
        }

        const windowOpened =
          afterSnap.dialogs > beforeSnap.dialogs ||
          (afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0) ||
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle);
        const modalVisualSig = `${afterSnap.url}::${item.label}::${afterSnap.activeTitle || ""}::${afterSnap.activeWinText.slice(0, 80)}`;

        const cleanTitleChip = newHeading
          ? newHeading.length <= 44
            ? newHeading
            : newHeading.slice(0, 44).replace(/\s+\S*$/, "") || newHeading.slice(0, 44)
          : "";

        if (afterSnap.url !== beforeSnap.url) {
          outcome = "navigated";
          responsive = true;
          detail = `Switched to ${afterSnap.url.slice(0, 80)}${cleanTitleChip ? ` · "${cleanTitleChip}"` : ""} (${afterSnap.len} chars)`;
          if (!journeyPages.includes(afterSnap.url)) journeyPages.push(afterSnap.url);
          itemImageKey = await recordAtoZScreenshot(`nav:${item.label}:${afterSnap.url}`);
        } else if (windowOpened || hoverOpenedDropdown) {
          outcome = "opened_view";
          responsive = true;
          const modalCharsCount = Math.max(
            afterSnap.activeWinText.length,
            item.isResume ? Math.max(downloadedPdfText.length, resumeModalText.length) : 0,
            afterSnap.len
          );
          detail = hoverOpenedDropdown
            ? `Opened dropdown/popover menu on hover (${afterSnap.openMenus || 1} active panel)`
            : `Opened window (${afterSnap.activeTitle || cleanTitleChip || "interactive view"} · ${modalCharsCount} chars)`;
          if (!seenWindowSigs.has(modalVisualSig)) {
            seenWindowSigs.add(modalVisualSig);
            itemImageKey = await recordAtoZScreenshot(`dlg:${item.label}:${modalVisualSig}`);
          }
        } else if (
          afterSnap.headsJoined !== beforeSnap.heads ||
          afterSnap.sig !== beforeSnap.sig ||
          afterSnap.midHash !== beforeSnap.midHash ||
          Math.abs(afterSnap.len - beforeSnap.len) > 12 ||
          afterElStateSig !== beforeElFlags.stateSig
        ) {
          outcome = "switched_state";
          responsive = true;
          detail = `Updated view (${cleanTitleChip || `${afterSnap.len} chars visible`})`;
        } else if (beforeAriaSelected === "true") {
          outcome = "switched_state";
          responsive = true;
          detail = "Active tab/slide already selected (aria-selected=true verified)";
        } else if ((item.isDockApp || item.kind === "app") && Array.isArray(afterSnap.openWindowTitles) && afterSnap.openWindowTitles.length > 0) {
          const words = item.label.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
          const matchedOpen = afterSnap.openWindowTitles.find((t) => words.some((w) => t.toLowerCase().includes(w)));
          if (matchedOpen) {
            outcome = "opened_view";
            responsive = true;
            detail = `Verified active desktop window (${matchedOpen})`;
          }
        }

        if (responsive && !itemImageKey && !seenWindowSigs.has(modalVisualSig)) {
          seenWindowSigs.add(modalVisualSig);
          itemImageKey = await recordAtoZScreenshot(`${item.kind}:${item.label}:${afterSnap.url}:${afterSnap.sig}`);
        }

        if (responsive && !capturedProjectShot && (item.kind === "app" || item.kind === "tab")) {
          images.desktopproject = itemImageKey ? images[itemImageKey] : images.desktop20;
          capturedProjectShot = true;
        } else if (responsive && capturedProjectShot && !capturedDeepShot && aToZItems.length >= 2) {
          images.desktop30 = itemImageKey ? images[itemImageKey] : images.desktopproject;
          images.desktopcase = images.desktop30;
          capturedDeepShot = true;
        }

        itemIntel = buildAtoZCardIntelligence({
          label: item.label,
          kind: item.kind,
          outcome,
          afterTitle: afterSnap.activeTitle,
          newHeading: cleanTitleChip || newHeading,
          textDelta,
          urlAfter: afterSnap.url !== beforeSnap.url ? afterSnap.url : undefined,
          hitboxPx: item.hitboxPx,
          hoverFeedback,
          focusVisible,
          missingA11yLabel: item.missingA11yLabel,
          settleTimeMs: settleInfo?.settleTimeMs,
          sawLoaderFlash: settleInfo?.sawLoaderFlash,
          linksCount: afterSnap.links?.length || 0,
          activeSnippet: (rawDialogTxt || afterSnap.activeWinText || "").slice(0, 140),
        });
      }

      const finalIntel =
        itemIntel ||
        buildAtoZCardIntelligence({
          label: item.label,
          kind: item.kind,
          outcome,
          hitboxPx: item.hitboxPx,
          hoverFeedback,
          focusVisible,
          missingA11yLabel: item.missingA11yLabel,
        });

      aToZItems.push({
        label: item.label,
        kind: item.kind,
        outcome,
        detail: finalIntel.whatChanged || detail,
        whatChanged: finalIntel.whatChanged,
        aiInsight: finalIntel.aiInsight,
        uxVerdict: finalIntel.uxVerdict,
        settleTimeMs: settleInfo?.settleTimeMs,
        urlAfter: afterSnap?.url && afterSnap.url !== beforeSnap.url ? afterSnap.url : undefined,
        responsive,
        latencyMs,
        textDelta,
        newHeading: newHeading?.slice(0, 64),
        imageKey: itemImageKey,
        beforeImageKey: itemImageKey ? "desktop10" : undefined,
        missingA11yLabel: item.missingA11yLabel,
        boundsPct: item.boundsPct,
        hitboxPx: item.hitboxPx,
        hoverFeedback,
        focusVisible,
        selector: item.selector,
        suggestedFix: buildButtonSuggestedFix({ label: item.label, selector: item.selector, outcome, hitboxPx: item.hitboxPx, hoverFeedback, focusVisible, missingA11yLabel: item.missingA11yLabel }),
      });

      const openedFreshView =
        Boolean(afterSnap) &&
        (afterSnap.dialogs > beforeSnap.dialogs ||
          (afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0) ||
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle) ||
          outcome === "opened_view" ||
          outcome === "switched_state" ||
          outcome === "navigated");

      if (
        isFullAtoZ &&
        responsive &&
        openedFreshView &&
        !item.isUtility &&
        nestedSubScreensTested < 20 &&
        nestedViewsExplored < 8 &&
        Date.now() < aToZDeadline - 10000 &&
        sameOriginUrl
      ) {
        const subDiscovery = await page
          .evaluate(({ parentLabel, didNavigate, baseHref }) => {
            const pWords = parentLabel
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((w) => w.length >= 3);
            const scopeCandidates = Array.from(
              document.querySelectorAll(
                '.app-window.active, .window.active, [data-window].active, .os-window.active, [role="dialog"], dialog[open], [aria-modal="true"], [data-radix-popper-content-wrapper], [role="menu"], .w-dropdown-list.w--open, details[open], [data-state="open"], [role="tabpanel"]:not([hidden]), .app-window, .window, [data-window], .os-window, [class*="modal" i][class*="open" i], [class*="drawer" i][class*="open" i]'
              )
            ).filter((d) => {
              const rect = d.getBoundingClientRect();
              const st = window.getComputedStyle(d);
              return (
                rect.width > 80 &&
                rect.height > 40 &&
                st.display !== "none" &&
                st.visibility !== "hidden" &&
                st.opacity !== "0"
              );
            });

            scopeCandidates.sort((a, b) => {
              const scoreEl = (el) => {
                const st = window.getComputedStyle(el);
                const z = Math.min(200, Math.max(0, parseInt(st.zIndex || "0", 10) || 0));
                const isExplicitTop =
                  el.matches('.app-window.active, .window.active, [data-window].active, .os-window.active, [role="dialog"], dialog[open], [aria-modal="true"], [role="menu"], [data-radix-popper-content-wrapper], .w-dropdown-list.w--open')
                    ? 500
                    : 0;
                const txt = (el.innerText || "").slice(0, 180).toLowerCase();
                const nameMatch = pWords.some((w) => txt.includes(w)) ? 120 : 0;
                return isExplicitTop + nameMatch + z;
              };
              return scoreEl(b) - scoreEl(a);
            });

            const container =
              scopeCandidates[0] ||
              (didNavigate && window.location.href !== baseHref
                ? document.querySelector("main") || document.body
                : null);
            if (!container) return { baselineContainerSig: "", subControls: [] };

            const rawContainerTxt = (container.innerText || "").replace(/\s+/g, " ").trim();
            const baselineContainerSig = `${rawContainerTxt.length}:${rawContainerTxt.slice(0, 180)}::${rawContainerTxt.slice(-180)}`;

            const candidates = Array.from(
              container.querySelectorAll(
                'button, [role="tab"], [role="button"], [role="menuitem"], [role="switch"], summary, [data-tab], [aria-controls], a[href]'
              )
            );

            candidates.sort((a, b) => {
              const aIsLink = a.tagName === "A" && !(a.getAttribute("href") || "").startsWith("#") ? 1 : 0;
              const bIsLink = b.tagName === "A" && !(b.getAttribute("href") || "").startsWith("#") ? 1 : 0;
              return aIsLink - bIsLink;
            });

            document.querySelectorAll("[data-ss-sub]").forEach((e) => e.removeAttribute("data-ss-sub"));
            const seenSubLabels = new Set();
            const out = [];
            for (const c of candidates) {
              if (c.disabled) continue;
              if (
                c.classList.contains("window-control") ||
                Boolean(c.closest(".window-controls, .mac-traffic-lights, .ubuntu-window-controls, [data-window-control]"))
              ) {
                continue;
              }
              const r = c.getBoundingClientRect();
              if (r.width < 12 || r.height < 12) continue;
              const cst = window.getComputedStyle(c);
              if (cst.display === "none" || cst.visibility === "hidden" || cst.opacity === "0") continue;
              const ariaSubMeta = `${c.getAttribute("aria-label") || ""} ${c.getAttribute("title") || ""}`.trim();
              const lbl = (c.innerText || ariaSubMeta)
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 38);
              if (
                !lbl ||
                /^(close|×|✕|✖|x|dismiss|cancel|minimize|minimise|maximize|maximise|restore|fullscreen|full screen|sign out|log out|logout|–|—|−|-|□|❐|⬜|🗕|🗖|🗗|\+|_)+$/i.test(lbl) ||
                /\b(close window|minimize|minimise|maximize|maximise|restore window)\b/i.test(`${lbl} ${ariaSubMeta}`) ||
                lbl.toLowerCase() === parentLabel.toLowerCase()
              ) {
                continue;
              }
              const hrefVal = (c.getAttribute("href") || "").trim();
              if (/^(mailto:|tel:|javascript:)/i.test(hrefVal)) continue;
              if (seenSubLabels.has(lbl.toLowerCase())) continue;
              seenSubLabels.add(lbl.toLowerCase());
              const idx = out.length;
              c.setAttribute("data-ss-sub", String(idx));
              const cTag = c.tagName.toLowerCase();
              const ariaSub = c.getAttribute("aria-label");
              const sel = c.id
                ? `${cTag}#${c.id.slice(0, 28)}`
                : ariaSub
                  ? `${cTag}[aria-label="${ariaSub.slice(0, 24)}"]`
                  : cTag;
              out.push({ idx, label: lbl, selector: sel });
              if (out.length >= 2) break;
            }
            return { baselineContainerSig, subControls: out };
          }, { parentLabel: item.label, didNavigate: afterSnap?.url !== beforeSnap.url, baseHref: normalizedUrl })
          .catch(() => ({ baselineContainerSig: "", subControls: [] }));

        let exploredAnyForView = false;
        let prevSubSig = subDiscovery.baselineContainerSig;

          for (const sub of subDiscovery.subControls) {
            if (Date.now() > aToZDeadline - 4000 || nestedSubScreensTested >= 20) break;
          const subLoc = page.locator(`[data-ss-sub="${sub.idx}"]`).first();
          if (!(await subLoc.isVisible().catch(() => false))) continue;
          const subPreUrl = page.url();
          const subPreFlags = await page
            .evaluate((subIdx) => {
              const el = document.querySelector(`[data-ss-sub="${subIdx}"]`);
              return {
                sel: el?.getAttribute("aria-selected") ?? null,
                exp: el?.getAttribute("aria-expanded") ?? null,
                st: el?.getAttribute("data-state") ?? null,
              };
            }, sub.idx)
            .catch(() => ({ sel: null, exp: null, st: null }));
          const subT0 = Date.now();
          await subLoc.click({ timeout: 900, force: true }).catch(() => {});
          await page.waitForTimeout(160);
          const subPostSnap = await page
            .evaluate((subIdx) => {
              const txt = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
              const activeBox = document.querySelector(
                '.app-window.active, .window.active, .window, [role="dialog"], dialog[open], [aria-modal="true"], [data-radix-popper-content-wrapper], [role="menu"], [role="tabpanel"]:not([hidden])'
              );
              const cTxt = (activeBox?.innerText || txt).replace(/\s+/g, " ").trim();
              const cSig = `${cTxt.length}:${cTxt.slice(0, 180)}::${cTxt.slice(-180)}`;
              const h =
                (
                  activeBox?.querySelector("h1, h2, h3, .window-title") ||
                  document.querySelector('[role="dialog"] h2, [role="dialog"] h3, h1, h2')
                )?.textContent
                  ?.replace(/\s+/g, " ")
                  .trim() || "";
              const subEl = document.querySelector(`[data-ss-sub="${subIdx}"]`);
              return {
                url: window.location.href,
                len: txt.length,
                sig: `${txt.slice(0, 160)}::${txt.slice(-160)}`,
                cSig,
                h,
                sel: subEl?.getAttribute("aria-selected") ?? null,
                exp: subEl?.getAttribute("aria-expanded") ?? null,
                st: subEl?.getAttribute("data-state") ?? null,
              };
            }, sub.idx)
            .catch(() => null);
            if (subPostSnap) {
              const stateFlipped =
                subPostSnap.sel !== subPreFlags.sel ||
                subPostSnap.exp !== subPreFlags.exp ||
                subPostSnap.st !== subPreFlags.st;
              const subChanged =
                subPostSnap.url !== subPreUrl ||
                subPostSnap.cSig !== prevSubSig ||
                subPostSnap.sig !== afterSnap?.sig ||
                stateFlipped;
              prevSubSig = subPostSnap.cSig;
              const subOutcome =
                subPostSnap.url !== subPreUrl
                  ? "navigated"
                  : subChanged
                    ? stateFlipped
                      ? "switched_state"
                      : "opened_view"
                    : "no_op";
              const subShotKey = subChanged
                ? await recordAtoZScreenshot(
                    `sub:${item.label}:${sub.label}:${subPostSnap.cSig}:${subPostSnap.sig}`
                  )
                : undefined;
              const subIntel = buildAtoZCardIntelligence({
                label: sub.label,
                kind: "button",
                outcome: subOutcome,
                afterTitle: subPostSnap.h,
                newHeading: subPostSnap.h,
                urlAfter: subPostSnap.url !== subPreUrl ? subPostSnap.url : undefined,
                parentApp: item.label,
              });
              aToZItems.push({
                label: sub.label,
                kind: "button",
                outcome: subOutcome,
                detail: subIntel.whatChanged,
                whatChanged: subIntel.whatChanged,
                aiInsight: subIntel.aiInsight,
                uxVerdict: subIntel.uxVerdict,
                urlAfter: subPostSnap.url !== subPreUrl ? subPostSnap.url : undefined,
                responsive: subChanged,
                latencyMs: Math.max(15, Date.now() - subT0),
                imageKey: subShotKey,
                beforeImageKey: itemImageKey || "desktop10",
                newHeading: subPostSnap.h?.slice(0, 60) || undefined,
                parentApp: item.label,
                selector: sub.selector,
              });
            nestedSubScreensTested++;
            exploredAnyForView = true;
            if (subPostSnap.url !== normalizedUrl) break;
          }
        }
        if (exploredAnyForView) nestedViewsExplored++;
      }

      if (
        afterSnap &&
        (afterSnap.dialogs > beforeSnap.dialogs ||
          (afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0) ||
          afterSnap.closeBtns > beforeSnap.closeBtns ||
          (Boolean(afterSnap.activeTitle) && afterSnap.activeTitle !== beforeSnap.activeTitle))
      ) {
        await page
          .evaluate((baseTitle) => {
            const closeElInside = (container) => {
              const closeBtn = container.querySelector(
                'button[aria-label*="close" i], button[title*="close" i], [data-action="close"], .window-control-close, .close-btn, button.bg-red-500, .window-header button:first-child, .titlebar button:first-child, header button[class*="red" i]'
              );
              if (closeBtn) { closeBtn.click(); return true; }
              return false;
            };
            document.querySelectorAll(".app-window, [data-window], .os-window").forEach((win) => {
              const title = (win.querySelector(".window-title, .titlebar, header")?.textContent || "").replace(/\s+/g, " ").trim();
              if (!baseTitle || title !== baseTitle) closeElInside(win);
            });
            document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]').forEach((dlg) => closeElInside(dlg));
          }, baselineActiveWinTitle)
          .catch(() => {});
        await page.waitForTimeout(120);
        if (afterSnap.dialogs > beforeSnap.dialogs && escapeClosedModal === null) {
          await page.keyboard.press("Escape").catch(() => {});
          await page.waitForTimeout(100);
          const stillOpen = await page.locator('[role="dialog"], dialog[open], [aria-modal="true"]').first().isVisible().catch(() => false);
          escapeClosedModal = !stillOpen;
        }
        if ((afterSnap.openMenus || 0) > (beforeSnap.openMenus || 0)) {
          await page.keyboard.press("Escape").catch(() => {});
          await page.waitForTimeout(80);
        }
      } else if (responsive && item.isPrimaryMode && afterSnap?.url === beforeSnap.url) {
        await page.keyboard.press("Escape").catch(() => {});
        await page.waitForTimeout(100);
      }
      if (isRenderEnv && (aToZItems.length === 5 || aToZItems.length === 10)) {
        await desktopCdp?.send("Memory.simulatePressureNotification", { level: "critical" }).catch(() => {});
        if (typeof global.gc === "function") { try { global.gc(); } catch {} }
      }
    }

    // Guarantee lightweight route & external link coverage even when interactive button probes reach aToZDeadline
    const testedRouteLinkKeys = new Set(aToZItems.map((i) => `${i.kind}:${i.label}`));
    const remainingRoutesAndLinks = [
      ...routeQueue.filter((r) => r.href && !testedRouteLinkKeys.has(`route:${r.label}`)).slice(0, 3),
      ...externalQueue.filter((e) => e.href && !testedRouteLinkKeys.has(`external:${e.label}`)).slice(0, 2),
    ];
    if (remainingRoutesAndLinks.length > 0) {
      await Promise.all(
        remainingRoutesAndLinks.map((m) => (m.kind === "route" ? verifyRouteLightweight(m) : verifyExternalLink(m)))
      );
    }

    const postAtoZHasInteractive = await page
      .locator('[data-app-id], .dock-item, main a[href]')
      .first()
      .isVisible()
      .catch(() => false);
    if (page.url() !== normalizedUrl && !postAtoZHasInteractive) {
      await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 8000 }).catch(() => {});
      for (let wp = 0; wp < 8; wp++) {
        await page.waitForTimeout(320);
        const cur = await readLoadingState();
        if (!cur.isLoading && cur.hasMainMount) break;
        if (cur.isLoading && cur.isClickAnywhereSkip) {
          await page.mouse.click(700, 450).catch(() => {});
        }
      }
    }

    if (!capturedProjectShot) images.desktopproject = images.desktop20;
    if (!capturedDeepShot) {
      await page.evaluate(() => window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.68, 1450), behavior: "instant" }));
      await page.waitForTimeout(350);
      images.desktop30 = await captureViewportJpeg(78);
      images.desktopcase = images.desktop30;
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }

    const mergedInteractiveText = Array.from(new Set(aggregatedTexts)).join(" \n ").slice(0, 6500);
    interactiveSignals = analyzeHtmlTextSignals(
      "",
      mergedInteractiveText,
      renderedSignals.title,
      renderedSignals.metaDescription,
      Array.from(aggregatedHeadings).slice(0, 16),
      aggregatedLinks
    );

    const latencyVals = aToZItems.map((i) => i.latencyMs).filter((v) => typeof v === "number");
    const avgLatencyMs =
      latencyVals.length > 0 ? Math.round(latencyVals.reduce((s, n) => s + n, 0) / latencyVals.length) : 0;

    const formChecks = await page
      .evaluate(() =>
        Array.from(document.querySelectorAll("form")).slice(0, 3).map((form, idx) => {
          const inputs = Array.from(form.querySelectorAll("input:not([type='hidden']):not([type='submit']), textarea, select"));
          const labeledCount = inputs.filter((inp) => {
            const id = inp.id;
            return (id && Boolean(form.querySelector(`label[for="${CSS.escape(id)}"]`))) || Boolean(inp.closest("label")) || Boolean(inp.getAttribute("aria-label") || inp.getAttribute("placeholder"));
          }).length;
          const hasRequired = inputs.some((i) => i.hasAttribute("required"));
          const validIfEmpty = typeof form.checkValidity === "function" ? form.checkValidity() : true;
          const submitBtn = form.querySelector("button[type='submit'], input[type='submit'], button");
          const label = (submitBtn?.innerText || form.getAttribute("aria-label") || `Form #${idx + 1}`).replace(/\s+/g, " ").trim().slice(0, 38);
          const hasLabels = inputs.length === 0 || labeledCount >= inputs.length;
          const emptySubmitHandled = hasRequired ? !validIfEmpty : Boolean(submitBtn);
          return {
            label,
            fieldCount: inputs.length,
            hasLabels,
            emptySubmitHandled,
            validationMessage: !hasLabels
              ? "Some form fields are missing explicit labels."
              : !emptySubmitHandled
                ? "Add `required` attributes or inline validation feedback."
                : "All form controls have labels and empty-submit guards.",
            verdict: !hasLabels || !emptySubmitHandled ? "needs_work" : "good",
          };
        })
      )
      .catch(() => []);

    const currentBrokenAnchors = await page
      .evaluate(() => {
        let broken = 0;
        for (const a of document.querySelectorAll('a[href^="#"]')) {
          const h = a.getAttribute("href") || "";
          if (h.length <= 1) continue;
          const id = h.slice(1);
          if (!document.getElementById(id) && !document.querySelector(`[name="${CSS.escape(id)}"]`)) broken++;
        }
        return broken;
      })
      .catch(() => 0);

    const subPagesAudited = [
      {
        url: normalizedUrl,
        path: parsed.pathname || "/",
        status: 200,
        title: renderedSignals.title.slice(0, 60) || host,
        h1: renderedSignals.h1.slice(0, 60) || "None",
        buttonsCount: allDiscovered.length,
        brokenAnchors: currentBrokenAnchors,
        emptyStateIssue: currentBrokenAnchors > 0 ? `${currentBrokenAnchors} in-page #anchor link(s) point to missing section IDs.` : undefined,
      },
    ];
    const seenSubPageCanon = new Set([`${parsed.pathname.replace(/\/+$/, "") || "/"}`]);
    const subRouteUrls = Array.from(
      new Set(
        routeQueue
          .map((r) => {
            try {
              const u = new URL(r.href, normalizedUrl);
              const canon = `${u.origin}${u.pathname.replace(/\/+$/, "") || "/"}`;
              const p = u.pathname.replace(/\/+$/, "") || "/";
              if (seenSubPageCanon.has(p)) return "";
              seenSubPageCanon.add(p);
              return canon;
            } catch {
              return "";
            }
          })
          .filter((u) => u && u !== normalizedUrl)
      )
    ).slice(0, 4);

    await Promise.all(
      subRouteUrls.map(async (subUrl) => {
          try {
            const uObj = new URL(subUrl);
            const r = await safeWorkerFetch(subUrl, { signal: AbortSignal.timeout(2500), headers: { "User-Agent": "SiteScopeSubPageAudit/1.0" } });
            const html = r.ok ? await r.text() : "";
            const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || "";
            const h1M = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, "").trim() || "";
            subPagesAudited.push({
              url: subUrl,
              path: uObj.pathname || "/",
              status: r.status,
              title: titleM.slice(0, 60) || uObj.pathname,
              h1: h1M.slice(0, 60) || (r.ok ? "SPA / Dynamic H1" : "Error"),
              buttonsCount: (html.match(/<(?:button|a\s[^>]*href)/gi) || []).length,
              brokenAnchors: 0,
              emptyStateIssue: !r.ok ? `Returned HTTP ${r.status}` : undefined,
            });
          } catch {}
        })
    );

    const noOpLen = aToZItems.filter((i) => i.outcome === "no_op" || i.outcome === "error").length;
    const trail = ["1. Hero arrival"];
    const firstOpened = aToZItems.find(
      (i) => i.responsive && (i.kind === "app" || i.kind === "tab" || i.kind === "button") && !/\b(dismiss|cookie|banner|accept all)\b/i.test(i.label)
    );
    const firstRoute = aToZItems.find((i) => i.responsive && (i.kind === "route" || i.kind === "external"));
    if (firstOpened) trail.push(`2. Opened "${firstOpened.label}"`);
    else if (firstRoute) trail.push(`2. Visited "${firstRoute.label}"`);
    if (discoveredResumeUrl || candidatePdfUrls.size > 0 || renderedSignals.hasPricingOrAction) {
      trail.push(
        category === "portfolio"
          ? `${trail.length + 1}. Found Résumé / Work proof`
          : category === "other"
            ? `${trail.length + 1}. Found Primary Reference Link`
            : `${trail.length + 1}. Found Primary CTA / Pricing`
      );
    }
    if (renderedSignals.contactHref || /contact|mailto:/i.test(mergedInteractiveText)) {
      trail.push(`${trail.length + 1}. Reached Contact / Action`);
    }
    const funnelVerdict = noOpLen <= 1 && trail.length >= 2 ? "smooth" : noOpLen <= 4 && trail.length >= 2 ? "moderate_friction" : "high_friction";

    const aToZAudit = {
      mode: isFullAtoZ ? "full_atoz" : "standard",
      discoveredCount: allDiscovered.length,
      testedCount: aToZItems.length,
      workingCount: aToZItems.filter((i) => i.responsive).length,
      noOpCount: aToZItems.filter((i) => i.outcome === "no_op").length,
      errorCount: aToZItems.filter((i) => i.outcome === "error").length,
      appsTested: aToZItems.filter((i) => i.kind === "app").length,
      tabsTested: aToZItems.filter((i) => i.kind === "tab").length,
      buttonsTested: aToZItems.filter((i) => i.kind === "button").length,
      routesTested: aToZItems.filter((i) => i.kind === "route" || i.kind === "external").length,
      screenshotsCount: aToZScreenshotIdx,
      avgLatencyMs,
      missingA11yLabelsCount: aToZItems.filter((i) => i.missingA11yLabel).length,
      nestedSubScreensTested,
      allButtonsInventoryCount: allDiscovered.length,
      smallTouchTargetsCount: aToZItems.filter((i) => i.hitboxPx && (i.hitboxPx.width < 44 || i.hitboxPx.height < 44)).length,
      missingHoverFeedbackCount: aToZItems.filter((i) => i.hoverFeedback === false).length,
      missingFocusRingCount: aToZItems.filter((i) => i.focusVisible === false).length,
      discoveredAppTextSample: mergedInteractiveText.slice(0, 1800),
      formChecks,
      subPagesAudited,
      funnelAudit: {
        goal: category === "portfolio" ? "Hero -> Work / Project -> Résumé -> Contact" : category === "other" ? "Hero -> Core Information -> Reference Link" : "Hero -> Value / Demo -> Pricing -> CTA",
        stepsCount: trail.length,
        deadEnds: noOpLen,
        maxClicksToGoal: trail.length >= 2 ? Math.min(4, trail.length) : 5,
        verdict: funnelVerdict,
        trail,
        summary:
          funnelVerdict === "smooth"
            ? `Smooth ${trail.length}-step journey (${subPagesAudited.length} sub-routes verified, ${noOpLen} dead ends).`
            : `Visitors hit ${noOpLen} dead-end or unresponsive button(s) across the user funnel.`,
      },
      items: aToZItems,
    };

    // Phase C: Dedicated Projects & Inside-Project Deep Audit
    if (isRenderEnv) {
      await desktopCdp?.send("Memory.simulatePressureNotification", { level: "critical" }).catch(() => {});
      await desktopCdp?.send("HeapProfiler.collectGarbage").catch(() => {});
      if (typeof global.gc === "function") { try { global.gc(); } catch {} }
    }
    const auditedProjects = [];
    let insideScreensAudited = 0;
    await onStage?.("Auditing project case studies & links");
    const projectAuditDeadline = Date.now() + (isFullAtoZ ? (isRenderEnv ? 12000 : 16000) : 6500);
    try {
      const hasHubControlNow = await page
        .evaluate(() =>
          Array.from(document.querySelectorAll('[data-app-id], .dock-item, button, a[href], [role="tab"]')).some((el) => {
            const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
            return /\b(projects?|featured works?|case stud|portfolio\s*&\s*projects|view projects)\b/i.test(t);
          })
        )
        .catch(() => false);
      if (page.url() !== normalizedUrl) {
        await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 6500 }).catch(() => {});
        const phaseCSkip = page.locator("button, a").filter({ hasText: /^skip\b/i }).first();
        if (await phaseCSkip.isVisible().catch(() => false)) {
          await phaseCSkip.click({ force: true, timeout: 1000 }).catch(() => {});
          await page.waitForTimeout(350);
        }
        for (let wp = 0; wp < 8; wp++) {
          await page.waitForTimeout(320);
          const cur = await readLoadingState();
          if (!cur.isLoading && cur.hasMainMount) break;
          if (cur.isLoading && cur.isClickAnywhereSkip) {
            await page.mouse.click(700, 450).catch(() => {});
          }
        }
      }
      await installExternalSpy();

      const openProjectsHubIfPresent = async () => {
        const checkProjWinVisible = async () =>
          page
            .evaluate(() =>
              Array.from(document.querySelectorAll(".app-window.active, .window, [role='dialog']")).some((w) => {
                const r = w.getBoundingClientRect();
                const st = window.getComputedStyle(w);
                if (r.width < 120 || r.height < 120 || st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") < 0.25) {
                  return false;
                }
                const titleText = (w.querySelector(".window-title, .titlebar, header")?.textContent || "").trim();
                const bodyText = w.textContent || "";
                return (
                  /\b(projects|portfolio & projects|case studies)\b/i.test(titleText) ||
                  /\b(filter:\s*all|pick a folder to explore)\b/i.test(bodyText)
                );
              })
            )
            .catch(() => false);

        if (await checkProjWinVisible()) return "Projects Window";

        const projHubTrigger = await page
          .evaluate(() => {
            document.querySelectorAll("[data-ss-proj-hub]").forEach((el) => el.removeAttribute("data-ss-proj-hub"));
            const candidates = Array.from(
              document.querySelectorAll('.dock-item, [data-app-id], nav button, header button, button, a[href], [role="tab"]')
            );
            const sorted = candidates.sort((a, b) => {
              const aDock = a.classList.contains("dock-item") || a.hasAttribute("data-app-id") ? 0 : 1;
              const bDock = b.classList.contains("dock-item") || b.hasAttribute("data-app-id") ? 0 : 1;
              const aP = /portfolio\s*&\s*projects|^projects$/i.test((a.innerText || a.getAttribute("title") || a.getAttribute("aria-label") || "").trim()) ? 0 : 1;
              const bP = /portfolio\s*&\s*projects|^projects$/i.test((b.innerText || b.getAttribute("title") || b.getAttribute("aria-label") || "").trim()) ? 0 : 1;
              return aP !== bP ? aP - bP : aDock - bDock;
            });
            const hit = sorted.find((el) => {
              const r = el.getBoundingClientRect();
              if (r.width < 12 || r.height < 12) return false;
              const label = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
              return /\b(projects?|portfolio\s*&\s*projects|view projects|featured works?)\b/i.test(label) && label.length <= 36;
            });
            if (!hit) return null;
            hit.setAttribute("data-ss-proj-hub", "1");
            return (hit.innerText || hit.getAttribute("aria-label") || hit.getAttribute("title") || "Projects").trim().slice(0, 40);
          })
          .catch(() => null);

        if (projHubTrigger) {
          const hubLoc = page.locator('[data-ss-proj-hub="1"]').first();
          await hubLoc.evaluate((el) => el.click(), undefined, { timeout: 600 }).catch(() => hubLoc.click({ force: true, timeout: 600 }).catch(() => {}));
          await page.waitForTimeout(450);
          if (!(await checkProjWinVisible())) {
            await hubLoc.evaluate((el) => el.click(), undefined, { timeout: 500 }).catch(() => {});
            await page.waitForTimeout(350);
          }
          return projHubTrigger;
        }
        return "Landing Page";
      };

      const sourceHubLabel = await openProjectsHubIfPresent();

      const discoveredProjectCards = await page
        .evaluate((baseOrigin) => {
          document.querySelectorAll("[data-ss-proj]").forEach((e) => e.removeAttribute("data-ss-proj"));
          const wins = Array.from(
            document.querySelectorAll(".app-window.active, .window, [role='dialog'], dialog[open], [aria-modal='true']")
          ).filter((w) => {
            const r = w.getBoundingClientRect();
            const st = window.getComputedStyle(w);
            return r.width > 120 && r.height > 120 && st.display !== "none" && st.visibility !== "hidden" && parseFloat(st.opacity || "1") >= 0.25;
          });
          const projWin =
            wins.find((w) => {
              const titleText = (w.querySelector(".window-title, .titlebar, header")?.textContent || "").trim();
              const bodyText = w.textContent || "";
              return (
                /\b(projects|portfolio & projects|case studies)\b/i.test(titleText) ||
                /\b(filter:\s*all|pick a folder to explore)\b/i.test(bodyText)
              );
            }) ||
            wins[wins.length - 1] ||
            document;
          const isProjectsWin = projWin !== document;
          const els = Array.from(
            projWin.querySelectorAll(
              'button.pf-folder-btn, [class*="lead-case" i] button, button, a[href], [data-project], [data-case], [class*="folder" i], [class*="project" i], [role="button"], article, div'
            )
          );
          const picks = [];
          const seenTitles = new Set();
          for (const el of els) {
            if (el.closest("[data-ss-proj]") || el.querySelector("[data-ss-proj]")) continue;
            if (el.classList.contains("window") || el.classList.contains("app-window") || el.hasAttribute("data-window")) continue;
            if (el.matches(".finder-folders-grid, .finder-folders-section, .finder-folder-slot")) continue;
            if (el.closest(".mac-traffic-lights, .window-controls, .ubuntu-window-controls") || el.classList.contains("mac-btn") || el.classList.contains("window-control")) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 20 || r.height < 16) continue;
            const st = window.getComputedStyle(el);
            if (st.display === "none" || st.visibility === "hidden") continue;
            if (el.tagName === "DIV" && (el.querySelector("button, a[href], [role='button'], h1") || el.innerText.length > 620)) {
              if (!el.matches('[class*="lead-case" i]')) continue;
            }
            const rawLbl = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "")
              .replace(/\s+/g, " ")
              .trim();
            const href = el.getAttribute("href") || "";
            if (/^(close|×|x|—|–|-|□|minimize|maximize|full screen|skip|sign in|sign out|download|resume|résumé|github|linkedin|twitter|instagram|behance|dribbble|all|active|production|research|complete|featured works|tech stack|experience)$/i.test(rawLbl)) {
              continue;
            }
            const folderTitle = el.querySelector(".pf-folder-title")?.innerText?.replace(/\s+/g, " ").trim();
            const lines = (el.innerText || "")
              .split(/\r?\n/)
              .map((s) => s.replace(/^[\p{Emoji}\p{So}\s]+/u, "").trim())
              .filter((s) => s.length >= 2 && s.length <= 56 && !/^(active|complete|production|research|\+\d|⭐|[-–]?\d+|open\s*\d|open\s*→)$/i.test(s));
            const isClickableCardDiv =
              el.tagName === "DIV" &&
              isProjectsWin &&
              st.cursor === "pointer" &&
              rawLbl.length >= 45 &&
              rawLbl.length <= 560 &&
              lines.length >= 1 &&
              !el.closest(".dock-item");

            const localCard = el.closest('article, [class*="lead-case" i], [class*="project-card" i], [class*="folder-card" i], [class*="case-card" i], li');
            let cardHeading =
              folderTitle ||
              (
                localCard?.querySelector("h2, h3, h4, strong, [class*='title' i], [class*='name' i]")?.innerText ||
                lines[0] ||
                rawLbl.split("\n")[0] ||
                rawLbl
              )
                .replace(/^[\p{Emoji}\p{So}\s]+/u, "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 56);
            if (/^(inspect|view project|open project|details|read more|folder|open\s*\d|open\s*→)/i.test(cardHeading) && el.parentElement) {
              const sibHeading = (
                el.parentElement.querySelector("h2, h3, h4, strong, .pf-folder-title, [class*='title' i]")?.innerText ||
                el.parentElement.parentElement?.querySelector("h2, h3, h4, strong, [class*='title' i]")?.innerText ||
                ""
              )
                .replace(/^[\p{Emoji}\p{So}\s]+/u, "")
                .replace(/\s+/g, " ")
                .trim();
              if (sibHeading && !/designing intuitive|pick a folder/i.test(sibHeading)) {
                cardHeading = sibHeading.slice(0, 56);
              }
            }
            const looksProjectTrigger =
              Boolean(folderTitle) ||
              isClickableCardDiv ||
              /\b(inspect|case stud|view project|open project|details|read more|open\s*\d|live demo|demo|case\s*0?\d|reposage|pushkaros)\b/i.test(rawLbl) ||
              el.hasAttribute("data-project") ||
              el.hasAttribute("data-case") ||
              /\/(?:project|projects|work|case|study)\b/i.test(href) ||
              ((el.tagName === "ARTICLE" || /folder-btn|card/i.test(String(el.className || ""))) && cardHeading.length >= 3 && cardHeading.length <= 56 && st.cursor === "pointer");
            if (!looksProjectTrigger) continue;
            if (/view projects\s*→?/i.test(rawLbl) && isProjectsWin === false) continue;
            const cleanHead = /^(open|inspect|view|details)/i.test(cardHeading) ? `${rawLbl}` : cardHeading;
            if (/^(all|featured works|designing intuitive web apps|view projects)/i.test(cleanHead)) continue;
            const titleKey = `${cleanHead.toLowerCase()}::${href.slice(0, 48)}`;
            if (!cleanHead || seenTitles.has(titleKey)) continue;
            seenTitles.add(titleKey);
            const idx = picks.length;
            el.setAttribute("data-ss-proj", String(idx));
            picks.push({
              idx,
              title: cleanHead,
              triggerLabel: rawLbl.slice(0, 40) || cleanHead,
              href: href && href.startsWith("http") ? href : href && href.startsWith("/") ? `${baseOrigin}${href}` : "",
            });
            if (picks.length >= (isRenderEnv ? (category === "portfolio" ? 5 : 2) : 6)) break;
          }
          return picks;
        }, parsed.origin)
        .catch(() => []);

      for (const proj of discoveredProjectCards) {
        if (Date.now() > projectAuditDeadline) break;
        const projIdx = auditedProjects.length;
        let loc = page.locator(`[data-ss-proj="${proj.idx}"]`).first();
        if ((await loc.count().catch(() => 0)) === 0) {
          await openProjectsHubIfPresent();
          loc = page.locator(`[data-ss-proj="${proj.idx}"]`).first();
        }
        if ((await loc.count().catch(() => 0)) === 0) continue;
        const preProjUrl = page.url();
        const projPopupPromise = desktopContext.waitForEvent("page", { timeout: 600 }).catch(() => null);
        await page.evaluate(() => { window.__ssLastOpened = null; }).catch(() => {});
        await loc.scrollIntoViewIfNeeded({ timeout: 500 }).catch(() => {});
        await loc.click({ force: true, timeout: 600 }).catch(() => loc.evaluate((el) => el.click(), undefined, { timeout: 600 }).catch(() => {}));
        await page.waitForTimeout(300);
        if (page.url() !== preProjUrl) {
          await page.waitForLoadState("domcontentloaded", { timeout: 2200 }).catch(() => {});
          await page.waitForTimeout(220);
        }
        const projPop = await Promise.race([projPopupPromise, new Promise((r) => setTimeout(() => r(null), 50))]);
        const projJsUrl = await page.evaluate(() => window.__ssLastOpened?.url || "").catch(() => "");

        let shotKey = `proj_${projIdx}`;
        let projSnap = { text: "", title: proj.title, url: page.url(), imgCount: 0, extLinks: [] };
        if (projPop) {
          await projPop.waitForLoadState("domcontentloaded", { timeout: 2200 }).catch(() => {});
          try {
            const pBuf = await projPop.screenshot({ type: "jpeg", quality: isRenderEnv ? 36 : 54, timeout: 1500 });
            if (pBuf && pBuf.length > 512) images[shotKey] = pBuf;
            else shotKey = "";
          } catch {
            shotKey = "";
          }
          projSnap = await projPop
            .evaluate(() => ({
              text: (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 3500),
              title: document.querySelector("h1, h2")?.innerText?.trim() || document.title || "",
              url: window.location.href,
              imgCount: document.querySelectorAll("img, svg, canvas").length,
              extLinks: Array.from(document.querySelectorAll("a[href^='http']"))
                .slice(0, 5)
                .map((a) => ({ label: (a.innerText || "Link").trim().slice(0, 32), url: a.href })),
            }))
            .catch(() => projSnap);
          await projPop.close().catch(() => {});
        } else {
          try {
            const pBuf = await captureViewportJpeg(isRenderEnv ? 34 : 56, isRenderEnv ? 0.72 : 1);
            if (pBuf && pBuf.length > 512) images[shotKey] = pBuf;
            else shotKey = "";
          } catch {
            shotKey = "";
          }
          projSnap = await page
            .evaluate(() => {
              const dialogs = Array.from(
                document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"], .app-window.active, .window')
              ).filter((el) => {
                const r = el.getBoundingClientRect();
                const st = window.getComputedStyle(el);
                return r.width > 120 && r.height > 120 && st.display !== "none" && st.visibility !== "hidden" && parseFloat(st.opacity || "1") >= 0.25;
              });
              dialogs.sort((a, b) => Number(window.getComputedStyle(b).zIndex || 0) - Number(window.getComputedStyle(a).zIndex || 0));
              const projWinDialog =
                dialogs.find((d) => !/\b(about_me|cutting_chai|github_stats|learning\.log|system_info|now_building)\b/i.test(d.textContent || "")) ||
                dialogs[0];
              const scope = projWinDialog || document.querySelector("main") || document.body;
              const links = Array.from((scope || document).querySelectorAll("a[href]"))
                .filter((a) => /^https?:/i.test(a.href || ""))
                .slice(0, 5)
                .map((a) => ({ label: (a.innerText || a.getAttribute("aria-label") || "Link").trim().slice(0, 32), url: a.href }));
              return {
                text: (scope?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 3500),
                title: (scope?.querySelector("[class*='case-title' i], [class*='project-title' i], [role='dialog'] h1, [role='dialog'] h2, h1, h2, h3")?.innerText || "").trim(),
                url: window.location.href,
                imgCount: (scope || document).querySelectorAll("img, svg, canvas").length,
                extLinks: links,
              };
            })
            .catch(() => projSnap);
        }

        // Check inside-project sub-buttons / tabs (up to 2)
        const insideActionsTested = [];
        if (!projPop && Date.now() < projectAuditDeadline - 2000) {
          const subCandidates = await page
            .evaluate(() => {
              const dialogs = Array.from(
                document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"], .app-window.active, .window')
              ).filter((el) => {
                const r = el.getBoundingClientRect();
                const st = window.getComputedStyle(el);
                return r.width > 120 && r.height > 120 && st.display !== "none" && st.visibility !== "hidden" && parseFloat(st.opacity || "1") >= 0.25;
              });
              dialogs.sort((a, b) => Number(window.getComputedStyle(b).zIndex || 0) - Number(window.getComputedStyle(a).zIndex || 0));
              const scope =
                dialogs.find((d) => !/\b(about_me|cutting_chai|github_stats|learning\.log|system_info|now_building)\b/i.test(d.textContent || "")) ||
                dialogs[0] ||
                document.querySelector("main") ||
                document.body;
              if (!scope) return [];
              scope.querySelectorAll("[data-ss-projsub]").forEach((e) => e.removeAttribute("data-ss-projsub"));
              const btns = Array.from(scope.querySelectorAll("button, [role='tab'], a[href]"));
              const out = [];
              for (const b of btns) {
                if (b.closest(".mac-traffic-lights, .window-controls, .ubuntu-window-controls") || b.classList.contains("mac-btn") || b.classList.contains("window-control") || b.classList.contains("figma-bypass-link")) continue;
                const href = b.getAttribute("href") || "";
                if (href.startsWith("#")) continue;
                const r = b.getBoundingClientRect();
                if (r.width < 14 || r.height < 14) continue;
                const lbl = (b.innerText || b.getAttribute("aria-label") || b.getAttribute("title") || "")
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 38);
                if (!lbl || /^(close|×|x|—|–|-|□|dismiss|cancel|back|minimize|maximize|full screen|skip to content|home|all|active|production|research|complete|featured works|tech stack|experience)$/i.test(lbl)) continue;
                if (b.hasAttribute("data-ss-proj")) continue;
                const idx = out.length;
                b.setAttribute("data-ss-projsub", String(idx));
                out.push({ idx, label: lbl });
                if (out.length >= 3) break;
              }
              return out;
            })
            .catch(() => []);

          for (const sub of subCandidates) {
            if (Date.now() > projectAuditDeadline - 1000) break;
            const subLoc = page.locator(`[data-ss-projsub="${sub.idx}"]`).first();
            if (!(await subLoc.isVisible().catch(() => false))) continue;
            const beforeSubUrl = page.url();
            const subPopPromise = desktopContext.waitForEvent("page", { timeout: 650 }).catch(() => null);
            await page.evaluate(() => { window.__ssLastOpened = null; }).catch(() => {});
            await subLoc.click({ force: true, timeout: 600 }).catch(() => {});
            await page.waitForTimeout(200);
            const subPop = await Promise.race([subPopPromise, new Promise((r) => setTimeout(() => r(null), 40))]);
            const subJsUrl = await page.evaluate(() => window.__ssLastOpened?.url || "").catch(() => "");
            if (subPop || subJsUrl) {
              const targetExt = subPop?.url() || subJsUrl;
              await subPop?.close().catch(() => {});
              insideActionsTested.push({
                label: sub.label,
                outcome: "external_tab",
                detail: `Opened external destination → ${targetExt.slice(0, 68)}`,
                urlAfter: targetExt,
              });
              insideScreensAudited++;
            } else {
              const afterSubUrl = page.url();
              const subKey = `proj_${projIdx}_sub_${insideActionsTested.length}`;
              try {
                images[subKey] = await captureViewportJpeg(50);
              } catch {}
              insideActionsTested.push({
                label: sub.label,
                outcome: afterSubUrl !== beforeSubUrl ? "navigated" : "switched_state",
                detail: afterSubUrl !== beforeSubUrl ? `Navigated to ${afterSubUrl}` : `Interacted with "${sub.label}" inside ${proj.title}`,
                urlAfter: afterSubUrl !== beforeSubUrl ? afterSubUrl : undefined,
                screenshotKey: images[subKey] ? subKey : undefined,
              });
              insideScreensAudited++;
              if (afterSubUrl !== beforeSubUrl && afterSubUrl !== preProjUrl) {
                await page.goto(preProjUrl, { waitUntil: "domcontentloaded", timeout: 6000 }).catch(() => {});
                break;
              }
            }
          }
        }

        // Verify up to 2 external links inside project (GitHub / Live Demo / Figma)
        const verifiedExtLinks = [];
        for (const ext of projSnap.extLinks.slice(0, 2)) {
          try {
            const r = await safeWorkerFetch(ext.url, { method: "HEAD", signal: AbortSignal.timeout(2000) });
            const ok = r.status < 400 || !isBrokenExternalResponse(ext.url, r.status, r.headers.get("cf-mitigated"));
            verifiedExtLinks.push({ label: ext.label, url: ext.url, ok, status: r.status });
          } catch {
            verifiedExtLinks.push({ label: ext.label, url: ext.url, ok: true });
          }
        }

        const pTxt = projSnap.text || "";
        const hasProblemStatement = /\b(problem|challenge|why|goal|pain point|context|hypothesis|objective|overview)\b/i.test(pTxt);
        const hasRoleOrProcess = /\b(role|process|wireframe|prototype|research|architecture|system|approach|design tokens?|figma|built with|stack|react|next|python|node|tailwind)\b/i.test(pTxt);
        const hasMetricsOrOutcome = /\b\d+(?:\.\d+)?%|\b\d+x\b|\$\d[\d,.]*|\b\d+\s*(?:ms|users|customers|screens|components|hours|req\/s)\b|\b(impact|result|outcome|improved|reduced|increased)\b/i.test(pTxt);
        const hasVisualProof = projSnap.imgCount >= 1 || Boolean(images[shotKey]);
        const hasLiveOrRepoLink = verifiedExtLinks.some((l) => l.ok) || Boolean(projJsUrl) || Boolean(proj.href);

        let projScore = 0;
        if (hasProblemStatement) projScore += 2;
        if (hasRoleOrProcess) projScore += 2;
        if (hasMetricsOrOutcome) projScore += 2;
        if (hasVisualProof) projScore += 2;
        if (hasLiveOrRepoLink) projScore += 2;
        projScore = Math.max(2, Math.min(10, projScore));

        const whatWorked = [];
        const whatToImprove = [];
        const howToImprove = [];
        if (hasProblemStatement) whatWorked.push("Problem statement / project context is clearly explained.");
        else {
          whatToImprove.push("Missing explicit problem statement at the top of the project view.");
          howToImprove.push("Lead with 2 lines on user pain point, constraints, and goal before listing features.");
        }
        if (hasRoleOrProcess) whatWorked.push("Role, architecture, or design/build process is visible.");
        else {
          whatToImprove.push("Clarify your personal role and key architectural or UX tradeoffs.");
          howToImprove.push("Add a Role & Process strip showing decisions made from discovery to shipment.");
        }
        if (hasMetricsOrOutcome) whatWorked.push("Includes concrete quantified impact or scale metrics.");
        else {
          whatToImprove.push("Missing measurable before/after outcomes or latency/conversion numbers.");
          howToImprove.push("Add at least 1 real metric (e.g., task speed %, users, p95 latency, components shipped).");
        }
        if (hasLiveOrRepoLink) whatWorked.push("Provides direct Live Demo, Figma, or source repository link.");
        else {
          whatToImprove.push("No direct GitHub repo, Figma file, or live deployment CTA found inside the project.");
          howToImprove.push("Pin prominent 'Live Demo ↗' and 'Source / Case Study ↗' buttons inside the project header.");
        }

        const cleanTitle =
          (!/^(inspect|open|view|details)/i.test(proj.title) && proj.title.length >= 3
            ? proj.title
            : projSnap.title &&
                projSnap.title.length >= 3 &&
                projSnap.title.length <= 54 &&
                !/varunos|portfolio & projects|c:\\projects|designing intuitive web apps|hi, i'm pushkar/i.test(projSnap.title)
              ? projSnap.title
              : proj.title) || `Project #${projIdx + 1}`;
        auditedProjects.push({
          title: cleanTitle,
          sourceContext: sourceHubLabel,
          urlOrView: projJsUrl || projSnap.url || normalizedUrl,
          screenshotKey: images[shotKey] ? shotKey : undefined,
          score: projScore,
          verdict:
            projScore >= 8
              ? "Strong Case Study"
              : projScore >= 5
                ? "Solid Overview, Needs Depth"
                : "Needs Structure & Proof",
          hasProblemStatement,
          hasRoleOrProcess,
          hasMetricsOrOutcome,
          hasVisualProof,
          hasLiveOrRepoLink,
          externalLinks: verifiedExtLinks,
          insideActionsTested,
          summary: `${cleanTitle} (${projScore}/10): inspected inside view${insideActionsTested.length > 0 ? ` + ${insideActionsTested.length} internal tab/button check(s)` : ""}.`,
          whatWorked,
          whatToImprove,
          howToImprove,
        });

        // Clean close / reset for next project (return from folder or modal back to project grid)
        if (page.url() !== preProjUrl && !/^https?:\/\/[^/]+\/?$/.test(preProjUrl)) {
          await page.goto(preProjUrl, { waitUntil: "domcontentloaded", timeout: 5500 }).catch(() => {});
          await installExternalSpy();
        } else {
          await page
            .evaluate(() => {
              const closeBtn = document.querySelector(
                '.app-window.active button[aria-label*="close" i], [role="dialog"] button[aria-label*="close" i], [role="dialog"] button:has-text("Close"), button[aria-label*="Previous history" i], .finder-nav-item:first-child'
              );
              if (closeBtn) closeBtn.click();
            })
            .catch(() => {});
          await page.keyboard.press("Escape").catch(() => {});
        }
        await page.waitForTimeout(160);
      }
    } catch {}

    const projectReview =
      auditedProjects.length > 0
        ? {
            projectsFoundCount: auditedProjects.length,
            projectsAuditedCount: auditedProjects.length,
            insideScreensAudited,
            avgProjectScore:
              Math.round((auditedProjects.reduce((s, p) => s + p.score, 0) / auditedProjects.length) * 10) / 10,
            summary: `Reviewed ${auditedProjects.length} project(s) and ${insideScreensAudited} inside-project interaction(s) with an average craft score of ${(
              auditedProjects.reduce((s, p) => s + p.score, 0) / auditedProjects.length
            ).toFixed(1)}/10.`,
            projects: auditedProjects,
          }
        : undefined;

    if (simulationOptions?.zoom200) {
      await page.evaluate(() => { document.documentElement.style.zoom = "2"; }).catch(() => {});
    }
    const extraAudit = await page.evaluate((baseUrl) => {
      const nav = performance.getEntriesByType("navigation")[0];
      const ttfbMs = nav ? Math.max(0, Math.round(nav.responseStart - nav.requestStart)) : 0;
      const fcpEntry = performance.getEntriesByType("paint").find((p) => p.name === "first-contentful-paint");
      const fcpMs = fcpEntry ? Math.round(fcpEntry.startTime) : 0;
      const lcpMs = window.__ssLcp && window.__ssLcp > 0 ? window.__ssLcp : fcpMs;
      const cls = window.__ssCls ? Math.round(window.__ssCls * 1000) / 1000 : 0;

      const meta = (sel) => document.querySelector(sel)?.getAttribute("content")?.trim() || "";
      const ogImgRaw = meta('meta[property="og:image"]');
      let ogImage = ogImgRaw;
      if (ogImgRaw) {
        try { ogImage = new URL(ogImgRaw, baseUrl).toString(); } catch {}
      }
      const seoOg = {
        title: document.title?.trim() || "",
        description: meta('meta[name="description"]'),
        ogTitle: meta('meta[property="og:title"]'),
        ogDescription: meta('meta[property="og:description"]'),
        ogImage,
        twitterCard: meta('meta[name="twitter:card"]'),
        canonicalUrl: document.querySelector('link[rel="canonical"]')?.getAttribute("href")?.trim() || "",
      };

      const imgs = Array.from(document.querySelectorAll("img"));
      const missingAltImages = imgs.filter((i) => !i.hasAttribute("alt")).length;
      const brokenImages = imgs
        .filter((i) => i.complete && i.naturalWidth === 0 && Boolean(i.currentSrc || i.getAttribute("src")))
        .slice(0, 8)
        .map((i) => ({ src: (i.currentSrc || i.getAttribute("src") || "").slice(0, 120), alt: (i.getAttribute("alt") || "").slice(0, 60) }));

      const baseHost = (() => { try { return new URL(baseUrl).hostname.toLowerCase(); } catch { return ""; } })();
      const isHttpsPage = window.location.protocol === "https:";
      const mixedContentUrls = isHttpsPage
        ? Array.from(document.querySelectorAll("img[src^='http://'], script[src^='http://'], link[href^='http://']"))
            .map((el) => (el.getAttribute("src") || el.getAttribute("href") || "").slice(0, 120))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      const thirdPartyHosts = Array.from(
        new Set(
          Array.from(document.querySelectorAll("script[src], link[rel='stylesheet'][href], img[src]"))
            .map((el) => {
              try {
                const u = new URL(el.getAttribute("src") || el.getAttribute("href") || "", baseUrl);
                return u.hostname.toLowerCase();
              } catch {
                return "";
              }
            })
            .filter((h) => h && h !== baseHost)
        )
      ).slice(0, 12);
      const renderBlockingCount = document.querySelectorAll(
        "head link[rel='stylesheet'], head script[src]:not([async]):not([defer]):not([type='module'])"
      ).length;
      let lcpTransferKb = null;
      const lcpSrc = window.__ssLcpDetail?.src;
      if (lcpSrc) {
        try {
          const resEntry = performance.getEntriesByName(lcpSrc).at(-1);
          if (resEntry && typeof resEntry.transferSize === "number" && resEntry.transferSize > 0) {
            lcpTransferKb = Math.round(resEntry.transferSize / 1024);
          }
        } catch {}
      }
      const lcpDetail = {
        ...(window.__ssLcpDetail || {}),
        transferKb: lcpTransferKb,
        renderBlockingCount,
      };

      const landmarkCount = document.querySelectorAll("main, nav, header, footer, article").length;
      const h1Count = document.querySelectorAll("h1").length;
      const headingHierarchyValid = h1Count === 1;
      const mainOrArticleLen = Array.from(document.querySelectorAll("main, article")).reduce(
        (sum, el) => sum + (el.innerText || "").trim().length,
        0
      );
      const semanticTextRatioPct = Math.min(
        100,
        Math.round((mainOrArticleLen / Math.max(1, (document.body?.innerText || "").trim().length)) * 100)
      );
      const metaRobots = meta('meta[name="robots"]');
      const clickableDivCount = document.querySelectorAll(
        'div[onclick], span[onclick], div[role="button"], span[role="button"]'
      ).length;

      const seenHrefSet = new Set();
      const uniqueHrefs = [];
      for (const a of Array.from(document.querySelectorAll("a[href]"))) {
        const href = a.href || "";
        if (!href.startsWith("http://") && !href.startsWith("https://")) continue;
        if (seenHrefSet.has(href)) continue;
        seenHrefSet.add(href);
        const anchorText = (a.innerText || a.getAttribute("aria-label") || a.getAttribute("title") || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 48);
        const winEl = a.closest(".app-window, [role='dialog'], [data-window]");
        const secEl = a.closest("header, nav, footer, aside, section, article, main");
        const regionName =
          (winEl?.querySelector(".window-title, .titlebar, header, h2, h3")?.textContent ||
            secEl?.getAttribute("aria-label") ||
            secEl?.querySelector("h1, h2, h3")?.textContent ||
            secEl?.tagName?.toLowerCase() ||
            "page")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 44);
        const pathPart = `${window.location.pathname || "/"}${window.location.search || ""}`;
        uniqueHrefs.push({
          url: href,
          anchorText: anchorText || href.slice(0, 36),
          sourcePath: regionName ? `${pathPart} · ${regionName}` : pathPart,
        });
        if (uniqueHrefs.length >= 10) break;
      }

      const h1El = document.querySelector("h1");
      const h1FontSizePx = h1El ? Math.round(parseFloat(window.getComputedStyle(h1El).fontSize) || 0) : 0;
      const bodyFontSizePx = Math.round(parseFloat(window.getComputedStyle(document.body).fontSize) || 16);
      const h1BodyRatio = bodyFontSizePx > 0 ? Math.round((h1FontSizePx / bodyFontSizePx) * 100) / 100 : 0;

      let visualHeadingPx = h1FontSizePx;
      let visualHeadingText = (h1El?.innerText || h1El?.textContent || "").replace(/\s+/g, " ").trim();
      for (const el of Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]'))) {
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10 || r.top < 0 || r.top > 900) continue;
        const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        if (txt.length < 6) continue;
        const fs = Math.round(parseFloat(window.getComputedStyle(el).fontSize) || 0);
        if (fs > visualHeadingPx) {
          visualHeadingPx = fs;
          visualHeadingText = txt;
        }
      }
      const visualHeadingRatio = bodyFontSizePx > 0 ? Math.round((visualHeadingPx / bodyFontSizePx) * 100) / 100 : 0;

      let heroSubtitleSample = "";
      for (const el of Array.from(document.querySelectorAll("p, [class*='subtitle' i], [class*='bio' i], [class*='desc' i]"))) {
        const r = el.getBoundingClientRect();
        if (r.width < 40 || r.height < 12 || r.top < 0 || r.top > 880) continue;
        const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
        if (txt.length >= 22 && txt.length <= 280) {
          heroSubtitleSample = txt.slice(0, 120);
          break;
        }
      }
      const hasHeroSubtitle = Boolean(heroSubtitleSample);

      const interactiveEls = Array.from(document.querySelectorAll("a, button"));
      const aboveFoldCtaLabels = interactiveEls
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const txt = (el.innerText || el.getAttribute("aria-label") || "").trim();
          return r.width > 20 && r.height > 16 && r.top >= 0 && r.top < 850 && txt.length > 1;
        })
        .map((el) => (el.innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 32))
        .filter(Boolean);

      const navLabels = Array.from(document.querySelectorAll("header a, nav a"))
        .map((a) => (a.innerText || a.textContent || "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 8);

      const htmlLang = document.documentElement.getAttribute("lang")?.trim() || "";
      const dirAttr = document.documentElement.getAttribute("dir")?.trim() || "";
      const hreflangs = Array.from(document.querySelectorAll('link[rel="alternate"][hreflang]'))
        .map((el) => el.getAttribute("hreflang")?.trim() || "")
        .filter(Boolean)
        .slice(0, 10);
      const bodyStr = (document.body?.innerText || "").trim();
      const rtlCharsCount = (bodyStr.match(/[\u0590-\u05FF\u0600-\u06FF]/g) || []).length;
      const mixedLanguageSignals = [];
      if (htmlLang && !/^en/i.test(htmlLang) && /\b(sign in|contact us|get started|read more|home|about)\b/i.test(navLabels.join(" "))) {
        mixedLanguageSignals.push("English navigation labels appear inside non-English page");
      }
      const sectionCount = document.querySelectorAll("main > section, section, article").length;
      const headingSample = Array.from(document.querySelectorAll("h1, h2, h3"))
        .slice(0, 8)
        .map((h) => (h.textContent || "").trim())
        .join(" | ");
      const heroImgEl = document.querySelector("main img, section img, img");
      const heroImageSrc = heroImgEl?.currentSrc || heroImgEl?.getAttribute("src") || "";
      const sitemapLinked = Boolean(document.querySelector('link[rel="sitemap"]'));
      const structuredDataCount = document.querySelectorAll('script[type="application/ld+json"]').length;
      const consentEl = Array.from(
        document.querySelectorAll('[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [aria-label*="cookie" i]')
      ).find((el) => (el.innerText || "").trim().length > 20);
      const bannerTxt = (consentEl?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120);
      const consentBtns = Array.from((consentEl || document).querySelectorAll("button, a[role='button']"))
        .map((b) => (b.innerText || "").trim().toLowerCase());
      const acceptButtonFound = consentBtns.some((t) => /\b(accept|allow|agree)\b/.test(t));
      const rejectOrManageFound = consentBtns.some((t) =>
        /\b(reject|decline|deny|necessary only|manage|preferences|settings|customi[sz]e)\b/.test(t)
      );
      const docOverflowCount = document.documentElement.scrollWidth > window.innerWidth + 4 ? 1 : 0;

      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const boxFor = (el, role, label) => {
        if (!el) return null;
        const st = window.getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return null;
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10 || r.bottom < 0 || r.top > vh) return null;
        return {
          role,
          label: label.slice(0, 40),
          xPct: Math.max(6, Math.min(94, Math.round(((r.left + r.width / 2) / vw) * 100))),
          yPct: Math.max(6, Math.min(94, Math.round(((r.top + r.height / 2) / vh) * 100))),
        };
      };
      const visualHeadingEl =
        Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]')).find((el) => {
          const r = el.getBoundingClientRect();
          const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
          return r.width > 40 && r.height > 14 && r.top > 20 && r.top < vh - 40 && txt.length >= 12;
        }) || h1El;
      const navTargetEl =
        document.querySelector('[role="tablist"] button, [role="tablist"] a, aside button, aside a, .dock-item, header nav a, header nav button, nav a, nav button') ||
        document.querySelector("header a, header button");
      const elementBoxes = [
        boxFor(visualHeadingEl, "h1", (visualHeadingEl?.innerText || visualHeadingEl?.textContent || "").replace(/\s+/g, " ").trim() || "Primary heading"),
        boxFor(interactiveEls.find((el) => { const r = el.getBoundingClientRect(); return r.width > 40 && r.height > 20 && r.top > 80 && r.top < vh - 40; }) || null, "cta", aboveFoldCtaLabels[0] || "Primary CTA"),
        boxFor(navTargetEl, "nav", (navTargetEl?.innerText || navTargetEl?.getAttribute?.("aria-label") || "Navigation / Dock").replace(/\s+/g, " ").trim()),
        boxFor(document.querySelector("main article, main section:nth-of-type(2), .card, [data-card]") || document.querySelector(".app-window.active, main"), "featured", "Featured region"),
      ].filter(Boolean);

      return {
        webVitals: { ttfbMs, fcpMs, lcpMs, cls },
        seoOg,
        totalImages: imgs.length,
        missingAltImages,
        brokenImages,
        landmarkCount,
        headingHierarchyValid,
        metaRobots,
        semanticTextRatioPct,
        clickableDivCount,
        uniqueHrefs,
        uxSignals: {
          h1FontSizePx,
          bodyFontSizePx,
          h1BodyRatio,
          visualHeadingPx,
          visualHeadingText: visualHeadingText.slice(0, 90),
          visualHeadingRatio,
          hasHeroSubtitle,
          heroSubtitleSample,
          aboveFoldCtaCount: aboveFoldCtaLabels.length,
          aboveFoldCtaLabels: Array.from(new Set(aboveFoldCtaLabels)).slice(0, 6),
          hasLangAttr: Boolean(document.documentElement.getAttribute("lang")?.trim()),
          hasViewportMeta: Boolean(document.querySelector('meta[name="viewport"]')),
        },
        elementBoxes,
        navLabels,
        lcpDetail,
        mixedContentUrls,
        thirdPartyHosts,
        intelligenceProbe: {
          htmlLang,
          dirAttr,
          hreflangs,
          mixedLanguageSignals,
          rtlCharsCount,
          overflowCount: docOverflowCount,
          sectionCount,
          navLabels,
          headingSample,
          ctaCount: aboveFoldCtaLabels.length,
          heroImageSrc: heroImageSrc.slice(0, 180),
          titleLength: (document.title?.trim() || "").length,
          metaDescriptionLength: seoOg.description.length,
          canonicalUrl: seoOg.canonicalUrl,
          metaRobots,
          sitemapLinked,
          structuredDataCount,
          consentBannerDetected: Boolean(consentEl),
          bannerSample: bannerTxt,
          acceptButtonFound,
          rejectOrManageFound,
          thirdPartyHosts,
        },
      };
    }, normalizedUrl);

    const brokenLinks = [];

    const [, llmsRes, robotsRes, sitemapRes] = await Promise.all([
      Promise.race([
        Promise.all(
          extraAudit.uniqueHrefs.map(async (linkEntry) => {
            const linkUrl = typeof linkEntry === "string" ? linkEntry : linkEntry.url;
            try {
              const reqHeaders = {
                "User-Agent":
                  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
              };
              let lr = await safeWorkerFetch(linkUrl, {
                method: "HEAD",
                headers: reqHeaders,
                signal: AbortSignal.timeout(2500),
              });
              if (lr.status === 405 || lr.status === 403 || lr.status === 404 || lr.status === 501) {
                lr = await safeWorkerFetch(linkUrl, {
                  method: "GET",
                  headers: reqHeaders,
                  signal: AbortSignal.timeout(2500),
                });
              }
              if (isBrokenExternalResponse(linkUrl, lr.status, lr.headers.get("cf-mitigated"))) {
                brokenLinks.push({
                  url: linkUrl,
                  status: lr.status,
                  sourcePath: typeof linkEntry === "string" ? undefined : linkEntry.sourcePath,
                  anchorText: typeof linkEntry === "string" ? undefined : linkEntry.anchorText,
                });
              }
            } catch {}
          })
        ),
        new Promise((resolve) => setTimeout(resolve, 7500)),
      ]),
      llmsTxtPromise,
      robotsTxtPromise,
      sitemapXmlPromise,
    ]);

    const blockedAiBots = robotsRes.ok ? parseRobotsAiBotBlocks(robotsRes.text) : [];
    const aiDiscovery = {
      hasLlmsTxt: llmsRes.ok,
      llmsTxtUrl: llmsRes.ok ? `${parsed.origin}/llms.txt` : undefined,
      llmsTxtPreview: llmsRes.ok ? llmsRes.text.slice(0, 260).trim() : undefined,
      hasRobotsTxt: robotsRes.ok,
      blockedAiBots,
      hasSitemapXml: sitemapRes.ok,
      jsonLdTypes: renderedSignals.jsonLdTypes,
      landmarkCount: extraAudit.landmarkCount,
      headingHierarchyValid: extraAudit.headingHierarchyValid,
      metaRobots: extraAudit.metaRobots || undefined,
      semanticTextRatioPct: extraAudit.semanticTextRatioPct,
      clickableDivCount: extraAudit.clickableDivCount,
      webAiScore: computeWebAiReadinessScore({
        rawScore: buildFactsForCategory(category, rawSignals).filter((f) => f.found).length,
        renderedScore: buildFactsForCategory(category, renderedSignals).filter((f) => f.found).length,
        hasLlmsTxt: llmsRes.ok,
        jsonLdCount: renderedSignals.jsonLdTypes.length,
        hasRobotsTxt: robotsRes.ok,
        hasSitemapXml: sitemapRes.ok,
        blockedAiBotsCount: blockedAiBots.length,
        landmarkCount: extraAudit.landmarkCount,
        headingHierarchyValid: extraAudit.headingHierarchyValid,
        metaRobots: extraAudit.metaRobots,
      }),
    };

    let axeDesktopViolations = 0;
    const axeSummary = [];
    const axeNodeSamples = [];
    if (isRenderEnv) {
      const liteViolations = await runLightweightAccessibilityAudit(page);
      axeDesktopViolations = liteViolations.length;
      for (const v of liteViolations.slice(0, 6)) {
        axeSummary.push({ id: v.id, impact: v.impact, description: v.description, nodes: v.nodes });
        if (v.sampleTarget && axeNodeSamples.length < 4) {
          axeNodeSamples.push({ ruleId: v.id, target: v.sampleTarget, html: v.sampleHtml });
        }
      }
    } else if (Date.now() - startTime < 55000) {
      try {
        const { default: AxeBuilder } = await import("@axe-core/playwright");
        const axeD = await new AxeBuilder({ page })
          .options({ resultTypes: ["violations"] })
          .analyze();
        axeDesktopViolations = axeD.violations.length;
        for (const v of axeD.violations.slice(0, 6)) {
          axeSummary.push({ id: v.id, impact: v.impact || "moderate", description: v.help, nodes: v.nodes.length });
          const fn = v.nodes[0];
          if (fn && axeNodeSamples.length < 4) {
            axeNodeSamples.push({ ruleId: v.id, target: String(fn.target?.[0] ?? ""), html: String(fn.html ?? "").slice(0, 140) });
          }
        }
      } catch {}
    }
    const fallbackResumeLink = await page
      .evaluate(() => {
        const links = Array.from(document.querySelectorAll("a[href]"));
        const hit = links.find((a) => {
          const txt = `${a.innerText || ""} ${a.getAttribute("aria-label") || ""} ${a.href}`;
          return /\b(résumé|resume|curriculum)\b|\/cv(?:[/?#.]|$)|(?:resume|cv)[^/]*\.pdf/i.test(txt);
        });
        return hit?.href || "";
      })
      .catch(() => "");
    if (fallbackResumeLink && !discoveredResumeUrl) discoveredResumeUrl = fallbackResumeLink;

    // Capture live visual screenshots for top verified internal routes (e.g. /pricing, /customers) when A-Z screenshot slots remain
    const maxRouteShots = isRenderEnv ? 4 : 6;
    const routeShotTargets = aToZItems
      .filter((it) => it.kind === "route" && !it.imageKey && it.responsive && it.urlAfter)
      .slice(0, maxRouteShots);
    if (
      routeShotTargets.length > 0 &&
      aToZScreenshotIdx < maxAtoZScreenshots &&
      Date.now() - startTime < (isRenderEnv ? 145000 : 145000)
    ) {
      for (const routeItem of routeShotTargets) {
        if (aToZScreenshotIdx >= maxAtoZScreenshots || Date.now() - startTime >= (isRenderEnv ? 165000 : 165000)) {
          break;
        }
        try {
          await page.goto(routeItem.urlAfter, { waitUntil: "domcontentloaded", timeout: 5200 });
          await page.waitForTimeout(280);
          const shotKey = await recordAtoZScreenshot(`routeview:${routeItem.urlAfter}`);
          if (shotKey) {
            routeItem.imageKey = shotKey;
            routeItem.beforeImageKey = "desktop10";
          }
          const subDom = await page
            .evaluate(() => ({
              h1: (document.querySelector("h1")?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60),
              controls: document.querySelectorAll("a[href], button, [role='tab']").length,
            }))
            .catch(() => null);
          if (subDom) {
            const subPath = new URL(routeItem.urlAfter).pathname.replace(/\/+$/, "") || "/";
            const matchSub = subPagesAudited.find((sp) => (sp.path.replace(/\/+$/, "") || "/") === subPath);
            if (matchSub) {
              if (subDom.h1) matchSub.h1 = subDom.h1;
              if (subDom.controls > 0) matchSub.buttonsCount = subDom.controls;
            }
          }
        } catch {}
      }
      aToZAudit.screenshotsCount = aToZScreenshotIdx;
    }

    let customScenarioResults;
    if (Array.isArray(customScenarios) && customScenarios.length > 0) {
      await onStage?.(`Running ${customScenarios.length} custom test scenario(s)`);
      customScenarioResults = [];
      for (let sIdx = 0; sIdx < customScenarios.slice(0, 2).length; sIdx++) {
        const sc = customScenarios[sIdx];
        if (!sc || !sc.name || !Array.isArray(sc.steps)) continue;
        await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {});
        const stepResults = [];
        let scenarioPassed = true;
        for (let stIdx = 0; stIdx < sc.steps.slice(0, 5).length; stIdx++) {
          const st = sc.steps[stIdx];
          const t0 = Date.now();
          let passed = false;
          let detail = "";
          try {
            if (st.action === "navigate") {
              const resolved = new URL(String(st.target || ""), parsed.origin);
              if (resolved.origin !== parsed.origin) {
                throw new Error("Cross-origin navigate blocked for safety.");
              }
              await page.goto(resolved.toString(), {
                waitUntil: "domcontentloaded",
                timeout: 10000,
              });
              passed = true;
              detail = `Navigated to ${resolved.pathname}`;
            } else if (st.action === "click") {
              const tgt = String(st.target || "");
              const loc = page
                .locator(tgt)
                .or(page.getByRole("button", { name: tgt }))
                .or(page.getByRole("link", { name: tgt }))
                .or(page.getByText(tgt, { exact: false }))
                .first();
              await loc.click({ timeout: 3500 });
              await page.waitForTimeout(450);
              passed = true;
              detail = `Clicked "${tgt}"`;
            } else if (st.action === "fill") {
              const tgt = String(st.target || "");
              const field = page
                .locator(tgt)
                .or(page.getByPlaceholder(tgt))
                .or(page.getByLabel(tgt))
                .first();
              await field.fill(String(st.value || ""), { timeout: 3500 });
              passed = true;
              detail = `Filled "${tgt}"`;
            } else if (st.action === "verify_text") {
              const tgt = String(st.target || "");
              const bodyTxt = await page.evaluate(() => document.body?.innerText || "");
              passed = bodyTxt.toLowerCase().includes(tgt.toLowerCase());
              detail = passed
                ? `Found expected text "${tgt}"`
                : `Expected text "${tgt}" was not visible on page`;
            }
          } catch (stepErr) {
            passed = false;
            detail =
              stepErr instanceof Error ? stepErr.message.slice(0, 140) : "Step failed";
          }
          if (!passed) scenarioPassed = false;
          stepResults.push({
            index: stIdx + 1,
            action: st.action,
            target: st.target,
            ...(st.value ? { value: st.value } : {}),
            passed,
            detail,
            durationMs: Math.max(1, Date.now() - t0),
          });
        }
        const screenshotKey = `custom_scenario_${sIdx}`;
        try {
          images[screenshotKey] = await page.screenshot({
            type: "jpeg",
            quality: 74,
          });
        } catch {}
        customScenarioResults.push({
          name: sc.name,
          passed: scenarioPassed,
          steps: stepResults,
          screenshotKey,
        });
      }
    }

    await desktopCdp?.detach().catch(() => {});
    await page.goto("about:blank").catch(() => {});
    await desktopContext.close().catch(() => {});
    await onStage?.("Auditing mobile 390×844 viewport");
    if (isRenderEnv) {
      // Close the desktop Chromium process before opening mobile on 512MB Render so V8/compositor RSS is reclaimed
      await browser.close().catch(() => {});
      browser = null;
      if (typeof global.gc === "function") {
        try { global.gc(); } catch {}
      }
      await new Promise((r) => setTimeout(r, 120));
      browser = await chromium.launch({ headless: true, args: launchArgs });
    } else if (typeof global.gc === "function") {
      try { global.gc(); } catch {}
    }

    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    await attachSsrfRouteGuard(mobileContext, {
      isBlockedRequest: (_route, req) => shouldBlockHeavyAsset(req.url(), req.resourceType()),
      getExtraHeaders: (req) => {
        if (!bearerTokenVal) return null;
        try {
          if (new URL(req.url()).origin === parsed.origin) {
            return { authorization: `Bearer ${bearerTokenVal}` };
          }
        } catch {}
        return null;
      },
    });
    if (desktopCookiesAfterLogin.length > 0) {
      await mobileContext.addCookies(desktopCookiesAfterLogin).catch(() => {});
    }
    const mobilePage = await mobileContext.newPage();
    if (
      Object.keys(transferredLocalStorage).length > 0 ||
      Object.keys(transferredSessionStorage).length > 0
    ) {
      await mobilePage.addInitScript(
        ({ origin, localEntries, sessionEntries }) => {
          try {
            if (window.location.origin !== origin) return;
            for (const [k, v] of Object.entries(localEntries)) localStorage.setItem(k, v);
            for (const [k, v] of Object.entries(sessionEntries)) sessionStorage.setItem(k, v);
          } catch {}
        },
        {
          origin: transferredStorageOrigin,
          localEntries: transferredLocalStorage,
          sessionEntries: transferredSessionStorage,
        }
      );
    }
    await mobilePage.addInitScript(() => {
      window.__ssMobileLcp = 0;
      try {
        new PerformanceObserver((list) => {
          const last = list.getEntries().at(-1);
          if (last) window.__ssMobileLcp = Math.round(last.startTime);
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch {}
    });
    const mobileStart = Date.now();
    let throttledMobileLcpMs = loadTimeMs;
    let mobileMetrics = {
      horizontalOverflow: false,
      smallTapTargetCount: 0,
      totalTapTargets: Math.max(1, aToZAudit.testedCount),
      smallTextNodes: 0,
      mobilePins: [],
    };
    let axeMobileViolations = 0;
    const mobileAxeSummary = [];

    try {
      await mobilePage.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      await mobilePage.waitForLoadState("networkidle", { timeout: 750 }).catch(() => {});
      const mobileElapsedMs = Date.now() - mobileStart;
      throttledMobileLcpMs = await mobilePage
        .evaluate((fb) => {
          const fcp = performance.getEntriesByType("paint").find((p) => p.name === "first-contentful-paint");
          return (window.__ssMobileLcp > 0 ? window.__ssMobileLcp : Math.round(fcp?.startTime || 0)) || fb;
        }, mobileElapsedMs)
        .catch(() => mobileElapsedMs);
      images.mobile3 = await mobilePage
        .screenshot({ type: "jpeg", quality: isRenderEnv ? 54 : 78, animations: "disabled", timeout: 7500 })
        .catch(() =>
          mobilePage
            .screenshot({ type: "jpeg", quality: isRenderEnv ? 50 : 72, animations: "allow", timeout: 6000 })
            .catch(() => images.desktop10)
        );

      mobileMetrics = await mobilePage.evaluate(() => {
        const horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth + 4;
        const visibleTaps = Array.from(document.querySelectorAll('a, button, [role="button"], input[type="submit"]')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < 1600;
        });
        const smallTapTargetCount = visibleTaps.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width < 44 || r.height < 44;
        }).length;
        const smallTextNodes = Array.from(document.querySelectorAll("p, li, span, a")).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (el.innerText || "").trim().length >= 4 && parseFloat(window.getComputedStyle(el).fontSize || "16") < 13;
        }).length;

        const vw = Math.max(320, window.innerWidth || 390);
        const vh = Math.max(400, window.innerHeight || 844);
        const clamp = (n) => Math.max(5, Math.min(95, Math.round(n)));
        const mobilePins = [];
        const h1 = document.querySelector("h1, h2");
        if (h1) {
          const hr = h1.getBoundingClientRect();
          if (hr.width > 0 && hr.top < vh) {
            mobilePins.push({
              number: mobilePins.length + 1,
              x: clamp(((hr.left + hr.width / 2) / vw) * 100),
              y: clamp(((Math.max(12, hr.top) + Math.min(hr.height, 80) / 2) / vh) * 100),
              label: "Mobile headline framing",
              issue: hr.right > vw + 2 ? "Headline clips past 390px mobile width." : `Mobile headline renders cleanly (${Math.round(parseFloat(window.getComputedStyle(h1).fontSize || "24"))}px).`,
              fix: hr.right > vw + 2 ? "Clamp font size (`clamp(1.6rem, 6vw, 3rem)`) and add `break-words`." : "Keep mobile headline concise (<= 2 lines).",
              selector: h1.tagName.toLowerCase(),
              severity: hr.right > vw + 2 ? "bad" : "ok",
            });
          }
        }
        for (const el of visibleTaps.filter((t) => { const r = t.getBoundingClientRect(); return r.top < vh && (r.width < 44 || r.height < 44); }).slice(0, 3)) {
          const r = el.getBoundingClientRect();
          const lbl = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "Tap control").trim().slice(0, 26);
          mobilePins.push({
            number: mobilePins.length + 1,
            x: clamp(((r.left + r.width / 2) / vw) * 100),
            y: clamp(((r.top + r.height / 2) / vh) * 100),
            label: `Small tap: ${lbl}`,
            issue: `Touch box is ${Math.round(r.width)}x${Math.round(r.height)}px (< 44x44px target).`,
            fix: "Add min-h-[44px] min-w-[44px] padding.",
            selector: el.tagName.toLowerCase(),
            severity: "warn",
          });
        }
        if (horizontalOverflow) {
          mobilePins.push({
            number: mobilePins.length + 1,
            x: 88,
            y: 52,
            label: "Mobile horizontal overflow",
            issue: `Content extends ${Math.round(document.documentElement.scrollWidth - vw)}px wider than 390px viewport.`,
            fix: "Add max-w-full overflow-x-clip and min-w-0.",
            selector: "body",
            severity: "bad",
          });
        }
        return { horizontalOverflow, smallTapTargetCount, totalTapTargets: visibleTaps.length, smallTextNodes, mobilePins };
      });

      aToZAudit.mobilePins = mobileMetrics.mobilePins;

      await mobilePage.evaluate(() => window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.35, 700), behavior: "instant" }));
      await mobilePage.waitForTimeout(180);
      images.mobilefolders = await mobilePage
        .screenshot({ type: "jpeg", quality: isRenderEnv ? 48 : 72, animations: "disabled", timeout: 6500 })
        .catch(() =>
          mobilePage
            .screenshot({ type: "jpeg", quality: isRenderEnv ? 44 : 68, animations: "allow", timeout: 5000 })
            .catch(() => images.mobile3)
        );
      await mobilePage.evaluate(() => window.scrollTo({ top: Math.min(document.body.scrollHeight * 0.7, 1400), behavior: "instant" }));
      await mobilePage.waitForTimeout(180);
      images.mobilecase = await mobilePage
        .screenshot({ type: "jpeg", quality: isRenderEnv ? 48 : 72, animations: "disabled", timeout: 6500 })
        .catch(() =>
          mobilePage
            .screenshot({ type: "jpeg", quality: isRenderEnv ? 44 : 68, animations: "allow", timeout: 5000 })
            .catch(() => images.mobile3)
        );

      if (!isRenderEnv && Date.now() - startTime < 68000) {
        try {
          const { default: AxeBuilder } = await import("@axe-core/playwright");
          const axeM = await new AxeBuilder({ page: mobilePage }).options({ resultTypes: ["violations"] }).analyze();
          axeMobileViolations = axeM.violations.length;
          for (const v of axeM.violations.slice(0, 6)) {
            mobileAxeSummary.push({ id: v.id, impact: v.impact || "moderate", description: v.help, nodes: v.nodes.length });
          }
        } catch {}
      } else if (isRenderEnv) {
        const liteMobile = await runLightweightAccessibilityAudit(mobilePage);
        axeMobileViolations = liteMobile.length;
        for (const v of liteMobile.slice(0, 6)) {
          mobileAxeSummary.push({ id: v.id, impact: v.impact, description: v.description, nodes: v.nodes });
        }
      }
    } catch {
      images.mobile3 = images.mobile3 || images.desktop10;
      images.mobilefolders = images.mobilefolders || images.mobile3;
      images.mobilecase = images.mobilecase || images.mobile3;
    }
    await mobilePage.goto("about:blank").catch(() => {});
    await mobileContext.close().catch(() => {});
    if (typeof global.gc === "function") {
      try { global.gc(); } catch {}
    }

    const modes = {
      raw: buildModeData("raw", "Initial HTML", category, rawSignals, "Content availability", rawSignals.textLength < 250 ? "The raw HTTP response ships minimal body copy." : "The initial HTML includes server-rendered headings and summary copy.", aiDiscovery),
      nojs: buildModeData("nojs", "Scripts disabled", category, noJsSignals, "Fallback access", noJsSignals.textLength < 150 ? "With JavaScript turned off, core content disappears." : "Core copy and navigation remain readable without client scripts.", aiDiscovery),
      rendered: buildModeData("rendered", "Loaded page", category, renderedSignals, "Link discovery", renderedSignals.directProjectLinks < 3 ? "Key details depend on in-page clicks rather than direct <a href> routes." : `After scripts execute, ${renderedSignals.directProjectLinks} navigable links and primary headings are exposed.`, aiDiscovery),
      interactive: buildModeData("interactive", "Interactive browser", category, interactiveSignals, "Shareability", "Navigating into primary links and scrolled sections surfaces the deepest context.", aiDiscovery),
    };

    let resumeArtifacts = {
      found: false,
      source: "portfolio_fallback",
      text: "",
      charCount: 0,
      ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
    };
    if (resumeInput?.resumeText?.trim()) {
      const clean = String(resumeInput.resumeText).trim().slice(0, 12000);
      resumeArtifacts = {
        found: true,
        source: "user_provided",
        resumeUrl: resumeInput.resumeUrl,
        text: clean,
        charCount: clean.length,
        ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
      };
    } else if (resumeInput?.resumeUrl?.trim()) {
      const fetchedUser = await fetchResumeTextFromUrl(String(resumeInput.resumeUrl).trim());
      if (fetchedUser && fetchedUser.text.length >= 60) {
        resumeArtifacts = {
          found: true,
          source: "user_provided",
          resumeUrl: fetchedUser.finalUrl,
          text: fetchedUser.text,
          charCount: fetchedUser.text.length,
          ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
        };
      }
    } else {
      if (downloadedPdfText.length >= 60) {
        resumeArtifacts = {
          found: true,
          source: "site_pdf",
          resumeUrl: downloadedPdfUrl || `${parsed.origin}/resume.pdf`,
          text: downloadedPdfText,
          charCount: downloadedPdfText.length,
          ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
        };
      }

      if (!resumeArtifacts.found) {
        const pdfProbeOrder = Array.from(
          new Set([
            ...Array.from(candidatePdfUrls),
            ...(discoveredResumeUrl ? [discoveredResumeUrl] : []),
            `${parsed.origin}/resume.pdf`,
            `${parsed.origin}/cv.pdf`,
            `${parsed.origin}/Resume.pdf`,
          ])
        ).slice(0, 6);

        for (const candidateUrl of pdfProbeOrder) {
          const fetched = await fetchResumeTextFromUrl(candidateUrl);
          if (fetched && fetched.isPdf && fetched.text.length >= 60) {
            resumeArtifacts = {
              found: true,
              source: "site_pdf",
              resumeUrl: fetched.finalUrl,
              text: fetched.text,
              charCount: fetched.text.length,
              ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
            };
            break;
          }
        }
      }

      if (!resumeArtifacts.found && discoveredResumeUrl) {
        const fetchedPage = await fetchResumeTextFromUrl(discoveredResumeUrl);
        if (fetchedPage && fetchedPage.text.length >= 60) {
          resumeArtifacts = {
            found: true,
            source: fetchedPage.isPdf ? "site_pdf" : "site_page",
            resumeUrl: fetchedPage.finalUrl,
            text: fetchedPage.text,
            charCount: fetchedPage.text.length,
            ...(resumeModalText.length >= 80 ? { siteInfoText: resumeModalText } : {}),
          };
        } else {
          resumeArtifacts.resumeUrl = discoveredResumeUrl;
        }
      }

      if (!resumeArtifacts.found && resumeModalText.length >= 80) {
        resumeArtifacts = {
          found: true,
          source: "site_modal",
          resumeUrl: resumeArtifacts.resumeUrl,
          text: resumeModalText,
          charCount: resumeModalText.length,
          siteInfoText: resumeModalText,
        };
      }
    }

    const siteTitle = (renderedSignals.h1 || renderedSignals.title.split(/[|\-–—]/)[0]?.trim() || host).slice(0, 64);
    lastGoodDesktopShot = null;
    const imagesBase64 = {};
    for (const k of Object.keys(images)) {
      const buf = images[k];
      if (buf) {
        imagesBase64[k] = Buffer.isBuffer(buf) ? buf.toString("base64") : String(buf);
      }
      delete images[k];
    }
    if (typeof global.gc === "function") { try { global.gc(); } catch {} }

    return {
      artifacts: {
        normalizedUrl,
        host,
        siteTitle,
        loadTimeMs,
        hasSkipOrOverlay,
        skipButtonText,
        prefersReducedMotionSafe,
        horizontalOverflowMobile: mobileMetrics.horizontalOverflow,
        earlyTextLength,
        keyboardSummary: { tabStops: workedLabels.length, focusVisibleCount, escapeClosedModal, workedLabels: workedLabels.slice(0, 5) },
        modes,
        rawSignals,
        renderedSignals,
        interactiveSignals,
        axeDesktopViolations,
        axeMobileViolations,
        axeSummary,
        mobileAxeSummary,
        axeNodeSamples,
        webVitals: { ...extraAudit.webVitals, lcpMs: extraAudit.webVitals.lcpMs || loadTimeMs },
        seoOg: extraAudit.seoOg,
        linkHealth: {
          totalChecked: extraAudit.uniqueHrefs.length,
          brokenLinks,
          missingAltImages: extraAudit.missingAltImages,
          totalImages: extraAudit.totalImages,
        },
        uxSignals: extraAudit.uxSignals,
        mobileMetrics,
        elementBoxes: extraAudit.elementBoxes,
        journeyPages,
        navLabels: extraAudit.navLabels,
        runtimeHealth: {
          consoleErrors,
          pageErrors,
          failedRequests,
          brokenImages: extraAudit.brokenImages,
          oversizedImages,
          totalTransferKb: Math.round(totalTransferBytes / 1024),
          requestCount,
          throttledMobileLcpMs,
        },
        aiDiscovery,
        iframeBlocked,
        iframeBlockReason,
        authenticatedVisit: hasAuthSession,
        authVerification,
        aToZAudit,
        loadingScreenReview,
        projectReview,
        resumeArtifacts,
        lcpDetail: extraAudit.lcpDetail,
        securityProbe: {
          httpsEnabled: parsed.protocol === "https:",
          headers: securityHeadersSnapshot,
          setCookieHeaders,
          mixedContentUrls: extraAudit.mixedContentUrls || [],
          thirdPartyHosts: extraAudit.thirdPartyHosts || [],
        },
        ...(customScenarioResults ? { customScenarioResults } : {}),
        intelligenceProbe: {
          ...extraAudit.intelligenceProbe,
          sitemapLinked: Boolean(extraAudit.intelligenceProbe?.sitemapLinked || aiDiscovery.hasSitemapXml),
        },
        environmentManifest: {
          browserName: "Chromium",
          browserVersion: browserVersionStr,
          osPlatform: process.platform,
          desktopViewport: simulationOptions?.tabletViewport ? "768×1024" : "1440×900",
          mobileViewport: "390×844",
          networkProfile: simulationOptions?.slow4g ? "Simulated Slow 4G (160ms RTT)" : "Standard",
          locale: simulationOptions?.locale || "en-US",
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          engineVersion: "sitescope-2.4",
          auditMode,
          simulatedConditions,
          cacheState: "fresh",
          capturedAt: new Date().toISOString(),
        },
      },
      imagesBase64,
    };
  } finally {
    await browser?.close().catch(() => {});
  }
}

app.post("/audit", async (req, res) => {
  if (WORKER_SECRET) {
    const incoming = req.headers["x-worker-secret"];
    if (incoming !== WORKER_SECRET) {
      return res.status(401).json({ error: "Unauthorized worker call." });
    }
  }
  const { url, category = "other", focusQuestion = "", auditDepth = "full", auditMode = "interactive", simulationOptions, authConfig, resumeInput, customScenarios } = req.body || {};
  try {
    await assertPublicResolvedHost(url);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Invalid URL" });
  }
  try {
    const lane = auditDepth === "standard" ? "quick" : "full";
    const result = await enqueueWorkerJob(
      () => runHeadlessAudit({ url, category, focusQuestion, auditDepth, auditMode, simulationOptions, authConfig, resumeInput, customScenarios }),
      lane
    );
    res.json(result);
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "Worker audit error";
    const statusCode =
      error && typeof error === "object" && error.statusCode === 503
        ? 503
        : /blocked by cloudflare|captcha|bot protection/i.test(errMsg)
          ? 403
          : 500;
    res.status(statusCode).json({ error: errMsg });
  }
});

const cancelledRequestIds = new Set();

async function isRequestCancelled(requestId) {
  if (!requestId) return false;
  if (cancelledRequestIds.has(requestId)) return true;
  if (redisPubClient) {
    try {
      const flag = await redisPubClient.get(`sitescope:cancel:${requestId}`);
      if (flag) {
        cancelledRequestIds.add(requestId);
        return true;
      }
    } catch {}
  }
  return false;
}

function isRetryableWorkerError(errMsg) {
  const msg = String(errMsg || "").toLowerCase();
  if (!msg) return true;
  return !/invalid url|missing url|only http|private|loopback|metadata|cloudflare|captcha|bot protection|err_name_not_resolved|enotfound|not allowed|cancelled by user|http 400|http 401|http 403|http 404/.test(
    msg
  );
}

app.post("/cancel-async", (req, res) => {
  if (WORKER_SECRET) {
    const incoming = req.headers["x-worker-secret"];
    if (incoming !== WORKER_SECRET) {
      return res.status(401).json({ error: "Unauthorized worker call." });
    }
  }
  const reqId = String(req.body?.requestId || "").trim();
  if (!reqId) return res.status(400).json({ error: "Missing requestId." });
  cancelledRequestIds.add(reqId);
  if (cancelledRequestIds.size > 500) {
    const oldest = cancelledRequestIds.values().next().value;
    if (oldest) cancelledRequestIds.delete(oldest);
  }
  if (redisPubClient) {
    redisPubClient.set(`sitescope:cancel:${reqId}`, "1", "EX", 600).catch(() => {});
  }
  broadcastWsEvent(reqId, {
    type: "failed",
    status: "Declined",
    progressStage: "Cancelled by user",
  });
  res.json({ ok: true, requestId: reqId });
});

async function executeAndDeliverWebhookAudit({
  requestId,
  url,
  category = "other",
  focusQuestion = "",
  auditDepth = "full",
  auditMode = "interactive",
  simulationOptions,
  authConfig,
  resumeInput,
  customScenarios,
  webhookUrl,
  callbackMeta,
}) {
  if (await isRequestCancelled(requestId)) {
    return;
  }
  const completedStages = [];
  let currentStage = "Launching headless browser & connecting";
  let sentEarlyHero = false;

  const emitStage = async (nextStage, earlyHeroBuf) => {
    if (await isRequestCancelled(requestId)) {
      throw new Error("Audit cancelled by user.");
    }
    if (currentStage && currentStage !== nextStage && !completedStages.includes(currentStage)) {
      completedStages.push(currentStage);
    }
    currentStage = nextStage;
    broadcastWsEvent(requestId, {
      type: "progress",
      status: "Reviewing",
      progressStage: nextStage,
      completedStages: [...completedStages],
    });
    const includeHero = Boolean(!sentEarlyHero && earlyHeroBuf && Buffer.isBuffer(earlyHeroBuf));
    if (includeHero) sentEarlyHero = true;
    await sendSignedWebhook(webhookUrl, {
      event: "progress",
      requestId,
      progressStage: nextStage,
      completedStages: [...completedStages],
      ...(includeHero ? { earlyHeroBase64: earlyHeroBuf.toString("base64") } : {}),
    }).catch(() => {});
  };

  const heartbeatTimer = setInterval(() => {
    sendSignedWebhook(webhookUrl, {
      event: "progress",
      requestId,
      progressStage: currentStage,
      completedStages: [...completedStages],
    }).catch(() => {});
  }, 25000);

  try {
    const result = await Promise.race([
      runHeadlessAudit({
        url,
        category,
        focusQuestion,
        auditDepth,
        auditMode,
        simulationOptions,
        authConfig,
        resumeInput,
        customScenarios,
        onStage: emitStage,
      }),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error("Render worker exceeded 270s audit timeout while loading heavy page assets.")),
          270000
        )
      ),
    ]);

    // Keep webhook payload cleanly below Vercel's 4.5 MB limit
    let totalB64 = Object.values(result.imagesBase64).reduce((s, v) => s + String(v || "").length, 0);
    if (totalB64 > 3400000) {
      const trimKeys = Object.keys(result.imagesBase64)
        .filter((k) => /^atoz_\d+$/.test(k))
        .sort((a, b) => Number(b.slice(5)) - Number(a.slice(5)));
      for (const k of trimKeys) {
        if (totalB64 <= 3400000) break;
        totalB64 -= result.imagesBase64[k].length;
        delete result.imagesBase64[k];
      }
    }

    if (currentStage && !completedStages.includes(currentStage)) {
      completedStages.push(currentStage);
    }
    broadcastWsEvent(requestId, {
      type: "progress",
      status: "Reviewing",
      progressStage: "Uploading screenshots & synthesizing AI critique",
      completedStages: [...completedStages],
    });

    const hookRes = await sendSignedWebhook(webhookUrl, {
      event: "completed_audit",
      requestId,
      completedStages,
      callbackMeta,
      artifacts: result.artifacts,
      imagesBase64: result.imagesBase64,
    });

    if (hookRes && hookRes.cancelled) {
      return;
    }

    if (hookRes && hookRes.reportSlug) {
      broadcastWsEvent(requestId, {
        type: "completed",
        status: "Completed",
        progressStage: "Review complete",
        completedStages,
        reportSlug: hookRes.reportSlug,
        previewImageUrl: hookRes.previewImageUrl,
      });
    } else {
      await sendSignedWebhook(webhookUrl, {
        event: "failed",
        requestId,
        completedStages,
        error: hookRes?.error || "Could not finalize report webhook payload on app server.",
      });
      broadcastWsEvent(requestId, {
        type: "failed",
        status: "Failed",
        progressStage: "Review failed",
        completedStages,
        errorMessage: hookRes?.error || "Could not finalize report webhook payload on app server.",
      });
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "Worker audit error";
    if (/cancelled by user/i.test(errMsg) || (await isRequestCancelled(requestId))) {
      broadcastWsEvent(requestId, {
        type: "failed",
        status: "Declined",
        progressStage: "Cancelled by user",
      });
      return;
    }
    const hookFail = await sendSignedWebhook(webhookUrl, {
      event: "failed",
      requestId,
      completedStages,
      error: errMsg,
    });
    broadcastWsEvent(requestId, {
      type: "failed",
      status: "Failed",
      progressStage: "Review failed",
      completedStages,
      errorMessage: hookFail?.errorMessage || errMsg,
      errorEasySummary: hookFail?.errorEasySummary,
    });
    throw error;
  } finally {
    clearInterval(heartbeatTimer);
  }
}

app.post("/audit-async", async (req, res) => {
  if (WORKER_SECRET) {
    const incoming = req.headers["x-worker-secret"];
    if (incoming !== WORKER_SECRET) {
      return res.status(401).json({ error: "Unauthorized worker call." });
    }
  }
  const {
    requestId,
    url,
    category = "other",
    focusQuestion = "",
    auditDepth = "full",
    auditMode = "interactive",
    simulationOptions,
    authConfig,
    resumeInput,
    customScenarios,
    webhookUrl,
    callbackMeta,
  } = req.body || {};
  if (!requestId || !webhookUrl) {
    return res.status(400).json({ error: "Missing requestId or webhookUrl." });
  }
  try {
    await assertPublicResolvedHost(url);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Invalid URL" });
  }

  const queueLane = auditDepth === "standard" ? "quick" : "full";
  const pendingCount = quickJobQueue.length + fullJobQueue.length;
  if (pendingCount >= MAX_LOCAL_QUEUE) {
    return res.status(503).json({
      error: "Worker queue is temporarily at capacity. Please retry shortly.",
    });
  }

  const laneDepth = queueLane === "quick" ? quickJobQueue.length : activeJobsCount + fullJobQueue.length;
  const queuePos = laneDepth + 1;
  broadcastWsEvent(requestId, {
    type: "progress",
    status: "Reviewing",
    queuePosition: queuePos,
    queueLane,
    progressStage:
      queuePos > 1
        ? `Queued on remote browser worker (#${queuePos} in ${queueLane} lane)`
        : "Queued on remote browser worker",
    completedStages: [],
  });
  res.status(202).json({ accepted: true, requestId, queuePosition: queuePos, queueLane });

  enqueueWorkerJob(
    () =>
      executeAndDeliverWebhookAudit({
        requestId,
        url,
        category,
        focusQuestion,
        auditDepth,
        auditMode,
        simulationOptions,
        authConfig,
        resumeInput,
        customScenarios,
        webhookUrl,
        callbackMeta,
      }),
    queueLane
  ).catch(() => {});
});

const httpServer = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

httpServer.on("upgrade", (req, socket, head) => {
  try {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (reqUrl.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    const requestId = reqUrl.searchParams.get("id") || "";
    const token = reqUrl.searchParams.get("token") || "";
    if (!verifyWsToken(requestId, token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, requestId);
    });
  } catch {
    socket.destroy();
  }
});

wss.on("connection", (ws, requestId) => {
  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });
  let room = wsRooms.get(requestId);
  if (!room) {
    room = new Set();
    wsRooms.set(requestId, room);
  }
  room.add(ws);

  const cached = wsStateCache.get(requestId);
  if (cached?.event) {
    try {
      ws.send(JSON.stringify(cached.event));
    } catch {}
  } else if (redisPubClient) {
    redisPubClient
      .get(`sitescope:state:${requestId}`)
      .then((raw) => {
        if (raw && ws.readyState === 1) {
          try {
            ws.send(raw);
          } catch {}
        }
      })
      .catch(() => {});
  }

  ws.on("close", () => {
    workerMetrics.wsDisconnects += 1;
    const r = wsRooms.get(requestId);
    if (r) {
      r.delete(ws);
      if (r.size === 0) wsRooms.delete(requestId);
    }
  });
});

const wsHeartbeat = setInterval(() => {
  for (const client of wss.clients) {
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    try {
      client.ping();
    } catch {}
  }
}, 25000);

wss.on("close", () => clearInterval(wsHeartbeat));

async function initDistributedBullMqAndPubSub() {
  const redisUrl = (process.env.REDIS_URL || process.env.BULLMQ_REDIS_URL || "").trim();
  if (!/^rediss?:\/\//i.test(redisUrl)) return;
  try {
    const [{ default: IORedis }, { Worker, UnrecoverableError }] = await Promise.all([
      import("ioredis"),
      import("bullmq"),
    ]);
    const tlsOpts = redisUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined;
    redisPubClient = new IORedis(redisUrl, { maxRetriesPerRequest: null, tls: tlsOpts });
    redisSubClient = new IORedis(redisUrl, { maxRetriesPerRequest: null, tls: tlsOpts });

    await redisSubClient.psubscribe("sitescope:ws:*");
    redisSubClient.on("pmessage", (_pattern, channel, message) => {
      try {
        const reqId = channel.replace(/^sitescope:ws:/, "");
        const parsedMsg = JSON.parse(message);
        deliverLocalWsFrame(reqId, parsedMsg);
      } catch {}
    });

    const bullConn = new IORedis(redisUrl, { maxRetriesPerRequest: null, tls: tlsOpts });
    const runBullJob = async (job, lane) => {
      const payload = job.data || {};
      const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
      if (process.env.RENDER && activeJobsCount > 0 && rssMb >= WORKER_RSS_LIMIT_MB) {
        await new Promise((r) => setTimeout(r, 4000));
      }
      try {
        await enqueueWorkerJob(() => executeAndDeliverWebhookAudit(payload), lane);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || "");
        if (!isRetryableWorkerError(msg)) {
          throw new UnrecoverableError(msg || "Permanent audit failure");
        }
        throw err;
      }
    };

    new Worker("sitescope-quick-audits", (job) => runBullJob(job, "quick"), {
      connection: bullConn,
      concurrency: WORKER_CONCURRENCY,
      ...(Number(process.env.GLOBAL_MAX_CONCURRENCY) > 0
        ? { maxStalledCount: 2, lockDuration: 120000 }
        : { lockDuration: 120000 }),
    });
    new Worker("sitescope-full-audits", (job) => runBullJob(job, "full"), {
      connection: bullConn,
      concurrency: Math.max(1, WORKER_CONCURRENCY),
      lockDuration: 180000,
    });

    bullmqActiveFlag = true;
    console.log(
      `SiteScope BullMQ distributed workers + Redis Pub/Sub active (concurrency=${WORKER_CONCURRENCY})`
    );
  } catch (err) {
    console.error("Distributed Redis/BullMQ init skipped cleanly:", err instanceof Error ? err.message : err);
  }
}

httpServer.listen(PORT, () => {
  console.log(`SiteScope Render Playwright & WebSocket Worker listening on port ${PORT}`);
  void initDistributedBullMqAndPubSub();
});
