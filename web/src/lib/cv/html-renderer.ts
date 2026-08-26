export type CvCandidate = {
  name?: string;
  headline?: string;
  email?: string;
  phone?: string;
  location?: string;
  photo?: string;
  linkedin?: { url?: string; display?: string };
  portfolio?: { url?: string; display?: string };
};

export type CvPayload = {
  lang?: string;
  page_format?: "a4" | "letter";
  candidate?: CvCandidate;
  summary?: string;
  competencies?: string[];
  experience?: Array<{ company?: string; role?: string; location?: string; dates?: string; period?: string; bullets?: string[] }>;
  projects?: Array<{ name?: string; badge?: string; tech?: string; description?: string; bullets?: string[] }>;
  education?: Array<{ title?: string; org?: string; year?: string; description?: string }>;
  certifications?: Array<{ title?: string; org?: string; year?: string }>;
  skills?: Array<{ category?: string; items?: string[] | string }>;
  sections?: Partial<Record<"summary" | "competencies" | "experience" | "projects" | "education" | "certifications" | "skills", string>>;
  style?: Record<string, string>;
};

const PAGE_WIDTHS = { letter: "8.5in", a4: "210mm" } as const;
const PLACEHOLDER_RE = /\{\{[A-Z_]+\}\}/g;
const CONTACT_ROW_RE = /<div class="contact-row">[\s\S]*?<\/div>/;

function escapeHtml(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
    : "";
}

function sanitizeUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  let url = value.trim();
  if (!url) return "";
  const allowed = ["mailto:", "tel:", "http:", "https:"];
  const lower = url.toLowerCase();
  if (!allowed.some((scheme) => lower.startsWith(scheme))) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return "";
    url = url.includes("@") && !url.includes("/") ? `mailto:${url}` : `https://${url}`;
  }
  return escapeHtml(url);
}

function joinItems(items: string[] | string | undefined): string {
  return Array.isArray(items) ? items.join(", ") : typeof items === "string" ? items : "";
}

function buildCompetencies(entries: string[] | undefined): string {
  return Array.isArray(entries) ? entries.filter(Boolean).map((tag) => `<span class="competency-tag">${escapeHtml(String(tag))}</span>`).join("\n      ") : "";
}

function buildExperience(entries: CvPayload["experience"]): string {
  if (!Array.isArray(entries)) return "";
  return entries.filter(Boolean).map((entry) => {
    const bullets = Array.isArray(entry.bullets) ? entry.bullets.filter(Boolean).map((bullet) => `        <li>${escapeHtml(bullet)}</li>`).join("\n") : "";
    const location = entry.location ? `\n    <div class="job-location">${escapeHtml(entry.location)}</div>` : "";
    return `<div class="job">
    <div class="job-header">
      <span class="job-company">${escapeHtml(entry.company)}</span>
      <span class="job-period">${escapeHtml(entry.dates || entry.period || "")}</span>
    </div>
    <div class="job-role">${escapeHtml(entry.role)}</div>${location}
    <ul>
${bullets}
    </ul>
  </div>`;
  }).join("\n  ");
}

function buildProjects(entries: CvPayload["projects"]): string {
  if (!Array.isArray(entries)) return "";
  return entries.filter(Boolean).map((entry) => {
    const badge = entry.badge ? `<span class="project-badge">${escapeHtml(entry.badge)}</span>` : "";
    const description = entry.description || (Array.isArray(entry.bullets) ? entry.bullets.filter(Boolean).join(" ") : "");
    const desc = description ? `\n    <div class="project-desc">${escapeHtml(description)}</div>` : "";
    const tech = entry.tech ? `\n    <div class="project-tech">${escapeHtml(entry.tech)}</div>` : "";
    return `<div class="project">
    <div class="project-title">${escapeHtml(entry.name)}${badge}</div>${desc}${tech}
  </div>`;
  }).join("\n  ");
}

function buildEducation(entries: CvPayload["education"]): string {
  if (!Array.isArray(entries)) return "";
  return entries.filter(Boolean).map((entry) => {
    const org = entry.org ? ` <span class="edu-org">${escapeHtml(entry.org)}</span>` : "";
    const desc = entry.description ? `\n    <div class="edu-desc">${escapeHtml(entry.description)}</div>` : "";
    return `<div class="edu-item">
    <div class="edu-header">
      <div class="edu-title">${escapeHtml(entry.title)}${org}</div>
      <div class="edu-year">${escapeHtml(entry.year || "")}</div>
    </div>${desc}
  </div>`;
  }).join("\n  ");
}

function buildCertifications(entries: CvPayload["certifications"]): string {
  if (!Array.isArray(entries)) return "";
  return entries.filter(Boolean).map((entry) => `<div class="cert-item">
      <span class="cert-title">${escapeHtml(entry.title)}</span>
      ${entry.org ? `<span class="cert-org">${escapeHtml(entry.org)}</span>` : '<span class="cert-org"></span>'}
      ${entry.year ? `<span class="cert-year">${escapeHtml(entry.year)}</span>` : '<span class="cert-year"></span>'}
    </div>`).join("\n    ");
}

