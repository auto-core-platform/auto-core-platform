import { expect, test } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';

/**
 * AUT-2451: every search provider's hit opens the page of its own entity. The API is mocked; the hrefs are the
 * ones the providers build (apps/core-api/src/search/providers). A hit whose route carries the entity id must make
 * the opened page ask the API for exactly that entity; a hit that opens a list page must carry the number in the query.
 */

const SITE = 'a0000000-0000-4000-8000-000000000009';
const uid = (n: number) => `c${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;

type Case = { type: string; title: string; href: string; id: string; path: string; query?: string };

/** mechanic_task is TECH-only: its hit is opened with the mechanic session in mechanic-search.spec.ts (AUT-1495). */
const PROVIDER_CASES: Case[] = [
  { type: 'customer', title: 'Erika Musterfrau', id: uid(1), href: `/customers/${uid(1)}`, path: `/customers/${uid(1)}` },
  { type: 'vehicle', title: 'W-MUS1', id: uid(2), href: `/vehicles/${uid(2)}`, path: `/vehicles/${uid(2)}` },
  { type: 'stock_vehicle', title: 'STK-2026-0001', id: uid(3), href: `/vehicle-stock/${uid(3)}`, path: `/vehicle-stock/${uid(3)}` },
  { type: 'tyre_set', title: 'Winterräder T-1130QA', id: uid(4), href: `/workshop/tyre-storage/${uid(4)}`, path: `/workshop/tyre-storage/${uid(4)}` },
  { type: 'workshop_order', title: 'WO-2026-0042', id: uid(5), href: `/workshop/orders/${uid(5)}`, path: `/workshop/orders/${uid(5)}` },
  { type: 'appointment', title: 'WO-2026-0043', id: uid(7), href: `/workshop/orders/${uid(7)}`, path: `/workshop/orders/${uid(7)}` },
  { type: 'booking_request', title: 'IL-4WD1', id: uid(8), href: '/workshop/booking-requests?q=IL-4WD1', path: '/workshop/booking-requests', query: 'q=IL-4WD1' },
  { type: 'estimate', title: 'KV-2026-0018', id: uid(9), href: `/workshop/orders/${uid(5)}#estimate-version-2`, path: `/workshop/orders/${uid(5)}` },
  { type: 'sales_order', title: 'SO-2026-0001', id: uid(10), href: `/sales-orders/${uid(10)}`, path: `/sales-orders/${uid(10)}` },
  { type: 'vehicle_sale', title: 'VS-2026-0001', id: uid(11), href: `/vehicle-stock/sales/${uid(11)}`, path: `/vehicle-stock/sales/${uid(11)}` },
  { type: 'invoice', title: 'RE-2026-0012', id: uid(12), href: `/sales/invoices/${uid(12)}`, path: `/sales/invoices/${uid(12)}` },
  { type: 'credit_note', title: 'GS-2026-0001', id: uid(13), href: `/finance/credit-notes/${uid(13)}`, path: `/finance/credit-notes/${uid(13)}` },
  { type: 'legacy_open_item', title: 'RE-A-1001', id: uid(14), href: '/finance/legacy-open-items?search=RE-A-1001', path: '/finance/legacy-open-items', query: 'search=RE-A-1001' },
  { type: 'part', title: 'Bremsbelag BP 1', id: uid(15), href: `/inventory/${uid(15)}/ledger?sku=BP%201`, path: `/inventory/${uid(15)}/ledger`, query: 'sku=BP+1' },
  { type: 'labor_operation', title: 'Ölwechsel AW-100', id: uid(16), href: '/settings/labor', path: '/settings/labor' },
  { type: 'vendor', title: 'Teile Huber GmbH', id: uid(17), href: `/vendors/${uid(17)}`, path: `/vendors/${uid(17)}` },
  { type: 'purchase_order', title: 'PO-2026-0001', id: uid(18), href: `/purchase-orders/${uid(18)}`, path: `/purchase-orders/${uid(18)}` },
  { type: 'purchase_invoice', title: 'ER-2026-0001', id: uid(19), href: `/purchase-bills/${uid(19)}`, path: `/purchase-bills/${uid(19)}` },
  { type: 'stock_transfer', title: 'ST-2026-0001', id: uid(20), href: `/stock-transfers/${uid(20)}`, path: `/stock-transfers/${uid(20)}` },
  { type: 'inventory_count', title: 'IC-2026-0001', id: uid(21), href: `/inventory-counts/${uid(21)}`, path: `/inventory-counts/${uid(21)}` },
  { type: 'vehicle_notice', title: 'UIA-RC-77', id: 'UIA-RC-77', href: '/vehicles/open-campaigns?code=UIA-RC-77', path: '/vehicles/open-campaigns', query: 'code=UIA-RC-77' },
  { type: 'employee', title: 'Hans Mechaniker', id: uid(24), href: '/hr/employees', path: '/hr/employees' },
  { type: 'user', title: 'Anna Advisor', id: uid(25), href: '/settings/team', path: '/settings/team' },
  { type: 'legal_entity', title: 'Demo Workshop GmbH', id: uid(26), href: '/settings/legal-entities', path: '/settings/legal-entities' },
  { type: 'site', title: 'Standort Wien', id: uid(27), href: '/settings/sites', path: '/settings/sites' },
];

test.describe('AUT-2451: every search provider opens its own entity', () => {
  for (const hit of PROVIDER_CASES) {
    test(`${hit.type}: activating "${hit.title}" opens ${hit.href}`, async ({ page }, testInfo) => {
      const apiPaths: string[] = [];
      page.on('request', (request) => {
        const { pathname } = new URL(request.url());
        if (pathname.startsWith('/api/')) apiPaths.push(pathname);
      });
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
      await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => {
        const group = { type: hit.type, results: [{ type: hit.type, id: hit.id, title: hit.title, subtitle: null, href: hit.href, score: 1, siteId: SITE }] };
        return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: `${JSON.stringify(group)}\n` });
      });
      await page.goto('/dashboard');
      await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible();
      await page.keyboard.press('ControlOrMeta+k');
      await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill(hit.title);
      await page.getByRole('option').filter({ hasText: hit.title }).first().click();

      await expect.poll(() => new URL(page.url()).pathname).toBe(hit.path);
      if (hit.query) expect(new URL(page.url()).searchParams.toString()).toBe(hit.query);
      // Never the not-found page, and a detail route asks the API for exactly the entity that was named.
      await expect(page.getByText(/nicht gefunden|404/i).first()).toBeHidden();
      if (hit.path.includes(hit.id)) {
        await expect.poll(() => apiPaths.some((path) => path.includes(hit.id))).toBe(true);
      }
      await testInfo.attach(`palette-provider-${hit.type}-opened-de-1280`, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
});
