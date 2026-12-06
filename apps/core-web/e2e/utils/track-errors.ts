import type { Page } from '@playwright/test';

/** Collects console errors, page errors, failed requests and API answers >= 400; assert `toEqual([])` at the end of a flow. */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/')) errors.push(`${response.status()}: ${response.url()}`);
  });
  return errors;
}
