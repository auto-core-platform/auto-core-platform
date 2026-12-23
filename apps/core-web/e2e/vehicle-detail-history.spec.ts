import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-3635: a vehicle with more than 20 orders and invoices. The API is mocked: the history page
 * holds only newer invoiced orders, the open WO-2026-0001 is older than all of them.
 */

const holder = createMockCustomer({ id: 'cust-old', first_name: 'Elisabeth', last_name: 'Wagner' })
const newHolder = createMockCustomer({ id: 'cust-new', first_name: 'Anna', last_name: 'Alpin' })

const order = (n: number, status = 'INVOICED') => ({
  id: `wo-${n}`,
  order_number: `WO-2026-${String(n).padStart(4, '0')}`,
  status,
  createdAt: new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString(),
  customer_id: holder.id,
  tasks: [],
})
const invoice = (n: number) => ({
  id: `inv-${n}`,
  invoice_number: `RE-2026-${String(n).padStart(4, '0')}`,
  status: 'PAID',
  date: '2026-04-01T10:00:00.000Z',
  total_gross: '100',
})
const range = <T,>(from: number, count: number, make: (n: number) => T) => Array.from({ length: count }, (_, i) => make(from + i))

const OPEN_ORDERS = [order(27, 'IN_PROGRESS'), order(26, 'INTAKE'), order(1, 'IN_PROGRESS')]
const meta = (page: number, totalCount: number) => ({
  page,
  pageSize: 20,
  totalCount,
  pageCount: Math.ceil(totalCount / 20),
  hasMore: page * 20 < totalCount,
})

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function mockVehicle(page: Page, { empty = false, failPageTwo = false } = {}) {
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/vehicles/veh-3635/notices']) await mockJson(page, path, [])
  await mockJson(page, '/api/vehicles/veh-3635/parties', { data: [], suggested_bill_to: null })
  await mockJson(page, '/api/vehicles/veh-3635/inspection-records', [])
  await mockJson(page, '/api/vehicles/veh-3635/pickerl-open-order', null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await mockJson(page, '/api/tyre-sets/by-vehicle/veh-3635', [])
  await mockJson(page, '/api/tyre-sets/by-customer/cust-old', [])
  await mockJson(page, '/api/customers', { data: [newHolder], total: 1, page: 1, pageSize: 10 })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/vehicles\/veh-3635(\?.*)?$/), (route) => {
    const second = new URL(route.request().url()).searchParams.get('historyPage') === '2'
    if (second && failPageTwo) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    const historyPage = second ? 2 : 1
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...createMockVehicleListItem({ id: 'veh-3635', plate: 'W-3635UA', make: 'Audi', model: 'A4', year: 2019 }),
        customer: holder,
        sales_orders: [],
        open_sales_orders: [],
        workshop_orders: empty ? [] : second ? [...range(3, 5, (n) => order(n)), order(2), OPEN_ORDERS[2]] : [OPEN_ORDERS[0], OPEN_ORDERS[1], ...range(8, 18, (n) => order(n))],
        open_workshop_orders: empty ? [] : OPEN_ORDERS,
        workshop_orders_meta: meta(historyPage, empty ? 0 : 27),
        invoices: empty ? [] : second ? range(21, 12, invoice) : range(1, 20, invoice),
        invoices_meta: meta(historyPage, empty ? 0 : 32),
      }),
    })
  })
  await page.goto('/vehicles/veh-3635')
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name })

