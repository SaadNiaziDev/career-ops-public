"use client";

import { useCallback, useEffect, useState } from "react";
import { MaterialSymbol } from "@/components/material-symbol";
import { cn } from "@/lib/cn";

type KeyStatus = {
  id: string;
  env: string;
  label: string;
  used: string;
  docs: string;
  install: string;
  present: boolean;
  ready: boolean;
  origin: "env-file" | "process" | "none";
  length: number;
  cliFound: boolean;
  cliCommand: string;
};

type Probe = { id: string; state: "valid" | "invalid" | "unknown"; detail: string };
type ApiResponse = { keys?: KeyStatus[]; activeProvider?: string | null; probe?: Probe; error?: string };

export function KeysPanel() {
  const [keys, setKeys] = useState<KeyStatus[] | null>(null);
  const [activeProvider, setActiveProvider] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");

  const applyResponse = useCallback((data: ApiResponse) => {
    if (data.keys) setKeys(data.keys);
    if (data.activeProvider !== undefined) setActiveProvider(data.activeProvider);
  }, []);

  const request = useCallback(async (url: string, init?: RequestInit) => {
    const response = await fetch(url, init);
    const data = (await response.json()) as ApiResponse;
    if (!response.ok) throw new Error(data.error || "Provider settings request failed");
    applyResponse(data);
  }, [applyResponse]);

  useEffect(() => {
    request("/api/keys").catch((cause) => {
      setKeys([]);
      setError(cause instanceof Error ? cause.message : "Could not read provider settings");
    });
  }, [request]);

  async function run(id: string, action: () => Promise<void>) {
    setError("");
    setBusyId(id);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update provider");
    } finally {
      setBusyId("");
    }
  }

  if (!keys) return <div className="config-panel__loading">Detecting local CLIs…</div>;

  return (
    <div className="space-y-4" data-co-tour="config-worker">
      <p className="text-[13px] text-[var(--md-sys-color-outline)]">
        Career-Ops looks for Claude Code, Codex, and Cursor Agent on this machine. If a CLI is missing, paste an API key instead. Keys stay write-only in <code className="font-mono text-[11px]">.env</code>.
      </p>
      {error && <p className="md3-alert md3-alert--warning">{error}</p>}
      <div className="grid gap-3">
          {keys.map((status) => (
            status ? (
              <ProviderCard
                key={status.id}
                status={status}
                active={status.id === activeProvider}
                busy={busyId === status.id}
                onUse={() => run(status.id, () => request("/api/keys", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ activeProvider: status.id }),
                }))}
                onSave={(value) => run(status.id, () => request("/api/keys", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ id: status.id, value, activeProvider: status.id }),
                }))}
                onRemove={() => run(status.id, () => request("/api/keys", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ id: status.id, value: "" }),
                }))}
                onRescan={() => run(status.id, () => request("/api/keys"))}
              />
            ) : null
          ))}
      </div>
    </div>
  );
}

function ProviderCard({
  status,
  active,
  busy,
  onUse,
  onSave,
  onRemove,
  onRescan,
}: {
  status: KeyStatus;
  active: boolean;
  busy: boolean;
  onUse: () => Promise<void>;
  onSave: (value: string) => Promise<void>;
  onRemove: () => Promise<void>;
  onRescan: () => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const available = status.cliFound || status.present;

  return (
    <div className="keys-row">
      <div className="flex items-center gap-3">
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-md", active ? "bg-[var(--md-sys-color-primary-container)]" : "bg-[var(--md-sys-color-surface-container-high)]")}>
          <MaterialSymbol name={status.cliFound ? "terminal" : "key"} size={19} filled={active} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{status.label}</p>
          <p className="truncate font-mono text-[10px] text-[var(--md-sys-color-outline)]">
            {status.cliFound ? `CLI · ${status.cliCommand}` : status.present ? `API key · ${status.length} characters` : "No CLI · paste an API key"}
          </p>
        </div>
        {active && <span className="config-status-chip config-status-chip--ready min-h-7 text-[10px]">active</span>}
        {!active && status.cliFound && <span className="config-status-chip config-status-chip--ready min-h-7 text-[10px]">CLI found</span>}
        {!active && !status.cliFound && status.present && <span className="config-status-chip config-status-chip--pending min-h-7 text-[10px]">key stored</span>}
      </div>

      <div className="md3-field mt-3 min-h-12 rounded-[var(--md-sys-shape-corner-medium)]">
        <input
          id={`${status.id}-key`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={status.present ? `stored · ${status.length} characters` : "Paste API key"}
          aria-label={`${status.label} API key`}
          className="md3-field__input font-mono text-sm"
        />
        {draft ? (
          <button type="button" className="md3-btn-text" disabled={busy} onClick={() => onSave(draft).then(() => setDraft(""))}>
            Save
          </button>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {available && !active && (
          <button type="button" className="md3-btn-filled min-h-9" disabled={busy} onClick={() => void onUse()}>
            Use {status.label}
          </button>
        )}
        <button type="button" className="md3-btn-text min-h-9" disabled={busy} onClick={() => void onRescan()}>
          {busy ? "Checking…" : "Rescan CLI"}
        </button>
        {!status.cliFound && status.install ? (
          <a href={status.install} target="_blank" rel="noreferrer" className="md3-btn-text min-h-9">
            Install CLI
          </a>
        ) : null}
        {!status.present && status.docs ? (
          <a href={status.docs} target="_blank" rel="noreferrer" className="md3-btn-text min-h-9">
            Get API key
          </a>
        ) : null}
        {status.present && (
          <button type="button" className="ml-auto text-xs text-[var(--md-sys-color-error)] hover:underline" disabled={busy} onClick={() => void onRemove()}>
            Remove key
          </button>
        )}
      </div>
      <p className="mt-2 text-[11px] text-[var(--md-sys-color-outline)]">
        {status.used}
        {status.origin === "process" && " · key comes from the process environment"}
      </p>
    </div>
  );
}
