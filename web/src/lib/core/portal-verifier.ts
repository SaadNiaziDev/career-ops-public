import fs from "node:fs";
import yaml from "js-yaml";

export type PortalVerifyResult = { name: string; status: "live" | "empty" | "missing" | "skipped"; ats?: string; slug?: string; jobCount?: number; errorKind?: string; reason?: string; suggested?: { ats: string; slug: string } };

const ATS = {
  greenhouse: { url: (slug: string) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, count: (json: any) => Array.isArray(json?.jobs) ? json.jobs.length : null },
  ashby: { url: (slug: string) => `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`, count: (json: any) => Array.isArray(json?.jobs) ? json.jobs.length : null },
  lever: { url: (slug: string, eu = false) => `https://api.${eu ? "eu." : ""}lever.co/v0/postings/${slug}`, count: (json: any) => Array.isArray(json) ? json.length : null },
} as const;

function parseAtsUrl(value: unknown): { ats: keyof typeof ATS; slug: string } | null {
  let url: URL; try { url = new URL(String(value || "")); } catch { return null; }
  if (url.hostname === "boards-api.greenhouse.io") { const m = url.pathname.match(/^\/v1\/boards\/([^/]+)/); if (m) return { ats: "greenhouse", slug: m[1] }; }
  if (url.hostname === "api.ashbyhq.com") { const m = url.pathname.match(/^\/posting-api\/job-board\/([^/]+)/); if (m) return { ats: "ashby", slug: m[1] }; }
  if (url.hostname === "jobs.lever.co" || url.hostname === "jobs.eu.lever.co") { const m = url.pathname.match(/^\/([^/]+)/); if (m) return { ats: "lever", slug: m[1] }; }
  return null;
}

function classify(error: unknown): string { const message = error instanceof Error ? error.message : String(error); if (/404|410/.test(message)) return "slug_gone"; if (/401|403/.test(message)) return "auth"; if (/5\d\d/.test(message)) return "server"; if (/fetch|network|timeout/i.test(message)) return "network"; return "unknown"; }
function candidates(name: string): string[] { const words = name.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim().split(/\s+/).filter(Boolean); if (!words.length) return []; const bases = [words.join(""), words.join("-"), words[0]]; return [...new Set(bases.flatMap((base) => [base, `${base}ai`, `${base}tech`, `${base}io`, `${base}labs`]))]; }

async function probe(ats: keyof typeof ATS, slug: string): Promise<PortalVerifyResult> {
  const spec = ATS[ats]; const url = spec.url(slug); try { const response = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { "user-agent": "Mozilla/5.0 (compatible; career-ops/1.3)" } }); if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`); const count = spec.count(await response.json()); if (count === null) return { name: "", status: "missing", ats, slug, errorKind: "unknown", reason: "unexpected response shape" }; return { name: "", status: count ? "live" : "empty", ats, slug, jobCount: count }; } catch (error) { return { name: "", status: "missing", ats, slug, errorKind: classify(error), reason: error instanceof Error ? error.message : String(error) }; }
}

export async function verifyPortalsFile(filePath: string): Promise<PortalVerifyResult[]> {
  if (!fs.existsSync(filePath)) return []; const config = yaml.load(fs.readFileSync(filePath, "utf8")) as { tracked_companies?: Array<Record<string, unknown>> } | null; const companies = Array.isArray(config?.tracked_companies) ? config.tracked_companies : []; const results: PortalVerifyResult[] = [];
  for (const company of companies) { if (company.enabled === false) continue; const name = typeof company.name === "string" ? company.name : "(unnamed)"; const match = parseAtsUrl(company.api) || parseAtsUrl(company.careers_url); if (!match) { results.push({ name, status: "skipped", reason: "no supported ATS matched careers_url or api" }); continue; } const result = await probe(match.ats, match.slug); result.name = name; if (result.status === "missing" && (result.errorKind === "slug_gone" || result.errorKind === "unknown")) { for (const slug of candidates(name)) { const alternate = await probe(match.ats, slug); if (alternate.status !== "missing") { result.suggested = { ats: match.ats, slug }; break; } } } results.push(result); }
  return results;
}
