import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson } from './helpers/quick-register'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { openListMenu } from './utils/list-menu'

/**
 * AUT-2724: page buttons are registry actions (also in Strg+K) or real links. The API is mocked; the session is
 * the e2e ADMIN unless a test switches the role.
 */

const PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'
const list = deWorkshop.orders.list
const SAVE_VIEW = 'Als Seitenleisten-Ansicht speichern'
const ADD_TO_DASHBOARD = 'Zum Dashboard hinzufügen'
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]

async function mockOrderList(page: Page) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill({ json: { count: 0, isCapped: false } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ json: createMockListResponse([]) }),
  )
}

const main = (page: Page) => page.locator('#main-content')

async function openPalette(page: Page) {
  await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  const input = page.getByPlaceholder(PLACEHOLDER)
  await expect(input).toBeVisible()
  return input
}

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2724 registry parity at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN the order list opens THEN the pick queue is a real link and "Auftrag" is in Strg+K and opens the intake dialog', async ({ page }, testInfo) => {
      await mockOrderList(page)
      await new AutoCorePage(page, list.newOrder).navigate('/workshop/orders')

      await expect(main(page).getByRole('link', { name: list.partsPickQueue })).toHaveAttribute('href', '/workshop/pick-list')
      await openPalette(page)
      const entry = page.getByRole('option', { name: list.newOrder, exact: true })
      await expect(entry).toBeVisible()
      await testInfo.attach(`registry-parity-order-list-palette-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await entry.click()
      await expect(page.getByRole('dialog', { name: deWorkshop.orderIntake.title })).toBeVisible()
      await testInfo.attach(`registry-parity-order-list-intake-open-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the order list opens THEN "Ansicht speichern" and "Zum Dashboard hinzufügen" are in Strg+K and the first opens its name dialog', async ({ page }, testInfo) => {
      await mockOrderList(page)
      await new AutoCorePage(page, list.newOrder).navigate('/workshop/orders')

      await openListMenu(page)
      await expect(main(page).getByRole('button', { name: /Als Seitenleisten-Ansicht/ })).toBeVisible()
      await expect(main(page).getByRole('button', { name: ADD_TO_DASHBOARD })).toBeVisible()
      await openPalette(page)
      await expect(page.getByRole('option', { name: ADD_TO_DASHBOARD, exact: true })).toBeVisible()
      const save = page.getByRole('option', { name: SAVE_VIEW, exact: true })
      await expect(save).toBeVisible()
      await save.click()
      await expect(page.getByRole('dialog')).toBeVisible()
      if (viewport.width < 768) await expectNoPageScroll(page)
      await testInfo.attach(`registry-parity-order-list-save-view-dialog-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the member may not create orders THEN neither the button nor the Strg+K entry is offered', async ({ page }, testInfo) => {
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
      await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
        route.fulfill({
          json: {
            userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: 'ACCOUNTING', activeSiteId: 'site-1',
            defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
            memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ACCOUNTING' }],
          },
        }),
      )
      await mockOrderList(page)
      await page.goto('/workshop/orders')

      await expect(main(page).getByRole('link', { name: list.partsPickQueue })).toBeVisible()
      await expect(main(page).getByRole('button', { name: list.newOrder, exact: true })).toHaveCount(0)
      await openPalette(page)
      await expect(page.getByRole('option', { name: list.newOrder, exact: true })).toHaveCount(0)
      await testInfo.attach(`registry-parity-order-list-accounting-no-create-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a new purchase bill is open THEN back and cancel are links to the list and "Entwurf anlegen" and "Position hinzufügen" are in Strg+K', async ({ page }, testInfo) => {
      await mockJson(page, '/api/me/sites', [])
      await mockJson(page, '/api/saved-views', [])
      await mockJson(page, '/api/brands', [])
      await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
        route.fulfill({ json: createMockListResponse([createMockVendor({ id: 'v-1', name: 'Teile GmbH' })]) }),
      )
      await new AutoCorePage(page, deFinance.actions.createDraft).navigate('/purchase-bills/new')

      await expect(main(page).getByRole('link', { name: deFinance.actions.back })).toHaveAttribute('href', '/purchase-bills')
      await expect(main(page).getByRole('link', { name: deFinance.actions.cancel })).toHaveAttribute('href', '/purchase-bills')
      await expect(page.getByRole('button', { name: deFinance.actions.createDraft })).toBeVisible()
      await openPalette(page)
      await expect(page.getByRole('option', { name: deFinance.actions.createDraft, exact: true })).toBeVisible()
      await expect(page.getByRole('option', { name: deFinance.purchaseBills.form.addLineAction, exact: true })).toBeVisible()
      await testInfo.attach(`registry-parity-bill-new-palette-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the purchase bill list opens THEN "Rechnung" is a link to the create page', async ({ page }, testInfo) => {
      await mockJson(page, '/api/me/sites', [])
      await mockJson(page, '/api/saved-views', [])
      await mockCursorList(page, {
        path: '/api/purchase-invoices',
        rows: [createMockPurchaseBill({ id: 'bill-1', vendor_invoice_number: 'ER-1', status: 'POSTED' })],
        unpaged: 'offset',
      })
      await new AutoCorePage(page, deFinance.purchaseBills.list.create).navigate('/purchase-bills')

      const create = main(page).getByRole('link', { name: deFinance.purchaseBills.list.create, exact: true })
      await expect(create).toHaveAttribute('href', '/purchase-bills/new')
      await testInfo.attach(`registry-parity-bills-list-create-link-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await create.click()
      await expect(page).toHaveURL(/\/purchase-bills\/new$/)
    })
  })
}
