const TIMEOUT_MS = 8_000;
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

type Parts = Record<string, string>;
export type ApiLiveness = { result: "active" | "expired"; code: string; reason: string };
type Provider = { id: string; match: (url: URL) => Parts | null; api: (parts: Parts) => string; timeoutMs?: number; interpret?: (response: Response, parts: Parts) => Promise<ApiLiveness | null> };

function safe(value: string): boolean {
  return value.length > 0 && value.split("/").every((segment) => segment.length > 0 && SAFE_SEGMENT.test(segment) && !segment.includes(".."));
}

const providers: Provider[] = [
  {
    id: "greenhouse",
    match: (url) => {
      if (!/(^|\.)greenhouse\.io$/.test(url.hostname)) return null;
      const match = url.pathname.match(/^\/([^/]+)\/jobs\/(\d+)\/?$/);
      return match ? { board: match[1], id: match[2] } : null;
    },
    api: ({ board, id }) => `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`,
  },
  {
    id: "lever",
    match: (url) => {
      const host = url.hostname.match(/^jobs\.((?:eu\.)?lever\.co)$/);
      const match = url.pathname.match(/^\/([^/]+)\/([^/?#]+)\/?$/);
      return host && match ? { apiHost: `api.${host[1]}`, slug: match[1], id: match[2] } : null;
    },
    api: ({ apiHost, slug, id }) => `https://${apiHost}/v0/postings/${slug}/${id}`,
  },
  {
    id: "ashby",
    match: (url) => {
      if (url.hostname !== "jobs.ashbyhq.com") return null;
      const match = url.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/application)?\/?$/);
      return match ? { org: match[1], jobId: match[2] } : null;
    },
    api: ({ org }) => `https://api.ashbyhq.com/posting-api/job-board/${org}`,
    timeoutMs: 20_000,
    async interpret(response, { jobId }) {
      let json: unknown;
      try { json = await response.json(); } catch { return null; }
      return classifyAshbyBoard(json, jobId);
    },
  },
  {
    id: "workday",
    match: (url) => {
      const match = `${url.hostname}${url.pathname}`.match(/^([\w-]+)\.(wd[\w-]*)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/job\/(.+?)\/?$/);
      return match ? { tenant: match[1], shard: match[2], site: match[3], jobPath: match[4] } : null;
    },
    api: ({ tenant, shard, site, jobPath }) => `https://${tenant}.${shard}.myworkdayjobs.com/wday/cxs/${tenant}/${site}/job/${jobPath}`,
  },
];

export function classifyAshbyBoard(json: unknown, jobId: string): ApiLiveness | null {
  if (!json || typeof json !== "object" || !Array.isArray((json as { jobs?: unknown }).jobs)) return null;
  const job = (json as { jobs: { id?: unknown; isListed?: unknown }[] }).jobs.find((item) => typeof item.id === "string" && item.id.toLowerCase() === jobId.toLowerCase());
  return job && job.isListed !== false
    ? { result: "active", code: "ashby_api_ok", reason: "Ashby posting is listed on the board (live)" }
    : { result: "expired", code: "ashby_api_unlisted", reason: "Ashby posting not listed on the board — removed/unlisted" };
}

export function resolveAtsApi(rawUrl: string): { ats: string; apiUrl: string; parts: Parts; timeoutMs?: number; interpret?: Provider["interpret"] } | null {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return null; }
  if (url.protocol !== "https:") return null;
  for (const provider of providers) {
    const parts = provider.match(url);
    if (!parts || !Object.values(parts).every(safe)) continue;
    return { ats: provider.id, apiUrl: provider.api(parts), parts, timeoutMs: provider.timeoutMs, interpret: provider.interpret };
  }
  return null;
}

export function isAtsPosting(url: string): boolean { return resolveAtsApi(url) !== null; }

export async function checkLivenessViaApi(url: string): Promise<ApiLiveness | null> {
  const resolved = resolveAtsApi(url);
  if (!resolved) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), resolved.timeoutMs || TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await fetch(resolved.apiUrl, { headers: { "user-agent": "career-ops-liveness/1.0", accept: "application/json" }, redirect: "error", signal: controller.signal });
    } catch { return null; }
    if (response.status === 404 || response.status === 410) return { result: "expired", code: `${resolved.ats}_api_gone`, reason: `ATS API ${response.status} — posting removed` };
    if (response.status === 200) return resolved.interpret ? resolved.interpret(response, resolved.parts) : { result: "active", code: `${resolved.ats}_api_ok`, reason: "ATS API returns the posting (live)" };
    return null;
  } catch { return null; } finally { clearTimeout(timer); }
}
