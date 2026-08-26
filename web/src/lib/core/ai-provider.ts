import {
  readActiveProvider,
  readKeyValue,
  readProviderConfig,
  type KeyId,
  type KeyStatus,
} from "@/lib/core/env-keys";
import { runLocalCli } from "@/lib/core/local-cli";
import { USAGE_MARK } from "@/lib/explore";

type PromptOptions = { webSearch?: boolean };
type ProviderRequest = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
type ProviderEvent = {
  delta?: { text?: unknown };
  usage?: { output_tokens?: unknown; completion_tokens?: unknown };
  message?: { usage?: { output_tokens?: unknown } };
  choices?: Array<{ delta?: { content?: unknown } }>;
};

export async function streamAiPrompt(prompt: string, options: PromptOptions = {}): Promise<ReadableStream<Uint8Array>> {
  const provider = readActiveProvider();
  if (!provider) throw new Error("No AI provider is configured");

  const config = readProviderConfig(provider);
  const key = readKeyValue(provider);
  if (usesCli(config, key)) {
    const text = await runLocalCli(config.cliId, prompt, key);
    return textStream(text);
  }

  validateApiConfig(config, key);
  const request = createRequest(config, key, prompt, options);
  const response = await fetch(request.url, {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(request.body),
    signal: AbortSignal.timeout(480_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`${config.label} request failed (${response.status})`);
  }
  return parseProviderStream(response.body, config);
}

export async function completeAiPrompt(prompt: string, options: PromptOptions = {}): Promise<string> {
  const stream = await streamAiPrompt(prompt, options);
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    output += decoder.decode(chunk.value, { stream: true });
  }
  return output;
}

function usesCli(config: KeyStatus, key: string): boolean {
  if (!config.cliFound) return false;
  return config.protocol === "cli" || !key;
}

function createRequest(config: KeyStatus, key: string, prompt: string, options: PromptOptions): ProviderRequest {
  if (config.protocol === "anthropic") return anthropicRequest(config, key, prompt, options);
  return openAiRequest(config, key, prompt);
}

function anthropicRequest(config: KeyStatus, key: string, prompt: string, options: PromptOptions): ProviderRequest {
  return {
    url: `${config.endpoint}/messages`,
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: {
      model: config.model,
      max_tokens: 8192,
      stream: true,
      ...(options.webSearch ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6 }] } : {}),
      messages: [{ role: "user", content: prompt }],
    },
  };
}

function openAiRequest(config: KeyStatus, key: string, prompt: string): ProviderRequest {
  return {
    url: `${config.endpoint}/chat/completions`,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: { model: config.model, stream: true, stream_options: { include_usage: true }, messages: [{ role: "user", content: prompt }] },
  };
}

function parseProviderStream(body: ReadableStream<Uint8Array>, config: KeyStatus): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let tokens = 0;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const line of lines) tokens += consumeEvent(line, config, controller, encoder);
        }
        if (buffer.trim()) tokens += consumeEvent(buffer, config, controller, encoder);
        if (tokens > 0) controller.enqueue(encoder.encode(`\n${USAGE_MARK}${JSON.stringify({ usd: 0, tokens })}\n`));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      void reader.cancel();
    },
  });
}

function consumeEvent(
  line: string,
  config: KeyStatus,
  controller: ReadableStreamDefaultController<Uint8Array>,
  encoder: TextEncoder,
): number {
  const raw = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
  if (!raw || raw === "[DONE]") return 0;
  try {
    const event = JSON.parse(raw) as ProviderEvent;
    const text = eventText(event, config);
    if (text) controller.enqueue(encoder.encode(text));
    return eventTokens(event, config);
  } catch {
    return 0;
  }
}

function eventText(event: ProviderEvent, config: KeyStatus): string {
  if (config.protocol === "anthropic") return typeof event.delta?.text === "string" ? event.delta.text : "";
  const content = event.choices?.[0]?.delta?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
}

function eventTokens(event: ProviderEvent, config: KeyStatus): number {
  if (config.protocol === "anthropic") return Number(event.usage?.output_tokens || event.message?.usage?.output_tokens || 0);
  return Number(event.usage?.completion_tokens || 0);
}

function validateApiConfig(config: KeyStatus, key: string): void {
  if (!key) throw new Error(`${config.label} needs a CLI on PATH or an API key`);
  if (!config.endpoint) throw new Error(`${config.label} endpoint is not configured`);
  if (!config.model) throw new Error(`${config.label} model is not configured`);
}

function textStream(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (text) controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
}

export function providerLabel(id: KeyId): string {
  return readProviderConfig(id).label;
}
