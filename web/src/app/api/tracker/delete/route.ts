import { isTrackerWriting } from "@/lib/core/run-registry";
import { removeTrackerRowByNumber } from "@/lib/core/tracker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Remove ONE application row from applications.md through the web tracker
// service. `--dry-run` semantics are preserved for the UI confirmation step:
// preview reports the row and orphaned report, real delete atomically rewrites
// the markdown tracker. Reports are never deleted automatically.

// One delete at a time (single local process). Real deletes only — dry-runs write
// nothing and can overlap.
let deleting = false;

export async function POST(req: Request) {
  let body: { n?: string | number; dryRun?: boolean };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  const num = String(body.n ?? "").trim();
  if (!/^\d+$/.test(num)) {
    return Response.json({ error: "a numeric application number is required" }, { status: 400 });
  }
  const dryRun = !!body.dryRun;

  // Serialize: the delete must not run while an evaluation is writing the tracker
  // (evaluation workers still merge tracker additions outside this route).
  if (isTrackerWriting()) {
    return Response.json(
      { error: "An evaluation is updating your tracker right now — try again in a moment." },
      { status: 409 },
    );
  }
  if (!dryRun && deleting) {
    return Response.json({ error: "Another delete is already in progress — try again in a moment." }, { status: 409 });
  }
  if (!dryRun) deleting = true;

  try {
    const result = removeTrackerRowByNumber(num, { dryRun });
    if (!result.removed) return Response.json({ error: `No application numbered ${num}.` }, { status: 404 });
    return Response.json({ ok: true, dryRun, orphanReport: result.orphanReport });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "delete failed" }, { status: 400 });
  } finally {
    if (!dryRun) deleting = false;
  }
}
