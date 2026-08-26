import { extractPdfText } from "@/lib/cv/pdf-text";
import { localCvStream } from "@/lib/cv/quality";
import { streamAiPrompt } from "@/lib/core/ai-provider";

// Parse a CV (pasted text or an uploaded PDF) into clean cv.md markdown.
// PDFs are extracted locally first. This route is a proposer: it produces
// candidate markdown only; the actual write to cv.md happens via POST /api/cv
// after the user confirms (propose-then-confirm).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function ingestPrompt(source: string): string {
  return `You convert a person's CV into clean cv.md markdown that EXACTLY mirrors career-ops's reference format.

FORMAT (match exactly; omit a section if the source lacks it; INVENT NOTHING):
\`# CV -- {Full Name}\`
then bold contact lines directly under the title (no "Contact" section):
\`**Location:** …\` / \`**Email:** …\` / \`**LinkedIn:** …\` / \`**Portfolio:** …\` / \`**GitHub:** …\`
\`## Professional Summary\` — a 2-4 line summary, only from facts present.
\`## Work Experience\` — each role as: \`### {Company} -- {Location}\`, then \`**{Job Title}**\` on its own line, then \`{Start}-{End or Present}\` on its own line, then bullet points (preserve EVERY quantified achievement verbatim).
\`## Projects\` — flat bullets: \`- **{Name}** ({type}) -- {what + hero metric}\`.
\`## Education\` — flat bullets: \`- {Degree}, {Institution} ({year})\`.
\`## Skills\` — grouped bullets: \`- **{Category}:** {comma list}\`.
Use \`--\` (double hyphen), NEVER an em dash (ATS rule). Preserve every company/title/date/metric. Clean, don't rewrite — it's THEIR CV.

OUTPUT PROTOCOL:
- You are a PROPOSER: do NOT write any file. Emit ONLY the markdown wrapped EXACTLY between a line \`<<cv:start>>\` and a line \`<<cv:end>>\` (each on its own line, never inside a code fence).
- After \`<<cv:end>>\`, emit ONE more line: \`<<cv:seed>>{"title":"<their current/target role>","roles":["<3-5 role keywords>"],"location":"<their location or 'Remote'>"}\`
- If the source is unreadable or empty, emit ONLY: \`<<cv:error>>{"reason":"unreadable"}\` and stop.
- Narrate one short line BEFORE \`<<cv:start>>\` (e.g. "Reading your CV…").

${source}`;
}

const TEXT_SRC = (t: string) => `SOURCE (the user's CV, pasted as text — convert it):\n"""\n${t.slice(0, 24000)}\n"""`;

function localResponse(markdown: string, trace = "Reading your CV…") {
  return new Response(localCvStream(markdown, trace), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}

export async function POST(req: Request) {
  const ctype = req.headers.get("content-type") || "";
  let promptSource = "";
  let extractedText = "";

  try {
    if (ctype.includes("application/json")) {
      const body = (await req.json()) as { text?: string };
      const text = (body.text || "").trim();
      if (!text) return Response.json({ error: "empty cv text" }, { status: 400 });
      extractedText = text;
      promptSource = TEXT_SRC(text);
    } else if (ctype.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return Response.json({ error: "no file" }, { status: 400 });
      if (/\.docx$/i.test(file.name)) {
        return Response.json({ error: "Word .docx isn't supported yet — export as PDF or Markdown (.md), or paste the text." }, { status: 400 });
      }
      const ext = (file.name.match(/\.[a-z0-9]+$/i)?.[0] || ".pdf").toLowerCase();
      const buf = Buffer.from(await file.arrayBuffer());
      if (/\.(md|markdown|txt)$/i.test(file.name)) {
        const text = buf.toString("utf8").trim();
        if (!text) return Response.json({ error: "empty file" }, { status: 400 });
        extractedText = text;
        promptSource = TEXT_SRC(text);
      } else if (ext === ".pdf" || buf.subarray(0, 5).toString("latin1") === "%PDF-") {
        const text = extractPdfText(buf);
        if (!text || text.trim().length < 40) {
          return Response.json({ error: "Couldn't read text from that PDF (it may be a scanned image). Export as .md or paste the text instead." }, { status: 400 });
        }
        extractedText = text.trim();
        promptSource = TEXT_SRC(extractedText);
      } else {
        return Response.json({ error: "Use a PDF, .md, or .txt file — or paste the CV text." }, { status: 400 });
      }
    } else {
      return Response.json({ error: "unsupported content-type" }, { status: 400 });
    }
  } catch {
    return Response.json({ error: "bad request" }, { status: 400 });
  }

  const prompt = ingestPrompt(promptSource);
  let stream: ReadableStream<Uint8Array>;
  try {
    stream = await streamAiPrompt(prompt);
  } catch (e) {
    if (extractedText) return localResponse(extractedText);
    return Response.json({ error: e instanceof Error ? e.message : "AI provider unavailable" }, { status: 503 });
  }

  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}
