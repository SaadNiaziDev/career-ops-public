import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { careerOpsRoot, readApplications, type Application } from "@/lib/career-ops";

export type FollowupUrgency = "urgent" | "overdue" | "waiting" | "cold";

export type FollowupEntry = {
  num: number;
  date: string;
  appliedDate: string;
  company: string;
  via: string | null;
  role: string;
  status: string;
  score: string;
  notes: string;
  reportPath: string | null;
  contacts: { email: string; name: string | null }[];
  daysSinceApplication: number;
  daysSinceLastFollowup: number | null;
  followupCount: number;
  urgency: FollowupUrgency;
  nextFollowupDate: string | null;
  nextOverride: NextOverride | null;
  daysUntilNext: number | null;
};

export type FollowupSummary = {
  metadata: {
    analysisDate: string;
    totalTracked: number;
    actionable: number;
    overdue: number;
    urgent: number;
    cold: number;
    waiting: number;
  };
  entries: FollowupEntry[];
  cadenceConfig: CadenceConfig;
};

type CadenceConfig = {
  applied_first: number;
  applied_subsequent: number;
  applied_max_followups: number;
  responded_initial: number;
  responded_subsequent: number;
  interview_thankyou: number;
};

type FollowupLog = {
  num: number;
  appNum: number;
  date: string;
  company: string;
  role: string;
  channel: string;
  contact: string;
  notes: string;
};

type NextOverride = { appNum: number; date: string; setDate: string };

const DEFAULT_CADENCE: CadenceConfig = {
  applied_first: 7,
  applied_subsequent: 7,
  applied_max_followups: 2,
  responded_initial: 1,
  responded_subsequent: 3,
  interview_thankyou: 1,
};

const PROFILE_CADENCE_KEYS: Record<string, keyof CadenceConfig> = {
  applied_first_days: "applied_first",
  applied_subsequent_days: "applied_subsequent",
  applied_max_followups: "applied_max_followups",
  responded_initial_days: "responded_initial",
  responded_subsequent_days: "responded_subsequent",
  interview_thankyou_days: "interview_thankyou",
};

const ALIASES: Record<string, string> = {
  evaluada: "evaluated",
  condicional: "evaluated",
  hold: "evaluated",
  evaluar: "evaluated",
  verificar: "evaluated",
  aplicado: "applied",
  enviada: "applied",
  aplicada: "applied",
  applied: "applied",
  sent: "applied",
  respondido: "responded",
  entrevista: "interview",
  oferta: "offer",
  rechazado: "rejected",
  rechazada: "rejected",
  descartado: "discarded",
  descartada: "discarded",
  cerrada: "discarded",
  cancelada: "discarded",
  "no aplicar": "skip",
  no_aplicar: "skip",
  monitor: "skip",
  "geo blocker": "skip",
};

const ACTIONABLE_STATUSES = new Set(["applied", "responded", "interview"]);
const OVERRIDE_RE = /^-\s+next\s+#(\d+)\s+(\d{4}-\d{2}-\d{2})(?:\s+\(set\s+(\d{4}-\d{2}-\d{2})\))?\s*$/i;

function positiveInteger(value: unknown): number | null {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function profilePath(): string {
  return process.env.CAREER_OPS_PROFILE || path.join(careerOpsRoot(), "config", "profile.yml");
}

function followupsPath(): string {
  return path.join(careerOpsRoot(), "data", "follow-ups.md");
}

function loadCadenceConfig(): CadenceConfig {
  const cadence = { ...DEFAULT_CADENCE };
  const file = profilePath();
  if (!fs.existsSync(file)) return cadence;
  try {
    const raw = (yaml.load(fs.readFileSync(file, "utf8")) || {}) as { followup_cadence?: Record<string, unknown> };
    const source = raw.followup_cadence || {};
    for (const [profileKey, cadenceKey] of Object.entries(PROFILE_CADENCE_KEYS)) {
      const parsed = positiveInteger(source[profileKey]);
      if (parsed !== null) cadence[cadenceKey] = parsed;
    }
  } catch {
    return cadence;
  }
  return cadence;
}

function normalizeStatus(raw: string): string {
  const clean = raw
    .replace(/\*\*/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+\d{4}-\d{2}-\d{2}.*$/, "")
    .trim();
  return ALIASES[clean] || clean;
}

function today(): Date {
  return new Date(new Date().toISOString().split("T")[0]);
}

function parseDate(dateStr: string | null | undefined): Date | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return null;
  return new Date(dateStr.trim());
}

