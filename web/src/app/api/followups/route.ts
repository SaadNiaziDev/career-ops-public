import { topFollowups } from "@/lib/core/followups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const summary = topFollowups(6);
    return Response.json({ available: true, metadata: summary.metadata, entries: summary.entries, cadenceConfig: summary.cadenceConfig });
  } catch {
    return Response.json({ available: false, metadata: null, entries: [] });
  }
}
