import { readKeyValue } from "@/lib/core/env-keys";
import { USAGE_MARK } from "@/lib/explore";

type Provider = "anthropic" | "openrouter";

function providerFor(requested?: string): Provider | null {
  const preferred: Provider[] = requested === "codex" ? ["openrouter", "anthropic"] : ["anthropic", "openrouter"];
  return preferred.find((provider) => readKeyValue(provider)) || null;
}

function modelFor(provider: Provider): string {
  return provider === "anthropic" ? process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514" : process.env.OPENROUTER_MODEL || "anthropic/claude-sonnet-4";
}

export async function streamAiPrompt(prompt: string, requested?: string, options: { webSearch?: boolean } = {}): Promise<ReadableStream<Uint8Array>> {
  const provider = providerFor(requested);
  if (!provider) throw new Error("No AI provider API key is configured");
  const key = readKeyValue(provider);
  const isAnthropic = provider === "anthropic";
  const response = await fetch(isAnthropic ? "https://api.anthropic.com/v1/messages" : "https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: isAnthropic ? { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" } : { "content-type": "application/json", authorization: `Bearer ${key}`, "http-referer": "https://career-ops.local", "x-title": "career-ops" },
    body: JSON.stringify(isAnthropic ? { model: modelFor(provider), max_tokens: 8192, stream: true, ...(options.webSearch ? { tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 6 }] } : {}), messages: [{ role: "user", content: prompt }] } : { model: modelFor(provider), stream: true, messages: [{ role: "user", content: prompt }] }),
    signal: AbortSignal.timeout(480_000),
  });
  if (!response.ok || !response.body) throw new Error(`${provider} request failed (${response.status})`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let tokens = 0;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (text: string) => { if (text) controller.enqueue(encoder.encode(text)); };
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || "";
          for (const line of lines) {
            const raw = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
            if (!raw || raw === "[DONE]") continue;
            try {
              const event = JSON.parse(raw);
              if (isAnthropic) {
                const text = event.delta?.text;
                if (typeof text === "string") emit(text);
                tokens += Number(event.usage?.output_tokens || event.message?.usage?.output_tokens || 0);
              } else {
                const text = event.choices?.[0]?.delta?.content;
                if (typeof text === "string") emit(text);
                tokens += Number(event.usage?.completion_tokens || 0);
              }
            } catch { /* partial provider event */ }
          }
        }
        if (tokens > 0) emit(`\n${USAGE_MARK}${JSON.stringify({ usd: 0, tokens })}\n`);
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}

export async function completeAiPrompt(prompt: string, requested?: string, options: { webSearch?: boolean } = {}): Promise<string> {
  const stream = await streamAiPrompt(prompt, requested, options);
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
