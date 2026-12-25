import type { Page } from '@playwright/test';
import { cancelledByNavigation } from './cancelled-by-navigation';

/** `expected` whitelists one API answer (status + URL suffix) and the browser console line it causes. */
export type ExpectedApiError = { status: number; urlSuffix: string };

/** Collects console errors, page errors, failed requests and API answers >= 400; assert `toEqual([])` at the end of a flow. */
export function trackErrors(page: Page, expected?: ExpectedApiError) {
  const errors: string[] = [];
  const isCancelled = cancelledByNavigation(page);
  page.on('console', (message) => {
    if (message.type() === 'error' && !(expected && message.text().includes(`status of ${expected.status}`)))
      errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    // Headless Chromium has no PDF viewer, so it aborts a frame that opens a PDF object URL.
    if (request.url().startsWith('blob:') && request.resourceType() === 'document') return;
    if (!isCancelled(request)) errors.push(`requestfailed: ${request.url()}`);
  });
  page.on('response', (response) => {
    const isExpected = expected && response.status() === expected.status && response.url().endsWith(expected.urlSuffix);
    if (response.status() >= 400 && response.url().includes('/api/') && !isExpected)
      errors.push(`${response.status()}: ${response.url()}`);
  });
  return errors;
}
