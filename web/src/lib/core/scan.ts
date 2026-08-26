import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { assembleDedupContext } from "@/lib/core/discover";
import { canon } from "@/lib/explore-ai";
import { ATS_SOURCES, type AtsSource, type DiscoveredOffer, type ExploreFilters, type ScanEvent } from "@/lib/explore";

export type { DiscoveredOffer, ScanEvent, AtsSource } from "@/lib/explore";
export { ATS_SOURCES } from "@/lib/explore";

type RawJob = { title: string; url: string; company: string; location: string; postedAt?: number; description?: string };
type DatasetStatus = "ok" | "stale" | "empty";
const DATASET_BASE = "https://raw.githubusercontent.com/Feashliaa/job-board-aggregator/main/data";
const DATASETS: Record<AtsSource, string> = { greenhouse: "greenhouse_companies.json", lever: "lever_companies.json", ashby: "ashby_companies.json", workday: "workday_companies.json" };
const CACHE_TTL = 24 * 60 * 60 * 1000;
const SLUG_RE = /^[A-Za-z0-9._-]+$/;

async function fetchJson(url: string, init: RequestInit = {}, timeout = 30_000): Promise<any> {
  const response = await fetch(url, { ...init, headers: { "user-agent": "Mozilla/5.0 (compatible; career-ops/2.0)", ...init.headers }, signal: AbortSignal.timeout(timeout), redirect: "error" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function companyList(source: AtsSource): Promise<{ list: string[]; status: DatasetStatus }> {
  const dir = path.join(careerOpsRoot(), "data", "cache", "ats-companies");
  const file = path.join(dir, `${source}.json`);
  try { if (Date.now() - fs.statSync(file).mtimeMs < CACHE_TTL) return { list: JSON.parse(fs.readFileSync(file, "utf8")), status: "ok" }; } catch { /* fetch */ }
  try {
    const list = await fetchJson(`${DATASET_BASE}/${DATASETS[source]}`);
    if (!Array.isArray(list)) throw new Error("invalid dataset");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list), "utf8");
    return { list: list.map(String), status: "ok" };
  } catch {
    try { return { list: JSON.parse(fs.readFileSync(file, "utf8")), status: "stale" }; } catch { return { list: [], status: "empty" }; }
  }
}

function epoch(value: unknown): number | undefined { const parsed = typeof value === "number" ? value : Date.parse(String(value || "")); return Number.isFinite(parsed) ? parsed : undefined; }
function workdayPosted(value: unknown): number | undefined { const text = String(value || ""); if (/today/i.test(text)) return Date.now(); if (/yesterday/i.test(text)) return Date.now() - 86_400_000; const match = text.match(/(\d+)(\+?)\s*day/i); return match && !match[2] ? Date.now() - Number(match[1]) * 86_400_000 : undefined; }

async function fetchBoard(source: AtsSource, key: string, cutoff: number): Promise<RawJob[]> {
  if (source === "greenhouse") {
    if (!SLUG_RE.test(key)) return [];
    const json = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${key}/jobs`);
    return (Array.isArray(json?.jobs) ? json.jobs : []).map((job: any) => ({ title: job.title || "", url: job.absolute_url || "", company: key, location: job.location?.name || "", postedAt: epoch(job.first_published) }));
  }
  if (source === "lever") {
    if (!SLUG_RE.test(key)) return [];
    const json = await fetchJson(`https://api.lever.co/v0/postings/${key}`);
    return (Array.isArray(json) ? json : []).map((job: any) => ({ title: job.text || "", url: job.hostedUrl || "", company: key, location: job.categories?.location || "", postedAt: epoch(job.createdAt), description: job.descriptionPlain || "" }));
  }
  if (source === "ashby") {
    if (!SLUG_RE.test(key)) return [];
    const json = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${key}`, {}, 40_000);
    return (Array.isArray(json?.jobs) ? json.jobs : []).map((job: any) => ({ title: job.title || "", url: job.jobUrl || "", company: key, location: [job.location, ...(job.secondaryLocations || []).map((item: any) => item?.location)].filter(Boolean).join(" | "), postedAt: epoch(job.publishedAt), description: job.descriptionPlain || "" }));
  }
  const [tenant, instance, site] = key.split("|");
  if (![tenant, instance, site].every((part) => part && SLUG_RE.test(part))) return [];
  const origin = `https://${tenant}.${instance}.myworkdayjobs.com`;
  const api = `${origin}/wday/cxs/${tenant}/${site}/jobs`;
  const jobs: RawJob[] = [];
  for (let offset = 0; offset < 200; offset += 20) {
    const json = await fetchJson(api, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", origin, referer: `${origin}/${site}/` }, body: JSON.stringify({ limit: 20, offset, searchText: "", appliedFacets: {} }) });
    const postings = Array.isArray(json?.jobPostings) ? json.jobPostings : [];
    for (const job of postings) { const postedAt = workdayPosted(job.postedOn); jobs.push({ title: job.title || "", url: job.externalPath ? `${origin}/${site}${job.externalPath}` : "", company: tenant, location: job.locationsText || "", postedAt }); }
    if (postings.length < 20 || jobs.some((job) => job.postedAt && job.postedAt < cutoff - 172_800_000)) break;
  }
  return jobs;
}

function matches(offer: RawJob, filters: ExploreFilters): { ok: boolean; keyword?: string } {
  const title = offer.title.toLowerCase();
  if (filters.negative.some((item) => title.includes(item.toLowerCase()))) return { ok: false };
  const keyword = filters.positive.find((item) => title.includes(item.toLowerCase()));
  if (filters.positive.length && !keyword) return { ok: false };
  const haystack = `${offer.location} ${offer.description || ""}`.toLowerCase();
  if (filters.alwaysAllow.some((item) => haystack.includes(item.toLowerCase()))) return { ok: true, keyword };
  if (filters.block.some((item) => haystack.includes(item.toLowerCase()))) return { ok: false };
  if (filters.allow.length && !filters.allow.some((item) => haystack.includes(item.toLowerCase()))) return { ok: false };
  return { ok: true, keyword };
}

async function parallel<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => { while (index < items.length) await fn(items[index++]); }));
}

