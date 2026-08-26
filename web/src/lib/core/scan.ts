import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { careerOpsRoot, rootScript } from "@/lib/career-ops";
import { writeTempPortals, cleanupTempPortals } from "./portals";
import { ATS_SOURCES, type DiscoveredOffer, type ExploreFilters, type ScanEvent } from "@/lib/explore";

export type { DiscoveredOffer, ScanEvent, AtsSource } from "@/lib/explore";
export { ATS_SOURCES } from "@/lib/explore";

/**
 * ACL for the discovery engine — orchestrates the REAL core scanner
 * `scan-ats-full.mjs` (reverse ATS discovery, a contract entry-point). We run it
 * with `--dry-run` so it writes NOTHING (the user reviews + chooses), point it at
 * an EPHEMERAL filter file (never the user's portals.yml), and surface its results.
 *
 * DISCOVERY IS FREE — zero LLM tokens (pure HTTP + JSON). Only evaluation costs
 * tokens, and that is triggered explicitly elsewhere.
 *
 * The core scanner exposes a module API for the web route. Human progress is
 * routed through callbacks and the final machine result is returned directly.
 */

const ATS_START_RE = /⚙\s+(\S+)\s+—\s+(\d+)\s+companies/;
const PROGRESS_RE = /(\d+)\/(\d+)\s+scanned,\s+(\d+)\s+total matches/;
const ATS_DONE_RE = /done \((\d+) unreachable boards skipped\)/;

function firstMatch(title: string, positives: string[]): string | undefined {
  const lower = title.toLowerCase();
  for (const k of positives) if (k && lower.includes(k.toLowerCase())) return k;
  return undefined;
}

// Does the user's LOCAL scanner support the --json contract (#1199)? Probe the
// source (cheap, no spawn) so older checkouts fall back instead of breaking on an
// unknown flag — the web is local-first, so the version is whatever they installed.
export function scannerSupportsJson(): boolean {
  try {
    const src = fs.readFileSync(rootScript("scan-ats-full"), "utf8");
    return src.includes("--json") && src.includes("capHit");
  } catch {
    return false;
  }
}

type JsonOffer = {
  company?: string;
  title?: string;
  url?: string;
  location?: string | null;
  postedAt?: string | null;
  note?: string | null;
  source?: string;
  fitScore?: number | null;
  fitSignalReasons?: string[];
};
type ScanJson = {
  companiesAvailable?: number;
  companiesScanned?: number;
  capHit?: boolean;
  datasetStatus?: Record<string, "ok" | "stale" | "empty">;
  postingsKept?: number;
  postingsDroppedNoDate?: number;
  unreachableBoards?: number;
  offers?: JsonOffer[];
};

function toOffer(o: JsonOffer, filters: ExploreFilters, fallbackSource: string): DiscoveredOffer | null {
  const url = (o.url || "").trim();
  if (!url || !o.company || !o.title) return null;
  const source = o.source || fallbackSource;
  return {
    company: o.company,
    title: o.title,
    location: o.location || "",
    postedAt: o.postedAt || "",
    ats: source.replace(/-full$/, ""),
    source,
    url,
    matchedKeyword: firstMatch(o.title, filters.positive),
    note: o.note || undefined,
    fitScore: typeof o.fitScore === "number" ? o.fitScore : undefined,
    fitSignalReasons: Array.isArray(o.fitSignalReasons) ? o.fitSignalReasons : undefined,
  };
}

export async function runDiscovery(filters: ExploreFilters, onEvent: (e: ScanEvent) => void): Promise<DiscoveredOffer[]> {
  const tempPortals = writeTempPortals(filters);
  const ats = (filters.ats.length ? filters.ats : [...ATS_SOURCES]).filter((a) => (ATS_SOURCES as readonly string[]).includes(a));
  let currentAts: string = ats[0] || "";

  const handleLine = (raw: string) => {
    for (const line of raw.split(/\r?\n|\r/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const atsM = trimmed.match(ATS_START_RE);
      if (atsM) {
        currentAts = atsM[1];
        onEvent({ kind: "atsStart", ats: atsM[1], companies: Number(atsM[2]) });
        continue;
      }
      const progM = trimmed.match(PROGRESS_RE);
      if (progM) {
        onEvent({ kind: "progress", ats: currentAts, scanned: Number(progM[1]), total: Number(progM[2]), matches: Number(progM[3]) });
        continue;
      }
      const doneAtsM = trimmed.match(ATS_DONE_RE);
      if (doneAtsM) {
        onEvent({ kind: "atsDone", ats: currentAts, unreachable: Number(doneAtsM[1]) });
        continue;
      }
      onEvent({ kind: "log", line: trimmed });
    }
  };

  try {
    const scannerUrl = pathToFileURL(rootScript("scan-ats-full")).href;
    const { runReverseScan } = await import(scannerUrl);
    const result = (await runReverseScan(
      {
        sinceDays: Math.max(1, filters.sinceDays || 7),
        limit: Math.max(1, filters.limitPerAts || 150),
        ats,
        seeds: [],
        dryRun: true,
        liveness: false,
        verbose: false,
        mdOut: null,
        json: true,
        includeUndated: false,
        includeBlacklisted: false,
        shuffle: false,
        portalsPath: tempPortals,
      },
      {
        log: (...args: unknown[]) => handleLine(args.map(String).join(" ")),
        error: (...args: unknown[]) => handleLine(args.map(String).join(" ")),
        progress: (line: string) => handleLine(line),
        writeJson: () => {},
      },
    )) as ScanJson;

    const offers: DiscoveredOffer[] = [];
    const seen = new Set<string>();
    for (const raw of result.offers || []) {
      const offer = toOffer(raw, filters, `${currentAts}-full`);
      if (!offer || seen.has(offer.url)) continue;
      seen.add(offer.url);
      offers.push(offer);
      onEvent({ kind: "offer", offer });
    }
    onEvent({
      kind: "summary",
      companiesScanned: result.companiesScanned ?? 0,
      unreachable: result.unreachableBoards ?? 0,
      matches: result.postingsKept ?? offers.length,
      companiesAvailable: result.companiesAvailable,
      capHit: result.capHit,
      datasetStatus: result.datasetStatus,
      postingsDroppedNoDate: result.postingsDroppedNoDate,
    });
    return offers;
  } catch (error) {
    onEvent({ kind: "error", message: error instanceof Error ? error.message : "scanner failed" });
    return [];
  } finally {
    cleanupTempPortals(tempPortals);
  }
}
