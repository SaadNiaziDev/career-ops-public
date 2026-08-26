const CHIP_CAP = 16;

/** Trim, drop empty/punctuation-only values, de-duplicate, and cap chip lists. */
export function cleanChips(value: unknown): string[] {
  if (value == null) return [];
  const items = Array.isArray(value) ? value : [value];
  const seen = new Set<string>();
  const output: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || !/[\p{L}\p{N}]/u.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(trimmed);
    if (output.length >= CHIP_CAP) break;
  }
  return output;
}
