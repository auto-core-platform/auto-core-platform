import { expect, test, type Page } from '@playwright/test'
import { DE_FINANCE } from './helpers/de-finance'
import { DE_SHELL } from './helpers/de-shell'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockPurchaseOrder, createMockVendor } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

/** AUT-2783: Teilebedarf is a menu entry with the number of open lines, and Cmd+K knows Fehlteile and Fehlmenge. */
const DESKTOP = { width: 1280, height: 900 }
const PHONE = { width: 375, height: 812 }
const PALETTE_PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'
const COUNT = 'parts-demand-open-count'

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const vendor = createMockVendor({ id: 'vendor-vw', name: 'Teile Nord', supportedBrands: [{ id: 7, name: 'VW' }] as never })

const line = (index: number) => ({
  workshopOrderId: `wo-${index}`,
  workshopOrderNumber: `WO-2026-000${index}`,
  workshopTaskId: `task-${index}`,
  workshopTaskLineItemId: `line-${index}`,
  itemNo: `BP-${index}`,
  description: `Bremsteil ${index}`,
  lineQuantity: '1',
  consumedQuantity: '0',
  activeCommitment: '0',
  shortageQuantity: '1',
  siteId: 'e2e-site-id',
  vehicleMake: index === 1 ? 'VW' : 'Audi',
  vehicleMakeBrandId: index === 1 ? 7 : null,
  plate: `W-100${index}UA`,
  scheduledStartAt: null,
  catalogItemId: `cat-${index}`,
  suggestedUnitCost: '42.50',
  freeQuantity: '0',
  reserveLocationId: null,
  openOrderQuantity: '0',
  openOrders: [],
  catalogItemBrandId: 7,
  catalogItemBrandName: 'VW',
  catalogItemUnit: 'pcs',
  otherSiteStock: [],
  openTransfers: [],
  vendorCosts: [],
  vendorHistory: [],
  brandHasVendor: true,
  suggestedVendorIds: [],
})

/** The shortage list answers with what is open now; ordering removes the ordered line. */
async function mockWorld(page: Page, options: { lines?: number; status?: number } = {}) {
  await ensureDefaultScopeContextHandshake(page)
  let open = Array.from({ length: options.lines ?? 2 }, (_, index) => line(index + 1))
  const requests: string[] = []
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/capped-count'), (route) => route.fulfill(json({ count: 0, isCapped: false })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) => route.fulfill(json(createMockListResponse([vendor]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/shortages'), (route) => {
    requests.push(route.request().url())
    if (options.status) return route.fulfill(json({ statusCode: options.status, message: 'failed' }, options.status))
    return route.fulfill(json({ data: open, meta: { total: open.length, page: 1, pageSize: 1, pageCount: 1 } }))
  })
  const po = createMockPurchaseOrder({ id: 'po-demand', order_number: 'PO-2026-0077', status: 'DRAFT', vendor_id: vendor.id, vendor, items: [] as never })
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-requisitions/order'), (route) => {
    const ordered = (route.request().postDataJSON() as { items: { workshopTaskLineItemId: string }[] }).items
    open = open.filter((item) => !ordered.some((entry) => entry.workshopTaskLineItemId === item.workshopTaskLineItemId))
    return route.fulfill(json(po, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-demand'), (route) => route.fulfill(json(po)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/vendor-vw/unbilled-receipts'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-orders/po-demand/receipts'), (route) => route.fulfill(json([])))
  return { requests }
}

const useRole = (page: Page, role: 'SALES' | 'ACCOUNTING') =>
  page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)

const navigation = (page: Page) => page.getByRole('navigation', { name: DE_SHELL.mainNavigation })
const entry = (page: Page) => navigation(page).getByRole('link', { name: /^Teilebedarf/ })
const ordersEntry = (page: Page) => navigation(page).getByRole('link', { name: 'Bestellungen', exact: true })

async function openPalette(page: Page, query: string) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill(query)
}

