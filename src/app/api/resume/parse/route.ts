import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { extractResumeTextFromPdfBytes } from "@/lib/resume-analyzer";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please select a PDF, TXT, or MD résumé file." }, { status: 400 });
    }

    if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Uploaded file must be between 1 byte and 5 MB." },
        { status: 400 }
      );
    }

    const name = file.name || "resume";
    const lower = name.toLowerCase();
    const type = (file.type || "").toLowerCase();
    let text = "";

    if (lower.endsWith(".pdf") || type.includes("pdf")) {
      const ab = await file.arrayBuffer();
      text = await extractResumeTextFromPdfBytes(new Uint8Array(ab));
    } else if (
      lower.endsWith(".txt") ||
      lower.endsWith(".md") ||
      type.startsWith("text/")
    ) {
      text = (await file.text()).replace(/\s+/g, " ").trim().slice(0, 12000);
    } else {
      return NextResponse.json(
        { error: "Unsupported format. Please upload a .pdf, .txt, or .md résumé file." },
        { status: 400 }
      );
    }

    if (text.length < 30) {
      return NextResponse.json(
        {
          error:
            "Could not extract readable text from that file (it may be an image-only scan). Paste your résumé text below instead.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      fileName: name,
      charCount: text.length,
      text,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not parse uploaded résumé file.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
