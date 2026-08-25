import path from "node:path";
import { pathToFileURL } from "node:url";
import { careerOpsRoot } from "@/lib/career-ops";

export type CvPreviewStats = {
  summary: boolean;
  experience: number;
  projects: number;
  education: number;
  skills: number;
  competencies: number;
};

export type CvPreviewResult = { html: string; template: string; stats?: CvPreviewStats };

/** Render CV markdown to HTML in-process for the web preview route. */
export async function renderCvPreviewHtml(opts: {
  markdown: string;
  template?: string;
  pageFormat?: "a4" | "letter";
  style?: Record<string, string>;
}): Promise<CvPreviewResult> {
  const rendererUrl = pathToFileURL(path.join(careerOpsRoot(), "cv-md-preview.mjs")).href;
  const { renderCvPreview } = await import(rendererUrl);
  const result = renderCvPreview(opts.markdown, {
    template: opts.template,
    pageFormat: opts.pageFormat,
    style: opts.style,
    profilePath: process.env.CAREER_OPS_PROFILE || `${careerOpsRoot()}/config/profile.yml`,
  }) as CvPreviewResult;
  if (!result.html) throw new Error("CV preview returned empty HTML");
  return { html: result.html, template: result.template, stats: result.stats };
}
