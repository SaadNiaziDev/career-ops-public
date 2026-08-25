import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { careerOpsRoot, rootScript } from "@/lib/career-ops";

/**
 * Post-filter for AI search candidates: reuse the core's zero-token ATS API
 * check, then Playwright for non-ATS / inconclusive URLs — same ladder as
 * check-liveness.mjs. Expired postings are dropped by the Explore UI before
 * the user sees them; active ones get verification: "live".
 */
export type OfferLiveness = {
  url: string;
  result: "active" | "expired" | "uncertain";
  reason: string;
  via: "api" | "browser" | "none";
};

export function checkOffersLiveness(urls: string[]): Promise<OfferLiveness[]> {
  const clean = [...new Set(urls.map((u) => String(u || "").trim()).filter((u) => /^https?:\/\//i.test(u)))];
  if (clean.length === 0) return Promise.resolve([]);

  if (!fs.existsSync(rootScript("liveness-api"))) {
    return Promise.resolve(
      clean.map((url) => ({
        url,
        result: "uncertain" as const,
        reason: "liveness-api.mjs not available in this checkout",
        via: "none" as const,
      })),
    );
  }

  const apiUrl = pathToFileURL(rootScript("liveness-api")).href;
  const browserUrl = pathToFileURL(rootScript("liveness-browser")).href;
  const hasBrowser = fs.existsSync(rootScript("liveness-browser"));

  return (async () => {
    const { checkLivenessViaApi } = await import(apiUrl);
    const browserModule = hasBrowser ? await import(browserUrl) : null;
    let browser: any = null;
    let page: any = null;

    async function ensureBrowser(): Promise<string | null> {
      if (browser || !browserModule) return null;
      try {
        const playwrightUrl = pathToFileURL(`${careerOpsRoot()}/node_modules/playwright/index.js`).href;
        const playwright = await import(playwrightUrl);
        const chromium = playwright.chromium || playwright.default?.chromium;
        if (!chromium) throw new Error("Playwright Chromium is not available");
        browser = await chromium.launch({ headless: true });
        page = await browserModule.newLivenessPage(browser);
      } catch (error) {
        browser = null;
        page = null;
        return error instanceof Error ? error.message : String(error);
      }
      return null;
    }

    const results: OfferLiveness[] = [];
    try {
      for (const url of clean) {
        try {
          const api = await checkLivenessViaApi(url);
          if (api) {
            results.push({ url, result: api.result, reason: api.reason, via: "api" });
            continue;
          }

          const launchErr = await ensureBrowser();
          if (!page || !browserModule) {
            results.push({
              url,
              result: "uncertain",
              reason: launchErr || "not an ATS posting - browser check unavailable",
              via: "none",
            });
            continue;
          }

          const checked = await browserModule.checkUrlLiveness(page, url);
          results.push({ url, result: checked.result, reason: checked.reason, via: "browser" });
        } catch (error) {
          results.push({
            url,
            result: "uncertain",
            reason: error instanceof Error ? error.message : String(error),
            via: "none",
          });
        }
      }
    } finally {
      if (browser) await browser.close().catch(() => {});
    }
    return results;
  })();
}
