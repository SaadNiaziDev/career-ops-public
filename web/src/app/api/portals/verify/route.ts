import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { verifyPortalsFile, type PortalVerifyResult } from "@/lib/core/portal-verifier";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Calls the shared portal verifier directly. This catches silent ATS/provider
// failures without shelling out to the old script and scraping console output.
const ERROR_KIND_LABEL: Record<string, string> = {
  slug_gone: "slug not found",
  auth: "auth blocked",
  network: "network error",
  server: "server error",
  unknown: "unresolved",
};

type VerifyResult = PortalVerifyResult;

function detailFor(result: VerifyResult): string {
  const source = result.ats ? `${result.ats}/${result.slug}` : "?";
  if (result.status === "live") {
    return `${source} (${result.jobCount ?? 0} live)`;
  }
  if (result.status === "empty") return `${source} (live but empty)`;
  if (result.status === "missing") {
    const kind = ERROR_KIND_LABEL[result.errorKind || "unknown"] || "unresolved";
    const suggestion = result.suggested ? ` -> try ${result.suggested.ats}/${result.suggested.slug}` : "";
    return `${source} (${kind}) - ${result.reason || "unresolved"}${suggestion}`;
  }
  return result.reason || "";
}

export async function GET() {
  const root = careerOpsRoot();
  const portalsPath = path.join(root, "portals.yml");
  if (!fs.existsSync(portalsPath)) {
    return Response.json({ available: true, configured: false, companies: [] });
  }
  const results = await verifyPortalsFile(portalsPath);

  const companies = (results as VerifyResult[]).map((result) => ({
    name: result.name || "(unnamed)",
    status: result.status === "missing" ? "broken" : result.status || "skipped",
    detail: detailFor(result),
  }));
  return Response.json({ available: true, configured: true, companies });
}
