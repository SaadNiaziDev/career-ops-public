import test from "node:test";
import assert from "node:assert/strict";
import { createRunTaskRegistry, getRunTask, runTaskKinds } from "./src/lib/jobs/run-task-registry.ts";

test("registry is authoritative, immutable, and fails closed for unknown task kinds", () => {
  const prompts = [];
  const registry = createRunTaskRegistry((kind, ...args) => {
    prompts.push(kind);
    return `${kind}:${args.join(",")}`;
  });
  const entries = Object.values(registry);
  assert.equal(entries.length, 14);
  for (const task of entries) {
    assert.equal(task.kind, Object.keys(registry).find((key) => registry[key].kind === task.kind));
    assert.equal(typeof task.prompt, "function");
    assert.equal(typeof task.requiredFile, "string");
    assert.equal(typeof task.requiresCv, "boolean");
    assert.ok(["fetch", "local-analysis", "write"].includes(task.workerPhase));
    assert.ok(task.timeoutMs > 0);
    assert.ok(["report", "pdf", "output"].includes(task.completionCheck));
    assert.ok(["new-report", "input-if-numeric", "find-by-input", "none"].includes(task.reportNumber));
    assert.equal(task.prompt("target", "memory"), `${task.kind}:target,memory`);
  }
  assert.deepEqual(prompts, entries.map((task) => task.kind));
  assert.equal(Object.isFrozen(registry), true);
  assert.equal(Object.isFrozen(registry.evaluate), true);
  assert.equal(getRunTask(registry, "not-a-task"), null);
});

test("task groups and timeout/capability policy are declared once per descriptor", () => {
  const registry = createRunTaskRegistry((kind) => kind);
  const interview = runTaskKinds(registry, "interview");
  assert.deepEqual(interview, ["interview-prep", "interview-questions", "interview-plan", "interview-practice", "interview-debrief", "interview-redflag"]);
  assert.equal(registry.evaluate.timeoutMs, 720_000);
  assert.equal(registry.pdf.timeoutMs, 720_000);
  assert.equal(registry.contacto.timeoutMs, 360_000);
  assert.equal(registry["interview-questions"].timeoutMs, 360_000);
  assert.equal(registry["interview-practice"].timeoutMs, 300_000);
  assert.equal(registry.research.workerPhase, "fetch");
  assert.ok(Object.values(registry).filter((task) => task.kind !== "research").every((task) => task.workerPhase === "write"));
});
