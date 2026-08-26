import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { careerOpsRoot } from "@/lib/career-ops";
import { listCvTemplates } from "@/lib/cv/settings";
import { renderHtml, type CvPayload } from "@/lib/cv/html-renderer";

export type CvPreviewStats = { summary: boolean; experience: number; projects: number; education: number; skills: number; competencies: number };
export type CvPreviewResult = { html: string; template: string; stats: CvPreviewStats };

function stripPrefix(title: string): string { return title.replace(/^CV\s*[-\u2013\u2014:]\s*/i, "").trim(); }
function metaLine(line: string): { key: string; value: string } | null { const match = line.match(/^\*\*(.+?):\*\*\s*(.+)$/); return match ? { key: match[1].trim().toLowerCase(), value: match[2].trim() } : null; }
function sections(md: string): Array<{ title: string; lines: string[] }> {
  const result: Array<{ title: string; lines: string[] }> = []; let current = { title: "", lines: [] as string[] };
  for (const line of md.split(/\r?\n/)) { const heading = line.match(/^##\s+(.+?)\s*$/); if (heading) { if (current.title || current.lines.length) result.push(current); current = { title: heading[1].trim(), lines: [] }; } else current.lines.push(line); }
  if (current.title || current.lines.length) result.push(current); return result;
}
function bullets(text: string): string[] { return text.split(/\r?\n/).map((line) => line.replace(/^\s*[-*\u2022]\s+/, "").trim()).filter(Boolean); }
function parseExperience(text: string): NonNullable<CvPayload["experience"]> {
  const entries: NonNullable<CvPayload["experience"]> = [];
  for (const block of text.split(/\n(?=###\s+)/).filter(Boolean)) {
    const lines = block.split(/\r?\n/).filter((line) => line.trim()); if (!lines.length) continue;
    const head = lines[0].replace(/^###\s+/, ""); const company = head.split(/\s*[-\u2013\u2014|@]\s*/)[0]?.trim() || head.trim();
    const location = head.includes("\u2014") ? head.split("\u2014").slice(1).join("\u2014").trim() : head.split("--").slice(1).join("--").trim();
    let role = ""; let dates = ""; const entryBullets: string[] = [];
    for (const raw of lines.slice(1)) { const line = raw.trim(); const bold = line.match(/^\*\*(.+?)\*\*$/); if (bold && !role) role = bold[1].trim(); else if (/^\d{4}\s*[-\u2013\u2014]\s*(\d{4}|present|now|current)/i.test(line) && !dates) dates = line; else if (/^[-*\u2022]/.test(line)) entryBullets.push(line.replace(/^\s*[-*\u2022]\s+/, "").trim()); }
    if (company) entries.push({ company, role: role || "Role", location, dates, bullets: entryBullets });
  }
  return entries.length ? entries : (bullets(text).length ? [{ company: "Experience", role: "", location: "", dates: "", bullets: bullets(text) }] : []);
}
function parseProjects(text: string): NonNullable<CvPayload["projects"]> { return bullets(text).map((line) => { const match = line.match(/^\*\*(.+?)\*\*\s*[-\u2013\u2014]?\s*(.*)$/); return match ? { name: match[1].trim(), badge: "", tech: "", description: match[2].trim() || match[1].trim() } : { name: line.slice(0, 80), badge: "", tech: "", description: line }; }); }
function parseEducation(text: string): NonNullable<CvPayload["education"]> { return bullets(text).map((line) => { const parts = line.split(/,\s*/); return { title: parts[0] || line, org: parts[1] || "", year: (line.match(/\((\d{4})\)/) || line.match(/(\d{4})\s*$/))?.[1] || "", description: "" }; }); }
function parseSkills(text: string): NonNullable<CvPayload["skills"]> { return text.split(/\r?\n/).flatMap((line) => { const match = line.match(/^\*\*(.+?):\*\*\s*(.+)$/); return match ? [{ category: match[1].trim(), items: match[2].split(",").map((item) => item.trim()).filter(Boolean) }] : []; }); }
function profileCandidate(profile: Record<string, any>): CvPayload["candidate"] { const candidate = profile.candidate || {}; return { name: candidate.full_name || candidate.name || "", headline: profile.target_roles?.primary?.[0] || "", email: candidate.email || "", phone: candidate.phone || "", location: candidate.location || "", linkedin: candidate.linkedin ? { url: candidate.linkedin, display: String(candidate.linkedin).replace(/^https?:\/\//, "") } : undefined, portfolio: candidate.portfolio || candidate.website ? { url: candidate.portfolio || candidate.website, display: String(candidate.portfolio || candidate.website).replace(/^https?:\/\//, "") } : undefined }; }

export function markdownToPreviewPayload(md: string, profile: Record<string, any> = {}): CvPayload {
  let name = ""; const meta: Record<string, string> = {}; const preamble: string[] = [];
  for (const line of md.split(/\r?\n/)) { if (/^##\s/.test(line)) break; const h1 = line.match(/^#\s+(.+)$/); const kv = metaLine(line); if (h1) name = stripPrefix(h1[1]); else if (kv) meta[kv.key] = kv.value; else if (line.trim()) preamble.push(line.trim()); }
  const candidate = profileCandidate(profile) || {}; if (name) candidate.name = name; if (meta.email) candidate.email = meta.email; if (meta.phone || meta.tel) candidate.phone = meta.phone || meta.tel; if (meta.location) candidate.location = meta.location;
  if (meta.linkedin) { const url = meta.linkedin.startsWith("http") ? meta.linkedin : `https://${meta.linkedin}`; candidate.linkedin = { url, display: meta.linkedin.replace(/^https?:\/\//, "") }; }
  if (meta.portfolio || meta.website || meta.github) { const raw = meta.portfolio || meta.website || meta.github; candidate.portfolio = { url: raw.startsWith("http") ? raw : `https://${raw}`, display: raw.replace(/^https?:\/\//, "") }; }
  let summary = ""; let experience: NonNullable<CvPayload["experience"]> = []; let projects: NonNullable<CvPayload["projects"]> = []; let education: NonNullable<CvPayload["education"]> = []; let skills: NonNullable<CvPayload["skills"]> = []; let competencies: string[] = [];
  for (const section of sections(md)) { const key = section.title.toLowerCase(); const body = section.lines.join("\n").trim(); if (/summary|about|profile/.test(key)) summary = body.replace(/\*\*/g, ""); else if (/experience|employment|work history/.test(key)) experience = parseExperience(body); else if (/project/.test(key)) projects = parseProjects(body); else if (/education/.test(key)) education = parseEducation(body); else if (/skill|competen|technolog/.test(key)) { skills = parseSkills(body); if (!skills.length && body) competencies = bullets(body); } else if (/competen/.test(key)) competencies = bullets(body); }
  return { lang: profile.language?.output === "es" ? "es" : "en", page_format: profile.cv?.page_format === "a4" ? "a4" : "letter", candidate, summary: summary || preamble.join(" "), competencies, experience, projects, education, certifications: [], skills };
}

export function renderCvPreview(md: string, opts: { template?: string; pageFormat?: "a4" | "letter"; style?: Record<string, string> } = {}): CvPreviewResult {
  let profile: Record<string, any> = {}; const profilePath = process.env.CAREER_OPS_PROFILE || path.join(careerOpsRoot(), "config", "profile.yml");
  try { profile = (yaml.load(fs.readFileSync(profilePath, "utf8")) as Record<string, any>) || {}; } catch { profile = {}; }
  const payload = markdownToPreviewPayload(md, profile); payload.style = opts.style || profile.cv?.style || {}; if (opts.pageFormat) payload.page_format = opts.pageFormat;
  const templateName = opts.template || profile.cv?.template || "standard"; const template = listCvTemplates().find((item) => item.name === templateName) || listCvTemplates().find((item) => item.name === "standard"); if (!template) throw new Error("No CV template found");
  const templateFile = path.join(careerOpsRoot(), "templates", template.name === "standard" ? "cv-template.html" : `cv-template.${template.name}.html`); const html = renderHtml(fs.readFileSync(templateFile, "utf8"), payload);
  return { html, template: template.name, stats: { summary: Boolean(payload.summary), experience: payload.experience?.length || 0, projects: payload.projects?.length || 0, education: payload.education?.length || 0, skills: payload.skills?.length || 0, competencies: payload.competencies?.length || 0 } };
}
