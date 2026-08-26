import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { runAction } from "@/lib/core/actions";
import { acquireTrackerWrite, releaseTrackerWrite } from "@/lib/core/run-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800;

export async function POST(req: Request) {
  let body: { kind?: string; input?: string };
  try { body = await req.json(); } catch { return Response.json({ error: "bad json" }, { status: 400 }); }
  const kind = body.kind || "evaluate";
  const input = String(body.input || "").trim();
  if (!input) return Response.json({ error: "input required" }, { status: 400 });
  if (["evaluate", "pdf", "cover", "email", "contacto", "titles"].includes(kind) && !fs.existsSync(path.join(careerOpsRoot(), "cv.md"))) return Response.json({ error: "Add your CV first so this can be grounded in your real experience." }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      const writeToken = kind === "evaluate" || kind === "pdf" ? acquireTrackerWrite() : null;
      try {
        send({ type: "status", label: kind === "evaluate" ? "Reading the posting" : "Web service working" });
        const result = await runAction(kind, input);
        send({ type: "text", text: result.text });
        send({ type: "done", tokens: 0, costUsd: null, reportN: result.reportN });
      } catch (error) {
        send({ type: "error", msg: error instanceof Error ? error.message : "Action failed" });
      } finally {
        if (writeToken !== null) releaseTrackerWrite(writeToken);
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}
