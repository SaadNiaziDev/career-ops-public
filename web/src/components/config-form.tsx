"use client";

import { useEffect, useMemo, useState } from "react";
import { PageShell } from "@/components/dossier/page-shell";
import { MaterialSymbol } from "@/components/material-symbol";
import { KeysPanel } from "@/components/config/keys-panel";
import { ProfilePanel } from "@/components/config/profile-panel";
import { WeightsEditor } from "@/components/config/weights-editor";
import { Md3Segmented } from "@/components/ui/md3-segmented";
import { Md3Switch } from "@/components/ui/md3-switch";
import { useTheme } from "@/components/providers/theme-provider";
import { cn } from "@/lib/cn";
import { ProductTourControls } from "@/components/product-tour/product-tour-host";

// The rail switches between groups: one group is mounted at a time. This is a
// deliberate departure from blueprint S13 · redline 1 ("section rail, not tabs
// — the page stays one scrollable document so ⌘F still works"), chosen by the
// maintainer. The trade it accepts: ⌘F only searches the group you are in.
// Redline 2 still holds — every group header names the file it writes, in mono,
// right-aligned and muted.

const SECTIONS = [
  { id: "appearance", label: "Appearance", icon: "palette", file: "this browser" },
  { id: "engines", label: "AI keys", icon: "key", file: ".env" },
  { id: "profile", label: "Profile & ranking", icon: "badge", file: "config/profile.yml · portals.yml" },
  { id: "data", label: "Data", icon: "database", file: "data/ · reports/" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

type LocalSettings = { logos: boolean };
const CONFIG_KEY = "career-ops:config";

export function ConfigForm() {
  const { theme, contrast, reduceMotion, setTheme, setContrast, setReduceMotion } = useTheme();
  const [activeSection, setActiveSection] = useState<SectionId>("appearance");
  const [local, setLocal] = useState<LocalSettings>({ logos: true });
  const [savedLocal, setSavedLocal] = useState<LocalSettings>(local);
  const [stats, setStats] = useState({ jobs: 0, reports: 0, contacts: 0 });

  useEffect(() => {
    let cfg: Record<string, unknown> = {};
    try { cfg = JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}"); } catch { /* defaults */ }
    const next: LocalSettings = { logos: typeof cfg.logos === "boolean" ? cfg.logos : true };
    setLocal(next);
    setSavedLocal(next);
  }, []);

  useEffect(() => {
    fetch("/api/report/shape")
      .then((r) => r.json())
      .then((d) => {
        setStats({
          jobs: d?.tracker?.rows ?? 0,
          reports: d?.reports?.count ?? 0,
          contacts: d?.contacts?.count ?? 0,
        });
      })
      .catch(() => undefined);
  }, []);

  const dirty = useMemo(
    () => JSON.stringify(local) !== JSON.stringify(savedLocal),
    [local, savedLocal],
  );

  function save() {
    const previous = (() => { try { return JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}"); } catch { return {}; } })();
    localStorage.setItem(CONFIG_KEY, JSON.stringify({ ...previous, ...local }));
    window.dispatchEvent(new CustomEvent("co-config-changed"));
    setSavedLocal(local);
  }

  function goto(id: SectionId) {
    setActiveSection(id);
  }

  useEffect(() => {
    const onTour = (e: Event) => {
      const section = (e as CustomEvent<{ section?: SectionId }>).detail?.section;
      if (section) setActiveSection(section);
    };
    window.addEventListener("co-config-goto", onTour);
    return () => window.removeEventListener("co-config-goto", onTour);
  }, []);

  return (
    <PageShell width="wide" className="config-page">
      <div className="flex gap-7">
        <nav className="sticky top-8 hidden w-[190px] shrink-0 flex-col gap-0.5 self-start lg:flex" aria-label="Config sections">
          <p className="mb-2.5 px-4 font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--md-sys-color-outline)]">
            On this page
          </p>
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => goto(s.id)}
              aria-current={activeSection === s.id ? "true" : undefined}
              className={cn(
                "flex h-11 items-center gap-3 rounded-[var(--md-sys-shape-corner-full)] px-4 text-left text-sm",
                activeSection === s.id
                  ? "bg-[var(--md-sys-color-secondary-container)] font-semibold text-[var(--md-sys-color-on-secondary-container)]"
                  : "text-[var(--md-sys-color-on-surface-variant)]",
              )}
            >
              <MaterialSymbol name={s.icon} size={20} filled={activeSection === s.id} />
              {s.label}
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1">
          <p className="md-eyebrow">Settings · local files and AI providers</p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <h1 className="md-display-small-emphasized">Config</h1>
          </div>

          <div className="mt-4 flex gap-2 overflow-x-auto lg:hidden">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => goto(s.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-2 rounded-[var(--md-sys-shape-corner-full)] px-3 py-2 text-sm",
                  activeSection === s.id
                    ? "bg-[var(--md-sys-color-secondary-container)] font-semibold text-[var(--md-sys-color-on-secondary-container)]"
                    : "text-[var(--md-sys-color-on-surface-variant)]",
                )}
              >
                <MaterialSymbol name={s.icon} size={18} filled={activeSection === s.id} />
                {s.label}
              </button>
            ))}
          </div>

          <ConfigGroup
            id="appearance"
            title="Appearance"
            file="this browser"
            active={activeSection === "appearance"}
          >
            <ConfigRow
              title="Theme"
              description={
                <>
                  Sets <code className="font-mono text-xs">data-theme</code> on the html element and persists per browser. System follows the OS.
                </>
              }
            >
              <Md3Segmented
                value={theme}
                onChange={setTheme}
                aria-label="Theme"
                options={[
                  { value: "system", label: "System" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ]}
              />
            </ConfigRow>

            <ConfigDivider />

            <ConfigRow title="Contrast" description="MD3 standard, medium and high tonal maps">
              <Md3Segmented
                value={contrast}
                onChange={setContrast}
                aria-label="Contrast"
                options={[
                  { value: "standard", label: "Standard" },
                  { value: "medium", label: "Medium" },
                  { value: "high", label: "High" },
                ]}
              />
            </ConfigRow>

            <ConfigDivider />

            <ConfigRow title="Logo style" description="Company marks in pipeline and reports">
              <Md3Segmented
                value={local.logos ? "logo" : "mono"}
                onChange={(v) => setLocal((p) => ({ ...p, logos: v === "logo" }))}
                aria-label="Logo style"
                options={[
                  { value: "mono", label: "Mark" },
                  { value: "logo", label: "Wordmark" },
                ]}
              />
            </ConfigRow>

            <ConfigDivider />

            <ConfigRow title="Reduce motion" description="Cuts MD3 emphasized transitions to a fade">
              <Md3Switch checked={reduceMotion} onChange={setReduceMotion} aria-label="Reduce motion" />
            </ConfigRow>

            <div className="mt-5 grid gap-3.5 sm:grid-cols-2">
              <ThemePreview label="Dark" variant="dark" />
              <ThemePreview label="Light" variant="light" />
            </div>
          </ConfigGroup>

          <ConfigGroup
            id="engines"
            title="AI provider keys"
            file=".env"
            active={activeSection === "engines"}
          >
            <div>
              <p className="text-base font-semibold">Provider keys</p>
              <p className="mb-4 mt-1 text-[13px] text-[var(--md-sys-color-outline)]">
                Write-only. A stored key is never sent back to this page — only whether it exists and whether it
                still reaches its provider.
              </p>
              <KeysPanel />
            </div>
          </ConfigGroup>

          <ConfigGroup
            id="profile"
            title="Profile & ranking"
            file="config/profile.yml · portals.yml"
            active={activeSection === "profile"}
          >
            <div data-co-tour="config-profile">
            <ProfilePanel />

            <ConfigDivider />

            <div>
              <p className="text-base font-semibold">Scoring weights</p>
              <p className="mb-4 mt-1 text-[13px] text-[var(--md-sys-color-outline)]">
                The heuristic fit score Explore ranks with and every report cites. Sliders always sum to 100 and
                write to <code className="font-mono text-xs">portals.yml → ranking.weights</code>.
              </p>
              <WeightsEditor />
            </div>
            </div>
          </ConfigGroup>

          <ConfigGroup
            id="data"
            title="Data"
            file="data/ · reports/"
            active={activeSection === "data"}
          >
            <ProductTourControls />
            <ConfigDivider />
            <div className="flex flex-wrap items-center gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold">
                  {stats.jobs} jobs · {stats.reports} reports · {stats.contacts} contacts
                </p>
                <p className="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">
                  Everything lives in local files. Export before you move machines.
                </p>
              </div>
              <a href="/api/export?kind=all" className="md3-btn-outlined min-h-11">
                <MaterialSymbol name="download" size={20} />
                Export all
              </a>
            </div>
          </ConfigGroup>

        </div>
      </div>

      {/* S13 · state `unsaved`: a sticky bar at the bottom of the pane, not a
          toolbar button that scrolls away from the field being edited. */}
      {dirty && (
        <div className="config-save-bar" role="status">
          <MaterialSymbol name="edit_note" size={20} className="text-[var(--md-sys-color-primary)]" />
          <span className="min-w-0 flex-1 text-sm">
            Unsaved browser settings — <code className="font-mono text-xs">{CONFIG_KEY}</code>
          </span>
          <button type="button" className="md3-btn-text" onClick={() => setLocal(savedLocal)}>
            Discard
          </button>
          <button type="button" className="md3-btn-filled min-h-10" onClick={save}>
            Save
          </button>
        </div>
      )}
    </PageShell>
  );
}

