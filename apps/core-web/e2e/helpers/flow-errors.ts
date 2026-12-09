import type { Page } from '@playwright/test';

/** Collects console/page errors and failing purchase-invoice, inventory, unbilled-receipt and PO-receive/send/pdf/mark-as-sent responses of a flow.
 * `allowStatuses` lists statuses a test deliberately provokes (e.g. a mocked 422). */
export function trackFlowErrors(page: Page, options: { allowStatuses?: number[] } = {}) {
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
        /\/api\/purchase-orders\/[^/]+\/(receive|send|pdf|mark-as-sent)/.test(url)) &&
      res.status() >= 400 &&
      !options.allowStatuses?.includes(res.status())
    ) {
      failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`);
    }
  });
  return { consoleErrors, failedResponses };
}
