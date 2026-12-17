import { test, expect, type Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { expectNoPageScroll } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';
import { createMockListResponse, createMockPurchaseOrder, createMockVendor } from './utils/mock-factories';
import deFinance from '../../../locales/de/finance.json' with { type: 'json' };

/** AUT-2558: order history and receipts show the display name, never an e-mail address. */
const HISTORY = deFinance.purchaseOrders.detail.history;
const PO = createMockPurchaseOrder({ id: 'po-actors', order_number: 'PO-2026-0201', status: 'SENT', vendor: createMockVendor({ id: 'vendor-a', name: 'Nordteile' }) });

const event = (id: string, type: string, actor: { userId: string | null; name: string | null; isSystem: boolean } | null) => ({
  id,
  type,
  occurredAt: '2026-12-10T08:00:00.000Z',
  from: null,
  to: null,
  itemId: null,
  itemLabel: null,
  actor,
});

async function mockOrder(page: Page, events: unknown[], receipts: unknown[]) {
  await ensureDefaultScopeContextHandshake(page);
  const empty = (route: { fulfill: (options: { json: unknown }) => Promise<void> }) => route.fulfill({ json: [] });
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), empty);
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), empty);
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([]) }));
  await page.route(/\/api\/vendors\/[^/]+\/unbilled-receipts/, empty);
  await page.route(/\/api\/purchase-orders\/[^/]+\/receipts/, (route) => route.fulfill({ json: receipts }));
  await page.route(/\/api\/purchase-orders\/[^/]+\/history/, (route) => route.fulfill({ json: { data: events, nextCursor: null } }));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-orders/${PO.id}`), (route) => route.fulfill({ json: PO }));
}

const receipt = (id: string, receivedBy: { id: string; name: string | null } | null) => ({
  id,
  delivery_note_number: `LS-${id}`,
  received_on: '2026-12-11',
  note: null,
  received_by: receivedBy,
  createdAt: '2026-12-11T09:00:00.000Z',
  lines: [],
});

test.describe('AUT-2558: purchase order history and receipts show names only', () => {
  for (const width of [375, 1280]) {
    test(`${width}px: WHEN the actor has a name THEN the history and the receipts show it, never an e-mail`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width, height: 900 });
      await mockOrder(page, [event('e1:0', 'ORDER_SENT', { userId: 'u1', name: 'Anna Huber', isSystem: false })], [receipt('r1', { id: 'u1', name: 'Anna Huber' })]);
      await page.goto(`/purchase-orders/${PO.id}`);

      const entry = page.getByTestId('purchase-order-history-entry').first();
      await expect(entry).toContainText('Anna Huber');
      const card = page.getByTestId('purchase-order-history-card');
      expect(await card.textContent()).not.toContain('@');
      const receipts = page.getByTestId('purchase-order-receipts');
      await expect(receipts).toContainText('Anna Huber');
      expect(await receipts.textContent()).not.toContain('@');
      if (width < 600) await expectNoPageScroll(page);
      await card.scrollIntoViewIfNeeded();
      await testInfo.attach(`purchase-order-history-name-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  }

  test('375px: WHEN the actor has no name THEN a neutral text shows, never an e-mail', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 375, height: 900 });
    await mockOrder(page, [event('e2:0', 'ORDER_SENT', { userId: 'gone', name: null, isSystem: false })], [receipt('r2', { id: 'gone', name: null }), receipt('r3', null)]);
    await page.goto(`/purchase-orders/${PO.id}`);

    await expect(page.getByTestId('purchase-order-history-entry').first()).toContainText(HISTORY.unknownActor);
    const receipts = page.getByTestId('purchase-order-receipts');
    await expect(receipts).toContainText(HISTORY.unknownActor);
    await expect(receipts).toContainText(HISTORY.system);
    expect(await page.getByTestId('purchase-order-history-card').textContent()).not.toContain('@');
    expect(await receipts.textContent()).not.toContain('@');
    await expectNoPageScroll(page);
    await page.getByTestId('purchase-order-history-card').scrollIntoViewIfNeeded();
    await testInfo.attach('purchase-order-history-removed-user-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
});
