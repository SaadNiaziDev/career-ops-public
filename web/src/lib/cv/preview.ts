import { renderCvPreview, type CvPreviewResult, type CvPreviewStats } from "@/lib/cv/markdown-preview";

export type { CvPreviewResult, CvPreviewStats };

/** Render CV markdown to HTML in-process for the web preview route. */
export async function renderCvPreviewHtml(opts: {
  markdown: string;
  template?: string;
  pageFormat?: "a4" | "letter";
  style?: Record<string, string>;
}): Promise<CvPreviewResult> {
  const result = renderCvPreview(opts.markdown, { template: opts.template, pageFormat: opts.pageFormat, style: opts.style });
  if (!result.html) throw new Error("CV preview returned empty HTML");
  return { html: result.html, template: result.template, stats: result.stats };
}