async function attach(page: Page, name: string) {
  return test.info().attach(name, { body: await page.getByRole('tabpanel').screenshot(), contentType: 'image/png' })
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  const { width } = viewport
  test.describe(`Vehicle record history (AUT-3635) ${width}px`, () => {
    test.use({ viewport })

    test('WHEN the vehicle has more than 20 newer orders THEN the older open order is active', async ({ page }) => {
      const errors = trackErrors(page)
      await mockVehicle(page)

      await expect(page.getByRole('link', { name: /WO-2026-0001/ })).toBeVisible()
      // Negative: invoiced orders of the history page are not active orders.
      await expect(page.getByRole('link', { name: /WO-2026-0008/ })).toHaveCount(0)
      await expectNoPageScroll(page)
      await attach(page, `vehicle-active-orders-old-open-de-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN the holder changes THEN the dialog names every open order', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockVehicle(page)
      await page.getByRole('button', { name: deVehicles.detail.changeCustomer }).first().click()
      const dialog = page.getByRole('dialog', { name: deVehicles.detail.changeCustomerDialog.title })
      await dialog.getByRole('combobox').click()
      await page.getByRole('option', { name: /Alpin/ }).click()

      const notice = dialog.getByRole('status').filter({ hasText: 'bisherigen Halter' })
      await expect(notice).toContainText('3 offene Vorgänge bleiben beim bisherigen Halter')
      await expect(notice.getByRole('link', { name: 'WO-2026-0001' })).toBeVisible()
      await testInfo.attach(`vehicle-holder-change-3-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    for (const history of [
      { slug: 'service-orders', tabName: deVehicles.detail.tabs.serviceOrders, kind: 'orders', first: '20 von 27 Aufträgen', all: '27 von 27 Aufträgen', oldest: /WO-2026-0002/ },
      { slug: 'invoices', tabName: deVehicles.detail.tabs.invoiceHistory, kind: 'invoices', first: '20 von 32 Rechnungen', all: '32 von 32 Rechnungen', oldest: /RE-2026-0032/ },
    ]) {
      test(`WHEN there are older ${history.slug} THEN the total shows and they load`, async ({ page }) => {
        const errors = trackErrors(page)
        await mockVehicle(page)
        await tab(page, history.tabName).click()
        const counter = page.getByTestId(`vehicle-${history.kind}-count`)
        await expect(counter).toHaveText(history.first)
        const loadMore = page.getByRole('button', { name: deVehicles.detail.history.loadMore })
        await loadMore.scrollIntoViewIfNeeded()
        expect((await loadMore.boundingBox())!.height).toBeGreaterThanOrEqual(width < 640 ? 44 : 36)
        await expectNoPageScroll(page)
        await attach(page, `vehicle-${history.slug}-first-page-de-${width}`)

        await loadMore.click()
        await expect(counter).toHaveText(history.all)
        await expect(page.getByRole('link', { name: history.oldest })).toBeVisible()
        await expect(loadMore).toHaveCount(0)
        await attach(page, `vehicle-${history.slug}-all-loaded-de-${width}`)
        expect(errors).toEqual([])
      })
    }

    test('WHEN loading older invoices fails THEN an error shows and the button stays', async ({ page }, testInfo) => {
      await mockVehicle(page, { failPageTwo: true })
      await tab(page, deVehicles.detail.tabs.invoiceHistory).click()
      const loadMore = page.getByRole('button', { name: deVehicles.detail.history.loadMore })
      await loadMore.click()

      const alert = page.getByRole('alert').filter({ hasText: deVehicles.detail.history.invoicesLoadFailed })
      await expect(alert).toBeVisible()
      await expect(loadMore).toBeEnabled()
      // Centre it, so the phone bottom bar does not cover the message.
      await alert.evaluate((node) => node.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`vehicle-invoices-load-failed-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the vehicle has no history THEN the empty states show without a counter', async ({ page }) => {
      const errors = trackErrors(page)
      await mockVehicle(page, { empty: true })
      await expect(page.getByText(deVehicles.detail.tables.noActiveOrders)).toBeVisible()
      await tab(page, deVehicles.detail.tabs.serviceOrders).click()
      await expect(page.getByText(deVehicles.detail.tables.noServiceOrders)).toBeVisible()
      await expect(page.getByTestId('vehicle-orders-count')).toHaveCount(0)
      await expect(page.getByRole('button', { name: deVehicles.detail.history.loadMore })).toHaveCount(0)
      await attach(page, `vehicle-history-empty-de-${width}`)
      expect(errors).toEqual([])
    })
  })
}
