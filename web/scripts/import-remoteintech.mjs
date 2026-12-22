// Import remote-friendly companies from github.com/remoteintech/remote-jobs into portals.yml.
//
// The list gives each company's website and careers page, but the free scan only reads
// job-board feeds (Greenhouse, Lever, Ashby, Workable, Breezy, SmartRecruiters). For each
// company this finds its board: from the careers URL itself, from board links on the
// careers page, or by probing the board APIs with the company's name (Greenhouse is
// confirmed by board name; Lever/Ashby only when the slug is the exact name).
//
//   node --experimental-strip-types scripts/import-remoteintech.mjs            # dry run
//   node --experimental-strip-types scripts/import-remoteintech.mjs --write    # add to portals.yml
//   ... --regions worldwide,asia-pacific                                      # only these regions
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { careerOpsRoot } from "../src/lib/career-ops-root.ts";
import { atomicWriteWithBackup } from "../src/lib/core/safe-write.ts";
import { detectAts } from "../src/lib/search/sources.ts";

const REPO = "remoteintech/remote-jobs";
const UA = "career-ops (local job search)";
const args = process.argv.slice(2);
const write = args.includes("--write");
const regionArg = args[args.indexOf("--regions") + 1];
const regions = args.includes("--regions") && regionArg ? new Set(regionArg.split(",").map((r) => r.trim())) : null;

async function get(url, ms = 15_000) {
  const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(ms) });
  return res;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  let done = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i]); } catch { out[i] = null; }
      if (++done % 50 === 0) process.stderr.write(`  ${done}/${items.length}\n`);
    }
  }));
  return out;
}

const compact = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
const boardUrl = ({ ats, slug }) => ({
  greenhouse: `https://job-boards.greenhouse.io/${slug}`,
  lever: `https://jobs.lever.co/${slug}`,
  ashby: `https://jobs.ashbyhq.com/${slug}`,
  workable: `https://apply.workable.com/${slug}/`,
  breezy: `https://${slug}.breezy.hr/`,
  smartrecruiters: `https://careers.smartrecruiters.com/${slug}`,
})[ats];

