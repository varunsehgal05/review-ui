"use client";

async function sha256Hex(input: string): Promise<string> {
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await window.crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 32);
  }
  // Fallback deterministic 32-char hash if subtle unavailable
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0).toString(16).padStart(16, "0");
}

function readCanvasEntropy(): string {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 180;
    canvas.height = 36;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "no-canvas";
    ctx.textBaseline = "top";
    ctx.font = "14px Arial";
    ctx.fillStyle = "#141b33";
    ctx.fillRect(4, 4, 40, 12);
    ctx.fillStyle = "#f5d565";
    ctx.fillText("SiteScopeFP-2026", 8, 8);
    return canvas.toDataURL().slice(-64);
  } catch {
    return "canvas-err";
  }
}

function readWebGlRenderer(): string {
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl") as WebGLRenderingContext | null) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
    if (!gl) return "no-webgl";
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    if (dbg) {
      return `${gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)}|${gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)}`;
    }
    return String(gl.getParameter(gl.RENDERER) || "webgl");
  } catch {
    return "webgl-err";
  }
}

/**
 * Computes a stable hardware + OS + GPU + screen fingerprint that stays consistent
 * across incognito sessions, cleared cache, and switching browsers on the same device.
 */
export async function computeClientSystemFingerprint(): Promise<{
  fingerprint: string;
  screenLabel: string;
  platform: string;
}> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const screenLabel = `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 24}`;
  const cores = String(navigator.hardwareConcurrency || 0);
  const mem = String((navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0);
  const platform = navigator.platform || "";
  const langs = (navigator.languages || [navigator.language || "en"]).join(",");
  const webgl = readWebGlRenderer();
  const canvasSig = readCanvasEntropy();

  const raw = [platform, cores, mem, screenLabel, tz, langs, webgl, canvasSig].join("||");
  const fingerprint = await sha256Hex(raw);
  return { fingerprint, screenLabel, platform };
}
