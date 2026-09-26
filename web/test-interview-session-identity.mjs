import test from "node:test";
import assert from "node:assert/strict";
import { planSessionBackfill, resolveSessionOwner, sessionFilenameParts } from "./src/lib/interview-session-identity.mjs";

const applications = [
  { n: "11", company: "Acme Global Systems", role: "Senior Frontend Engineer" },
  { n: "12", company: "Acme Global Systems", role: "Product Designer" },
  { n: "13", company: "North Star Labs", role: "Senior Frontend Engineer" },
  { n: "14", company: "Acme Global Systems", role: "Senior Frontend Engineer" },
];

test("filename parser preserves multiword company, role prefix, round, and date", () => {
  assert.deepEqual(sessionFilenameParts("acme-global-systems-senior-frontend-engineer-technical-2026-09-25.md"), {
    prefix: "acme-global-systems-senior-frontend-engineer", round: "technical", date: "2026-09-25",
  });
});

test("new sessions join solely by their explicit tracker number", () => {
  assert.deepEqual(resolveSessionOwner({
    file: "unrelated-name-technical-2026-09-25.md",
    frontmatter: { tracker_num: "12", company: "Acme Global Systems", role: "Product Designer" },
    applications,
  }), { status: "matched", trackerNum: "12", method: "tracker_num" });
  assert.equal(resolveSessionOwner({ file: "x.md", frontmatter: { tracker_num: "99" }, applications }).status, "orphaned");
});

test("legacy multiword filename resolves exact company and role; same-company roles stay distinct", () => {
  assert.deepEqual(resolveSessionOwner({
    file: "acme-global-systems-product-designer-screen-2026-09-25.md", applications: applications.slice(0, 3),
  }), { status: "matched", trackerNum: "12", method: "legacy_exact" });
  assert.equal(resolveSessionOwner({
    file: "acme-global-systems-senior-frontend-engineer-technical-2026-09-25.md", applications: applications.slice(0, 3),
  }).status, "matched");
});

test("legacy reapplications with identical company and role are rejected as ambiguous", () => {
  assert.deepEqual(resolveSessionOwner({
    file: "acme-global-systems-senior-frontend-engineer-technical-2026-09-25.md", applications,
  }), { status: "ambiguous", candidates: ["11", "14"] });
});

test("backfill plans only unambiguous sessions and leaves ambiguous files untouched", () => {
  const plan = planSessionBackfill([
    { file: "acme-global-systems-product-designer-screen-2026-09-25.md", content: "body" },
    { file: "acme-global-systems-senior-frontend-engineer-screen-2026-09-25.md", content: "body" },
    { file: "old-name-screen-2026-09-25.md", content: "body" },
  ], applications);
  assert.deepEqual(plan.map(({ status, trackerNum, candidates }) => ({ status, trackerNum, candidates })), [
    { status: "matched", trackerNum: "12", candidates: undefined },
    { status: "ambiguous", trackerNum: undefined, candidates: ["11", "14"] },
    { status: "unmatched", trackerNum: undefined, candidates: [] },
  ]);
});
