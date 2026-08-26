import { readMemory } from "@/lib/career-ops";
import { assembleDedupContext } from "@/lib/core/discover";
import { streamAiPrompt } from "@/lib/core/ai-provider";

// AI search is a proposer. It streams candidates without persisting them; the
// only write happens after the user explicitly adds a candidate.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const DISCOVERY_PROMPT = `Find current job postings matching the user's intent and documented profile. Search official company career sites and direct ATS pages first. Do not score candidates or invent missing details.

--- OUTPUT CONTRACT (the career-ops WEB is parsing your stream) ---
- You are a PROPOSER; only return search results.
- Emit each candidate as ONE line, never inside a code fence:
  <<offer:{"url":"…","title":"…","company":"…","location":"…","source":"ai-search","why":"…","postedHint":"…","ats":"…","verification":"unconfirmed"}>>
  Valid JSON, one per line, the moment you're confident — stream them as you go.
- Between envelopes, narrate briefly (plain text) what you're searching — shown live as your reasoning.
- Be frugal (~3–6 searches, stop at a strong set). Prefer direct ATS URLs over aggregator mirrors. EVERY envelope starts as UNVERIFIED — the web UI then liveness-checks and drops expired links before showing them.
- Be a GENEROUS FINDER, not a judge: when a constraint (location, seniority, stage) can't be confirmed from the shallow signal, INCLUDE + flag the uncertainty in "why" — don't discard. NEVER score or judge fit; the A–F evaluation does that later, with the full JD.
- DEDUP: skip anything already known below; don't re-propose the user's existing companies.
`;

export async function POST(req: Request) {
  let body: { query?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  const query = (body.query || "").trim();
  if (!query) return Response.json({ error: "query required" }, { status: 400 });

  const { lines } = assembleDedupContext();
  const memory = readMemory();
  const memoryLine = memory.trim() ? `\n\nWHAT YOU KNOW ABOUT THE USER (persistent memory):\n${memory.trim()}` : "";
  const knownBlock = lines.length ? `\n\n--- ALREADY KNOWN (dedup — do NOT propose these) ---\n${lines.join("\n")}` : "";
  const prompt = `${DISCOVERY_PROMPT}${memoryLine}${knownBlock}\n\n--- USER INTENT ---\n${query}\n`;

  let stream: ReadableStream<Uint8Array>;
  try { stream = await streamAiPrompt(prompt, { webSearch: true }); } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "AI provider unavailable" }, { status: 503 }); }

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
