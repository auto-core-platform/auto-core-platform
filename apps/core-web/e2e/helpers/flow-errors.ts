import type { Page } from '@playwright/test';

/** Collects console/page errors and failing purchase-invoice, inventory, unbilled-receipt and PO-receive responses of a flow. */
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
  page.on('pageerror', (err) => {
    consoleErrors.push(err.message);
  });
  page.on('response', (res) => {
    const url = res.url();
    if (
      (url.includes('/api/purchase-invoices') ||
        url.includes('/api/inventory') ||
        /\/api\/vendors\/[^/]+\/unbilled-receipts/.test(url) ||
        /\/api\/purchase-orders\/[^/]+\/receive/.test(url)) &&
      res.status() >= 400
    ) {
      failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`);
    }
  });
  return { consoleErrors, failedResponses };
}

/** Collects console errors, page errors and failed API responses of the flow. */
export function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

