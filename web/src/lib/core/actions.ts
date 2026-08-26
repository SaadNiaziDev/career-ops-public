import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { careerOpsRoot } from "@/lib/career-ops";
import { completeAiPrompt } from "@/lib/core/ai-provider";
import { fetchJobPosting, postingIsReadable, type FetchedPosting } from "@/lib/core/fetch-posting";
import { atomicWrite, atomicWriteWithBackup } from "@/lib/core/safe-write";
import { renderCvPreviewHtml } from "@/lib/cv/preview";
import { normalizeTextForATS, renderHtmlToPdf, validateCvSectionOrder } from "@/lib/cv/pdf-renderer";
import { readCvSettings } from "@/lib/cv/settings";
import { parseMachineSummary } from "@/lib/format";

type ActionResult = { text: string; reportN?: string };
type JsonRecord = Record<string, unknown>;
type EvaluationPayload = { company: string; role: string; score: number; reason: string; note: string; reportMarkdown: string };
const ROOT = careerOpsRoot();

function read(relative: string): string { try { return fs.readFileSync(path.join(ROOT, relative), "utf8"); } catch { return ""; } }
function slug(value: string): string { return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "unknown"; }
function cleanModelText(text: string): string { return text.replace(/\n?\u27e6co-usage\u27e7\{[^\n]+\}\n?/g, "").trim(); }
function jsonObject(text: string): JsonRecord { const clean = cleanModelText(text).replace(/```(?:json)?/gi, ""); const start = clean.indexOf("{"); const end = clean.lastIndexOf("}"); if (start < 0 || end <= start) throw new Error("AI response was not valid JSON"); return JSON.parse(clean.slice(start, end + 1)) as JsonRecord; }
function asString(value: unknown, fallback = ""): string { return typeof value === "string" ? value.trim() : fallback; }
function reportFile(num: string): string | null { try { const file = fs.readdirSync(path.join(ROOT, "reports")).find((name) => name.endsWith(".md") && parseInt(name, 10) === parseInt(num, 10)); return file ? path.join(ROOT, "reports", file) : null; } catch { return null; } }
function context(reportN?: string): string {
  const files = ["cv.md", "article-digest.md", "config/profile.yml", "modes/_shared.md", "modes/oferta.md", "modes/_profile.md", "modes/_custom.md"];
  const blocks = files.flatMap((file) => {
    const body = read(file);
    return body ? [`SOURCE ${file}:\n${body}`] : [];
  });
  if (reportN) { const file = reportFile(reportN); if (file) blocks.push(`EVALUATION REPORT:\n${fs.readFileSync(file, "utf8")}`); }
  return blocks.join("\n\n");
}

function reserveReportNumber(): string {
  const dir = path.join(ROOT, "reports"); fs.mkdirSync(dir, { recursive: true });
  const max = fs.readdirSync(dir).reduce((value, file) => Math.max(value, Number(file.match(/^(\d+)/)?.[1] || 0)), 0);
  return String(max + 1).padStart(3, "0");
}

function trackerPath(): string { return path.join(ROOT, "data", "applications.md"); }
function trackerHeader(): string[] { const text = read("data/applications.md"); const line = text.split("\n").find((item) => /^\|\s*#\s*\|/.test(item)); return line ? line.split("|").slice(1, -1).map((cell) => cell.trim().toLowerCase()) : ["#", "date", "company", "role", "score", "status", "pdf", "report", "notes"]; }
function escapeCell(value: unknown): string { return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim(); }
function addTrackerRow(values: Record<string, string>): void {
  const file = trackerPath(); let text = read("data/applications.md");
  if (!text.trim()) text = "# Application Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n";
  const aliases: Record<string, string> = { "#": "num", number: "num", date: "date", company: "company", via: "via", role: "role", location: "location", score: "score", status: "status", pdf: "pdf", report: "report", notes: "notes" };
  const row = `| ${trackerHeader().map((header) => escapeCell(values[aliases[header] || header] || "")).join(" | ")} |`;
  const lines = text.split("\n"); const separator = lines.findIndex((line) => /^\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line)); lines.splice(separator >= 0 ? separator + 1 : lines.length, 0, row); atomicWriteWithBackup(file, lines.join("\n"));
}

function updateTrackerPdf(num: string): void {
  const file = trackerPath(); const lines = read("data/applications.md").split("\n"); const headerIndex = lines.findIndex((line) => /^\|\s*#\s*\|/.test(line)); if (headerIndex < 0) return;
  const headers = lines[headerIndex].split("|").slice(1, -1).map((cell) => cell.trim().toLowerCase()); const numIndex = headers.indexOf("#"); const pdfIndex = headers.indexOf("pdf");
  for (let i = headerIndex + 2; i < lines.length; i++) { const cells = lines[i].split("|").slice(1, -1).map((cell) => cell.trim()); if (cells[numIndex] === String(parseInt(num, 10))) { cells[pdfIndex] = "✅"; lines[i] = `| ${cells.join(" | ")} |`; break; } }
  atomicWriteWithBackup(file, lines.join("\n"));
}

async function evaluate(input: string): Promise<ActionResult> {
  const posting = await fetchJobPosting(input);
  if (posting.liveness === "expired") throw new Error(`This posting looks closed (${posting.reason}). Evaluation stopped.`);
  if (!postingIsReadable(posting)) {
    throw new Error(`Could not read the job posting (${posting.via}: ${posting.reason || "too little text"}). Evaluation was not saved — retry after the page loads, or paste the JD.`);
  }
  const num = reserveReportNumber();
  const today = new Date().toISOString().slice(0, 10);
  const prompt = `You are running the official career-ops evaluation inside the local web app. Follow SOURCE modes/oferta.md exactly (blocks A–G, Risk Summary, and Machine Summary) using SOURCE modes/_shared.md for archetypes and scoring. The posting body is already retrieved below — do not claim research failed, do not invent a JD, and do not wait for user confirmation. Do not write files. Use web search only for Block D compensation and Block G company/legitimacy evidence. Recommend against applying below 4.0 unless there is a concrete strategic reason. Keywords may be reformulated; facts and authorship claims must never be fabricated.

Return ONLY JSON with keys company, role, score (number 0-5), reason (one line), note (one line), and reportMarkdown. reportMarkdown must be the full markdown report in the oferta format, including header fields Date/URL/Archetype/Score/Legitimacy/Verification, a ## Machine Summary YAML fence with keys company, role, score, legitimacy_tier, archetype, final_decision, hard_stops, soft_gaps, top_strengths, risk_level, confidence, next_action, discard_reasons, via, company_confidential, advertised_comp, risk_summary, scores: {match, north_star, comp, culture, red_flags, global}, then sections ## A) through ## G), ## Risk Summary, and ## Keywords extracted. Set **URL:** ${posting.url} and **Verification:** unconfirmed.

${context()}

POSTING URL: ${posting.url}
FETCH METHOD: ${posting.via}
LIVENESS: ${posting.liveness} (${posting.reason})
POSTING TITLE: ${posting.title || "(not extracted)"}
POSTING COMPANY: ${posting.company || "(not extracted)"}

POSTING TEXT:
${posting.text}`;
  const data = evaluationPayload(await completeAiPrompt(prompt, { webSearch: true }), posting);
  const company = data.company;
  const role = data.role;
  const score = data.score;
  const fileName = `${num}-${slug(company)}-${today}.md`;
  const relative = `reports/${fileName}`;
  atomicWrite(path.join(ROOT, relative), data.reportMarkdown);
  addTrackerRow({ num: String(parseInt(num, 10)), date: today, company, role, score: `${score.toFixed(1)}/5`, status: "Evaluated", pdf: "❌", report: `[${num}](../${relative})`, notes: data.note || data.reason });
  return { text: `Saved ${relative}\nVERDICT: ${score.toFixed(1)}/5 - ${data.reason}`, reportN: num };
}

function evaluationPayload(raw: string, posting: FetchedPosting): EvaluationPayload {
  let data: JsonRecord = {};
  try { data = jsonObject(raw); } catch { data = {}; }
  const markdown = asString(data.reportMarkdown) || (parseMachineSummary(cleanModelText(raw)) ? cleanModelText(raw) : "");
  if (!markdown) throw new Error("AI response was not a valid evaluation report");
  const summary = parseMachineSummary(markdown);
  const company = asString(data.company) || summary?.company || posting.company || "Unknown company";
  const role = asString(data.role) || summary?.role || posting.title || "Unknown role";
  const parsedScore = Number(data.score ?? summary?.score);
  const score = Math.max(0, Math.min(5, Number.isFinite(parsedScore) ? parsedScore : 0));
  return {
    company,
    role,
    score,
    reason: asString(data.reason) || summary?.final_decision || "evaluation complete",
    note: asString(data.note) || summary?.next_action || "",
    reportMarkdown: markdown,
  };
}

async function generatePdf(num: string): Promise<ActionResult> {
  const report = reportFile(num); if (!report) throw new Error(`Report ${num} not found`); const cv = read("cv.md"); const prompt = `Tailor the supplied CV markdown to this evaluation. Preserve every factual claim, heading structure, and identity field. Reorder and reformulate only for relevance. Return markdown only, no code fence.\n\nCV:\n${cv}\n\nREPORT:\n${fs.readFileSync(report, "utf8")}`;
  const tailored = cleanModelText(await completeAiPrompt(prompt)); const settings = readCvSettings(); let html = (await renderCvPreviewHtml({ markdown: tailored, template: settings.template, pageFormat: settings.pageFormat, style: settings.style })).html; validateCvSectionOrder(html, tailored); html = normalizeTextForATS(html).html;
  const output = `output/cv-${String(parseInt(num, 10)).padStart(3, "0")}-${new Date().toISOString().slice(0, 10)}.pdf`; await renderHtmlToPdf(html, path.join(ROOT, output), settings.pageFormat); updateTrackerPdf(num);
  return { text: `${output}\nVERDICT: 5/5 - tailored CV PDF saved`, reportN: num };
}

async function draft(kind: "cover" | "email", num: string): Promise<ActionResult> {
  const format = kind === "cover" ? "a concise, specific cover letter" : "a concise formal application email with a clear subject line";
  const prompt = `Create ${format} using only supplied sources. Match the user's documented voice, connect verified evidence to the role, avoid generic praise, and never claim unsupported facts. Return markdown only. This is a draft for user review; never send it.\n\n${context(num)}`; const body = cleanModelText(await completeAiPrompt(prompt)); const relative = `data/drafts/${num}-${kind}.md`; atomicWrite(path.join(ROOT, relative), body); return { text: `${relative}\nVERDICT: 5/5 - ${kind} draft saved`, reportN: num };
}

async function titles(): Promise<ActionResult> {
  const prompt = `Suggest 5-10 adjacent job titles grounded in verbatim CV evidence. Return ONLY JSON: {"suggestions":[{"title":"","axis":"Lateral|Stretch|Pivot","evidence":"","gap":"","market":"","keyword":""}]}.\n\n${context()}`; const data = jsonObject(await completeAiPrompt(prompt)); const relative = "data/titles-suggestions.json"; atomicWrite(path.join(ROOT, relative), JSON.stringify({ generatedAt: new Date().toISOString().slice(0, 10), suggestions: Array.isArray(data.suggestions) ? data.suggestions : [] }, null, 2) + "\n"); return { text: `${relative}\nVERDICT: 5/5 - title suggestions saved` };
}

async function contacto(num: string): Promise<ActionResult> {
  const prompt = `Research public recruiting contacts for this application and write concise outreach drafts. Never invent emails. Return markdown only with sources.\n\n${context(num)}`; const body = cleanModelText(await completeAiPrompt(prompt, { webSearch: true })); const relative = `data/drafts/${num}-contacto.md`; atomicWrite(path.join(ROOT, relative), body); return { text: `${relative}\nVERDICT: 5/5 - contact research draft saved`, reportN: num };
}

async function research(input: string): Promise<ActionResult> { const body = cleanModelText(await completeAiPrompt(`Research this target for honest job-search-relevant strengths. Use concise evidence and end with VERDICT: N/5 - reason.\n\nTARGET: ${input}\n\n${context()}`, { webSearch: true })); return { text: body }; }

async function fixPortal(input: string): Promise<ActionResult> {
  const prompt = `Find the official Greenhouse, Lever, Ashby, or Workday careers URL for ${input}. Return ONLY JSON {"careersUrl":"https://..."}; return an empty string if unconfirmed.`; const data = jsonObject(await completeAiPrompt(prompt, { webSearch: true })); const careersUrl = String(data.careersUrl || ""); if (!/^https:\/\//.test(careersUrl)) return { text: "VERDICT: 1/5 - no verified ATS URL found" };
  const file = path.join(ROOT, "portals.yml"); const config = (yaml.load(fs.readFileSync(file, "utf8")) as JsonRecord) || {}; const companies = Array.isArray(config.tracked_companies) ? config.tracked_companies : []; const company = companies.find((item) => item && typeof item === "object" && String((item as JsonRecord).name || "").toLowerCase() === input.toLowerCase()) as JsonRecord | undefined; if (!company) throw new Error(`${input} is not in tracked companies`); company.careers_url = careersUrl; delete company.api; atomicWriteWithBackup(file, yaml.dump(config, { lineWidth: 120, noRefs: true })); return { text: `Updated ${input} to ${careersUrl}\nVERDICT: 5/5 - portal URL repaired` };
}

export async function runAction(kind: string, input: string): Promise<ActionResult> {
  if (kind === "evaluate") return evaluate(input);
  if (kind === "pdf") return generatePdf(input);
  if (kind === "cover" || kind === "email") return draft(kind, input);
  if (kind === "titles") return titles();
  if (kind === "contacto") return contacto(input);
  if (kind === "fix-portal") return fixPortal(input);
  return research(input);
}
