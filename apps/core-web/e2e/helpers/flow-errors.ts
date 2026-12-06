import type { Page } from '@playwright/test';

/** Collects console errors and failing purchase-invoice/inventory responses of a flow. */
export function trackFlowErrors(page: Page) {
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];
  page.on('console', (msg) => {
    // Resource-load errors of unmocked endpoints are not part of this flow;
    // failing purchase-invoice calls are tracked via failedResponses below.
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
      consoleErrors.push(msg.text());
    }
  });
  page.on('response', (res) => {
    if (
      (res.url().includes('/api/purchase-invoices') || res.url().includes('/api/inventory')) &&
      res.status() >= 400
    ) {
      failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`);
    }
  });
  return { consoleErrors, failedResponses };
}
