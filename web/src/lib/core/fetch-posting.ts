import { chromium } from "playwright";
import { resolveAtsApi } from "@/lib/core/liveness-api";
import { checkUrlLiveness, LIVENESS_CONTEXT_OPTIONS, newLivenessPage } from "@/lib/core/liveness-browser";
import { rejectPrivateOrInvalid } from "@/lib/core/liveness-classifier";

export type FetchedPosting = {
  url: string;
  finalUrl: string;
  title: string;
  company: string;
  text: string;
  liveness: "active" | "expired" | "uncertain";
  reason: string;
  via: "json-ld" | "ats-api" | "browser";
};

const FETCH_HEADERS = {
  "user-agent": LIVENESS_CONTEXT_OPTIONS.userAgent,
  accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
};
const MIN_JD_CHARS = 400;

export async function fetchJobPosting(rawUrl: string): Promise<FetchedPosting> {
  const url = rawUrl.trim();
  const blocked = rejectPrivateOrInvalid(url);
  if (blocked) throw new Error(`Cannot open that URL (${blocked.reason}).`);

  const fromLd = await fetchJsonLd(url);
  if (fromLd && fromLd.text.length >= MIN_JD_CHARS) return fromLd;

  const fromAts = await fetchAtsJson(url);
  if (fromAts && fromAts.text.length >= MIN_JD_CHARS) return fromAts;

  const fromBrowser = await fetchWithBrowser(url);
  if (fromBrowser.text.length >= MIN_JD_CHARS || fromBrowser.liveness === "expired") return fromBrowser;

  const best = [fromLd, fromAts, fromBrowser].filter((item): item is FetchedPosting => Boolean(item))
    .sort((a, b) => b.text.length - a.text.length)[0];
  if (best) return best;

  throw new Error(`Could not read the job posting at ${url}. Open it in a browser, then retry evaluation.`);
}

export function postingIsReadable(posting: FetchedPosting): boolean {
  return posting.liveness !== "expired" && posting.text.trim().length >= MIN_JD_CHARS;
}

async function fetchJsonLd(url: string): Promise<FetchedPosting | null> {
  try {
    const response = await fetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(15_000), redirect: "follow" });
    if (!response.ok) return null;
    const html = await response.text();
    const posting = parseJobPostingHtml(html, url, response.url || url);
    return posting && posting.text.length >= 120 ? posting : null;
  } catch {
    return null;
  }
}

async function fetchAtsJson(url: string): Promise<FetchedPosting | null> {
  const resolved = resolveAtsApi(url);
  if (!resolved) return fetchRecruitee(url);
  try {
    const response = await fetch(resolved.apiUrl, {
      headers: { ...FETCH_HEADERS, accept: "application/json" },
      signal: AbortSignal.timeout(resolved.timeoutMs || 12_000),
      redirect: "error",
    });
    if (response.status === 404 || response.status === 410) {
      return {
        url,
        finalUrl: url,
        title: "",
        company: "",
        text: "",
        liveness: "expired",
        reason: `ATS API ${response.status} — posting removed`,
        via: "ats-api",
      };
    }
    if (!response.ok) return null;
    return postingFromUnknownJson(await response.json(), url, resolved.ats);
  } catch {
    return fetchRecruitee(url);
  }
}

async function fetchRecruitee(url: string): Promise<FetchedPosting | null> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  const slug = parsed.hostname.match(/^([a-z0-9-]+)\.(?:careers-page|recruitee)\.com$/i)?.[1];
  if (!slug) return null;
  const endpoints = [`https://${slug}.recruitee.com/api/offers/`, `${parsed.origin}/api/offers/`];
  const jobId = url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{5,}/i)?.[0]?.toLowerCase() ?? "";
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, { headers: { ...FETCH_HEADERS, accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
      if (!response.ok) continue;
      const payload = await response.json() as { offers?: unknown };
      const offers = Array.isArray(payload.offers) ? payload.offers : Array.isArray(payload) ? payload : [];
      const match = offers.find((item) => {
        if (!item || typeof item !== "object") return false;
        const offer = item as Record<string, unknown>;
        const haystack = `${offer.id ?? ""} ${offer.slug ?? ""} ${offer.careers_url ?? ""} ${offer.url ?? ""}`.toLowerCase();
        return jobId ? haystack.includes(jobId) : haystack.includes(parsed.pathname.toLowerCase());
      });
      if (match && typeof match === "object") return postingFromUnknownJson(match, url, "recruitee");
    } catch {
      // Try the next Recruitee-style endpoint.
    }
  }
  return null;
}