function ConfigGroup({
  id,
  title,
  file,
  active,
  children,
}: {
  id: string;
  title: string;
  file: string;
  active: boolean;
  children: React.ReactNode;
}) {
  if (!active) return null;
  return (
    <section id={id} className="config-panel mt-6">
      <header className="config-group-head">
        <h2 className="md-title-medium">{title}</h2>
        <code className="config-group-file">{file}</code>
      </header>
      {children}
    </section>
  );
}

function ConfigRow({
  title,
  description,
  children,
}: {
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold">{title}</p>
        <p className="mt-1 text-[13px] text-[var(--md-sys-color-outline)]">{description}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function ConfigDivider() {
  return <div className="my-5 border-t border-[var(--md-sys-color-outline-variant)]" />;
}

function ThemePreview({ label, variant }: { label: string; variant: "dark" | "light" }) {
  const isDark = variant === "dark";
  return (
    <div
      className="rounded-[var(--md-sys-shape-corner-large-increased)] p-3.5"
      style={{ background: isDark ? "var(--md-sys-color-surface)" : "#FCEAE2" }}
    >
      <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--md-sys-color-outline)]">{label}</p>
      <div
        className="rounded-[var(--md-sys-shape-corner-large)] p-3"
        style={{ background: isDark ? "var(--md-sys-color-primary)" : "#97490B", color: isDark ? "var(--md-sys-color-on-primary)" : "#fff" }}
      >
        <p className="text-sm font-bold">Lumenwerk</p>
        <p className="text-xs opacity-80">Platform Engineer</p>
      </div>
      <div
        className="mt-2 rounded-[var(--md-sys-shape-corner-large)] p-3"
        style={{
          background: isDark ? "var(--md-sys-color-surface-container-high)" : "#FFDBC8",
          color: isDark ? "var(--md-sys-color-on-surface)" : "#341100",
        }}
      >
        <p className="text-sm font-bold">Auria Mobility</p>
        <p className="text-xs opacity-80">LLMOps Engineer</p>
      </div>
    </div>
  );
}