test.describe('AUT-2783: Teilebedarf in the menu and in Cmd+K', () => {
  test('WHEN parts staff order a line THEN the menu count matches the list and goes down', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockWorld(page)
    await useRole(page, 'SALES')
    await page.setViewportSize(DESKTOP)
    await page.goto('/purchase-orders')

    await expect(entry(page).getByTestId(COUNT)).toHaveText('2')
    await entry(page).click()
    await expect(page).toHaveURL(/\/purchase-orders\/shortages$/)
    await expect(page.getByTestId('shortage-row')).toHaveCount(2)
    await expect(entry(page)).toHaveAttribute('aria-current', 'page')
    await expect(ordersEntry(page)).not.toHaveAttribute('aria-current', 'page')
    await entry(page).scrollIntoViewIfNeeded()
    await testInfo.attach('parts-demand-menu-active-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    // The list opens by vendor with both lines proposed for Teile Nord and nothing ticked: order the first one only.
    await page.getByRole('checkbox', { name: 'BP-1 Bremsteil 1 auswählen' }).click()
    await page.getByRole('button', { name: `${DE_FINANCE.shortages.order} (1)`, exact: true }).click()

    await expect(page).toHaveURL(/\/purchase-orders\/po-demand$/)
    await expect(entry(page).getByTestId(COUNT)).toHaveText('1')
    await entry(page).scrollIntoViewIfNeeded()
    await testInfo.attach('parts-demand-count-after-order-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN parts staff open the menu on a phone THEN Teilebedarf is there with its count', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockWorld(page)
    await useRole(page, 'SALES')
    await page.setViewportSize(PHONE)
    await page.goto('/purchase-orders/shortages')
    await expect(page.getByTestId('shortage-row')).toHaveCount(2)
    await page.locator('[data-sidebar="trigger"]').click()

    await expect(entry(page).getByTestId(COUNT)).toHaveText('2')
    await entry(page).scrollIntoViewIfNeeded()
    expect((await entry(page).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)
    await testInfo.attach('parts-demand-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN nothing is open THEN the entry has no number', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockWorld(page, { lines: 0 })
    await useRole(page, 'SALES')
    await page.setViewportSize(DESKTOP)
    await page.goto('/purchase-orders/shortages')
    await expect(page.getByText(DE_FINANCE.shortages.empty)).toBeVisible()
    await expect(entry(page)).toBeVisible()
    await expect(page.getByTestId(COUNT)).toHaveCount(0)
    await entry(page).scrollIntoViewIfNeeded()
    await testInfo.attach('parts-demand-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the list cannot be loaded THEN the entry stays without a number', async ({ page }, testInfo) => {
    await mockWorld(page, { status: 500 })
    await useRole(page, 'SALES')
    await page.setViewportSize(DESKTOP)
    await page.goto('/purchase-orders/shortages')
    await expect(page.getByText(DE_FINANCE.shortages.loadFailed)).toBeVisible()
    await expect(entry(page)).toBeVisible()
    await expect(page.getByTestId(COUNT)).toHaveCount(0)
    await entry(page).scrollIntoViewIfNeeded()
    await testInfo.attach('parts-demand-load-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const term of ['Fehlteile', 'Fehlmenge']) {
    test(`WHEN parts staff search ${term} in Cmd+K THEN they reach Teilebedarf`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockWorld(page)
      await useRole(page, 'SALES')
      await page.setViewportSize(DESKTOP)
      await page.goto('/purchase-orders')
      await expect(entry(page)).toBeVisible()
      await openPalette(page, term)
      const option = page.getByRole('option', { name: /^Teilebedarf Lager/ })
      await expect(option).toBeVisible()
      await testInfo.attach(`parts-demand-cmdk-${term.toLowerCase()}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
      await option.click()
      await expect(page).toHaveURL(/\/purchase-orders\/shortages$/)
      expect(errors).toEqual([])
    })
  }

  test('WHEN Buchhaltung uses menu and Cmd+K THEN Teilebedarf is not offered and not requested', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { requests } = await mockWorld(page)
    await useRole(page, 'ACCOUNTING')
    await page.setViewportSize(DESKTOP)
    // A page of the role's own.
    await mockCursorList(page, { path: '/api/purchase-invoices', rows: [] })
    await mockPurchaseInvoiceSummary(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/capped-count'), (route) => route.fulfill(json({ count: 0, isCapped: false })))
    await page.goto('/purchase-bills')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(navigation(page).getByRole('link').first()).toBeVisible()
    await expect(entry(page)).toHaveCount(0)
    await testInfo.attach('parts-demand-hidden-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await openPalette(page, 'Fehlteile')
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('option', { name: /Teilebedarf/ })).toHaveCount(0)
    await testInfo.attach('parts-demand-cmdk-accounting-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(requests).toEqual([])
    expect(errors).toEqual([])
  })
})
