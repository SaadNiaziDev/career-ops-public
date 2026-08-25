import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Background AI engines the web UI can spawn. These binaries are an internal
// execution layer behind UI actions, not a separate user-facing workflow.
// Cursor Agent (`agent` / `cursor-agent -p --force`) works like Claude Code /
// Codex for evaluate, PDF, cover, etc.
export type CliSpec = {
  id: string;
  name: string;
  bin: string;
  /** Alternate binary names (e.g. Cursor ships as `agent` or `cursor-agent`). */
  bins?: string[];
  run: string;
  url: string;
  /** background invocation args for a single prompt */
  args: (prompt: string) => string[];
};

export const KNOWN: CliSpec[] = [
  { id: "claude", name: "Claude Code", bin: "claude", run: "claude -p", url: "https://claude.ai/code", args: (p) => ["-p", p] },
  { id: "codex", name: "Codex", bin: "codex", run: "codex exec --json", url: "https://github.com/openai/codex", args: (p) => ["exec", "--json", p] },
  // --force is required so print mode actually writes reports/PDFs (otherwise proposals only).
  {
    id: "cursor",
    name: "Cursor",
    bin: "agent",
    bins: ["agent", "cursor-agent"],
    run: "agent -p --force",
    url: "https://cursor.com/cli",
    args: (p) => ["-p", "--force", "--output-format", "text", p],
  },
];

function searchDirs(): string[] {
  const home = os.homedir();
  const extra = [
    path.join(home, ".local/bin"),
    path.join(home, ".npm-global/bin"),
    path.join(home, ".bun/bin"),
    path.join(home, ".deno/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
  ];
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    extra.push(
      path.join(localAppData, "Microsoft", "WindowsApps"),
      path.join(appData, "npm"),
    );
  }
  const fromPath = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  return [...new Set([...fromPath, ...extra])];
}

function binCandidates(bin: string): string[] {
  if (process.platform !== "win32") return [bin];
  const pathext = process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD";
  const exts = pathext
    .split(";")
    .map((e) => e.trim())
    .filter(Boolean)
    .filter((e) => [".com", ".exe", ".bat", ".cmd"].includes(e.toLowerCase()));

  return [bin, ...exts.map((ext) => bin + ext)];
}

export function findBin(bin: string, dirs = searchDirs()): string | null {
  for (const dir of dirs) {
    for (const candidate of binCandidates(bin)) {
      const p = path.join(dir, candidate);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

function resolveBin(spec: CliSpec, dirs = searchDirs()): string | null {
  for (const name of spec.bins?.length ? spec.bins : [spec.bin]) {
    const found = findBin(name, dirs);
    if (found) return found;
  }
  return null;
}

export function detectClis() {
  const dirs = searchDirs();
  return KNOWN.map((c) => {
    const found = resolveBin(c, dirs);
    return { id: c.id, name: c.name, run: c.run, url: c.url, installed: !!found, path: found };
  });
}

export function resolveCli(id: string): { spec: CliSpec; binPath: string } | null {
  const spec = KNOWN.find((c) => c.id === id);
  if (!spec) return null;
  const binPath = resolveBin(spec);
  if (!binPath) return null;
  return { spec, binPath };
}

/** First installed background engine — used when ingest/run has no explicit cliId. */
export function resolveDefaultCli(): { cliId: string; spec: CliSpec; binPath: string } | null {
  for (const c of detectClis()) {
    if (!c.installed) continue;
    const resolved = resolveCli(c.id);
    if (resolved) return { cliId: c.id, ...resolved };
  }
  return null;
}

export function extractCodexAgentText(output: string): string {
  const parts: string[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const ev = JSON.parse(line);
      if (ev.type === "item.completed" && ev.item?.type === "agent_message" && typeof ev.item.text === "string") {
        parts.push(ev.item.text);
      }
    } catch {
      /* Codex may print non-JSON setup lines before JSONL; ignore them. */
    }
  }
  return parts.join("\n");
}
