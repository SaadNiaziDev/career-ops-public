import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { atomicWrite } from "@/lib/core/safe-write";
import { loadHeaderAliases } from "@/lib/tracker-table.mjs";

export type TrackerDeleteResult = {
  removed: boolean;
  removedCount: number;
  orphanReport: string | null;
  trackerPath: string;
};

const LEGACY_COLMAP: Record<string, number> = {
  num: 1,
  date: 2,
  company: 3,
  role: 4,
  score: 5,
  status: 6,
  pdf: 7,
  report: 8,
  notes: 9,
};

function trackerPath(): string {
  const root = careerOpsRoot();
  if (process.env.CAREER_OPS_TRACKER) {
    return path.isAbsolute(process.env.CAREER_OPS_TRACKER)
      ? process.env.CAREER_OPS_TRACKER
      : path.join(root, process.env.CAREER_OPS_TRACKER);
  }
  const dataTracker = path.join(root, "data", "applications.md");
  return fs.existsSync(dataTracker) ? dataTracker : path.join(root, "applications.md");
}

function resolveColumnMap(lines: string[]): Record<string, number> {
  const aliases = loadHeaderAliases(careerOpsRoot());
  for (const raw of lines) {
    const line = raw.trim();
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").map((s) => s.trim().toLowerCase());
    const map: Record<string, number> = {};
    cells.forEach((cell, index) => {
      const field = aliases[cell];
      if (field) map[field] = index;
    });
    if (["num", "company", "role", "score", "status"].every((key) => map[key] != null)) return map;
  }
  return LEGACY_COLMAP;
}

function isSeparator(parts: string[]): boolean {
  return /^[-: ]*$/.test(parts.join(""));
}

export function removeTrackerRowByNumber(num: string | number, { dryRun = false } = {}): TrackerDeleteResult {
  const target = String(num).trim();
  if (!/^\d+$/.test(target)) throw new Error("a numeric application number is required");

  const file = trackerPath();
  if (!fs.existsSync(file)) throw new Error(`${path.relative(careerOpsRoot(), file)} not found`);

  const content = fs.readFileSync(file, "utf8");
  const lines = content.split("\n");
  const colmap = resolveColumnMap(lines);
  let removedCount = 0;
  let orphanReport: string | null = null;

  const kept = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) return true;
    const parts = trimmed.split("|").map((cell) => cell.trim());
    const numCell = parts[colmap.num] || "";
    if (numCell === "#" || isSeparator(parts)) return true;
    if (numCell !== target) return true;

    removedCount++;
    if (orphanReport === null) orphanReport = parts[colmap.report] || null;
    return false;
  });

  if (removedCount === 0) {
    return { removed: false, removedCount: 0, orphanReport: null, trackerPath: file };
  }

  if (!dryRun) atomicWrite(file, kept.join("\n"));
  return { removed: true, removedCount, orphanReport, trackerPath: file };
}
