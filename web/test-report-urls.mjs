import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
import test from "node:test";

const repositoryModule = pathToFileURL(path.join(path.dirname(new URL(import.meta.url).pathname), "src/lib/report/repository.mjs")).href;

test("bug reporter URLs target this fork by default", async () => {
  process.env.NEXT_PUBLIC_ISSUE_REPOSITORY = "";
  const { ISSUE_REPOSITORY, issueSearchUrl, newIssueUrl } = await import(`${repositoryModule}?default`);
  assert.equal(ISSUE_REPOSITORY, "SaadNiaziDev/career-ops-public");
  const search = new URL(issueSearchUrl('label:web-alpha "tracker issue"'));
  assert.equal(search.origin + search.pathname, "https://api.github.com/search/issues");
  assert.match(search.searchParams.get("q"), /repo:SaadNiaziDev\/career-ops-public is:issue is:open/);
  const create = new URL(newIssueUrl(new URLSearchParams({ title: "[web alpha] test", body: "report" })));
  assert.equal(create.origin + create.pathname, "https://github.com/SaadNiaziDev/career-ops-public/issues/new");
  assert.equal(create.searchParams.get("title"), "[web alpha] test");
});

test("bug reporter honors a valid repository override for downstream forks", async () => {
  process.env.NEXT_PUBLIC_ISSUE_REPOSITORY = "santifer/career-ops";
  const { ISSUE_REPOSITORY, issueSearchUrl, newIssueUrl } = await import(`${repositoryModule}?override`);
  assert.equal(ISSUE_REPOSITORY, "santifer/career-ops");
  assert.match(issueSearchUrl("fingerprint"), /repo%3Asantifer%2Fcareer-ops/);
  assert.match(newIssueUrl(new URLSearchParams({ title: "bug" })), /^https:\/\/github\.com\/santifer\/career-ops\/issues\/new\?/);
});

test("invalid repository overrides fall back to this fork", async () => {
  process.env.NEXT_PUBLIC_ISSUE_REPOSITORY = "https://attacker.example/path";
  const { ISSUE_REPOSITORY } = await import(`${repositoryModule}?invalid`);
  assert.equal(ISSUE_REPOSITORY, "SaadNiaziDev/career-ops-public");
});
