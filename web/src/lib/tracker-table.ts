import fs from "node:fs";
import path from "node:path";

export type TrackerApplication = {
  n: string;
  date: string;
  company: string;
  via: string;
  role: string;
  location?: string;
  score: string;
  status: string;
  pdf: string;
  report: string;
  notes: string;
};

const WEB_FIELD: Record<string, string> = {
  num: "n", date: "date", company: "company", via: "via", role: "role", location: "location",
  score: "score", status: "status", pdf: "pdf", report: "report", notes: "notes",
};
type AliasCacheEntry = { mtimeMs: number; size: number; aliases: Record<string, string> };
const aliasCache = new Map<string, AliasCacheEntry>();

export function loadHeaderAliases(rootDir: string): Record<string, string> {
  const file = path.resolve(rootDir, "tracker-aliases.json");
  try {
    const { mtimeMs, size } = fs.statSync(file);
    const cached = aliasCache.get(file);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached.aliases;
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    const aliases = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, string> : {};
    aliasCache.set(file, { mtimeMs, size, aliases });
    return aliases;
  } catch {
    aliasCache.delete(file);
    return {};
  }
}

function trackerCells(line: string): string[] {
  return line.split("|").slice(1, -1).map((cell) => cell.trim());
}

export function detectColumnMap(lines: string[], aliases: Record<string, string>): Record<string, number> | null {
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith("|")) continue;
    const map: Record<string, number> = {};
    trackerCells(line).forEach((cell, index) => {
      const field = WEB_FIELD[aliases[cell.toLowerCase()]];
      if (field) map[field] = index;
    });
    if (["n", "company", "role", "score", "status"].every((key) => map[key] != null)) return map;
  }
  return null;
}

export function parseApplications(md: string, rootDir: string): TrackerApplication[] {
  const lines = md.split("\n");
  const map = detectColumnMap(lines, loadHeaderAliases(rootDir));
  const rows: TrackerApplication[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith("|")) continue;
    const cells = trackerCells(line);
    if (cells.length < 8) continue;
    if (map) {
      const at = (key: string) => cells[map[key]] ?? "";
      if (!/^\d+$/.test(at("n"))) continue;
      rows.push({
        n: at("n"), date: at("date"), company: at("company"), via: at("via"), role: at("role"),
        location: at("location") || undefined, score: at("score"), status: at("status"),
        pdf: at("pdf"), report: at("report"), notes: at("notes"),
      });
    } else {
      if (!/^\d+$/.test(cells[0])) continue;
      const [n, date, company, role, score, status, pdf, report, ...rest] = cells;
      rows.push({ n, date, company, via: "", role, score, status, pdf, report, notes: rest.join(" | ") });
    }
  }
  return rows;
}
