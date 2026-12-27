import { NextResponse } from "next/server";
import zlib from "node:zlib";
import { auth } from "@/lib/auth";
import { extractResumeTextFromPdfBytes } from "@/lib/resume-analyzer";
import {
  checkDistributedRateLimit,
  getClientIp,
  verifyPdfMagicBytes,
  verifySameOrigin,
} from "@/lib/security";
import { moderateUploadedImage } from "@/lib/image-moderation";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXT = /\.(pdf|docx|txt|md|png|jpg|jpeg|webp)$/i;
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:tab\/>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTextFromDocxBuffer(buf: Buffer): string {
  let offset = 0;
  const collected: string[] = [];
  while (offset + 30 < buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compressionMethod = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const fileNameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > buf.length) break;
    const entryName = buf.subarray(nameStart, nameEnd).toString("utf8");
    const dataStart = nameEnd + extraLen;
    let dataEnd = dataStart + compressedSize;
    if (compressedSize === 0xffffffff || compressedSize === 0 || dataEnd > buf.length) {
      const nextLocal = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), nameEnd);
      const nextCentral = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), nameEnd);
      const candidateEnd =
        nextLocal !== -1 && nextCentral !== -1
          ? Math.min(nextLocal, nextCentral)
          : nextLocal !== -1
            ? nextLocal
            : nextCentral;
      if (candidateEnd <= dataStart) break;
      dataEnd = candidateEnd;
    }

    if (entryName === "word/document.xml" || /^word\/header\d*\.xml$/i.test(entryName)) {
      const slice = buf.subarray(dataStart, dataEnd);
      try {
        const rawXml =
          compressionMethod === 0
            ? slice.toString("utf8")
            : zlib.inflateRawSync(slice).toString("utf8");
        const decoded = decodeXmlEntities(rawXml);
        if (decoded) collected.push(decoded);
      } catch {
        // Handle optional 16-byte data descriptor trailing slice
        if (slice.length > 16 && compressionMethod !== 0) {
          try {
            const rawXml = zlib.inflateRawSync(slice.subarray(0, slice.length - 16)).toString("utf8");
            const decoded = decodeXmlEntities(rawXml);
            if (decoded) collected.push(decoded);
          } catch {}
        }
      }
    }
    offset = dataEnd;
  }
  return collected.join(" ").replace(/\s+/g, " ").trim().slice(0, 12000);
}

async function extractTextWithGeminiOcr(bytes: Buffer, mimeType: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || bytes.byteLength > 4 * 1024 * 1024) return "";
  try {
    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: "Extract ALL readable plain text from this uploaded résumé/document verbatim in logical reading order (name, contact/links, summary, experience, projects, skills, education). Output plain text only with no markdown wrapping or extra commentary.",
              },
              {
                inlineData: {
                  mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
                  data: bytes.toString("base64"),
                },
              },
            ],
          },
        ],
        generationConfig: { temperature: 0, maxOutputTokens: 4096 },
      }),
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) return "";
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return text ? text.slice(0, 12000) : "";
  } catch {
    return "";
  }
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const ip = getClientIp(request);
  const allowed = await checkDistributedRateLimit({
    key: `resume-parse:${ip}`,
    limit: 20,
    windowMs: 60_000,
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many résumé upload attempts. Please wait a minute and try again." },
      { status: 429 }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Please select a PDF, DOCX, TXT, MD, or résumé image file." },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "Uploaded file must be between 1 byte and 5 MB." },
        { status: 400 }
      );
    }

    const name = file.name || "resume";
    const lower = name.toLowerCase();
    const extMatch = lower.match(/\.([a-z0-9]+)$/);
    const ext = extMatch?.[1] || "";
    const type = (file.type || "").toLowerCase();

    if (
      !ALLOWED_EXT.test(lower) &&
      !type.includes("pdf") &&
      !type.startsWith("text/") &&
      !type.startsWith("image/") &&
      !type.includes("wordprocessingml")
    ) {
      return NextResponse.json(
        {
          error:
            "Unsupported format. Please upload a .pdf, .docx, .txt, .md, or .png/.jpg résumé file.",
        },
        { status: 400 }
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const buf = Buffer.from(bytes);
    let text = "";

    const looksLikePdf =
      ext === "pdf" || type.includes("pdf") || verifyPdfMagicBytes(bytes);

    if (looksLikePdf) {
      let pdfErr: Error | null = null;
      try {
        text = await extractResumeTextFromPdfBytes(bytes);
      } catch (err) {
        pdfErr = err instanceof Error ? err : new Error("PDF extraction error");
      }
      if (text.length < 40 && verifyPdfMagicBytes(bytes)) {
        const ocrText = await extractTextWithGeminiOcr(buf, "application/pdf");
        if (ocrText.length > text.length) {
          text = ocrText;
          pdfErr = null;
        }
      }
      if (text.length < 30 && pdfErr) {
        throw pdfErr;
      }
    } else if (ext === "docx" || type.includes("wordprocessingml")) {
      const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
      if (!isZip) {
        return NextResponse.json(
          {
            error:
              "This Word file does not appear to be a valid .docx archive (legacy .doc binaries are not supported — please export as PDF or .docx).",
          },
          { status: 400 }
        );
      }
      text = extractTextFromDocxBuffer(buf);
    } else if (ext in IMAGE_MIME_BY_EXT || type.startsWith("image/")) {
      const mime = IMAGE_MIME_BY_EXT[ext] || type || "image/png";
      const mod = await moderateUploadedImage({
        buffer: buf,
        mimeType: mime,
        fileName: name,
      });
      if (!mod.safe) {
        return NextResponse.json(
          { error: mod.reason || "Uploaded image did not pass content safety checks." },
          { status: 400 }
        );
      }
      text = await extractTextWithGeminiOcr(buf, mime);
    } else {
      text = buf
        .toString("utf8")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 12000);
    }

    if (text.length < 30) {
      return NextResponse.json(
        {
          error:
            "We could not extract readable text from that file (it may be an image-only scan or encrypted PDF). Try exporting as a searchable PDF/DOCX or paste your résumé text below.",
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      fileName: name,
      charCount: text.length,
      text,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Could not read uploaded résumé file. Please try PDF, DOCX, TXT, or paste text directly.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
