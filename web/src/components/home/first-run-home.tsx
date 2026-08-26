"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PageShell } from "@/components/dossier/page-shell";
import { CvIngest } from "@/components/cv/cv-ingest";
import { cn } from "@/lib/cn";

type WizardStep = "cv";

export function FirstRunHome() {
  const [wizardStep, setWizardStep] = useState<WizardStep>("cv");

  useEffect(() => {
    fetch("/api/doctor").catch(() => undefined);
  }, []);

  useEffect(() => {
    const onStep = (e: Event) => {
      const idx = (e as CustomEvent<{ index: number }>).detail?.index ?? 0;
      if (idx >= 1) setWizardStep("cv");
    };
    window.addEventListener("co-tour-onboarding-step", onStep);
    return () => window.removeEventListener("co-tour-onboarding-step", onStep);
  }, []);

  return (
    <PageShell width="default">
      <div data-co-tour="welcome">
        <p className="md-eyebrow">Welcome</p>
        <h1 className="md-display-small-emphasized mt-2">Set up career-ops</h1>
        <p className="mt-2.5 max-w-[640px] text-[17px] leading-relaxed text-[var(--md-sys-color-on-surface-variant)]">
          Start with your CV. Career-ops keeps your files on this machine and uses background workers only when a workflow needs them. Add your CV as{" "}
          <code className="font-mono text-[14px]">cv.md</code>. Nothing is uploaded to us.
        </p>
      </div>

      <ol className="mt-6 flex flex-wrap gap-2 text-sm" aria-label="Setup steps">
        {(
          [
            { id: "cv" as const, n: 1, label: "Add your CV" },
          ] as const
        ).map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => setWizardStep(s.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 transition-colors",
                wizardStep === s.id
                  ? "border-[var(--md-sys-color-primary)] bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                  : "border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface-variant)]",
              )}
            >
              <span className="flex size-5 items-center justify-center rounded-full bg-[var(--md-sys-color-surface-container-high)] text-[11px] font-semibold">
                {s.n}
              </span>
              {s.label}
            </button>
          </li>
        ))}
      </ol>

      <section className="mt-7" data-co-tour="cv">
          <h2 className="text-lg font-medium text-[var(--md-sys-color-on-surface)]">Add your CV</h2>
          <p className="mt-1 max-w-[640px] text-sm text-[var(--md-sys-color-on-surface-variant)]">
            Drop a PDF or <code className="font-mono text-[12px]">.md</code> file, or paste the text. PDF text is extracted locally and any formatting worker runs behind the UI. Review before saving.
          </p>
          <div className="mt-4">
            <CvIngest afterSave="home" />
          </div>
          <details className="mt-4 rounded-[var(--md-sys-shape-corner-large)] border border-[var(--md-sys-color-outline-variant)] px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium text-[var(--md-sys-color-on-surface)]">How to get a .md or PDF file</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--md-sys-color-on-surface-variant)]">
              <li>
                <strong>LinkedIn:</strong> Profile → More → Save to PDF, then drop it here.
              </li>
              <li>
                <strong>Word / Google Docs:</strong> Download as PDF or Plain Text (.txt), then drop or paste.
              </li>
              <li>
                <strong>By hand:</strong> Copy headings from <code className="font-mono text-[12px]">examples/cv-example.md</code>{" "}
                — replace the fictional content with yours.
              </li>
              <li>
                Full guide:{" "}
                <a href="https://github.com/SaadNiaziDev/career-ops-public#how-to-get-cvmd-and-the-other-markdown-files" className="text-[var(--md-sys-color-primary)] underline">
                  README — markdown files
                </a>
              </li>
            </ul>
          </details>
      </section>

      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/add" className="md3-btn-outlined min-h-11 px-4 text-sm">
          Skip — paste a job URL
        </Link>
        <Link href="/explore" className="md3-btn-text min-h-11 px-4 text-sm">
          Scan portals later
        </Link>
      </div>
    </PageShell>
  );
}
