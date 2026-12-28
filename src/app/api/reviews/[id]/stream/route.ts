import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { getRequest } from "@/lib/storage";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { id } = await context.params;
  const initial = await getRequest(id);
  if (!initial) {
    return new Response("Not found", { status: 404 });
  }
  if (
    initial.ownerEmail.toLowerCase() !== email.toLowerCase() &&
    !isAdminEmail(email)
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let lastSig = "";

      const push = (eventName: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      const onAbort = () => {
        closed = true;
        try {
          controller.close();
        } catch {}
      };
      request.signal.addEventListener("abort", onAbort);

      const startedAt = Date.now();
      while (!closed && Date.now() - startedAt < 110_000) {
        const current = await getRequest(id).catch(() => null);
        if (!current) break;

        const sig = `${current.status}|${current.progressStage}|${current.updatedAt}|${current.reportSlug || ""}`;
        if (sig !== lastSig) {
          lastSig = sig;
          push("state", current);
        }

        if (current.status === "Completed" || current.status === "Failed") {
          break;
        }

        await new Promise((r) => setTimeout(r, 2500));
      }

      if (!closed) {
        push("done", { id });
        try {
          controller.close();
        } catch {}
      }
      request.signal.removeEventListener("abort", onAbort);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
