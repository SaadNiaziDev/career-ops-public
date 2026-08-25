import { doctorState, ensureOnboardingTemplates } from "@/lib/career-ops";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const autoCopied = ensureOnboardingTemplates();
    const state = doctorState();
    return Response.json({
      available: true,
      onboardingNeeded: state.onboardingNeeded,
      missing: state.missing,
      warnings: [],
      autoCopied,
      phase: state.phase,
    });
  } catch {
    return Response.json({ available: false, onboardingNeeded: false, missing: [], warnings: [] });
  }
}