async function fetchWithBrowser(url: string): Promise<FetchedPosting> {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_EXECUTABLE_PATH ? { executablePath: process.env.CHROME_EXECUTABLE_PATH } : {}),
  });
  try {
    const page = await newLivenessPage(browser);
    const checked = await checkUrlLiveness(page, url, { extraSettleMs: 2_000 });
    const title = (await page.title().catch(() => "")).trim();
    const text = (await page.evaluate(() => document.body?.innerText ?? "").catch(() => "")).trim();
    const company = title.includes("|") ? title.split("|").at(-1)?.trim() ?? "" : "";
    return {
      url,
      finalUrl: page.url() || url,
      title: title.split("|")[0]?.trim() || title,
      company,
      text: text.slice(0, 24_000),
      liveness: checked.result,
      reason: checked.reason,
      via: "browser",
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

function parseJobPostingHtml(html: string, url: string, finalUrl: string): FetchedPosting | null {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const block of blocks) {
    try {
      const posting = firstJobPosting(JSON.parse(block[1]));
      if (!posting) continue;
      const title = asText(posting.title);
      const company = orgName(posting.hiringOrganization);
      const description = htmlToText(asText(posting.description));
      const location = locationText(posting.jobLocation);
      const employment = asText(posting.employmentType);
      const salary = salaryText(posting.baseSalary);
      const parts = [
        title && `Title: ${title}`,
        company && `Company: ${company}`,
        asText(posting.datePosted) && `Date posted: ${asText(posting.datePosted)}`,
        location && `Location: ${location}`,
        asText(posting.jobLocationType) && `Location type: ${asText(posting.jobLocationType)}`,
        employment && `Employment: ${employment}`,
        salary && `Advertised compensation: ${salary}`,
        description,
      ].filter(Boolean);
      if (parts.join("\n").length < 120) continue;
      return {
        url,
        finalUrl,
        title,
        company,
        text: parts.join("\n").slice(0, 24_000),
        liveness: "active",
        reason: "JSON-LD JobPosting on the page",
        via: "json-ld",
      };
    } catch {
      // Malformed JSON-LD — try the next block.
    }
  }
  return null;
}

function postingFromUnknownJson(payload: unknown, url: string, ats: string): FetchedPosting | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const info = record.jobPostingInfo && typeof record.jobPostingInfo === "object"
    ? record.jobPostingInfo as Record<string, unknown>
    : record;
  const title = asText(info.title || info.text || info.name);
  const company = asText(info.company_name || nested(info.company, "name") || nested(record.hiringOrganization, "name"));
  const html = asText(info.content || info.descriptionHtml || info.description || info.jobDescription || info.requirements);
  const plain = asText(info.descriptionPlain) || htmlToText(html);
  const location = asText(nested(info.location, "name") || nested(info.categories, "location") || info.location);
  if (!title && plain.length < 120) return null;
  const text = [`Title: ${title}`, company && `Company: ${company}`, location && `Location: ${location}`, plain]
    .filter(Boolean)
    .join("\n")
    .slice(0, 24_000);
  return {
    url,
    finalUrl: asText(info.absolute_url || info.hostedUrl || info.careers_url) || url,
    title,
    company,
    text,
    liveness: "active",
    reason: `${ats} API returned the posting`,
    via: "ats-api",
  };
}

function firstJobPosting(raw: unknown): Record<string, unknown> | null {
  const queue: unknown[] = Array.isArray(raw) ? [...raw] : [raw];
  while (queue.length) {
    const item = queue.shift();
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (Array.isArray(record["@graph"])) queue.push(...record["@graph"]);
    const type = record["@type"];
    const types = Array.isArray(type) ? type.map(String) : [String(type || "")];
    if (types.some((value) => value.toLowerCase() === "jobposting")) return record;
  }
  return null;
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/h[1-6]>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(", ");
  return "";
}

function nested(value: unknown, key: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}

function orgName(value: unknown): string {
  if (typeof value === "string") return value;
  return asText(nested(value, "name"));
}

function locationText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(locationText).filter(Boolean).join(" | ");
  const address = nested(value, "address");
  const parts = [
    asText(nested(address, "addressLocality")),
    asText(nested(address, "addressRegion")),
    asText(nested(address, "addressCountry")),
    asText(nested(value, "name")),
  ].filter(Boolean);
  return [...new Set(parts)].join(", ");
}

function salaryText(value: unknown): string {
  if (!value || typeof value !== "object") return asText(value);
  const record = value as Record<string, unknown>;
  const inner = record.value && typeof record.value === "object" ? record.value as Record<string, unknown> : record;
  const min = asText(inner.minValue || inner.min);
  const max = asText(inner.maxValue || inner.max);
  const currency = asText(record.currency || inner.currency);
  const unit = asText(inner.unitText || record.unitText);
  const range = [min, max].filter(Boolean).join("-");
  return [range, currency, unit].filter(Boolean).join(" ");
}
