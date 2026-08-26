import fs from "node:fs";
import path from "node:path";
import { careerOpsRoot } from "@/lib/career-ops";
import { detectCli, type CliId } from "@/lib/core/local-cli";
import { atomicWriteWithBackup } from "@/lib/core/safe-write";

export type ProviderProtocol = "anthropic" | "openai" | "cli";
export type KeyId = "claude" | "codex" | "cursor";

export type KeySpec = {
  id: KeyId;
  env: string;
  modelEnv: string;
  label: string;
  used: string;
  docs: string;
  install: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  defaultModel: string;
  cliId: CliId;
};

export const KEY_SPECS: KeySpec[] = [
  {
    id: "claude",
    env: "ANTHROPIC_API_KEY",
    modelEnv: "ANTHROPIC_MODEL",
    label: "Claude",
    used: "Claude Code CLI on this machine, or an Anthropic API key",
    docs: "https://console.anthropic.com/settings/keys",
    install: "https://code.claude.com/docs/en/quickstart",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-20250514",
    cliId: "claude",
  },
  {
    id: "codex",
    env: "OPENAI_API_KEY",
    modelEnv: "OPENAI_MODEL",
    label: "Codex",
    used: "Codex CLI on this machine, or an OpenAI API key",
    docs: "https://platform.openai.com/api-keys",
    install: "https://github.com/openai/codex",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1-mini",
    cliId: "codex",
  },
  {
    id: "cursor",
    env: "CURSOR_API_KEY",
    modelEnv: "CURSOR_MODEL",
    label: "Cursor",
    used: "Cursor Agent CLI on this machine, or a Cursor API key",
    docs: "https://cursor.com/dashboard",
    install: "https://cursor.com/docs/cli/overview",
    protocol: "cli",
    baseUrl: "",
    defaultModel: "",
    cliId: "cursor",
  },
];

export type KeyStatus = KeySpec & {
  present: boolean;
  ready: boolean;
  origin: "env-file" | "process" | "none";
  length: number;
  model: string;
  endpoint: string;
  cliFound: boolean;
  cliCommand: string;
};

export type ProbeResult = {
  state: "valid" | "invalid" | "unknown";
  detail: string;
  models: string[];
};

const LEGACY_IDS: Record<string, KeyId> = { anthropic: "claude", openai: "codex" };

export function readKeyStatuses(): KeyStatus[] {
  const env = readEnvironment();
  return KEY_SPECS.map((spec) => {
    const fileValue = env.file[spec.env] ?? "";
    const processValue = process.env[spec.env]?.trim() ?? "";
    const value = validValue(fileValue) ? fileValue : validValue(processValue) ? processValue : "";
    const origin: KeyStatus["origin"] = validValue(fileValue) ? "env-file" : validValue(processValue) ? "process" : "none";
    const cli = detectCli(spec.cliId);
    return {
      ...spec,
      present: Boolean(value),
      ready: Boolean(value) || Boolean(cli),
      origin,
      length: value.length,
      model: readSetting(spec.modelEnv, spec.defaultModel, env.file),
      endpoint: spec.baseUrl,
      cliFound: Boolean(cli),
      cliCommand: cli?.command ?? "",
    };
  });
}

export function readActiveProvider(): KeyId | null {
  const statuses = readKeyStatuses();
  const configured = readStoredActiveProvider();
  const selected = statuses.find((spec) => spec.id === configured && spec.ready);
  if (selected) return selected.id;
  return statuses.find((spec) => spec.present)?.id ?? null;
}

export function readStoredActiveProvider(): KeyId | null {
  const configured = readSetting("AI_PROVIDER", "", readEnvironment().file);
  return normalizeProviderId(configured);
}

export function writeActiveProvider(id: KeyId | null): void {
  if (id === null) {
    writeEnvValues({ AI_PROVIDER: "" });
    return;
  }
  if (!KEY_SPECS.some((spec) => spec.id === id)) throw new Error(`unknown provider: ${id}`);
  writeEnvValues({ AI_PROVIDER: id });
}