function parseAppliedDate(notes: string): string | null {
  const m = notes.match(/\bapplied\s+(\d{4}-\d{2}-\d{2})/i);
  return m ? m[1] : null;
}

function daysBetween(d1: Date, d2: Date): number {
  return Math.floor((d2.getTime() - d1.getTime()) / 86_400_000);
}

function addDays(date: Date, days: number): string {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().split("T")[0];
}

function readFollowups(): string {
  try {
    return fs.readFileSync(followupsPath(), "utf8");
  } catch {
    return "";
  }
}

function parseFollowups(content = readFollowups()): FollowupLog[] {
  const entries: FollowupLog[] = [];
  for (const line of content.split("\n")) {
    if (!line.startsWith("|")) continue;
    const parts = line.split("|").map((s) => s.trim());
    if (parts.length < 8) continue;
    const num = Number.parseInt(parts[1], 10);
    const appNum = Number.parseInt(parts[2], 10);
    if (Number.isNaN(num) || Number.isNaN(appNum)) continue;
    entries.push({
      num,
      appNum,
      date: parts[3],
      company: parts[4],
      role: parts[5],
      channel: parts[6],
      contact: parts[7],
      notes: parts[8] || "",
    });
  }
  return entries;
}

function parseNextOverrides(content = readFollowups()): Map<number, NextOverride> {
  const byApp = new Map<number, NextOverride>();
  for (const line of content.split("\n")) {
    const m = line.match(OVERRIDE_RE);
    if (!m) continue;
    const appNum = Number.parseInt(m[1], 10);
    const date = m[2];
    if (!parseDate(date)) continue;
    byApp.set(appNum, { appNum, date, setDate: m[3] || date });
  }
  return byApp;
}

function resolveNextOverride(override: NextOverride | undefined, lastFollowupDate: string | null): NextOverride | null {
  if (!override) return null;
  if (lastFollowupDate && lastFollowupDate > override.setDate) return null;
  return override;
}

function extractContacts(notes: string): { email: string; name: string | null }[] {
  const emails = notes.match(/[\w.-]+@[\w.-]+\.\w+/g) || [];
  return emails.map((email) => {
    const beforeEmail = notes.substring(0, notes.indexOf(email));
    const nameMatch = beforeEmail.match(/(?:Emailed|emailed|contact[:\s]+|to\s+)([A-Z][a-z]+ ?[A-Z]?[a-z]*)\s*(?:at|@|$)/i);
    return { email, name: nameMatch?.[1]?.trim() || null };
  });
}

function reportPath(app: Application): string | null {
  const m = app.report.match(/\]\(([^)]+)\)/);
  return m?.[1] || null;
}

function computeUrgency(
  status: string,
  daysSinceApp: number,
  daysSinceLastFollowup: number | null,
  followupCount: number,
  cadence: CadenceConfig,
): FollowupUrgency {
  if (status === "applied") {
    if (followupCount >= cadence.applied_max_followups) return "cold";
    if (followupCount === 0 && daysSinceApp >= cadence.applied_first) return "overdue";
    if (followupCount > 0 && daysSinceLastFollowup !== null && daysSinceLastFollowup >= cadence.applied_subsequent) return "overdue";
    return "waiting";
  }
  if (status === "responded") {
    if (daysSinceApp < cadence.responded_initial) return "urgent";
    if (daysSinceApp >= cadence.responded_subsequent) return "overdue";
    return "waiting";
  }
  if (status === "interview") {
    if (daysSinceApp >= cadence.interview_thankyou) return "overdue";
    return "waiting";
  }
  return "waiting";
}

