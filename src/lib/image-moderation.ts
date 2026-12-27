import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { checkSafeFilename } from "@/lib/moderation";
import { verifyImageMagicBytes } from "@/lib/security";

export interface ImageModerationResult {
  safe: boolean;
  reason?: string;
  engine?: "gemini" | "openai" | "heuristic";
}

const IMAGE_SAFETY_PROMPT = `You are a strict trust & safety image moderator for SiteScope (a professional developer & UI/UX portfolio review platform).
Inspect this uploaded image and determine whether it is safe for all audiences.
Flag as UNSAFE ("safe": false) if the image contains ANY of:
1. 18+ / NSFW / nudity / sexually explicit or suggestive content / lingerie / adult websites
2. Explicit profanity, slurs, or abusive 18+ text written prominently in the image
3. Graphic violence, gore, or self-harm

Respond ONLY with compact valid JSON:
{"safe":true,"category":"safe","reason":""}
or
{"safe":false,"category":"adult_18_plus|profanity|violence","reason":"Brief explanation"}`;

function parseSafetyJson(raw: string): ImageModerationResult | null {
  try {
    const cleaned = raw
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const parsed = JSON.parse(cleaned) as {
      safe?: boolean;
      category?: string;
      reason?: string;
    };
    if (typeof parsed.safe !== "boolean") return null;
    if (parsed.safe) return { safe: true };
    return {
      safe: false,
      reason:
        parsed.reason?.trim() ||
        "Uploaded image appears to contain 18+, NSFW, or inappropriate content and was blocked.",
    };
  } catch {
    return null;
  }
}

export async function moderateUploadedImage(params: {
  buffer: Buffer;
  mimeType: string;
  fileName?: string;
}): Promise<ImageModerationResult> {
  const { buffer, mimeType, fileName } = params;

  if (!verifyImageMagicBytes(buffer, mimeType)) {
    return {
      safe: false,
      reason: "Uploaded file signature does not match a valid PNG, JPG, WebP, or GIF image.",
      engine: "heuristic",
    };
  }

  const nameCheck = checkSafeFilename(fileName);
  if (!nameCheck.safe) {
    return {
      safe: false,
      reason: nameCheck.reason,
      engine: "heuristic",
    };
  }

  const base64 = buffer.toString("base64");
  const safeMime = mimeType === "image/jpg" ? "image/jpeg" : mimeType;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const res = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [
          {
            role: "user",
            parts: [
              { text: IMAGE_SAFETY_PROMPT },
              { inlineData: { mimeType: safeMime, data: base64 } },
            ],
          },
        ],
        config: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      });
      const parsed = parseSafetyJson(res.text || "");
      if (parsed) {
        return { ...parsed, engine: "gemini" };
      }
    } catch {
      // fall through to OpenAI or heuristic if Gemini is temporarily unavailable
    }
  }

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    try {
      const openai = new OpenAI({ apiKey: openaiKey });
      const res = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: IMAGE_SAFETY_PROMPT },
              {
                type: "image_url",
                image_url: {
                  url: `data:${safeMime};base64,${base64}`,
                  detail: "low",
                },
              },
            ],
          },
        ],
      });
      const parsed = parseSafetyJson(res.choices[0]?.message?.content || "");
      if (parsed) {
        return { ...parsed, engine: "openai" };
      }
    } catch {
      // ignore transient fallback failure
    }
  }

  return { safe: true, engine: "heuristic" };
}
