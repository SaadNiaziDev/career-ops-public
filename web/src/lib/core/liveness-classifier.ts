const HARD_EXPIRED = [
  /job (is )?no longer available/i, /job.*no longer open/i, /position has been filled/i,
  /this job has expired/i, /job posting has expired/i, /no longer accepting applications/i,
  /this (position|role|job) (is )?no longer/i, /this job (listing )?is closed/i,
  /job (listing )?not found/i, /the page you are looking for doesn.t exist/i,
  /applications?\s+(?:(?:have|are|is)\s+)?closed/i,
  /closed on \d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i,
  /closed on (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d{1,2}/i,
  /diese stelle (ist )?(nicht mehr|bereits) besetzt/i, /offre (expirée|n'est plus disponible)/i,
];
const LISTING_PAGE = [/\d+\s+jobs?\s+found/i, /search for jobs page is loaded/i];
const BOT_CHALLENGE = [
  /just a moment/i, /performing security verification/i, /checking your browser before/i,
  /verify you are (a |not a )?human/i, /enable javascript and cookies to continue/i,
  /attention required.*cloudflare/i, /\bray id\b/i, /\bcf-ray\b/i, /please complete the security check/i,
];
const APPLY = [
  /\bapply\b/i, /\bsolicitar\b/i, /\bbewerben\b/i, /\bpostuler\b/i, /submit application/i,
  /easy apply/i, /start application/i, /ich bewerbe mich/i, /\baplikuj\b/i,
  /panelu aplikowania/i, /wyślij (cv|aplikacj)/i,
];
const JOB_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{5,}/gi;

export type LivenessClassification = { result: "active" | "expired" | "uncertain"; code: string; reason: string };

const first = (patterns: RegExp[], text: string) => patterns.find((pattern) => pattern.test(text));
const jobIdToken = (url: string) => url.match(JOB_ID)?.at(-1)?.toLowerCase() ?? null;

export function classifyLiveness(input: {
  status?: number;
  requestedUrl?: string;
  finalUrl?: string;
  bodyText?: string;
  applyControls?: string[];
} = {}): LivenessClassification {
  const { status = 0, requestedUrl = "", finalUrl = "", bodyText = "", applyControls = [] } = input;
  if (status === 404 || status === 410) return { result: "expired", code: "http_gone", reason: `HTTP ${status}` };
  const bot = first(BOT_CHALLENGE, bodyText);
  if (bot) return { result: "uncertain", code: "bot_challenge", reason: `anti-bot challenge: ${bot.source}` };
  if (status === 403 || status === 503) return { result: "uncertain", code: "access_blocked", reason: `HTTP ${status} (access blocked, likely anti-bot)` };
  if (/[?&]error=true/i.test(finalUrl)) return { result: "expired", code: "expired_url", reason: `redirect to ${finalUrl}` };
  const expired = first(HARD_EXPIRED, bodyText);
  if (expired) return { result: "expired", code: "expired_body", reason: `pattern matched: ${expired.source}` };
  const jobId = jobIdToken(requestedUrl);
  if (jobId && finalUrl && !finalUrl.toLowerCase().includes(jobId)) {
    return { result: "uncertain", code: "redirected_off_posting", reason: `redirected to ${finalUrl} — job id "${jobId}" missing from final URL` };
  }
  if (applyControls.some((control) => APPLY.some((pattern) => pattern.test(control)))) return { result: "active", code: "apply_control_visible", reason: "visible apply control detected" };
  const listing = first(LISTING_PAGE, bodyText);
  if (listing) return { result: "expired", code: "listing_page", reason: `pattern matched: ${listing.source}` };
  if (bodyText.trim().length < 300) return { result: "expired", code: "insufficient_content", reason: "insufficient content — likely nav/footer only" };
  return { result: "uncertain", code: "no_apply_control", reason: "content present but no visible apply control found" };
}

const PRIVATE_HOST = [/^localhost$/, /^localhost\.localdomain$/, /^0\.0\.0\.0$/, /^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^::1$/, /^::$/, /^fc[0-9a-f]{2}:/, /^fe80:/];
function normalizeHost(value: string): string {
  let host = value.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  return host.endsWith(".") ? host.slice(0, -1) : host;
}
function mappedIpv4(host: string): string | null {
  const dotted = host.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) return dotted[1];
  const hex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex) return null;
  const a = parseInt(hex[1], 16), b = parseInt(hex[2], 16);
  return `${(a >> 8) & 255}.${a & 255}.${(b >> 8) & 255}.${b & 255}`;
}

export function rejectPrivateOrInvalid(rawUrl: string): { code: string; reason: string } | null {
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return { code: "invalid_url", reason: "invalid URL" }; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { code: "unsupported_protocol", reason: `unsupported protocol ${parsed.protocol}` };
  const host = normalizeHost(parsed.hostname);
  const hosts = mappedIpv4(host) ? [host, mappedIpv4(host)!] : [host];
  if (hosts.some((candidate) => PRIVATE_HOST.some((pattern) => pattern.test(candidate)))) return { code: "blocked_host", reason: `blocked host ${parsed.hostname}` };
  return null;
}
