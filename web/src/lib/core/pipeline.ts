import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { atomicWrite } from "@/lib/core/safe-write";
import type { DiscoveredOffer } from "./scan";

/**
 * "Add to pipeline" — appends user-selected discovered offers to data/pipeline.md
 * AND records them in data/scan-history.tsv (so future scans dedup them).
 *
 * Discovered-but-not-added offers stay "new" (a dry-run scan writes nothing);
 * only an explicit add records them as seen. No tokens are spent here.
 */
export type AddResult = { added: number; error?: string };

const PIPELINE_SKELETON = `# Pipeline — Pending URLs

Paste job URLs below as \`- [ ] {url}\` then run \`/career-ops pipeline\`.

## Pending

## Processed
`;

const PENDING_MARKERS = ["## Pending", "## Pendientes"];
const PROCESSED_MARKERS = ["## Processed", "## Procesadas"];
const MARKDOWN_ESCAPE_CHARS: Record<string, string> = {
  "\\": "\\\\",
  "[": "\\[",
  "]": "\\]",
};

function pipelinePath(): string {
  return path.join(careerOpsRoot(), "data", "pipeline.md");
}

function historyPath(): string {
  return path.join(careerOpsRoot(), "data", "scan-history.tsv");
}

function normalizeScalar(value: unknown): string {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
}

function normalizeUrl(value: unknown): string {
  return String(value ?? "").trim().split(/\s+/)[0] || "";
}

function sanitizeMarkdownField(value: unknown): string {
  return normalizeScalar(value)
    .replace(/[\\[\]]/g, (char) => MARKDOWN_ESCAPE_CHARS[char])
    .replace(/\|/g, "/");
}

function sanitizePipelineUrl(value: unknown): string {
  return normalizeUrl(value)
    .replace(/[\\[\]]/g, (char) => MARKDOWN_ESCAPE_CHARS[char])
    .replace(/\|/g, "%7C");
}

function sanitizeTsvField(value: unknown): string {
  const normalized = normalizeScalar(value);
  return /^[=+\-@]/.test(normalized) ? `'${normalized}` : normalized;
}

function postedAtIsoDate(postedAt: unknown): string {
  if (typeof postedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(postedAt)) return postedAt;
  if (typeof postedAt !== "number" || !Number.isFinite(postedAt) || postedAt <= 0) return "";
  return new Date(postedAt).toISOString().slice(0, 10);
}

function formatPipelineOffer(offer: DiscoveredOffer): string {
  const url = sanitizePipelineUrl(offer.url);
  const company = sanitizeMarkdownField(offer.company);
  const title = sanitizeMarkdownField(offer.title);
  const location = typeof offer.location === "string" ? sanitizeMarkdownField(offer.location) : "";
  const base = `- [ ] ${url} | ${company} | ${title}`;
  let line = location ? `${base} | ${location}` : base;
  const posted = postedAtIsoDate(offer.postedAt);
  if (posted) line = `${line} | posted: ${posted}`;
  const note = typeof offer.note === "string" ? sanitizeMarkdownField(offer.note) : "";
  if (note) line = `${line} | note: ${note}`;
  const fit =
    typeof offer.fitScore === "number" && Number.isFinite(offer.fitScore)
      ? sanitizeMarkdownField(`fit: ${Math.round(offer.fitScore)}`)
      : "";
  return fit ? `${line} | ${fit}` : line;
}

function formatScanHistoryRow(offer: DiscoveredOffer, date: string, status = "added"): string {
  return [
    normalizeUrl(offer.url),
    date,
    offer.source,
    offer.title,
    offer.company,
    status,
    offer.location || "",
    "",
    postedAtIsoDate(offer.postedAt),
    "",
    "",
  ]
    .map(sanitizeTsvField)
    .join("\t");
}

function appendToPipeline(offers: DiscoveredOffer[]): DiscoveredOffer[] {
  if (offers.length === 0) return [];
  const file = pipelinePath();
  if (!fs.existsSync(file)) atomicWrite(file, PIPELINE_SKELETON);

  let text = fs.readFileSync(file, "utf8");
  const existing = new Set<string>();
  for (const match of text.matchAll(/- \[[ xX]\] (https?:\/\/\S+)/g)) {
    existing.add(match[1]);
  }

  const seenBatch = new Set<string>();
  const fresh: DiscoveredOffer[] = [];
  for (const offer of offers) {
    const url = sanitizePipelineUrl(offer?.url);
    if (!url || existing.has(url) || seenBatch.has(url)) continue;
    seenBatch.add(url);
    fresh.push(offer);
  }
  if (fresh.length === 0) return [];

  const marker = PENDING_MARKERS.find((m) => text.includes(m)) ?? null;
  const idx = marker !== null ? text.indexOf(marker) : -1;
  if (idx === -1) {
    const procIdx = PROCESSED_MARKERS.reduce((found, m) => {
      const i = text.indexOf(m);
      return found === -1 || (i !== -1 && i < found) ? i : found;
    }, -1);
    const insertAt = procIdx === -1 ? text.length : procIdx;
    const block = `\n## Pending\n\n${fresh.map(formatPipelineOffer).join("\n")}\n\n`;
    text = text.slice(0, insertAt) + block + text.slice(insertAt);
  } else {
    const afterMarker = idx + marker!.length;
    const nextSection = text.indexOf("\n## ", afterMarker);
    const insertAt = nextSection === -1 ? text.length : nextSection;
    const block = `\n${fresh.map(formatPipelineOffer).join("\n")}\n`;
    text = text.slice(0, insertAt) + block + text.slice(insertAt);
  }

  atomicWrite(file, text);
  return fresh;
}

function appendToScanHistory(offers: DiscoveredOffer[], date: string, status = "added"): void {
  const file = historyPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, "url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\n", "utf8");
  }
  fs.appendFileSync(file, `${offers.map((offer) => formatScanHistoryRow(offer, date, status)).join("\n")}\n`, "utf8");
}

export function addOffersToPipeline(offers: DiscoveredOffer[]): Promise<AddResult> {
  const clean = offers
    .filter((o) => o && typeof o.url === "string" && /^https?:\/\//i.test(o.url))
    .map((o) => ({
      url: o.url,
      company: o.company || "",
      title: o.title || "",
      location: o.location || "",
      source: o.source || o.ats || "explorer",
      postedAt: o.postedAt || "",
      ats: o.ats || o.source || "explorer",
      // Preserve the optional per-offer signal so it survives to pipeline.md.
      // The core writer treats an empty note as absent (byte-identical output).
      note: o.note || "",
    }));
  if (clean.length === 0) return Promise.resolve({ added: 0 });

  try {
    const date = new Date().toISOString().slice(0, 10);
    const written = appendToPipeline(clean) || [];
    if (written.length > 0) appendToScanHistory(written, date, "added");
    return Promise.resolve({ added: written.length });
  } catch (e) {
    return Promise.resolve({ added: 0, error: e instanceof Error ? e.message : String(e) });
  }
}
