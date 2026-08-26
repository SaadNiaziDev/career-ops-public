import {
  KEY_SPECS,
  probeKey,
  readActiveProvider,
  readKeyStatuses,
  readProviderConfig,
  readStoredActiveProvider,
  writeActiveProvider,
  writeProviderConfig,
  type KeyId,
} from "@/lib/core/env-keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isKeyId(v: unknown): v is KeyId {
  return typeof v === "string" && KEY_SPECS.some((s) => s.id === v);
}

/** Status only — a stored key is never echoed back (blueprint S13 · redline 3). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const check = url.searchParams.get("check");
  const keys = readKeyStatuses();

  if (isKeyId(check)) {
    const probe = await probeKey(check);
    return Response.json({ keys, activeProvider: readActiveProvider(), probe: { id: check, ...probe } });
  }
  return Response.json({ keys, activeProvider: readActiveProvider() });
}

export async function POST(req: Request) {
  let body: { id?: unknown; value?: unknown; model?: unknown; endpoint?: unknown; activeProvider?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }

  try {
    if (body.id !== undefined) {
      if (!isKeyId(body.id)) return Response.json({ error: "unknown key" }, { status: 400 });
      writeProviderConfig(body.id, {
        ...(typeof body.value === "string" ? { key: body.value } : {}),
        ...(typeof body.model === "string" ? { model: body.model } : {}),
      });
    }
    if (body.activeProvider !== undefined) {
      if (!isKeyId(body.activeProvider)) return Response.json({ error: "unknown provider" }, { status: 400 });
      writeActiveProvider(body.activeProvider);
    }
    const statuses = readKeyStatuses();
    const saved = isKeyId(body.id) ? statuses.find((item) => item.id === body.id) : null;
    if (saved?.ready && !readStoredActiveProvider()) writeActiveProvider(saved.id);
    const stored = readStoredActiveProvider();
    if (stored && !statuses.find((item) => item.id === stored)?.ready) {
      writeActiveProvider(statuses.find((item) => item.ready)?.id ?? null);
    }
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "write failed" }, { status: 500 });
  }

  const id = isKeyId(body.id) ? body.id : null;
  const status = id ? readProviderConfig(id) : null;
  const probe = id && status?.ready
    ? { id, ...(await probeKey(id)) }
    : undefined;
  return Response.json({ ok: true, keys: readKeyStatuses(), activeProvider: readActiveProvider(), probe });
}
