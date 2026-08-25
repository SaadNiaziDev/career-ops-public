import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { careerOpsRoot, rootScript } from "@/lib/career-ops";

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

type VerifyResult = {
  name?: string;
  status?: "live" | "empty" | "missing" | "skipped";
  ats?: string;
  slug?: string;
  provider?: string;
  jobCount?: number;
  partial?: boolean;
  errorKind?: string;
  reason?: string;
  suggested?: { ats?: string; slug?: string };
};

function detailFor(result: VerifyResult): string {
  const source = result.ats ? `${result.ats}/${result.slug}` : result.provider || "?";
  if (result.status === "live") {
    return result.partial ? `${source} (first page live)` : `${source} (${result.jobCount ?? 0} live)`;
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
  const verifyPortals = rootScript("verify-portals");
  if (!fs.existsSync(verifyPortals)) {
    return Response.json({ available: false, configured: false, companies: [] });
  }
  if (!fs.existsSync(path.join(root, "portals.yml"))) {
    return Response.json({ available: true, configured: false, companies: [] });
  }

  const moduleUrl = (rel: string) => pathToFileURL(path.join(root, rel)).href;
  const [{ verifyPortalsFile }, { loadProviders }, { makeHttpCtx }] = await Promise.all([
    import(moduleUrl("verify-portals.mjs")),
    import(moduleUrl("providers/_registry.mjs")),
    import(moduleUrl("providers/_http.mjs")),
  ]);
  const providers = await loadProviders(path.join(root, "providers"));
  const { results } = await verifyPortalsFile(path.join(root, "portals.yml"), {
    providers,
    httpCtx: makeHttpCtx(),
  });

  const companies = (results as VerifyResult[]).map((result) => ({
    name: result.name || "(unnamed)",
    status: result.status === "missing" ? "broken" : result.status || "skipped",
    detail: detailFor(result),
  }));
  return Response.json({ available: true, configured: true, companies });
}
