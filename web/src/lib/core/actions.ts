import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { careerOpsRoot } from "@/lib/career-ops";
import { completeAiPrompt } from "@/lib/core/ai-provider";
import { atomicWrite, atomicWriteWithBackup } from "@/lib/core/safe-write";
import { renderCvPreviewHtml } from "@/lib/cv/preview";
import { normalizeTextForATS, renderHtmlToPdf, validateCvSectionOrder } from "@/lib/cv/pdf-renderer";
import { readCvSettings } from "@/lib/cv/settings";

type ActionResult = { text: string; reportN?: string };
const ROOT = careerOpsRoot();

function read(relative: string): string { try { return fs.readFileSync(path.join(ROOT, relative), "utf8"); } catch { return ""; } }
function slug(value: string): string { return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "unknown"; }
function cleanModelText(text: string): string { return text.replace(/\n?\u27e6co-usage\u27e7\{[^\n]+\}\n?/g, "").trim(); }
function jsonObject(text: string): Record<string, any> { const clean = cleanModelText(text).replace(/```(?:json)?/gi, ""); const start = clean.indexOf("{"); const end = clean.lastIndexOf("}"); if (start < 0 || end <= start) throw new Error("AI response was not valid JSON"); return JSON.parse(clean.slice(start, end + 1)); }
function reportFile(num: string): string | null { try { const file = fs.readdirSync(path.join(ROOT, "reports")).find((name) => name.endsWith(".md") && parseInt(name, 10) === parseInt(num, 10)); return file ? path.join(ROOT, "reports", file) : null; } catch { return null; } }
function context(reportN?: string): string {
  const files = ["cv.md", "article-digest.md", "config/profile.yml", "modes/_profile.md", "modes/_custom.md"];
  const blocks = files.map((file) => read(file)).filter(Boolean).map((body, index) => `SOURCE ${files[index]}:\n${body}`);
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

async function evaluate(input: string, requested?: string): Promise<ActionResult> {
  const num = reserveReportNumber(); const today = new Date().toISOString().slice(0, 10); const mode = read("modes/oferta.md");
  const prompt = `Evaluate this job using the supplied career-ops evaluation rules and candidate sources. Research the exact posting URL. Keywords may be reformulated but facts must never be fabricated. Return ONLY JSON with keys company, role, score (number 0-5), reason (one line), note (one line), and reportMarkdown (complete A-G markdown report including **URL:** ${input}, **Verification:** unconfirmed, and **Legitimacy:** tier).\n\nRULES:\n${mode}\n\n${context()}\n\nPOSTING URL: ${input}`;
  const data = jsonObject(await completeAiPrompt(prompt, requested, { webSearch: true })); const company = String(data.company || "Unknown company"); const role = String(data.role || "Unknown role"); const score = Math.max(0, Math.min(5, Number(data.score) || 0)); const fileName = `${num}-${slug(company)}-${today}.md`; const relative = `reports/${fileName}`;
  atomicWrite(path.join(ROOT, relative), String(data.reportMarkdown || `# ${company} - ${role}\n\n**URL:** ${input}\n\n${data.reason || "Evaluation incomplete."}`));
  addTrackerRow({ num: String(parseInt(num, 10)), date: today, company, role, score: `${score.toFixed(1)}/5`, status: "Evaluated", pdf: "❌", report: `[${num}](../${relative})`, notes: String(data.note || data.reason || "Evaluated in web UI") });
  return { text: `Saved ${relative}\nVERDICT: ${score.toFixed(1)}/5 - ${String(data.reason || "evaluation complete")}`, reportN: num };
}

async function generatePdf(num: string, requested?: string): Promise<ActionResult> {
  const report = reportFile(num); if (!report) throw new Error(`Report ${num} not found`); const cv = read("cv.md"); const prompt = `Tailor the supplied CV markdown to this evaluation. Preserve every factual claim, heading structure, and identity field. Reorder and reformulate only for relevance. Return markdown only, no code fence.\n\nCV:\n${cv}\n\nREPORT:\n${fs.readFileSync(report, "utf8")}`;
  const tailored = cleanModelText(await completeAiPrompt(prompt, requested)); const settings = readCvSettings(); let html = (await renderCvPreviewHtml({ markdown: tailored, template: settings.template, pageFormat: settings.pageFormat, style: settings.style })).html; validateCvSectionOrder(html, tailored); html = normalizeTextForATS(html).html;
  const output = `output/cv-${String(parseInt(num, 10)).padStart(3, "0")}-${new Date().toISOString().slice(0, 10)}.pdf`; await renderHtmlToPdf(html, path.join(ROOT, output), settings.pageFormat); updateTrackerPdf(num);
  return { text: `${output}\nVERDICT: 5/5 - tailored CV PDF saved`, reportN: num };
}

async function draft(kind: "cover" | "email", num: string, requested?: string): Promise<ActionResult> {
  const mode = read(`modes/${kind}.md`); const prompt = `Create the requested ${kind} draft using only supplied sources. Return markdown only. Never claim unsupported facts and never send anything.\n\nRULES:\n${mode}\n\n${context(num)}`; const body = cleanModelText(await completeAiPrompt(prompt, requested)); const relative = `data/drafts/${num}-${kind}.md`; atomicWrite(path.join(ROOT, relative), body); return { text: `${relative}\nVERDICT: 5/5 - ${kind} draft saved`, reportN: num };
}

async function titles(requested?: string): Promise<ActionResult> {
  const prompt = `Suggest 5-10 adjacent job titles grounded in verbatim CV evidence. Return ONLY JSON: {"suggestions":[{"title":"","axis":"Lateral|Stretch|Pivot","evidence":"","gap":"","market":"","keyword":""}]}.\n\n${context()}`; const data = jsonObject(await completeAiPrompt(prompt, requested)); const relative = "data/titles-suggestions.json"; atomicWrite(path.join(ROOT, relative), JSON.stringify({ generatedAt: new Date().toISOString().slice(0, 10), suggestions: Array.isArray(data.suggestions) ? data.suggestions : [] }, null, 2) + "\n"); return { text: `${relative}\nVERDICT: 5/5 - title suggestions saved` };
}

async function contacto(num: string, requested?: string): Promise<ActionResult> {
  const prompt = `Research public recruiting contacts for this application and write concise outreach drafts. Never invent emails. Return markdown only with sources.\n\n${context(num)}`; const body = cleanModelText(await completeAiPrompt(prompt, requested, { webSearch: true })); const relative = `data/drafts/${num}-contacto.md`; atomicWrite(path.join(ROOT, relative), body); return { text: `${relative}\nVERDICT: 5/5 - contact research draft saved`, reportN: num };
}

async function research(input: string, requested?: string): Promise<ActionResult> { const body = cleanModelText(await completeAiPrompt(`Research this target for honest job-search-relevant strengths. Use concise evidence and end with VERDICT: N/5 - reason.\n\nTARGET: ${input}\n\n${context()}`, requested, { webSearch: true })); return { text: body }; }

async function fixPortal(input: string, requested?: string): Promise<ActionResult> {
  const prompt = `Find the official Greenhouse, Lever, Ashby, or Workday careers URL for ${input}. Return ONLY JSON {"careersUrl":"https://..."}; return an empty string if unconfirmed.`; const data = jsonObject(await completeAiPrompt(prompt, requested, { webSearch: true })); const careersUrl = String(data.careersUrl || ""); if (!/^https:\/\//.test(careersUrl)) return { text: "VERDICT: 1/5 - no verified ATS URL found" };
  const file = path.join(ROOT, "portals.yml"); const config = (yaml.load(fs.readFileSync(file, "utf8")) as any) || {}; const companies = Array.isArray(config.tracked_companies) ? config.tracked_companies : []; const company = companies.find((item: any) => String(item?.name || "").toLowerCase() === input.toLowerCase()); if (!company) throw new Error(`${input} is not in tracked companies`); company.careers_url = careersUrl; delete company.api; atomicWriteWithBackup(file, yaml.dump(config, { lineWidth: 120, noRefs: true })); return { text: `Updated ${input} to ${careersUrl}\nVERDICT: 5/5 - portal URL repaired` };
}

export async function runAction(kind: string, input: string, requested?: string): Promise<ActionResult> {
  if (kind === "evaluate") return evaluate(input, requested);
  if (kind === "pdf") return generatePdf(input, requested);
  if (kind === "cover" || kind === "email") return draft(kind, input, requested);
  if (kind === "titles") return titles(requested);
  if (kind === "contacto") return contacto(input, requested);
  if (kind === "fix-portal") return fixPortal(input, requested);
  return research(input, requested);
}