export async function runDiscovery(filters: ExploreFilters, onEvent: (event: ScanEvent) => void): Promise<DiscoveredOffer[]> {
  const sources = (filters.ats.length ? filters.ats : [...ATS_SOURCES]).filter((item): item is AtsSource => (ATS_SOURCES as readonly string[]).includes(item));
  const cutoff = Date.now() - Math.max(1, filters.sinceDays) * 86_400_000;
  const known = assembleDedupContext().urls;
  const seen = new Set<string>();
  const offers: DiscoveredOffer[] = [];
  const datasetStatus: Record<string, DatasetStatus> = {};
  let scanned = 0; let available = 0; let unreachable = 0; let undated = 0; let capHit = false;
  for (const source of sources) {
    const dataset = await companyList(source); datasetStatus[source] = dataset.status; available += dataset.list.length;
    const boards = dataset.list.slice(0, Math.max(1, filters.limitPerAts)); if (boards.length < dataset.list.length) capHit = true;
    onEvent({ kind: "atsStart", ats: source, companies: boards.length });
    let done = 0; let sourceErrors = 0;
    await parallel(boards, 20, async (board) => {
      try {
        for (const job of await fetchBoard(source, board, cutoff)) {
          if (!job.url || !job.title) continue;
          if (!job.postedAt) { undated++; continue; }
          if (job.postedAt < cutoff) continue;
          const match = matches(job, filters); if (!match.ok) continue;
          const key = canon(job.url); if (known.has(key) || seen.has(key)) continue; seen.add(key);
          const offer: DiscoveredOffer = { url: job.url, company: job.company, title: job.title, location: job.location, postedAt: new Date(job.postedAt).toISOString().slice(0, 10), ats: source, source: `${source}-web`, matchedKeyword: match.keyword, fitScore: Math.min(100, 55 + (match.keyword ? 25 : 0)) };
          offers.push(offer); onEvent({ kind: "offer", offer });
        }
      } catch { sourceErrors++; }
      done++; if (done % 25 === 0 || done === boards.length) onEvent({ kind: "progress", ats: source, scanned: done, total: boards.length, matches: offers.length });
    });
    scanned += boards.length; unreachable += sourceErrors; onEvent({ kind: "atsDone", ats: source, unreachable: sourceErrors });
  }
  offers.sort((a, b) => (b.fitScore || 0) - (a.fitScore || 0) || b.postedAt.localeCompare(a.postedAt));
  onEvent({ kind: "summary", companiesScanned: scanned, unreachable, matches: offers.length, companiesAvailable: available, capHit, datasetStatus, postingsDroppedNoDate: undated });
  return offers;
}
