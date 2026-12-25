import { expect, type Locator, type Page } from '@playwright/test';

/** AUT-657: shared setup for the advisory screenshot suite in `e2e/visual/`. */

/** Every page is rendered at this instant, so relative dates ("vor 2 Tagen") and "today" markers never move. */
const FIXED_TIME = new Date('2026-06-15T09:00:00+02:00');

/** The e2e auth bypass has one fixed account; it is masked anyway so a different account never breaks a baseline. */
const MASKED_SELECTORS = ['time', '[data-slot="avatar"]', '[data-visual-mask]', '[role="status"][aria-live="polite"]'];

/**
 * Freezes the clock. The specs import `test` from `fixtures/test`, so a page that sends an API request without a mock fails with
 * the name of the request. No catch-all mock here: it would hide such a request, and it would win over the defaults of `AutoCorePage`.
 */
export async function prepareVisualPage(page: Page) {
  await page.clock.setFixedTime(FIXED_TIME);
}

/** Tall pages are captured whole, but never beyond this height. */
const MAX_PAGE_HEIGHT = 3000;

/** Repeats until the height no longer changes: a layout effect can still move content after the first resize. */
async function growViewportToPage(page: Page) {
  await expect(async () => {
    const viewport = page.viewportSize()!;
    const pageHeight = Math.min(await page.evaluate(() => document.documentElement.scrollHeight), MAX_PAGE_HEIGHT);
    if (pageHeight > viewport.height) await page.setViewportSize({ width: viewport.width, height: pageHeight });
    expect(pageHeight).toBeLessThanOrEqual(viewport.height);
  }).toPass();
}

/**
 * Waits for web fonts, spinners, skeletons and pending requests, then compares the page with its baseline.
 * With `wholePage` the viewport grows to the page height (a `fullPage` shot would stitch the fixed
 * sidebar and the sticky bars into the middle of the image).
 */
export async function expectVisualMatch(page: Page, name: string, options: { wholePage?: boolean; mask?: Locator[] } = {}) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.animate-spin, .animate-pulse')).toHaveCount(0);
  if (options.wholePage ?? true) await growViewportToPage(page);
  await expect(page).toHaveScreenshot(`${name}.png`, {
    mask: [...MASKED_SELECTORS.map((selector) => page.locator(selector)), ...(options.mask ?? [])],
  });
}
