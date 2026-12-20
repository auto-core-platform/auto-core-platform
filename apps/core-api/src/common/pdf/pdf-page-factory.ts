import type { Browser, Page } from 'playwright';
import { installPdfRendererRequestGuard } from './pdf-page-request-guard.js';

/**
 * Opens the page every PDF renderer must use: JavaScript is disabled (own
 * BrowserContext, closed together with the page) and only `data:` requests
 * pass the default-deny request guard.
 */
export async function openGuardedPdfPage(browser: Browser): Promise<Page> {
  const page = await browser.newPage({ javaScriptEnabled: false });
  try {
    await installPdfRendererRequestGuard(page);
  } catch (error) {
    await page.close().catch(() => undefined);
    throw error;
  }
  return page;
}