export function readKeyValue(id: KeyId): string {
  const spec = getSpec(id);
  const file = readEnvironment().file;
  const fileValue = file[spec.env] ?? "";
  if (validValue(fileValue)) return fileValue;
  const processValue = process.env[spec.env]?.trim() ?? "";
  return validValue(processValue) ? processValue : "";
}

export function readProviderConfig(id: KeyId): KeyStatus {
  const status = readKeyStatuses().find((item) => item.id === id);
  if (!status) throw new Error(`unknown provider: ${id}`);
  return status;
}

export function writeProviderConfig(id: KeyId, update: { key?: string; model?: string }): void {
  const spec = getSpec(id);
  const values: Record<string, string> = {};
  if (update.key !== undefined) values[spec.env] = update.key.trim();
  if (update.model !== undefined) values[spec.modelEnv] = update.model.trim();
  writeEnvValues(values);
}

export async function probeKey(id: KeyId): Promise<ProbeResult> {
  const config = readProviderConfig(id);
  if (config.cliFound) {
    return { state: "valid", detail: `CLI detected (${config.cliCommand})`, models: [] };
  }
  const key = readKeyValue(id);
  if (!key) return { state: "unknown", detail: "no CLI and no key", models: [] };
  if (config.protocol === "cli") return { state: "unknown", detail: "key stored · CLI not detected", models: [] };
  if (!config.endpoint) return { state: "unknown", detail: "endpoint required", models: [] };

  const request = probeRequest(config, key);
  try {
    const response = await fetch(request.url, { headers: request.headers, signal: AbortSignal.timeout(8000) });
    if (response.ok) return { state: "valid", detail: "API key reachable", models: [] };
    if (response.status === 401 || response.status === 403) {
      return { state: "invalid", detail: `rejected (${response.status})`, models: [] };
    }
    return { state: "unknown", detail: `provider returned ${response.status}`, models: [] };
  } catch {
    return { state: "unknown", detail: "no network", models: [] };
  }
}

function getSpec(id: KeyId): KeySpec {
  const spec = KEY_SPECS.find((item) => item.id === id);
  if (!spec) throw new Error(`unknown provider: ${id}`);
  return spec;
}

function normalizeProviderId(raw: string): KeyId | null {
  const mapped = LEGACY_IDS[raw] ?? raw;
  return KEY_SPECS.find((spec) => spec.id === mapped)?.id ?? null;
}

function envFile(): string {
  return path.join(careerOpsRoot(), ".env");
}

function readEnvironment(): { text: string; file: Record<string, string> } {
  let text = "";
  try {
    text = fs.readFileSync(envFile(), "utf8");
  } catch {
    // A missing file is a valid first-run state.
  }
  return { text, file: parseEnv(text) };
}

function parseEnv(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    const quoted = match[2].trim().match(/^(?:"([\s\S]*)"|'([\s\S]*)')$/);
    values[match[1]] = quoted ? quoted[1] ?? quoted[2] ?? "" : match[2].trim();
  }
  return values;
}

function readSetting(name: string, fallback: string, file: Record<string, string>): string {
  return file[name]?.trim() || process.env[name]?.trim() || fallback;
}

function validValue(value: string): boolean {
  return Boolean(value) && !/your_.*_here|paste-your-key-here|^\.\.\.$/i.test(value);
}

function writeEnvValues(values: Record<string, string>): void {
  const { text } = readEnvironment();
  const lines = text ? text.split("\n") : [];
  for (const [name, rawValue] of Object.entries(values)) {
    const value = rawValue.trim();
    const pattern = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`);
    const index = lines.findIndex((line) => pattern.test(line));
    if (!value && index >= 0) lines.splice(index, 1);
    else if (value && index >= 0) lines[index] = `${name}=${value}`;
    else if (value) lines.push(`${name}=${value}`);
  }
  const next = lines.join("\n").replace(/\n{3,}$/g, "\n").trimEnd();
  atomicWriteWithBackup(envFile(), next ? `${next}\n` : "");
}

function probeRequest(config: KeyStatus, key: string): { url: string; headers: Record<string, string> } {
  if (config.protocol === "anthropic") {
    return { url: `${config.endpoint}/models?limit=1`, headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } };
  }
  return { url: `${config.endpoint}/models`, headers: { authorization: `Bearer ${key}` } };
}
