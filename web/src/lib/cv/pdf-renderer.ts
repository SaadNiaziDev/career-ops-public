import fs from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser } from "playwright-core";
import { careerOpsRoot } from "@/lib/career-ops";

const PAGE_MARGIN = "0.6in";

export function normalizeTextForATS(html: string): { html: string; replacements: Record<string, number> } {
  const replacements: Record<string, number> = {};
  const bump = (key: string) => { replacements[key] = (replacements[key] || 0) + 1; };
  const masks: string[] = [];
  const masked = html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, (match) => { const token = `\u0000MASK${masks.length}\u0000`; masks.push(match); return token; });
  const sanitize = (text: string) => text
    .replace(/\u2014/g, () => { bump("em-dash"); return "-"; })
    .replace(/\u2013/g, () => { bump("en-dash"); return "-"; })
    .replace(/[\u201C\u201D\u201E\u201F]/g, () => { bump("smart-double-quote"); return '"'; })
    .replace(/[\u2018\u2019\u201A\u201B]/g, () => { bump("smart-single-quote"); return "'"; })
    .replace(/\u2026/g, () => { bump("ellipsis"); return "..."; })
    .replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, () => { bump("zero-width"); return ""; })
    .replace(/\u00A0/g, () => { bump("nbsp"); return " "; })
    .replace(/\s*\u2192\s*/g, () => { bump("right-arrow"); return " to "; })
    .replace(/\s*\u2190\s*/g, () => { bump("left-arrow"); return " from "; })
    .replace(/\s*[\u2191\u2193]\s*/g, () => { bump("vert-arrow"); return " "; })
    .replace(/\s*[\u00B7\u2022]\s*/g, () => { bump("bullet"); return " | "; })
    .replace(/\u20AC/g, () => { bump("euro"); return "EUR "; })
    .replace(/\u00A3/g, () => { bump("pound"); return "GBP "; })
    .replace(/\*\*([^*]+?)\*\*/g, (_match, inner: string) => { bump("markdown-bold"); return `<strong>${inner}</strong>`; });
  let output = ""; let index = 0;
  while (index < masked.length) { const lt = masked.indexOf("<", index); if (lt === -1) { output += sanitize(masked.slice(index)); break; } output += sanitize(masked.slice(index, lt)); const gt = masked.indexOf(">", lt); if (gt === -1) { output += masked.slice(lt); break; } output += masked.slice(lt, gt + 1); index = gt + 1; }
  return { html: output.replace(/\u0000MASK(\d+)\u0000/g, (_match, n: string) => masks[Number(n)]), replacements };
}

const SECTION_ALIASES: Record<string, string> = { summary: "summary", "professional summary": "summary", competencies: "competencies", "core competencies": "competencies", experience: "experience", "work experience": "experience", "professional experience": "experience", projects: "projects", "selected projects": "projects", "personal projects": "projects", education: "education", "education & certifications": "education", certifications: "certifications", skills: "skills", "technical skills": "skills" };
function sectionKey(value: string): string { return SECTION_ALIASES[value.replace(/<[^>]+>/g, " ").replace(/\{\{[^}]+\}\}/g, " ").replace(/&amp;/g, "&").replace(/[*_`~]/g, "").replace(/\s+/g, " ").trim().toLowerCase()] || value; }
function renderedSections(html: string): string[] { return [...html.matchAll(/class=["'][^"']*\bsection-title\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi)].map((m) => sectionKey(m[1])).filter(Boolean); }
function sourceSections(markdown: string): string[] { return markdown.split(/\r?\n/).flatMap((line) => { const m = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/); return m ? [sectionKey(m[1])] : []; }); }

export function validateCvSectionOrder(html: string, markdown: string): void {
  const rendered = renderedSections(html); const source = sourceSections(markdown); if (rendered.length < 2 || source.length < 2) return;
  const positions = new Map(source.map((key, index) => [key, index])); const comparable = rendered.filter((key) => positions.has(key));
  for (let i = 1; i < comparable.length; i++) if ((positions.get(comparable[i]) || 0) < (positions.get(comparable[i - 1]) || 0)) throw new Error(`CV section order diverges from cv.md: rendered ${comparable.join(" -> ")}; cv.md ${source.join(" -> ")}`);
}

function injectPrintPageCss(html: string, format: "a4" | "letter"): string { const size = format === "letter" ? "Letter" : "A4"; const style = `<style id="career-ops-page-setup">\n@page { size: ${size}; margin: ${PAGE_MARGIN}; }\n</style>`; if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${style}\n</head>`); if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>\n${style}\n</head>`); return `${style}\n${html}`; }

async function inlineLocalFonts(html: string): Promise<string> {
  const ref = /url\(\s*(['"]?)\.\/fonts\/([^'")\s]+)\1\s*\)/g; const mime: Record<string, string> = { woff2: "font/woff2", woff: "font/woff", otf: "font/otf", ttf: "font/ttf" }; const fontsDir = path.join(careerOpsRoot(), "fonts"); const replacements = new Map<string, string>();
  for (const name of [...new Set([...html.matchAll(ref)].map((match) => match[2]))]) { const file = path.resolve(fontsDir, name); const relative = path.relative(fontsDir, file); if (relative.startsWith("..") || path.isAbsolute(relative)) continue; try { const data = await readFile(file); const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase(); replacements.set(name, `url('data:${mime[ext] || "application/octet-stream"};base64,${data.toString("base64")}')`); } catch { /* keep missing fonts as authored */ } }
  return html.replace(ref, (match, _quote, name) => replacements.get(name) || match);
}

async function loadChromium(): Promise<{ launch(options: { headless: boolean; executablePath?: string }): Promise<Browser> }> {
  const moduleUrl = pathToFileURL(path.join(careerOpsRoot(), "node_modules", "playwright", "index.js")).href;
  const playwright = await import(moduleUrl) as { chromium?: { launch: (options: { headless: boolean; executablePath?: string }) => Promise<Browser> }; default?: { chromium?: { launch: (options: { headless: boolean; executablePath?: string }) => Promise<Browser> } } };
  const chromium = playwright.chromium || playwright.default?.chromium;
  if (!chromium) throw new Error("Playwright Chromium is not available");
  return chromium;
}

export async function renderHtmlToPdf(html: string, outputPath: string, format: "a4" | "letter"): Promise<Uint8Array> {
  await mkdir(path.dirname(outputPath), { recursive: true }); html = await inlineLocalFonts(injectPrintPageCss(html, format)); const temp = path.join(os.tmpdir(), `co-cv-render-${crypto.randomUUID()}.html`); await writeFile(temp, html, "utf8");
  let browser: Browser | null = null;
  try { const chromium = await loadChromium(); browser = await chromium.launch({ headless: true, ...(process.env.CHROME_EXECUTABLE_PATH ? { executablePath: process.env.CHROME_EXECUTABLE_PATH } : {}) }); const page = await browser.newPage(); await page.goto(pathToFileURL(temp).href, { waitUntil: "load" }); await page.evaluate(() => document.fonts.ready); const pdf = await page.pdf({ printBackground: true, margin: { top: "0", right: "0", bottom: "0", left: "0" }, preferCSSPageSize: true }); await writeFile(outputPath, pdf); return pdf;
  } finally { if (browser) await browser.close().catch(() => {}); await unlink(temp).catch(() => {}); }
}
