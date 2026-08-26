import type { Browser, Page } from "playwright-core";
import { classifyLiveness, rejectPrivateOrInvalid, type LivenessClassification } from "./liveness-classifier";

const NAVIGATE_TIMEOUT_MS = 15_000;
const HYDRATION_WAIT_MS = 2_000;

export const LIVENESS_CONTEXT_OPTIONS = {
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  locale: "en-US",
};

export async function newLivenessPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext(LIVENESS_CONTEXT_OPTIONS);
  return context.newPage();
}

export async function checkUrlLiveness(page: Page, url: string, options: { extraSettleMs?: number } = {}): Promise<LivenessClassification> {
  const guardError = rejectPrivateOrInvalid(url);
  if (guardError) return { result: "uncertain", code: guardError.code, reason: guardError.reason };
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATE_TIMEOUT_MS });
    const status = response?.status() ?? 0;
    await page.waitForTimeout(HYDRATION_WAIT_MS + (options.extraSettleMs ?? 0));
    const finalUrl = page.url();
    const bodyText = await page.evaluate(() => document.body?.innerText ?? "");
    const applyControls = await page.evaluate(() => {
      const candidates = Array.from(document.querySelectorAll("a, button, input[type='submit'], input[type='button'], [role='button']"));
      return candidates
        .filter((element) => {
          if (element.closest("nav, header, footer") || element.closest("[aria-hidden='true']")) return false;
          const style = window.getComputedStyle(element);
          if (style.display === "none" || style.visibility === "hidden" || !element.getClientRects().length) return false;
          return Array.from(element.getClientRects()).some((rect) => rect.width > 0 && rect.height > 0);
        })
        .map((element) => [element.textContent, (element as HTMLInputElement).value, element.getAttribute("aria-label"), element.getAttribute("title")]
          .filter(Boolean).join(" ").replace(/\s+/g, " ").trim())
        .filter(Boolean);
    });
    return classifyLiveness({ status, requestedUrl: url, finalUrl, bodyText, applyControls });
  } catch (error) {
    return { result: "uncertain", code: "navigation_error", reason: `navigation error: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}` };
  }
}
