import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type CliId = "claude" | "codex" | "cursor";

export type DetectedCli = {
  id: CliId;
  command: string;
  bin: string;
};

const CLI_BINS: Record<CliId, string[]> = {
  claude: ["claude"],
  codex: ["codex"],
  cursor: ["agent", "cursor-agent"],
};

export function detectCli(id: CliId): DetectedCli | null {
  for (const command of CLI_BINS[id] ?? []) {
    const bin = resolveBin(command);
    if (bin) return { id, command, bin };
  }
  return null;
}

export async function runLocalCli(id: CliId, prompt: string, apiKey = ""): Promise<string> {
  const cli = detectCli(id);
  if (!cli) throw new Error(`${id} CLI is not installed`);
  const { args, input } = cliArgs(id, prompt, apiKey);
  return execCli(cli.bin, args, input, apiKey);
}

function cliArgs(id: CliId, prompt: string, apiKey: string): { args: string[]; input?: string } {
  if (id === "claude") {
    return { args: ["-p", "--output-format", "text", "--tools", "", "--max-turns", "1", prompt] };
  }
  if (id === "codex") {
    return {
      args: ["exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check", "-"],
      input: prompt,
    };
  }
  const args = ["-p", "--mode", "ask", "--output-format", "text", "--trust", "--workspace", os.tmpdir()];
  if (apiKey) args.push("--api-key", apiKey);
  args.push(prompt);
  return { args };
}

function execCli(bin: string, args: string[], input?: string, apiKey = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: os.tmpdir(),
      env: {
        ...process.env,
        PATH: searchDirs().join(path.delimiter),
        ...(apiKey ? { CURSOR_API_KEY: apiKey } : {}),
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), 480_000);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = stdout.trim();
      if (code === 0 && text) {
        resolve(text);
        return;
      }
      reject(new Error(stderr.trim() || text || `CLI exited ${code ?? "early"}`));
    });
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

function resolveBin(command: string): string | null {
  for (const dir of searchDirs()) {
    const candidate = path.join(dir, command);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Permission or broken symlink — try the next location.
    }
  }
  return null;
}

function searchDirs(): string[] {
  const home = os.homedir();
  const fromPath = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return [...new Set([
    path.join(home, ".local", "bin"),
    path.join(home, ".cargo", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, "Applications", "Cursor.app", "Contents", "Resources", "app", "bin"),
    "/Applications/Cursor.app/Contents/Resources/app/bin",
    ...fromPath,
  ].filter(Boolean))];
}
