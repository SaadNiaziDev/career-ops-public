import { inflateSync } from "node:zlib";

export function extractPdfText(value: Buffer | Uint8Array): string | null {
  if (!value || value.length < 8) return null;
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return null;

  const source = bytes.toString("latin1");
  const chunks: string[] = [];
  collectPdfStrings(source, chunks);
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(source))) {
    const dict = source.slice(Math.max(0, match.index - 500), match.index);
    if (!/\/FlateDecode/.test(dict)) continue;
    let payload = Buffer.from(match[1], "latin1");
    if (payload[payload.length - 1] === 0x0a) payload = payload.subarray(0, -1);
    if (payload[payload.length - 1] === 0x0d) payload = payload.subarray(0, -1);
    try {
      collectPdfStrings(inflateSync(payload).toString("latin1"), chunks);
    } catch {
      // Ignore non-text or malformed compressed streams.
    }
  }

  const text = chunks.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[^\S\n]{2,}/g, " ").trim();
  return text.length >= 40 ? text : text || null;
}

function collectPdfStrings(source: string, chunks: string[]) {
  const arrayRe = /\[([\s\S]*?)\]\s*TJ/g;
  let match: RegExpExecArray | null;
  while ((match = arrayRe.exec(source))) {
    const parts: string[] = [];
    const tokenRe = /\((?:\\.|[^\\)])*\)|<[\s0-9A-Fa-f]+>/g;
    let token: RegExpExecArray | null;
    while ((token = tokenRe.exec(match[1]))) {
      const decoded = token[0][0] === "<" ? decodeHexString(token[0].slice(1, -1)) : decodePdfLiteral(token[0]);
      if (decoded) parts.push(decoded);
    }
    if (parts.length) chunks.push(parts.join(""), "\n");
  }

  const singleRe = /\((?:\\.|[^\\)])*\)\s*(?:Tj|'|")/g;
  while ((match = singleRe.exec(source))) {
    const decoded = decodePdfLiteral(match[0].replace(/\s*(?:Tj|'|")\s*$/, ""));
    if (decoded) chunks.push(decoded, match[0].includes("'") || match[0].includes('"') ? "\n" : " ");
  }
}

function decodePdfLiteral(raw: string): string {
  if (!raw.startsWith("(") || !raw.endsWith(")")) return "";
  let text = raw.slice(1, -1);
  text = text.replace(/\\(\d{1,3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8) & 255));
  text = text.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t").replace(/\\b/g, "\b").replace(/\\f/g, "\f");
  text = text.replace(/\\([()\\])/g, "$1");
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
}

function decodeHexString(hex: string): string {
  const normalized = hex.replace(/\s+/g, "");
  if (!normalized.length || normalized.length % 2) return "";
  const bytes = Buffer.from(normalized, "hex");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return bytes.subarray(2).swap16().toString("utf16le");
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[2] === 0x00) return bytes.swap16().toString("utf16le");
  return bytes.toString("latin1").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
}
