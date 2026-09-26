import test from "node:test";
import assert from "node:assert/strict";
import { readInterviewProgressMap } from "./src/lib/interview-progress.mjs";
import { mergeRounds, roundProgress } from "./src/lib/interview-shared.ts";

test("100 interview applications share each file read and retain round progress", () => {
  const applications = Array.from({ length: 100 }, (_, index) => ({
    n: String(index + 1), company: `Company ${index + 1}`, role: "Frontend Engineer",
  }));
  const counts = { rounds: 0, prep: 0, sessions: 0 };
  const result = readInterviewProgressMap(applications.map((app) => app.n), {
    applications,
    readRounds: () => { counts.rounds++; return "round ledger"; },
    readPrepFiles: () => { counts.prep++; return [{ file: "shared.md", content: "prep" }]; },
    readSessionFiles: () => { counts.sessions++; return []; },
    prepRoundsFor: () => [
      { roundNo: 1, status: "done", source: "prep" },
      { roundNo: 2, status: "scheduled", source: "prep" },
    ],
    ledgerRoundsFor: () => [],
    sessionsFor: () => [],
    mergeRounds,
    roundsFromSessions: () => [],
    roundProgress,
  });

  assert.deepEqual(counts, { rounds: 1, prep: 1, sessions: 1 });
  assert.equal(result.size, 100);
  assert.deepEqual(result.get("1"), { done: 1, total: 2 });
  assert.deepEqual(result.get("100"), { done: 1, total: 2 });
});

test("no requested interview applications means no shared-file reads", () => {
  let reads = 0;
  const result = readInterviewProgressMap([], {
    applications: [],
    readRounds: () => { reads++; return ""; },
    readPrepFiles: () => { reads++; return []; },
    readSessionFiles: () => { reads++; return []; },
  });
  assert.equal(result.size, 0);
  assert.equal(reads, 0);
});
