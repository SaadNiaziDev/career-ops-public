"use client";

import { ApplyBackdrop } from "@/components/apply/apply-backdrop";
import { MaterialSymbol } from "@/components/material-symbol";
import { instrumentSerif } from "@/lib/fonts";
import { fmtUsd } from "@/lib/explore-spend";
import { useCountUp } from "./discovering-state";
import { AiHuntTrace } from "./ai-hunt-trace";
import { DiscoveryCard } from "./discovery-card";
import { useExplore } from "./explore-provider";

const STYLE = `
.co-aihunt{position:relative;z-index:1;display:flex;min-height:72vh;flex-direction:column;align-items:center;gap:1.2rem;padding:2.5rem 1rem 2rem;text-align:center}
.co-aiorb{position:relative;display:grid;place-items:center;width:4rem;height:4rem}
.co-aiorb__glow{position:absolute;inset:0;border-radius:50%;background:color-mix(in srgb, var(--md-sys-color-primary) 28%, transparent);filter:blur(18px);animation:co-aiorb-pulse 2.4s ease-in-out infinite}
.co-aiorb__ring{position:absolute;inset:0;border-radius:50%;border:2px solid color-mix(in srgb, var(--md-sys-color-primary) 25%, transparent);border-top-color:var(--md-sys-color-primary);animation:co-aiorb-spin 1.1s linear infinite}
.co-ailedger{display:inline-flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:.45rem;border-radius:999px;border:1px solid color-mix(in srgb, var(--md-sys-color-primary) 30%, transparent);background:color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent);color:var(--md-sys-color-primary);padding:.4rem .9rem;font-size:12.5px;font-weight:600}
@keyframes co-aiorb-spin{to{transform:rotate(360deg)}}
@keyframes co-aiorb-pulse{0%,100%{opacity:.6;transform:scale(.92)}50%{opacity:1;transform:scale(1.08)}}
@media(prefers-reduced-motion:reduce){.co-aiorb__ring,.co-aiorb__glow{animation:none}}
`;

export function AiHuntView({ cliName }: { cliName?: string }) {
  const { phase, matchCount, aiTrace, aiCost, offers, status, aiIntent } = useExplore();
  const shown = useCountUp(matchCount);
  const revealing = phase === "revealing";
  const verifying = /check(ing)?|verify|still open/i.test(status);
  const subtitle = revealing
    ? "found — review them below"
    : verifying
      ? status
      : matchCount > 0
        ? "found so far · verifying before showing"
        : status || "casting across the public web…";

  return (
    <>
      <ApplyBackdrop intense={!revealing} />
      <div className="co-aihunt">
        <style>{STYLE}</style>

        <span className="co-aiorb">
          <span className="co-aiorb__glow" />
          <span className="co-aiorb__ring" />
          <MaterialSymbol name="auto_awesome" size={24} className="text-[var(--md-sys-color-primary)]" />
        </span>

        <div>
          <h2 className={`${instrumentSerif.className} text-3xl leading-tight text-[var(--md-sys-color-on-surface)]`}>
            {matchCount > 0 ? `${shown} candidate${shown === 1 ? "" : "s"}` : "Hunting the open web"}
          </h2>
          <p className="mt-1 text-sm text-[var(--md-sys-color-on-surface-variant)]">{subtitle}</p>
          {aiIntent.trim() && (
            <p className="mx-auto mt-2 max-w-xl truncate text-xs text-[var(--md-sys-color-on-surface-variant)]/80" title={aiIntent}>
              Intent: {aiIntent}
            </p>
          )}
        </div>

        {/* S04 · gap 6: estimate and actual spend live in the SAME row, so the
            number quoted before the run can be checked against the bill. */}
        <div className="co-ailedger">
          <MaterialSymbol name="auto_awesome" size={14} />
          {cliName || "your AI engine"} · {verifying ? "verifying postings" : "searching the open web"}
          {aiCost.searches > 0 && <span className="opacity-75">· {aiCost.searches} searches</span>}
          {matchCount > 0 && <span className="opacity-75">· {matchCount} found</span>}
          {aiCost.estUsd != null && (
            <span className="opacity-75">· est {fmtUsd(aiCost.estUsd)}</span>
          )}
          {aiCost.usd != null && aiCost.usd > 0 && (
            <span className="font-semibold">
              · spent {fmtUsd(aiCost.usd)}
              {aiCost.tokens ? ` (${aiCost.tokens.toLocaleString()} tokens)` : ""}
            </span>
          )}
        </div>

        <AiHuntTrace trace={aiTrace} />

        {offers.length > 0 && (
          <div className="mt-2 grid w-full max-w-4xl gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {offers.map((o) => (
              <DiscoveryCard key={o.url} offer={o} inPipeline={false} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