function computeNextFollowupDate(
  status: string,
  appDate: Date,
  lastFollowupDate: string | null,
  followupCount: number,
  cadence: CadenceConfig,
): string | null {
  const last = lastFollowupDate ? parseDate(lastFollowupDate) : null;
  if (status === "applied") {
    if (followupCount >= cadence.applied_max_followups) return null;
    if (followupCount === 0) return addDays(appDate, cadence.applied_first);
    if (last) return addDays(last, cadence.applied_subsequent);
    return addDays(appDate, cadence.applied_first);
  }
  if (status === "responded") {
    if (last) return addDays(last, cadence.responded_subsequent);
    return addDays(appDate, cadence.responded_initial);
  }
  if (status === "interview") return addDays(appDate, cadence.interview_thankyou);
  return null;
}

export function analyzeFollowups(): FollowupSummary {
  const apps = readApplications();
  const cadence = loadCadenceConfig();
  const followupsContent = readFollowups();
  const followups = parseFollowups(followupsContent);
  const overrides = parseNextOverrides(followupsContent);
  const followupsByApp = new Map<number, FollowupLog[]>();
  for (const followup of followups) {
    const list = followupsByApp.get(followup.appNum) || [];
    list.push(followup);
    followupsByApp.set(followup.appNum, list);
  }

  const now = today();
  const entries: FollowupEntry[] = [];
  for (const app of apps) {
    const normalized = normalizeStatus(app.status);
    if (!ACTIONABLE_STATUSES.has(normalized)) continue;

    const appliedDate = parseAppliedDate(app.notes) || app.date;
    const appDate = parseDate(appliedDate);
    const appNum = Number.parseInt(app.n, 10);
    if (!appDate || Number.isNaN(appNum)) continue;

    const appFollowups = [...(followupsByApp.get(appNum) || [])].sort((a, b) => (a.date > b.date ? -1 : 1));
    const lastFollowupDate = appFollowups[0]?.date || null;
    const lastDate = parseDate(lastFollowupDate);
    const daysSinceLastFollowup = lastDate ? daysBetween(lastDate, now) : null;
    const daysSinceApplication = daysBetween(appDate, now);
    const followupCount = appFollowups.length;

    let urgency = computeUrgency(normalized, daysSinceApplication, daysSinceLastFollowup, followupCount, cadence);
    let nextFollowupDate = computeNextFollowupDate(normalized, appDate, lastFollowupDate, followupCount, cadence);
    const nextOverride = resolveNextOverride(overrides.get(appNum), lastFollowupDate);
    if (nextOverride) {
      nextFollowupDate = nextOverride.date;
      const overrideDate = parseDate(nextOverride.date);
      urgency = overrideDate && daysBetween(overrideDate, now) >= 0 ? "overdue" : "waiting";
    }

    const nextDate = parseDate(nextFollowupDate);
    entries.push({
      num: appNum,
      date: app.date,
      appliedDate,
      company: app.company,
      via: app.via && app.via !== "—" ? app.via : null,
      role: app.role,
      status: normalized,
      score: app.score,
      notes: app.notes,
      reportPath: reportPath(app),
      contacts: extractContacts(app.notes),
      daysSinceApplication,
      daysSinceLastFollowup,
      followupCount,
      urgency,
      nextFollowupDate,
      nextOverride,
      daysUntilNext: nextDate ? daysBetween(now, nextDate) : null,
    });
  }

  const urgencyOrder: Record<FollowupUrgency, number> = { urgent: 0, overdue: 1, waiting: 2, cold: 3 };
  entries.sort((a, b) => urgencyOrder[a.urgency] - urgencyOrder[b.urgency]);

  return {
    metadata: {
      analysisDate: now.toISOString().split("T")[0],
      totalTracked: apps.length,
      actionable: entries.length,
      overdue: entries.filter((e) => e.urgency === "overdue").length,
      urgent: entries.filter((e) => e.urgency === "urgent").length,
      cold: entries.filter((e) => e.urgency === "cold").length,
      waiting: entries.filter((e) => e.urgency === "waiting").length,
    },
    entries,
    cadenceConfig: cadence,
  };
}

export function topFollowups(limit = 6): FollowupSummary {
  const summary = analyzeFollowups();
  const overdue = summary.entries.filter((e) => /overdue|urgent/i.test(e.urgency)).slice(0, 8);
  return {
    ...summary,
    entries: (overdue.length ? overdue : summary.entries).slice(0, limit),
  };
}