// Board links that show up in careers-page HTML (links, iframes, embed scripts).
const BOARD_LINK = /https?:\/\/(?:(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/[^\s"'<>\\)]+|boards-api\.greenhouse\.io\/v1\/boards\/[a-z0-9_-]+|jobs\.(?:eu\.)?lever\.co\/[a-z0-9_.-]+|jobs\.ashbyhq\.com\/[^\s"'<>\\/?)]+|apply\.workable\.com\/[a-z0-9_-]+|[a-z0-9-]+\.breezy\.hr|(?:careers|jobs)\.smartrecruiters\.com\/[a-z0-9_-]+)/gi;
/** The board slug names this company (not a partner or a platform linked from its page). */
const resembles = (slug, c) => {
  const s = compact(slug).replace(/\d+$/, "");
  return [c.title, c.slug, String(c.website ?? "").replace(/^https?:\/\/(www\.)?/, "").split(".")[0]]
    .map(compact).filter((n) => n.length >= 3)
    .some((n) => s === n || (s.length >= 4 && (s.startsWith(n) || n.startsWith(s))));
};
const BAD_SLUGS = new Set(["embed", "j", "api", "v1", "jobs", "job_board", "static", "assets"]);

function boardsInHtml(html) {
  const found = [];
  for (const m of html.matchAll(BOARD_LINK)) {
    const hit = detectAts(m[0].replace(/&amp;/g, "&"));
    if (hit && !BAD_SLUGS.has(hit.slug.toLowerCase())) found.push(hit);
  }
  return found;
}

/** The board's API answers with a real board (checked by reply shape, not just status). */
async function boardAlive(b) {
  const s = encodeURIComponent(b.slug);
  const url = {
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${s}`,
    lever: `https://api.lever.co/v0/postings/${s}?mode=json&limit=1`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${s}`,
    breezy: `https://${s}.breezy.hr/json`,
    smartrecruiters: `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=1`,
  }[b.ats];
  // Workable throttles lookups of unknown accounts; trust a link from the company's own page.
  if (!url) return b.ats === "workable" ? {} : null;
  try {
    const res = await get(url, 10_000);
    if (!res.ok) return null;
    const d = await res.json();
    const ok = { greenhouse: typeof d?.name === "string", lever: Array.isArray(d), ashby: Array.isArray(d?.jobs), breezy: Array.isArray(d), smartrecruiters: Array.isArray(d?.content) }[b.ats];
    return ok ? d : null;
  } catch { return null; }
}

async function probe(company) {
  const names = [...new Set([company.slug, compact(company.title)].filter(Boolean))];
  for (const slug of names) {
    const gh = await boardAlive({ ats: "greenhouse", slug });
    if (gh && compact(gh.name) && compact(gh.name) === compact(company.title)) return { ats: "greenhouse", slug };
  }
  const exact = compact(company.title);
  if (exact.length < 4) return null;
  for (const ats of ["lever", "ashby"]) {
    if (await boardAlive({ ats, slug: exact })) return { ats, slug: exact };
  }
  return null;
}

async function findBoard(c) {
  for (const u of [c.careers_url, c.website]) {
    const hit = u && detectAts(u);
    if (hit) return { board: hit, how: "listed" };
  }
  for (const u of [c.careers_url, c.website].filter(Boolean)) {
    try {
      const res = await get(u);
      const redirected = detectAts(res.url);
      if (redirected) return { board: redirected, how: "redirect" };
      if (!res.ok) continue;
      const html = (await res.text()).slice(0, 2_000_000);
      const hits = boardsInHtml(html);
      // Prefer a board whose slug looks like this company over a partner's link.
      const best = hits.find((h) => resembles(h.slug, c));
      if (best && (await boardAlive(best))) return { board: best, how: "careers page" };
    } catch { /* unreachable page: try the next URL */ }
  }
  const probed = await probe(c);
  return probed ? { board: probed, how: "probe" } : null;
}

async function loadCompanies() {
  const tree = await (await get(`https://api.github.com/repos/${REPO}/git/trees/HEAD?recursive=1`, 60_000)).json();
  const files = (tree.tree ?? []).map((t) => t.path).filter((p) => /^src\/companies\/[^/]+\.md$/.test(p));
  process.stderr.write(`Reading ${files.length} company profiles…\n`);
  const companies = await pool(files, 24, async (p) => {
    const text = await (await get(`https://raw.githubusercontent.com/${REPO}/HEAD/${p}`)).text();
    const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1];
    const data = fm ? yaml.load(fm) : null;
    return data?.title ? { ...data, slug: data.slug ?? path.basename(p, ".md") } : null;
  });
  return companies.filter(Boolean);
}

const all = await loadCompanies();
const companies = regions ? all.filter((c) => regions.has(c.region)) : all;
process.stderr.write(`Finding job boards for ${companies.length} companies…\n`);
const results = await pool(companies, 16, async (c) => ({ c, found: await findBoard(c) }));

const file = path.join(careerOpsRoot(), "portals.yml");
const doc = yaml.load(fs.readFileSync(file, "utf8")) ?? {};
const tracked = Array.isArray(doc.tracked_companies) ? doc.tracked_companies : [];
const haveIds = new Set(tracked.map((t) => detectAts(t.api ?? "") ?? detectAts(t.careers_url ?? "")).filter(Boolean).map((b) => `${b.ats}:${b.slug.toLowerCase()}`));
const haveNames = new Set(tracked.map((t) => compact(t.name)));

const added = [];
const how = {};
let none = 0;
for (const r of results) {
  if (!r?.found) { none++; continue; }
  const { c, found } = r;
  const id = `${found.board.ats}:${found.board.slug.toLowerCase()}`;
  if (haveIds.has(id) || haveNames.has(compact(c.title))) continue;
  haveIds.add(id);
  haveNames.add(compact(c.title));
  how[found.how] = (how[found.how] ?? 0) + 1;
  added.push({
    name: String(c.title),
    careers_url: c.careers_url || c.website || boardUrl(found.board),
    api: boardUrl(found.board),
    enabled: true,
    notes: `remoteintech list · region: ${c.region ?? "unknown"} · ${c.remote_policy ?? "remote"} · board found by ${found.how}`,
  });
}

console.log(`Companies checked: ${companies.length}`);
console.log(`No supported job board found: ${none}`);
console.log(`New companies to add: ${added.length}`, how);
for (const a of added) console.log(`  + ${a.name.padEnd(36)} ${a.api}`);

if (write && added.length) {
  doc.tracked_companies = [...tracked, ...added];
  atomicWriteWithBackup(file, yaml.dump(doc, { lineWidth: 120, noRefs: true }));
  console.log(`\nAdded ${added.length} companies to ${file} (previous file backed up).`);
} else if (!write) {
  console.log("\nDry run. Re-run with --write to add them to portals.yml.");
}