function buildSkills(categories: CvPayload["skills"]): string {
  if (!Array.isArray(categories)) return "";
  const items = categories.filter(Boolean).map((category) => {
    const label = category.category ? `<span class="skill-category">${escapeHtml(category.category)}:</span> ` : "";
    return `    <div class="skill-item">${label}${escapeHtml(joinItems(category.items))}</div>`;
  }).join("\n");
  return `<div class="skills-grid">\n${items}\n  </div>`;
}

function buildContactRow(candidate: CvCandidate = {}): string {
  const items: string[] = [];
  if (candidate.phone) items.push(`<a href="${sanitizeUrl(`tel:${candidate.phone.replace(/\s+/g, "")}`)}">${escapeHtml(candidate.phone)}</a>`);
  if (candidate.email) items.push(`<a href="${sanitizeUrl(`mailto:${candidate.email}`)}">${escapeHtml(candidate.email)}</a>`);
  if (candidate.linkedin?.url) items.push(`<a href="${sanitizeUrl(candidate.linkedin.url)}">${escapeHtml(candidate.linkedin.display || candidate.linkedin.url)}</a>`);
  if (candidate.portfolio?.url) items.push(`<a href="${sanitizeUrl(candidate.portfolio.url)}">${escapeHtml(candidate.portfolio.display || candidate.portfolio.url)}</a>`);
  if (candidate.location) items.push(`<span>${escapeHtml(candidate.location)}</span>`);
  return `<div class="contact-row">\n      ${items.join('\n      <span class="separator">|</span>\n      ')}\n    </div>`;
}

function buildStyleBlock(style: Record<string, string> = {}): string {
  const densityMap: Record<string, string> = { compact: "10px", standard: "11px", spacious: "12px" };
  const cssValue = (value: string) => String(value).replace(/[<>{}]/g, "").trim();
  const declarations: string[] = [];
  if (style.accent_color) declarations.push(`  --cv-accent: ${cssValue(style.accent_color)};`);
  if (style.heading_color) declarations.push(`  --cv-heading: ${cssValue(style.heading_color)};`);
  if (style.font_stack) declarations.push(`  --cv-font: ${cssValue(style.font_stack)};`);
  if (style.margin) declarations.push(`  --cv-page-margin: ${cssValue(style.margin)};`);
  if (densityMap[style.density]) declarations.push(`  --cv-font-size: ${densityMap[style.density]};`);
  return declarations.length ? `/* user style overrides (config/profile.yml cv.style) */\n:root {\n${declarations.join("\n")}\n}` : "";
}

export function renderHtml(template: string, payload: CvPayload): string {
  const titles = { summary: "Professional Summary", competencies: "Core Competencies", experience: "Work Experience", projects: "Projects", education: "Education", certifications: "Certifications", skills: "Skills", ...payload.sections };
  const candidate = payload.candidate || {};
  const substitutions: Record<string, string> = {
    LANG: escapeHtml(payload.lang || "en"), PAGE_WIDTH: PAGE_WIDTHS[payload.page_format || "letter"], NAME: escapeHtml(candidate.name || ""), HEADLINE: escapeHtml(candidate.headline || ""),
    SECTION_SUMMARY: escapeHtml(titles.summary), SUMMARY_TEXT: escapeHtml(payload.summary || ""), SECTION_COMPETENCIES: escapeHtml(titles.competencies), COMPETENCIES: buildCompetencies(payload.competencies),
    SECTION_EXPERIENCE: escapeHtml(titles.experience), EXPERIENCE: buildExperience(payload.experience), SECTION_PROJECTS: escapeHtml(titles.projects), PROJECTS: buildProjects(payload.projects),
    SECTION_EDUCATION: escapeHtml(titles.education), EDUCATION: buildEducation(payload.education), SECTION_CERTIFICATIONS: escapeHtml(titles.certifications), CERTIFICATIONS: buildCertifications(payload.certifications),
    SECTION_SKILLS: escapeHtml(titles.skills), SKILLS: buildSkills(payload.skills),
  };
  const styleBlock = buildStyleBlock(payload.style);
  let html = styleBlock ? template.replace("</style>", `\n${styleBlock}\n</style>`) : template;
  html = html.replace(CONTACT_ROW_RE, () => buildContactRow(candidate));
  html = html.replace(/\{\{PHOTO\}\}/g, () => candidate.photo ? `<img class="cv-photo" src="${sanitizeUrl(candidate.photo)}" alt="${escapeHtml(candidate.name || "")}">` : "");
  if (!Array.isArray(payload.projects) || payload.projects.length === 0) html = html.replace(/<!-- PROJECTS -->[\s\S]*?(?=<!-- EDUCATION -->)/, "");
  for (const [key, value] of Object.entries(substitutions)) html = html.replace(new RegExp(`\\{\\{${key}\\}\\}`, "g"), () => value);
  const unresolved = html.match(PLACEHOLDER_RE);
  if (unresolved) throw new Error(`Unresolved placeholders: ${[...new Set(unresolved)].join(", ")}`);
  return html;
}
