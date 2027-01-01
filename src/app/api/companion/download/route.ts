import { NextResponse } from "next/server";
import { buildStoredZipArchive } from "@/lib/zip";

export async function GET(request: Request) {
  const origin =
    process.env.AUTH_URL?.trim() ||
    new URL(request.url).origin ||
    "https://sitescope.runs-on.dev";

  const manifestJson = JSON.stringify(
    {
      manifest_version: 3,
      name: "SiteScope Browser Companion",
      version: "1.0.0",
      description:
        "Audit the active tab in SiteScope, pick an element on any page, or send visual notes directly to a SiteScope Project.",
      permissions: ["activeTab", "scripting", "storage"],
      action: {
        default_popup: "popup.html",
        default_title: "SiteScope Browser Companion",
      },
    },
    null,
    2
  );

  const popupHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { width: 320px; font-family: system-ui, sans-serif; margin: 0; padding: 14px; background: #faf9f4; color: #141b33; }
  h1 { font-size: 15px; margin: 0 0 6px; }
  p { font-size: 12px; color: #4a5572; margin: 0 0 10px; }
  label { display: block; font-size: 11px; font-weight: 600; margin-top: 8px; }
  input, textarea { width: 100%; box-sizing: border-box; margin-top: 3px; padding: 6px 8px; border: 1px solid #cbd0de; border-radius: 6px; font-size: 12px; }
  button { margin-top: 10px; width: 100%; padding: 8px 10px; border-radius: 999px; border: 0; background: #141b33; color: #f5d565; font-weight: 600; cursor: pointer; font-size: 12px; }
  button.secondary { background: #eef1f8; color: #141b33; border: 1px solid #cbd0de; }
  #status { margin-top: 8px; font-size: 11.5px; color: #245c4b; word-break: break-word; }
</style>
</head>
<body>
  <h1>SiteScope Companion</h1>
  <p>Only inspects the current tab when you click an action below. Zero background tracking.</p>
  <label>SiteScope API Key (optional for Project notes)</label>
  <input id="apiKey" type="password" placeholder="sk_live_..." />
  <label>Note / Issue summary</label>
  <textarea id="note" rows="2" placeholder="e.g. Navbar overlaps hero on tablet"></textarea>
  <button id="auditBtn">Open Quick Audit on SiteScope ↗</button>
  <button id="captureBtn" class="secondary">Send Visual Issue to SiteScope</button>
  <div id="status"></div>
  <script src="popup.js"></script>
</body>
</html>`;

  const popupJs = `const API_ORIGIN = ${JSON.stringify(origin)};
const keyInput = document.getElementById("apiKey");
const noteInput = document.getElementById("note");
const statusEl = document.getElementById("status");

chrome.storage?.local.get(["sitescopeApiKey"], (res) => {
  if (res && res.sitescopeApiKey) keyInput.value = res.sitescopeApiKey;
});
keyInput.addEventListener("change", () => {
  chrome.storage?.local.set({ sitescopeApiKey: keyInput.value.trim() });
});

document.getElementById("auditBtn").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return;
  const target = API_ORIGIN + "/submit?url=" + encodeURIComponent(tab.url);
  chrome.tabs.create({ url: target });
});

document.getElementById("captureBtn").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) return;
  const apiKey = keyInput.value.trim();
  if (!apiKey) {
    statusEl.textContent = "Add your SiteScope API Key (from Submit Desk) to capture directly, or click Open Quick Audit.";
    return;
  }
  statusEl.textContent = "Capturing active tab evidence...";
  const screenshot = await chrome.tabs.captureVisibleTab(null, { format: "png" }).catch(() => null);
  const res = await fetch(API_ORIGIN + "/api/companion/capture", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + apiKey,
    },
    body: JSON.stringify({
      url: tab.url,
      title: tab.title || tab.url,
      note: noteInput.value.trim() || "Captured from Browser Companion",
      screenshotDataUrl: screenshot,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    statusEl.textContent = data.error || "Capture failed.";
    return;
  }
  statusEl.textContent = "Saved & queued! Track at: " + (data.trackUrl || API_ORIGIN + "/fleet");
});`;

  const readmeTxt = `SiteScope Browser Companion (Manifest V3)
=========================================
Privacy-first design: Does NOT read tabs or send any page data until you click an action in the popup.

How to install in Chrome / Edge / Brave:
1. Unzip this folder.
2. Open chrome://extensions in your browser.
3. Enable "Developer mode" (top right).
4. Click "Load unpacked" and select this folder.
5. Pin SiteScope Companion and paste an optional API key from ${origin}/submit.
`;

  const archiveBytes = buildStoredZipArchive([
    { name: "manifest.json", content: manifestJson },
    { name: "popup.html", content: popupHtml },
    { name: "popup.js", content: popupJs },
    { name: "README.txt", content: readmeTxt },
  ]);

  return new NextResponse(Buffer.from(archiveBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="sitescope-browser-companion.zip"',
      "Cache-Control": "no-store",
    },
  });
}
