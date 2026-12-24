import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { json, mockEstimates, ORDER, PROVIDER_CASES, SITE, uid } from './utils/search-provider-cases';
import { mockWorkshopOrderPage } from './utils/workshop-order-page-mocks';
import { revealSettled } from './utils/reveal';

/**
 * AUT-2451: every search provider's hit opens the page of its own entity. The API is mocked; the hrefs are the
 * ones the providers build (apps/core-api/src/search/providers). Each case mocks the API of the
 * opened page with a payload that carries the hit's number, then asserts the page heading (or the matching row)
 * shows it, so the screenshot shows the entity and not a loading page.
 */


/** mechanic_task is TECH-only: its hit is opened with the mechanic session in mechanic-search.spec.ts (AUT-1495). */
test.describe('AUT-2451: every search provider opens its own entity', () => {
  for (const hit of PROVIDER_CASES) {
    test(`${hit.type}: activating "${hit.title}" opens ${hit.href}`, async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])));
      await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => {
        const group = { type: hit.type, results: [{ type: hit.type, id: hit.id, title: hit.title, subtitle: null, href: hit.href, score: 1, siteId: SITE }] };
        return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: `${JSON.stringify(group)}\n` });
      });
      if (['workshop_order', 'appointment', 'estimate'].includes(hit.type)) {
        const orderId = hit.type === 'appointment' ? uid(7) : ORDER;
        await mockWorkshopOrderPage(page, orderId, hit.type === 'appointment' ? 'WO-2026-0043' : 'WO-2026-0042');
        if (hit.type === 'estimate') await mockEstimates(page);
      }
      for (const [path, body] of hit.mocks) await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)));
      await page.addInitScript((flags) => Object.entries(flags).forEach(([key, value]) => window.localStorage.setItem(key, value)), hit.storage ?? {});
      await page.goto('/dashboard');
      await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible();
      await page.keyboard.press('ControlOrMeta+k');
      await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill(hit.title);
      await page.getByRole('option').filter({ hasText: hit.title }).first().click();

      await expect.poll(() => new URL(page.url()).pathname).toBe(hit.path);
      if (hit.query) expect(new URL(page.url()).searchParams.toString()).toBe(hit.query);
      // The opened page shows this entity's number or name, not a loading state or another record.
      const entity = hit.shows(page);
      await expect(entity).toBeVisible();
      // The screenshot must show the entity: scroll it in and check it is inside the viewport.
      await revealSettled(entity);
      await expect(entity).toBeInViewport();
      await testInfo.attach(`palette-provider-${hit.type}-opened-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
