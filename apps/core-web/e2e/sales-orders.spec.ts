import { test, expect, type Locator, type Page } from './fixtures/test'
import { openLineMenu, removeLine } from './utils/sales-order-more-menu'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  createMockCreditNote,
  createMockCustomer,
  createMockInventoryItem,
  createMockInvoiceCreditContext,
  createMockListResponse,
  createMockSalesOrder,
} from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { ensureDefaultScopeContextHandshake, mockScopeContextHandshake } from './utils/scope-context-handshake'
import { heightOf } from './utils/height-of'
import { settledBoxes } from './utils/settled-boxes'
import { pageOverflow } from './utils/phone-layout'
import { expectPaletteActions } from './utils/palette'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import { mockSalesOrderSurroundings } from './utils/mock-sales-order-surroundings'
import { RecordPagePOM } from './pom/RecordPagePOM'

test.beforeEach(({ page }) => mockSalesOrderSurroundings(page))

async function expectTouchSize(target: Locator) {
  await expect.poll(heightOf(target)).toBeGreaterThanOrEqual(44)
  await expect.poll(async () => Math.round((await target.boundingBox())?.width ?? 0)).toBeGreaterThanOrEqual(44)
}

const rightEdgeOf = (target: Locator) => async () => {
  const box = await target.boundingBox()
  return box ? box.x + box.width : Infinity
}

/** Mirrors DOCUMENT_AUTOSAVE_DEBOUNCE_MS (not importable into the e2e runner). */
const AUTOSAVE_DEBOUNCE_MS = 750
const PHONE = { width: 375, height: 812 }

test.describe('Sales orders delete (AUT-933)', () => {
  test.use({ viewport: PHONE })

  test('delete via sheet at 375px', async ({ page }) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/capped-count'), (route) => route.fulfill({ json: { count: 0, isCapped: false } }))
    const order = createMockSalesOrder({ id: 'so-phone-1', order_number: 'SO-2026-0901', status: 'DRAFT' })
    let deleted = false

    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(createMockListResponse([order])),
        })
        return
      }
      await route.continue()
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-phone-1'), async (route) => {
      if (route.request().method() === 'DELETE') {
        deleted = true
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        return
      }
      await route.continue()
    })

    await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')

    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-0901' })
    await expect(row).toBeVisible()

    const trigger = row.getByRole('button', {
      name: deCommon.dataTable.rowActions,
    })
    await expectTouchSize(trigger)

    await trigger.click()
    await page.getByRole('menuitem', { name: deSales.shared.delete }).click()

    const dialog = page.getByRole('alertdialog')
    const cancelButton = dialog.getByRole('button', { name: deCommon.actions.cancel })
    const confirmButton = dialog.getByRole('button', { name: deSales.shared.delete, exact: true })
    for (const button of [cancelButton, confirmButton]) {
      await expectTouchSize(button)
    }

    await confirmButton.click()

    await expect.poll(() => deleted).toBe(true)
  })
})

/** Collects what the AUT-1628 acceptance criterion "no new console or network errors" forbids. */
function collectFlowErrors(page: Page, apiPattern = /\/api\/sales-orders/) {
  const errors: string[] = []
  page.on('console', (message) => {
    // Resource-load errors of unmocked, unrelated endpoints are covered by the response check below.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (res) => {
    if (apiPattern.test(res.url()) && res.status() >= 400) errors.push(`${res.request().method()} ${res.url()} ${res.status()}`)
  })
  return errors
}

test.describe('Sales orders list after mutations (AUT-1628)', () => {
  test('deleted order leaves the cursor list and the count without a reload', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    const rows = [
      createMockSalesOrder({ id: 'so-keep', order_number: 'SO-2026-1201', status: 'DRAFT' }),
      createMockSalesOrder({ id: 'so-gone', order_number: 'SO-2026-1202', status: 'DRAFT' }),
    ]
    const details = [...rows]
    await mockCursorList(page, { path: '/api/sales-orders', rows })
    // Hovering a row (the row-actions click, or the row that slides under the pointer after the delete)
    // prefetches its detail (AUT-875); unmocked, that GET returned a 502 whenever it landed before the last check.
    await page.route(/\/api\/sales-orders\/so-(keep|gone)(\?.*)?$/, async (route) => {
      const id = new URL(route.request().url()).pathname.split('/').pop()
      if (route.request().method() === 'GET') {
        await route.fulfill({ json: details.find((order) => order.id === id) })
        return
      }
      if (route.request().method() === 'DELETE' && id === 'so-gone') {
        rows.splice(1, 1)
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        return
      }
      await route.fallback()
    })

    await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
    const gone = page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-1202' })
    await expect(gone).toBeVisible()
    await expect(page.getByText('2 Treffer')).toBeVisible()

    await gone.getByRole('button', { name: deCommon.dataTable.rowActions }).click()
    await page.getByRole('menuitem', { name: deSales.shared.delete }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.shared.delete, exact: true }).click()

    await expect(gone).toHaveCount(0)
    await expect(page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-1201' })).toBeVisible()
    await expect(page.getByText('1 Treffer')).toBeVisible()
    await testInfo.attach('sales-order-list-after-delete-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console and network errors').toEqual([])
  })

  test('list shows the new status after creating the invoice and going back', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    // The detail page edits the lines until the invoice exists, so the order needs a complete line.
    const draft = {
      ...createMockSalesOrder({ id: 'so-invoice', order_number: 'SO-2026-1301', status: 'DRAFT' }),
      items: [{ id: 'line-1', description: 'Ölfilter', quantity: '1', unit_price: '18.00', total: '18.00', tax_rate: 20, picked_quantity: '0' }],
      invoice: null,
    }
    let invoiceCreated = false
    const rows = [draft]
    await mockCursorList(page, { path: '/api/sales-orders', rows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${draft.id}`), (route) =>
      route.fulfill({ json: { ...draft, status: invoiceCreated ? 'CONFIRMED' : 'DRAFT' } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${draft.id}/create-invoice`), async (route) => {
      invoiceCreated = true
      await route.fulfill({ status: 201, json: { id: 'inv-1301', status: 'DRAFT', items: [] } })
    })

    await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
    const row = page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-1301' })
    await expect(row).toContainText(deEnums.status.DRAFT)

    await row.getByText('SO-2026-1301').click()
    await new RecordPagePOM(page).run('salesOrder.createInvoice')
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.orders.detail.createInvoice }).click()
    await expect.poll(() => invoiceCreated).toBe(true)

    // Browser back to the list (client-side, no reload).
    await page.goBack()
    await expect(row).toContainText(deEnums.status.CONFIRMED)
    await testInfo.attach('sales-order-list-after-invoice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors, 'console and network errors').toEqual([])
  })
})

test.describe('Sales order INVOICED label (AUT-1635)', () => {
  for (const [language, enums, sales] of [['de', deEnums, deSales], ['en', enEnums, enSales]] as const) {
    test(`WHEN an invoiced order is viewed in ${language} THEN list badge, filter chip and detail use one word`, async ({ page }, testInfo) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
      const errors = collectFlowErrors(page)
      const invoiced = createMockSalesOrder({ id: 'so-invoiced', order_number: 'SO-2026-7', status: 'INVOICED' })
      await mockCursorList(page, { path: '/api/sales-orders', rows: [invoiced] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill({ json: createMockListResponse([]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${invoiced.id}`), (route) =>
        route.fulfill({ json: { ...invoiced, invoice: null } }),
      )

      await page.goto('/sales-orders')
      const row = page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-7' })
      await expect(row).toContainText(enums.status.INVOICED)
      await expect(page.getByTestId('sales-order-quick-filter-INVOICED')).toContainText(enums.status.INVOICED)
      await testInfo.attach(`sales-order-invoiced-list-${language}-1280`, { body: await page.screenshot(), contentType: 'image/png' })

      await row.getByText('SO-2026-7').click()
      await expect(page.getByRole('heading', { level: 1, name: 'SO-2026-7' })).toBeVisible()
      // The status says it once: no disabled button and no line above the table repeat it (AUT-4719).
      await expect(page.locator('main').getByText(enums.status.INVOICED, { exact: true })).toHaveCount(1)
      await expect(page.getByText(sales.orders.detail.lockedTitle)).toHaveCount(0)
      await testInfo.attach(`sales-order-invoiced-detail-${language}-1280`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors, 'console and network errors').toEqual([])
    })
  }
})

const CARD_DATE = '2026-03-15T10:00:00.000Z'
const CARD_DATE_LABEL = '15.03.2026'

test.describe('Sales orders infinite list (AUT-944)', () => {
  test('card date and vehicle at 375px', async ({ page }, testInfo) => {
    const rows = [
      createMockSalesOrder({
        id: 'so-plate',
        order_number: 'SO-2026-1001',
        createdAt: CARD_DATE,
        vehicle: { id: 'veh-1', make: 'Skoda', model: 'Octavia', year: 2020, plate: 'W-1001' },
      }),
      createMockSalesOrder({
        id: 'so-make',
        order_number: 'SO-2026-1002',
        createdAt: CARD_DATE,
        vehicle: { id: 'veh-2', make: 'VW', model: 'Golf', year: 2018, plate: '' },
      }),
      createMockSalesOrder({
        id: 'so-date',
        order_number: 'SO-2026-1003',
        createdAt: CARD_DATE,
        vehicle: null,
      }),
    ]
    await mockCursorList(page, { path: '/api/sales-orders', rows })

    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
    const desktopRow = page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-1001' })
    await expect(desktopRow.getByText(CARD_DATE_LABEL)).toBeVisible()
    await expect(desktopRow.getByText('W-1001 · Skoda Octavia')).toBeVisible()
    await testInfo.attach('sales-orders-card-date-vehicle-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    const plateCard = page.locator('li[data-table-row="true"]').filter({ hasText: 'SO-2026-1001' })
    const makeCard = page.locator('li[data-table-row="true"]').filter({ hasText: 'SO-2026-1002' })
    const dateCard = page.locator('li[data-table-row="true"]').filter({ hasText: 'SO-2026-1003' })
    await expect(plateCard.getByText(`${CARD_DATE_LABEL} · W-1001`)).toBeVisible()
    await expect(makeCard.getByText(`${CARD_DATE_LABEL} · VW Golf`)).toBeVisible()
    await expect(dateCard.getByText(CARD_DATE_LABEL, { exact: true })).toBeVisible()
    await expect(dateCard.getByText('·')).toHaveCount(0)
    for (const card of [plateCard, makeCard, dateCard]) {
      const target = card.locator('[data-row-primary]')
      await expect(target).toBeVisible()
      await expect.poll(heightOf(target)).toBeGreaterThanOrEqual(44)
      await expect.poll(rightEdgeOf(target)).toBeLessThanOrEqual(375)
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-orders-card-date-vehicle-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 320, height: 700 })
    await expect(plateCard.getByText(`${CARD_DATE_LABEL} · W-1001`)).toBeVisible()
    const narrow = plateCard.locator('[data-row-primary]')
    await expect.poll(heightOf(narrow)).toBeGreaterThanOrEqual(44)
    await expect.poll(rightEdgeOf(narrow)).toBeLessThanOrEqual(320)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  })

  test('infinite next block', async ({ page }, testInfo) => {
    const rows = Array.from({ length: 60 }, (_, index) =>
      createMockSalesOrder({
        id: `so-infinite-${index}`,
        order_number: `SO-2026-${String(1000 + index)}`,
        createdAt: CARD_DATE,
      }),
    )
    const requests = await mockCursorList(page, { path: '/api/sales-orders', rows })

    for (const viewport of [
      { width: 1280, height: 800, shot: 'sales-orders-infinite-next-block-de-1280' },
      { width: 375, height: 812, shot: 'sales-orders-infinite-next-block-de-375' },
    ]) {
      const startedAt = requests.list.length
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
      const row = viewport.width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')
      await expect(row.first()).toBeVisible()
      await expect(page.getByTestId('data-table-count')).toHaveText('60 Treffer')
      const thisVisit = () => requests.list.slice(startedAt)
      const firstBlock = thisVisit().find((url) => !url.searchParams.has('cursor'))
      expect(Object.fromEntries(firstBlock?.searchParams ?? [])).toMatchObject({ pagination: 'cursor', limit: '50' })
      expect(firstBlock?.searchParams.has('page')).toBe(false)
      expect(firstBlock?.searchParams.has('pageSize')).toBe(false)
      await expect(page.getByRole('combobox', { name: deCommon.dataTable.rowsPerPageAria })).toHaveCount(0)

      const loadMore = page.getByRole('button', { name: deCommon.dataTable.infinite.loadMore })
      await expect(loadMore).toBeVisible()
      if (viewport.width < 768) await expect.poll(heightOf(loadMore)).toBeGreaterThanOrEqual(44)

      await expect(async () => {
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight)
          const scroller = document.querySelector('table')?.parentElement
          if (scroller) scroller.scrollTop = scroller.scrollHeight
        })
        expect(thisVisit().some((url) => url.searchParams.get('cursor') === 'offset:50')).toBe(true)
      }).toPass()
      await expect(page.getByTestId('data-table-announcement')).toHaveText(
        deCommon.dataTable.infinite.endReached_other.replace('{{count}}', '60'),
      )
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(viewport.shot, { body: await page.screenshot(), contentType: 'image/png' })
    }
  })
})

test.describe('Sales order editor save (AUT-1202)', () => {
  test.use({ viewport: PHONE })

  test('editor keeps line ids across autosaves at 375px', async ({ page }, testInfo) => {
    const customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Ada', last_name: 'Lovelace' })
    const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 })
    const createBodies: Array<Record<string, unknown>> = []
    const patchBodies: Array<{ items: Array<Record<string, unknown>> }> = []
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-edit-1', order_number: 'SO-2026-0600', status: 'DRAFT', customer }),
      items: [{ id: 'line-1' }],
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([customer]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      if (route.request().method() === 'POST') {
        createBodies.push(route.request().postDataJSON())
        await route.fulfill({ status: 201, json: saved() })
        return
      }
      await route.fulfill({ json: createMockListResponse([]) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-edit-1'), async (route) => {
      if (route.request().method() === 'PATCH') {
        patchBodies.push(route.request().postDataJSON())
        await route.fulfill({ json: saved() })
        return
      }
      await route.fulfill({ json: saved() })
    })

    const corePage = new AutoCorePage(page, deSales.orders.create.title)
    await corePage.navigate('/sales-orders/new')

    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()

    const created = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().includes('/api/sales-orders'),
    )
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-1/ }).click()
    await created

    const patched = page.waitForResponse(
      (res) => res.request().method() === 'PATCH' && res.url().includes('/api/sales-orders/so-edit-1'),
    )
    await page.locator('input[inputmode="decimal"]').first().fill('3')
    await patched

    expect(createBodies.length).toBeGreaterThan(0)
    const last = patchBodies[patchBodies.length - 1]
    expect(last.items).toHaveLength(1)
    expect(last.items[0]).toMatchObject({ id: 'line-1', quantity: 3 })
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-editor-saved-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
  /** Console errors, page errors and failed sales-order calls of the flow (failed loads of unmocked shell calls are noise). */
  const trackFlowErrors = (page: Page) => {
    const errors: string[] = []
    const isFlowUrl = (url: string) => url.includes('/api/sales-orders')
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      const noise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url)
      if (!noise) errors.push(`console: ${message.text()}`)
    })
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`)
    })
    return errors
  }

  /** Mocks the create flow; POST/PATCH return a saved draft. Opens the new-order page from the list via the link. */
  const openNewOrderFromList = async (page: Page, customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Ada', last_name: 'Lovelace' })) => {
    const part = createMockInventoryItem({ id: 'part-1', sku: 'OF-1007-MAH', name: 'Oil Filter', price: 10 })
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-leave-1', order_number: 'SO-2026-0700', status: 'DRAFT', customer }),
      items: [{ id: 'line-1' }],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([customer]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/capped-count'), (route) =>
      route.fulfill({ json: { count: 0, isCapped: false } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: saved() })
        : route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-leave-1'), (route) =>
      route.fulfill({ json: saved() }),
    )
    await new AutoCorePage(page, deSales.orders.list.title).navigate('/sales-orders')
    await page.getByRole('link', { name: deSales.orders.list.newOrder }).click()
    await expect(page).toHaveURL(/\/sales-orders\/new$/)
  }

  const addOilFilterLine = async (page: Page) => {
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OF-1007-MAH/ }).click()
    await expect(page.locator('input[inputmode="decimal"]')).toHaveCount(3) // quantity, price, discount; one for all lines comes with the second line
  }

  const openSidebarCustomers = async (page: Page) => {
    await page.getByRole('button', { name: deNav.phoneNav.more }).click()
    await page.getByRole('link', { name: deNav.modules.customers }).first().click()
  }

  test('sidebar link asks before unsaved lines without customer are lost at 375px', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    await openNewOrderFromList(page)
    await addOilFilterLine(page)

    await openSidebarCustomers(page)
    await expect(page.getByRole('alertdialog')).toContainText(deSales.orders.create.leave.title)
    await expect(page).toHaveURL(/\/sales-orders\/new$/)
    await testInfo.attach('sales-order-sidebar-confirm-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: deSales.orders.create.leave.stay }).click()
    await expect(page.locator('input[inputmode="decimal"]')).toHaveCount(3)
    await expect(page).toHaveURL(/\/sales-orders\/new$/)

    await openSidebarCustomers(page)
    await page.getByRole('button', { name: deSales.orders.create.leave.discard }).click()
    await expect(page).toHaveURL(/\/customers$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await testInfo.attach('sales-order-sidebar-discarded-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('browser back and reload ask before unsaved lines without customer are lost at 375px', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    await openNewOrderFromList(page)
    await addOilFilterLine(page)

    await page.goBack()
    await expect(page.getByRole('alertdialog')).toContainText(deSales.orders.create.leave.title)
    await expect(page).toHaveURL(/\/sales-orders\/new$/)
    await testInfo.attach('sales-order-browser-back-confirm-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: deSales.orders.create.leave.stay }).click()
    await expect(page.locator('input[inputmode="decimal"]')).toHaveCount(3)
    await expect(page).toHaveURL(/\/sales-orders\/new$/)

    const reloadPrompted = await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(reloadPrompted).toBe(true)

    await page.goBack()
    await page.getByRole('button', { name: deSales.orders.create.leave.discard }).click()
    await expect(page).toHaveURL(/\/sales-orders$/)
    expect(errors).toEqual([])
  })

  test('back arrow asks once and Verwerfen leaves at 375px', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    await openNewOrderFromList(page)
    await addOilFilterLine(page)

    await page.getByRole('button', { name: deSales.orders.create.backAria }).click()
    await page.getByRole('button', { name: deSales.orders.create.leave.discard }).click()
    await expect(page).toHaveURL(/\/sales-orders$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await testInfo.attach('sales-order-back-arrow-discarded-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('saved draft leaves by back, link and reload without a prompt at 375px', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    await openNewOrderFromList(page)
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()
    await addOilFilterLine(page)
    await expect(page.getByText(deCommon.documentSave.saved)).toBeVisible()

    const reloadPrompted = await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(reloadPrompted).toBe(false)

    await openSidebarCustomers(page)
    await expect(page).toHaveURL(/\/customers$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(/\/sales-orders\/new$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/sales-orders$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await testInfo.attach('sales-order-saved-leaves-without-prompt-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('Done without customer keeps the lines and flags the customer at 375px', async ({ page }, testInfo) => {
    const part = createMockInventoryItem({ id: 'part-1', sku: 'OF-1007-MAH', name: 'Oil Filter', price: 10 })
    const writes: string[] = []
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      if (route.request().method() !== 'GET') writes.push(route.request().method())
      await route.fulfill({ json: createMockListResponse([]) })
    })

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OF-1007-MAH/ }).click()

    await page.getByRole('button', { name: deSales.orders.create.done }).click()

    await expect(page.getByText(deSales.orders.create.customerRequired)).toBeVisible()
    await expect(page.getByRole('combobox').first()).toBeFocused()
    await expect(page.locator('input[inputmode="decimal"]')).toHaveCount(3)
    await expect(page).toHaveURL(/\/sales-orders\/new$/)
    expect(writes).toEqual([])
    expect(errors).toEqual([])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-done-without-customer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // AUT-2724: cancel is a real link; finish and remove-line are registry actions, also offered in Strg+K.
    await expect(page.getByRole('link', { name: deSales.shared.cancel })).toHaveAttribute('href', '/sales-orders')
    await expectPaletteActions(page, [
      deSales.orders.create.done,
      new RegExp(deSales.orders.create.removeLineAction),
    ], async () => {
      await testInfo.attach('registry-parity-sales-order-new-palette-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    })

    await page.getByRole('link', { name: deSales.shared.cancel }).scrollIntoViewIfNeeded()
    await testInfo.attach('registry-parity-sales-order-cancel-link-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('link', { name: deSales.shared.cancel }).click()
    await expect(page.getByRole('alertdialog')).toContainText(deSales.orders.create.leave.title)
    await testInfo.attach('sales-order-leave-confirm-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Sales order draft without lines (AUT-1619)', () => {
  test.use({ viewport: PHONE })

  for (const scenario of [
    {
      name: 'opening from the customer',
      url: '/sales-orders/new?customerId=cust-so-1',
      fromCustomer: true,
    },
  ]) {
    test(`${scenario.name} sends no POST and Cancel leaves no draft at 375px`, async ({ page }, testInfo) => {
      await page.clock.install()
      const customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Ada', last_name: 'Lovelace' })
      const writes: string[] = []
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`console: ${message.text()}`)
      })
      page.on('response', (response) => {
        if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
        route.fulfill({ json: createMockListResponse([customer]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill({ json: createMockListResponse([]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-so-1'), (route) =>
        route.fulfill({ json: customer }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
        if (route.request().method() !== 'GET') writes.push(route.request().method())
        await route.fulfill({ json: createMockListResponse([]) })
      })

      await new AutoCorePage(page, deSales.orders.create.title).navigate(scenario.url)
      if (scenario.url.includes('customerId')) {
        await expect(page.getByRole('combobox').first()).toContainText(/Ada Lovelace/i)
      } else {
        await page.getByRole('combobox').first().click()
        await page.getByRole('option', { name: /Ada Lovelace/i }).click()
      }

      await page.clock.runFor(AUTOSAVE_DEBOUNCE_MS * 2)
      expect(writes).toEqual([])
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      const body = await page.screenshot()
      if (scenario.fromCustomer) {
        await testInfo.attach('sales-order-from-customer-no-post-de-375', { body, contentType: 'image/png' })
      } else {
        await testInfo.attach('sales-order-customer-picked-no-post-de-375', { body, contentType: 'image/png' })
      }

      await page.getByRole('link', { name: deSales.shared.cancel }).click()
      await expect(page).toHaveURL(/\/sales-orders$/)
      expect(writes).toEqual([])
      expect(errors).toEqual([])
    })
  }
})

test.describe('Sales order emptied draft (AUT-1619)', () => {
  test.use({ viewport: PHONE })

  test('Cancel deletes a created draft whose line was removed at 375px', async ({ page }, testInfo) => {
    const customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Ada', last_name: 'Lovelace' })
    const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 })
    const writes: string[] = []
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
    })
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-empty-1', order_number: 'SO-2026-0700', status: 'DRAFT', customer }),
      items: [{ id: 'line-1' }],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-so-1'), (route) =>
      route.fulfill({ json: { ...customer, vehicles: [] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([customer]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      const method = route.request().method()
      if (method === 'POST') {
        writes.push(method)
        await route.fulfill({ status: 201, json: saved() })
        return
      }
      await route.fulfill({ json: createMockListResponse([]) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/capped-count'), (route) =>
      route.fulfill({ json: { count: 0, isCapped: false } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-empty-1'), async (route) => {
      const method = route.request().method()
      if (method !== 'GET') writes.push(method)
      await route.fulfill(method === 'DELETE' ? { status: 204 } : { json: { ...saved(), items: [] } })
    })

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()
    const created = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/api/sales-orders'))
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-1/ }).click()
    await created

    const emptied = page.waitForResponse((res) => res.request().method() === 'PATCH')
    await removeLine(page, 'Oil Filter')
    await emptied
    await testInfo.attach('sales-order-line-removed-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('link', { name: deSales.shared.cancel }).click()
    await expect(page).toHaveURL(/\/sales-orders$/)
    expect(writes).toEqual(['POST', 'PATCH', 'DELETE'])
    // The list must be rendered (not a skeleton) and must not contain the deleted draft.
    await expect(page.getByRole('heading', { name: deSales.orders.list.title })).toBeVisible()
    await expect(page.getByPlaceholder(deSales.orders.list.searchPlaceholder)).toBeVisible()
    await expect(page.getByText('SO-2026-0700')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('sales-order-emptied-draft-cancelled-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Sales order line validation (AUT-1616)', () => {
  test.use({ viewport: PHONE })

  for (const scenario of [
    { name: 'quantity', value: '-3', error: deSales.orders.create.errors.quantityPositive },
    { name: 'price', value: '-10', error: deSales.orders.create.errors.priceNegative },
  ]) {
    test(`invalid ${scenario.name} shows a field error and sends no PATCH at 375px`, async ({ page }, testInfo) => {
      await page.clock.install()
      const customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Ada', last_name: 'Lovelace' })
      const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 })
      const patchBodies: unknown[] = []
      const consoleErrors: string[] = []
      const pageErrors: string[] = []
      const failedResponses: string[] = []
      page.on('console', (message) => {
        // Resource-load errors of unmocked, unrelated endpoints are covered by failedResponses below.
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
          consoleErrors.push(message.text())
        }
      })
      page.on('pageerror', (error) => pageErrors.push(error.message))
      page.on('response', (res) => {
        const inFlow = /\/api\/(sales-orders|inventory|customers)/.test(res.url())
        if (inFlow && res.status() >= 400) failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
      })
      const saved = () => ({
        ...createMockSalesOrder({ id: 'so-edit-1', order_number: 'SO-2026-0600', status: 'DRAFT', customer }),
        items: [{ id: 'line-1' }],
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
        route.fulfill({ json: createMockListResponse([customer]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-so-1'), (route) =>
        route.fulfill({ json: { ...customer, vehicles: [] } }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
        route.fulfill({ json: createMockListResponse([part]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ status: 201, json: saved() })
          : route.fulfill({ json: createMockListResponse([]) }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-edit-1'), async (route) => {
        if (route.request().method() === 'PATCH') patchBodies.push(route.request().postDataJSON())
        await route.fulfill({ json: saved() })
      })

      await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
      await page.getByRole('combobox').first().click()
      await page.getByRole('option', { name: /Ada Lovelace/i }).click()
      const created = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/api/sales-orders'))
      await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
      await page.getByRole('option', { name: /OIL-1/ }).click()
      await created

      const input = page.locator('input[inputmode="decimal"]').nth(scenario.name === 'quantity' ? 0 : 1)
      await input.fill(scenario.value)
      await expect(page.getByRole('alert').filter({ hasText: scenario.error })).toBeVisible()
      await expect(page.getByText(deCommon.documentSave.invalid)).toBeVisible()
      await page.clock.runFor(AUTOSAVE_DEBOUNCE_MS * 2)
      expect(patchBodies).toHaveLength(0)
      expect(consoleErrors, 'console errors').toEqual([])
      expect(pageErrors, 'page errors').toEqual([])
      expect(failedResponses, 'failed responses').toEqual([])
      const body = await page.screenshot()
      if (scenario.name === 'quantity') {
        await testInfo.attach('sales-order-line-quantity-invalid-de-375', { body, contentType: 'image/png' })
      } else {
        await testInfo.attach('sales-order-line-price-invalid-de-375', { body, contentType: 'image/png' })
      }
    })
  }
})

/** Mocks the shell calls the page makes besides the order (unmocked they answer 502 without a backend). */
async function mockShellCalls(page: Page) {
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
}

/** Collects console errors, page errors and failed responses, plus any create-invoice request. */
function watchPageHealth(page: Page) {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const failedResponses: string[] = []
  const createInvoiceRequests: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`)
  })
  page.on('request', (request) => {
    if (request.url().includes('/create-invoice')) createInvoiceRequests.push(request.url())
  })
  return { consoleErrors, pageErrors, failedResponses, createInvoiceRequests }
}

/** What the invoice card of an issued invoice reads (AUT-3380): the invoice and its credit notes. */
async function mockOrderInvoice(page: Page, invoiceId: string, invoice: () => object, credit = () => createMockInvoiceCreditContext()) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${invoiceId}`), (route) =>
    route.fulfill({ json: invoice() }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${invoiceId}/credit-notes`), (route) =>
    route.fulfill({ json: credit() }),
  )
}

test.describe('Sales order free line (AUT-1623)', () => {
  test.use({ viewport: PHONE })

  test('adds a free line from the search with the keyboard and saves it at 375px', async ({ page }, testInfo) => {
    const customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Ada', last_name: 'Lovelace' })
    const patchBodies: Array<{ items: Array<Record<string, unknown>> }> = []
    const consoleErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        consoleErrors.push(message.text())
      }
    })
    page.on('response', (res) => {
      if (/\/api\/(sales-orders|inventory|customers)/.test(res.url()) && res.status() >= 400) {
        failedResponses.push(`${res.request().method()} ${res.url()} ${res.status()}`)
      }
    })
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-free-1', order_number: 'SO-2026-0700', status: 'DRAFT', customer }),
      items: [{ id: 'line-1' }],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([customer]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-so-1'), (route) =>
      route.fulfill({ json: { ...customer, vehicles: [] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: saved() })
        : route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-free-1'), async (route) => {
      if (route.request().method() === 'PATCH') patchBodies.push(route.request().postDataJSON())
      await route.fulfill({ json: saved() })
    })

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()

    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByPlaceholder(deSales.orders.create.searchPartsBySku).fill('Altbatterie Pfand')
    await expect(page.getByText(deSales.orders.create.noParts)).toBeVisible()
    const freeOption = page.getByRole('option', { name: /Freie Position „Altbatterie Pfand“/ })
    await expect(freeOption).toBeVisible()
    await expect.poll(heightOf(freeOption)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('sales-order-free-line-offer-no-hits-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const created = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/api/sales-orders'))
    await page.keyboard.press('Enter')
    await created
    const price = page.locator('input[inputmode="decimal"]').nth(1)
    await expect(price).toBeFocused()
    await expect(page.locator('#line-0-description')).toHaveValue('Altbatterie Pfand')

    const patched = page.waitForResponse(
      (res) => res.request().method() === 'PATCH' && res.url().includes('/api/sales-orders/so-free-1'),
    )
    await price.fill('15')
    await patched
    const last = patchBodies[patchBodies.length - 1]
    expect(last.items[0]).toMatchObject({ description: 'Altbatterie Pfand', quantity: 1, unit_price: 15 })
    expect(last.items[0]).not.toHaveProperty('catalog_item_id')
    expect(consoleErrors, 'console errors').toEqual([])
    expect(failedResponses, 'failed responses').toEqual([])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-free-line-saved-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Sales order line discount (AUT-1624)', () => {
  test.use({ viewport: PHONE })

  const customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Ada', last_name: 'Lovelace' })
  const part = createMockInventoryItem({ id: 'part-1', sku: 'OIL-1', name: 'Oil Filter', price: 50 })

  /** Collects console errors, page errors and failed API responses of the flow. */
  function watchErrors(page: import('@playwright/test').Page) {
    const errors: string[] = []
    page.on('console', (message) => {
      // Resource-load errors of unmocked, unrelated endpoints are covered by the response listener.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        errors.push(`console: ${message.text()}`)
      }
    })
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('response', (res) => {
      if (/\/api\/(sales-orders|sales|inventory|customers)/.test(res.url()) && res.status() >= 400) {
        errors.push(`${res.request().method()} ${res.url()} ${res.status()}`)
      }
    })
    return errors
  }

  async function openOrderWithLine(page: import('@playwright/test').Page, patchBodies: unknown[]) {
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-edit-1', order_number: 'SO-2026-0600', status: 'DRAFT', customer }),
      items: [{ id: 'line-1' }],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([customer]) }),
    )
    // The vehicle field of the chosen customer loads the customer detail.
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-so-1'), (route) =>
      route.fulfill({ json: { ...customer, vehicles: [] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: saved() })
        : route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-edit-1'), async (route) => {
      if (route.request().method() === 'PATCH') patchBodies.push(route.request().postDataJSON())
      await route.fulfill({ json: saved() })
    })
    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()
    const created = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().includes('/api/sales-orders'))
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-1/ }).click()
    await created
  }

  test.describe('typed as written in Austria (AUT-3320)', () => {
    test.use({ locale: 'de-AT' })

    test('WHEN thousands dots are typed into price and quantity THEN they are saved as written', async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      const patchBodies: Array<{ items: Array<Record<string, unknown>> }> = []
      await openOrderWithLine(page, patchBodies as unknown[])

      for (const [selector, typed] of [['#line-0-price', '1.200'], ['#line-0-quantity', '1.500']] as const) {
        await page.locator(selector).click()
        await page.locator(selector).pressSequentially(typed, { delay: 30 })
        await page.locator(selector).blur()
      }

      await expect(page.locator('#line-0-price')).toHaveValue('1.200,00')
      await expect(page.locator('#line-0-quantity')).toHaveValue('1.500')
      await expect.poll(() => patchBodies.at(-1)?.items[0]).toMatchObject({ unit_price: 1200, quantity: 1500 })
      expect(errors, 'console, page and API errors').toEqual([])
      await testInfo.attach('sales-order-typed-thousands-de-375', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('WHEN an unreadable price is typed THEN the field says so and nothing is saved', async ({ page }, testInfo) => {
      await page.clock.install()
      const errors = watchErrors(page)
      const patchBodies: unknown[] = []
      await openOrderWithLine(page, patchBodies)

      await page.locator('#line-0-price').click()
      await page.locator('#line-0-price').pressSequentially('1e3', { delay: 30 })

      await expect(page.getByRole('alert').filter({ hasText: deSales.lineNumber.format })).toBeVisible()
      await expect(page.getByText(deCommon.documentSave.invalid)).toBeVisible()
      await page.clock.runFor(AUTOSAVE_DEBOUNCE_MS * 2)
      expect(patchBodies).toHaveLength(0)
      expect(errors, 'console, page and API errors').toEqual([])
      await testInfo.attach('sales-order-typed-price-rejected-de-375', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })

  test('10 percent on a line shows the discount in the sum and sends it to the API', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    const patchBodies: Array<{ items: Array<Record<string, unknown>> }> = []
    await openOrderWithLine(page, patchBodies as unknown[])

    const value = page.getByLabel(deSales.orders.create.discountValueAria.replace('{{index}}', '1'))
    await value.fill('10')
    await expect(page.getByTestId('sales-order-discount-total')).toContainText('5,00')
    await expect(page.getByText(deSales.orders.create.subtotal)).toBeVisible()
    await expect.poll(() => patchBodies.length).toBeGreaterThan(0)
    expect(patchBodies.at(-1)?.items[0]).toMatchObject({
      unit_price: 50,
      line_discount_type: 'PERCENTAGE',
      line_discount_value: 10,
    })
    expect(errors, 'console, page and API errors').toEqual([])
    await testInfo.attach('sales-order-line-discount-percent-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('a discount above 100 percent shows a field error and sends no PATCH', async ({ page }, testInfo) => {
    await page.clock.install()
    const errors = watchErrors(page)
    const patchBodies: unknown[] = []
    await openOrderWithLine(page, patchBodies)

    await page.getByLabel(deSales.orders.create.discountValueAria.replace('{{index}}', '1')).fill('150')
    await expect(page.getByRole('alert').filter({ hasText: deSales.orders.create.errors.discountInvalid })).toBeVisible()
    await page.clock.runFor(AUTOSAVE_DEBOUNCE_MS * 2)
    expect(patchBodies).toHaveLength(0)
    expect(errors, 'console, page and API errors').toEqual([])
    await testInfo.attach('sales-order-line-discount-invalid-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('the order detail shows list price, discount and subtotal', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    const order = {
      ...createMockSalesOrder({ id: 'so-disc', status: 'DRAFT', total_amount: '90.00' }),
      // An order with an invoice keeps the read-only table; without one the lines are editable.
      invoice: { id: 'inv-disc-1', invoice_number: 'RE-2026-9', status: 'ISSUED' },
      items: [
        {
          id: 'line-d1',
          description: 'OIL-1 - Oil Filter',
          quantity: '2.000',
          unit_price: '50.00',
          total: '90.00',
          tax_rate: 20,
          picked_quantity: '0',
          line_discount_type: 'PERCENTAGE',
          line_discount_value: '10.00',
        },
      ],
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await mockOrderInvoice(page, 'inv-disc-1', () => ({ id: 'inv-disc-1', status: 'ISSUED' }))
    await page.goto(`/sales-orders/${order.id}`)
    await expect(page.getByTestId('sales-order-discount-line-d1')).toContainText('10 %')
    await expect(page.getByTestId('sales-order-discount-total')).toContainText('10,00')
    expect(errors, 'console, page and API errors').toEqual([])
    await testInfo.attach('sales-order-detail-line-discount-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('creating the invoice from a 10 percent order opens a draft with the discount', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    const order = {
      ...createMockSalesOrder({ id: 'so-inv', status: 'CONFIRMED', total_amount: '90.00', customer }),
      invoice: null,
      items: [
        {
          id: 'line-i1',
          description: 'OIL-1 - Oil Filter',
          quantity: '2.000',
          unit_price: '50.00',
          total: '90.00',
          tax_rate: 20,
          picked_quantity: '0',
          line_discount_type: 'PERCENTAGE',
          line_discount_value: '10.00',
        },
      ],
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) =>
      route.fulfill({ json: customer }),
    )
    // What createInvoiceFromOrder stores: list value on the line, the discount in its own fields.
    const draft = {
      id: 'inv-disc-1',
      draft_number: 'RE-D-7',
      status: 'DRAFT',
      sales_order_id: order.id,
      customer_id: customer.id,
      customer,
      date: new Date().toISOString(),
      due_date: new Date(Date.now() + 14 * 86_400_000).toISOString(),
      total_net: '90.00',
      total_tax: '18.00',
      total_gross: '108.00',
      items: [
        {
          id: 'inv-line-1',
          description: 'OIL-1 - Oil Filter',
          quantity: '2',
          unit_price: '50',
          tax_rate: '20',
          line_total: '100',
          line_discount_type: 'PERCENTAGE',
          line_discount_value: '10',
        },
      ],
    }
    await mockScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}/create-invoice`), (route) =>
      route.fulfill({ status: 201, json: { id: draft.id } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${draft.id}`), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: draft }) : route.fallback(),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    )
    // The invoice list the order page warms up in the background.
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/billable-orders'), (route) =>
      route.fulfill({ json: [] }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/capped-count'), (route) =>
      route.fulfill({ json: { count: 0, isCapped: false } }),
    )

    await page.goto(`/sales-orders/${order.id}`)
    await new RecordPagePOM(page).run('salesOrder.createInvoice')
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.orders.detail.createInvoice }).click()

    await expect(page).toHaveURL(/\/sales\/invoices\/inv-disc-1\/edit/)
    await expect(page.getByRole('heading', { level: 1, name: draft.draft_number })).toBeVisible()
    const lines = page.getByRole('table', { name: deSales.invoiceEditor.lineItemsTable.tableAria })
    await expect(lines.locator('#line-0-discount')).toHaveValue('10,00')
    await expect(lines.getByRole('combobox', { name: deSales.invoiceEditor.lineItemsTable.discountTypeAria.replace('{{index}}', '1') })).toHaveValue('PERCENTAGE')
    await expect(lines.getByText('90,00', { exact: true })).toBeVisible()
    await expect(page.getByTestId('document-total-gross')).toContainText('108,00')
    expect(errors, 'console, page and API errors').toEqual([])
    await testInfo.attach('sales-order-invoice-draft-line-discount-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

test.describe('Sales order with an existing invoice draft (AUT-1595)', () => {
  test('offers opening the draft instead of creating a second invoice', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const order = {
      ...createMockSalesOrder({ id: 'so-has-draft', status: 'CONFIRMED' }),
      items: [{ id: 'line-1' }],
      invoice: { id: 'inv-draft-1', invoice_number: null, draft_number: 'RE-D-14', status: 'DRAFT' },
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await mockShellCalls(page)
    const health = watchPageHealth(page)
    await page.goto(`/sales-orders/${order.id}`)

    const action = await new RecordPagePOM(page).step('salesOrder.createInvoice')
    await expect(action).toHaveText(deSales.orders.detail.openInvoiceDraft)
    const card = page.getByTestId('sales-order-invoice-card')
    await expect(card).toContainText('RE-D-14')
    await expect(card).toContainText(deSales.orders.detail.openInvoiceDraft)
    expect(health.failedResponses).toEqual([])
    expect(health.pageErrors).toEqual([])
    expect(health.consoleErrors).toEqual([])
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('sales-order-open-invoice-draft-de', { body: await card.screenshot(), contentType: 'image/png' })

    await card.getByRole('link', { name: deSales.orders.detail.openInvoiceDraft }).click()
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-draft-1\/edit/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(health.createInvoiceRequests).toEqual([])
  })

  test('a refused create (race) shows the message and opens the existing draft', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    // The detail page edits the lines until the invoice exists, so the order needs a complete line.
    const order = {
      ...createMockSalesOrder({ id: 'so-race', status: 'CONFIRMED' }),
      items: [{ id: 'line-1', description: 'Ölfilter', quantity: '1', unit_price: '18.00', total: '18.00', tax_rate: 20, picked_quantity: '0' }],
      invoice: null,
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}/create-invoice`), (route) =>
      route.fulfill({
        status: 400,
        json: {
          statusCode: 400,
          code: 'SALES_ORDER_HAS_INVOICE',
          message: 'Order already has an invoice',
          params: { invoiceId: 'inv-draft-2' },
        },
      }),
    )
    await page.goto(`/sales-orders/${order.id}`)
    await new RecordPagePOM(page).run('salesOrder.createInvoice')
    await page.getByRole('alertdialog').getByRole('button', { name: deSales.orders.detail.createInvoice }).click()

    await expect(page.getByText(deErrors.codes.SALES_ORDER_HAS_INVOICE).first()).toBeVisible()
    await testInfo.attach('sales-order-existing-invoice-redirect-de', { body: await page.screenshot(), contentType: 'image/png' })
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-draft-2\/edit/)
  })

  test('shows the issued invoice number, status and a link to its detail at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const order = {
      ...createMockSalesOrder({ id: 'so-has-issued', status: 'CONFIRMED' }),
      items: [],
      invoice: { id: 'inv-issued-1', invoice_number: 'RE-2026-0012', draft_number: 'RE-D-12', status: 'ISSUED' },
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await mockShellCalls(page)
    await mockOrderInvoice(page, 'inv-issued-1', () => ({
      id: 'inv-issued-1', status: 'ISSUED', paid_amount: '0.00', outstanding_amount: '232.80', credited_amount: '0.00',
    }))
    const health = watchPageHealth(page)
    await page.goto(`/sales-orders/${order.id}`)

    const card = page.getByTestId('sales-order-invoice-card')
    await expect(card).toContainText('RE-2026-0012')
    await expect(card).toContainText('232,80')
    expect(health.failedResponses).toEqual([])
    expect(health.pageErrors).toEqual([])
    expect(health.consoleErrors).toEqual([])
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await testInfo.attach('sales-order-issued-invoice-card-de-375', { body: await card.screenshot(), contentType: 'image/png' })

    await card.getByRole('link', { name: deSales.orders.detail.openInvoice }).click()
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-issued-1$/)
    expect(health.createInvoiceRequests).toEqual([])
  })

  test('WHEN the order is returned by credit note THEN the order shows it as credited with a link at 375px (AUT-3380)', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const order = {
      ...createMockSalesOrder({ id: 'so-return', status: 'INVOICED' }),
      items: [],
      invoice: { id: 'inv-ret-1', invoice_number: 'RE-2026-0085', draft_number: 'RE-D-85', status: 'FINALIZED' },
    }
    const note = createMockCreditNote({
      id: 'cn-ret-1', originalInvoiceId: 'inv-ret-1', status: 'DRAFT', creditNumber: null, totalGross: '232.80',
    })
    let credited = false
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await mockShellCalls(page)
    await mockOrderInvoice(
      page,
      'inv-ret-1',
      () => ({
        ...order.invoice,
        date: '2026-01-15', total_net: '194.00', total_tax: '38.80', total_gross: '232.80', items: [], customer: order.customer,
        paid_amount: '0.00',
        outstanding_amount: credited ? '0.00' : '232.80',
        credited_amount: credited ? '232.80' : '0.00',
      }),
      () =>
        createMockInvoiceCreditContext(
          credited ? { coverageStatus: 'FULLY_CREDITED', creditNotes: [{ ...note, status: 'FINALIZED', creditNumber: 'GS-2026-0007' }] } : {},
        ),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${note.id}`), (route) => route.fulfill({ json: note }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-ret-1/credit-notes'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      // Answers as after finalizing, which credit-notes.spec covers.
      credited = true
      await route.fulfill({ status: 201, json: note })
    })
    await page.goto(`/sales-orders/${order.id}`)

    const card = page.getByTestId('sales-order-invoice-card')
    await expect(card).toContainText(deSales.invoices.paymentState.open)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('option').and(page.locator('[data-action-id="salesOrder.return"]'))).toBeVisible()
    await page.keyboard.press('Escape')
    await card.getByRole('button', { name: deSales.orders.detail.return }).click()

    await expect(page).toHaveURL(/\/sales\/invoices\/inv-ret-1\?action=invoice\.createCreditNote/)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(deFinance.columns.reason).fill('Teil zurück')
    await dialog.getByRole('button', { name: deFinance.actions.createDraft }).click()
    await expect(page).toHaveURL(/\/finance\/credit-notes\/cn-ret-1/)

    await page.goBack()
    await page.goBack()
    await expect(page).toHaveURL(/\/sales-orders\/so-return$/)
    await expect(card).toContainText(deSales.invoices.paymentState.credited)
    await expect(card.getByRole('link', { name: 'GS-2026-0007' })).toHaveAttribute('href', '/finance/credit-notes/cn-ret-1')
    await expect(card.getByRole('button', { name: deSales.orders.detail.return })).toHaveCount(0)
    expect(await pageOverflow(page)).toBe(0)
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await testInfo.attach('sales-order-invoice-credited-de-375', { body: await card.screenshot(), contentType: 'image/png' })
  })

  test('shows no invoice card while the order has no invoice', async ({ page }) => {
    const order = { ...createMockSalesOrder({ id: 'so-no-invoice', status: 'CONFIRMED' }), items: [], invoice: null }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await page.goto(`/sales-orders/${order.id}`)
    await expect(await new RecordPagePOM(page).step('salesOrder.createInvoice')).toHaveText(deSales.orders.detail.createInvoice)
    await expect(page.getByTestId('sales-order-invoice-card')).toHaveCount(0)
  })
})

test.describe('Sales order net / VAT / gross (AUT-1625)', () => {
  const line = (id: string, description: string, quantity: string, unit_price: string, total: string, tax_rate = 20) => ({
    id,
    description,
    quantity,
    unit_price,
    total,
    tax_rate,
    picked_quantity: '0',
  })
  const parts = [line('l1', 'Ölfilter', '2.00', '18.00', '36.00'), line('l2', 'Öl', '1.00', '63.00', '63.00')]

  for (const [label, viewport] of [
    ['375', PHONE],
    ['1280', { width: 1280, height: 800 }],
  ] as const) {
    test(`detail shows net, VAT and gross ${label}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const order = { ...createMockSalesOrder({ id: 'so-tax-1', total_amount: '99.00' }), items: parts }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
        route.fulfill({ json: order }),
      )
      await page.goto(`/sales-orders/${order.id}`)

      const totals = page.getByTestId('document-totals')
      await expect(page.getByTestId('order-total-net')).toHaveText(new RegExp(`^${deSales.orders.totals.net}.*99,00`))
      await expect(page.getByTestId('order-total-tax-20')).toContainText('19,80')
      // A phone has room for one amount beside the button: the one to pay.
      for (const id of ['order-total-net', 'order-total-tax-20']) {
        await expect(page.getByTestId(id)).toBeVisible({ visible: label === '1280' })
      }
      await expect(page.getByTestId('order-total-gross')).toBeInViewport({ ratio: 1 })
      await expect(page.getByTestId('order-total-gross')).toContainText('118,80')
      // All lines have the same rate: it stands with the totals, not in every line (AUT-4741).
      await expect(page.getByTestId(/^sales-order-tax-rate-/)).toHaveCount(0)
      if (label === '1280') {
        // AUT-3375: at a desk the editable lines are one table row, not a card per line.
        await expect(page.getByRole('columnheader', { name: deSales.orders.create.columns.discount })).toBeVisible()
        await expect.poll(async () => Math.round((await page.locator('#line-0-description').boundingBox())?.width ?? 0)).toBeGreaterThanOrEqual(128)
        await expect.poll(async () => {
          const [description, qty] = await Promise.all([page.locator('#line-0-description').boundingBox(), page.locator('#line-0-quantity').boundingBox()])
          return (description?.y ?? 0) + (description?.height ?? 0) - (qty?.y ?? 9999)
        }).toBeGreaterThan(0)
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      }
      await totals.scrollIntoViewIfNeeded()
      await testInfo.attach(`sales-order-detail-net-vat-gross-de-${label}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('detail columns stay inside the card just above the table breakpoint (1200px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1200, height: 800 })
    // An order with an invoice keeps the read-only table.
    const order = {
      ...createMockSalesOrder({ id: 'so-tax-4', total_amount: '99.00' }),
      items: parts,
      invoice: { id: 'inv-tax-4', invoice_number: 'RE-2026-4', status: 'ISSUED' },
    }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${order.id}`), (route) =>
      route.fulfill({ json: order }),
    )
    await page.goto(`/sales-orders/${order.id}`)
    await expect(async () => {
      const { table, net } = await settledBoxes(page, {
        table: page.getByRole('table', { name: deSales.orders.detail.tableAria }),
        net: page.getByRole('columnheader', { name: deSales.orders.detail.columns.total, exact: true }),
      })
      expect(net.x + net.width).toBeLessThanOrEqual(table.x + table.width)
    }).toPass({ timeout: 10_000 })
    await testInfo.attach('sales-order-detail-read-only-columns-de-1200', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('editor shows gross once the server assigned the rate, which the line menu changes', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const customer = createMockCustomer({ id: 'cust-tax', first_name: 'Ada', last_name: 'Lovelace' })
    const part = createMockInventoryItem({ id: 'part-tax', sku: 'OIL-1', name: 'Oil', price: 63 })
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-tax-3', customer, total_amount: '63.00' }),
      items: [line('l1', 'OIL-1 - Oil', '1.00', '63.00', '63.00')],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([customer]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, json: saved() })
        : route.fulfill({ json: createMockListResponse([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-tax-3'), (route) => route.fulfill({ json: saved() }))

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Ada Lovelace/i }).click()
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-1/ }).click()

    await expect(page.getByTestId('order-total-gross')).toContainText('75,60')
    await expect(page.getByTestId('order-total-tax-20')).toContainText('12,60')
    const menu = await openLineMenu(page, 'Oil')
    await expect(menu.getByRole('menuitemradio')).toHaveText(['20 %', '13 %', '10 %', '0 %'])
    await expect(menu.getByRole('menuitemradio', { name: '20 %', exact: true })).toBeChecked()
    await menu.getByRole('menuitemradio', { name: '0 %', exact: true }).click()
    await expect(page.getByTestId('order-total-gross')).toContainText('63,00')
    // 0 % exists in every country: the list of the one that was assigned first stays.
    await expect((await openLineMenu(page, 'Oil')).getByRole('menuitemradio')).toHaveText(['20 %', '13 %', '10 %', '0 %'])
    await page.keyboard.press('Escape')
    const price = page.locator('input[inputmode="decimal"]').nth(1)
    await expect(price).toHaveValue('63,00')
    await expect.poll(async () => (await price.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(80)
    await testInfo.attach('sales-order-editor-vat-menu-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('Sales order vehicle (AUT-1626)', () => {
  test.use({ viewport: PHONE })

  const golf = { id: 'veh-golf', make: 'VW', model: 'Golf', year: 2018, vin: 'WVWZZZ1JZXW000001', plate: 'W-12345A' }
  const polo = { id: 'veh-polo', make: 'VW', model: 'Polo', year: 2020, vin: 'WVWZZZ1JZXW000002', plate: 'W-67890B' }

  async function mockOrderApis(page: import('@playwright/test').Page, vehicles: unknown[], bodies: Array<Record<string, unknown>>) {
    const customer = createMockCustomer({ id: 'cust-so-1', first_name: 'Markus', last_name: 'Gruber' })
    const part = createMockInventoryItem({ id: 'part-1', sku: 'BRK-1', name: 'Brake pads', price: 40 })
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-veh-1', order_number: 'SO-2026-0700', status: 'DRAFT', customer }),
      vehicle_id: (bodies.at(-1)?.vehicle_id as string | null) ?? null,
      vehicle: vehicles.find((v) => (v as { id: string }).id === bodies.at(-1)?.vehicle_id) ?? null,
      items: [{ id: 'line-1' }],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([customer]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-so-1'), (route) =>
      route.fulfill({ json: { ...customer, vehicles } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([part]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      if (route.request().method() === 'POST') {
        bodies.push(route.request().postDataJSON())
        await route.fulfill({ status: 201, json: saved() })
        return
      }
      await route.fulfill({ json: createMockListResponse([saved()]) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-veh-1'), (route) =>
      route.fulfill({ json: saved() }),
    )
  }

  test('picks one of the customer vehicles, saves it and shows the plate in list and detail', async ({ page }, testInfo) => {
    const bodies: Array<Record<string, unknown>> = []
    const errors = collectFlowErrors(page, /\/api\//)
    await mockScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await mockOrderApis(page, [golf, polo], bodies)

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await expect(page.getByRole('combobox', { name: deSales.orders.create.vehicleLabel })).toHaveCount(0)
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Markus Gruber/i }).click()

    const vehicleSelect = page.getByRole('combobox', { name: deSales.orders.create.vehicleLabel })
    await expect(vehicleSelect).toBeVisible()
    await vehicleSelect.click()
    await expect(page.getByRole('option', { name: /W-67890B/ })).toBeVisible()
    await page.getByRole('option', { name: /W-12345A/ }).click()
    await expect(vehicleSelect).toContainText('W-12345A')
    await expect.poll(heightOf(vehicleSelect)).toBeGreaterThanOrEqual(44)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-vehicle-picked-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /BRK-1/ }).click()
    await expect.poll(() => bodies.at(-1)?.vehicle_id).toBe('veh-golf')

    await page.getByRole('button', { name: deSales.orders.create.done }).click()
    await expect(page).toHaveURL(/\/sales-orders\/so-veh-1$/)
    const vehicleLink = page.getByRole('link', { name: /W-12345A/ })
    await expect(vehicleLink).toHaveAttribute('href', '/vehicles/veh-golf')
    await expect.poll(heightOf(vehicleLink)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('sales-order-detail-vehicle-link-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await mockCursorList(page, {
      path: '/api/sales-orders',
      rows: [createMockSalesOrder({ id: 'so-veh-1', order_number: 'SO-2026-0700', status: 'DRAFT', vehicle: golf })],
    })
    await page.goto('/sales-orders')
    await expect(page.locator('[data-table-row="true"]').filter({ hasText: 'SO-2026-0700' })).toContainText('W-12345A')
    await testInfo.attach('sales-order-list-plate-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('changing the customer clears the chosen vehicle', async ({ page }) => {
    const bodies: Array<Record<string, unknown>> = []
    const patches: Array<Record<string, unknown>> = []
    await mockOrderApis(page, [golf], bodies)
    const other = createMockCustomer({ id: 'cust-so-2', first_name: 'Eva', last_name: 'Berger' })
    const markus = createMockCustomer({ id: 'cust-so-1', first_name: 'Markus', last_name: 'Gruber' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
      route.fulfill({ json: createMockListResponse([markus, other]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-so-2'), (route) =>
      route.fulfill({ json: { ...other, vehicles: [] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-veh-1'), async (route) => {
      if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON())
      await route.fulfill({ json: { id: 'so-veh-1', items: [] } })
    })

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Markus Gruber/i }).click()
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /BRK-1/ }).click()
    await expect.poll(() => bodies.at(-1)?.vehicle_id).toBe('veh-golf')

    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Eva Berger/i }).click()
    await expect(page.getByRole('combobox', { name: deSales.orders.create.vehicleLabel })).toHaveCount(0)
    await expect.poll(() => patches.at(-1)).toMatchObject({ customer_id: 'cust-so-2', vehicle_id: null })
  })
})

test.describe('Sales order part search stock (AUT-1622)', () => {
  test.use({ viewport: PHONE })

  test('part search and line show available stock and out-of-stock hint at 375px', async ({ page }, testInfo) => {
    const inStock = createMockInventoryItem({
      id: 'part-in',
      sku: 'OIL-1003',
      name: 'Oil Filter',
      price: 18,
      quantity_available: 4,
      default_location: 'A-01',
    })
    const noDefault = createMockInventoryItem({
      id: 'part-nodef',
      sku: 'OF-1007-MAH',
      name: 'Oil Filter Mahle',
      price: 67,
      quantity_available: 15,
      default_location: null,
      warehouse_location: 'Regal A, Fach 01',
    })
    const outOfStock = createMockInventoryItem({
      id: 'part-out',
      sku: 'OIL-1004',
      name: 'Oil Filter XL',
      price: 22,
      quantity_available: 0,
      status: 'OUT_OF_STOCK',
    })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({ json: createMockListResponse([inStock, noDefault, outOfStock]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      await route.fulfill({ json: createMockListResponse([]) })
    })

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    const inStockOption = page.getByRole('option', { name: /OIL-1003/ })
    const outOfStockOption = page.getByRole('option', { name: /OIL-1004/ })
    await expect(inStockOption).toContainText('4 verfügbar')
    await expect(inStockOption).toContainText('Lagerplatz A-01')
    await expect(page.getByRole('option', { name: /OF-1007-MAH/ })).toContainText('Lagerplatz Regal A, Fach 01')
    await expect(outOfStockOption).toContainText(deSales.orders.create.stock.none)
    await expect.poll(heightOf(inStockOption)).toBeGreaterThanOrEqual(44)
    await expect(async () => {
      const { popover } = await settledBoxes(page, { popover: page.locator('[data-radix-popper-content-wrapper] > *').first() })
      expect(popover.x).toBeGreaterThanOrEqual(0)
      expect(popover.x + popover.width).toBeLessThanOrEqual(PHONE.width)
    }).toPass({ timeout: 10_000 })
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-part-search-stock-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await outOfStockOption.click()
    // AUT-3359: the line names what is missing; the search hit keeps "nicht auf Lager".
    await expect(page.locator('[data-stock-state="short"]')).toHaveText(
      deSales.orders.create.stock.short_one.replace('{{available}}', '0').replace('{{missing}}', '1'),
    )
    expect(errors).toEqual([])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-line-out-of-stock-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Sale without customer data (AUT-3368)', () => {
  test.use({ viewport: PHONE })

  test('WHEN a walk-in sale goes above the limit THEN the page asks for a customer at 375px', async ({ page }, testInfo) => {
    const walkIn = createMockCustomer({ id: 'cust-walk-in', first_name: '', last_name: 'Laufkundschaft' })
    const order = createMockSalesOrder({ id: 'so-walk-1', order_number: 'SO-2026-0910', status: 'DRAFT', customer: walkIn })
    const saved: Array<{ customer_id?: string; items?: Array<{ unit_price: number }> }> = []
    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
      route.fulfill({
        json: createMockListResponse([createMockInventoryItem({ id: 'part-walk-1', sku: 'WIPER-1', name: 'Wischerblatt', price: 20 })]),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/walk-in-customer'), (route) =>
      route.fulfill({ json: { customer: walkIn, limitGross: '400.00', countryIso: 'AT' } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
      saved.push(route.request().postDataJSON())
      await route.fulfill({ status: 201, json: order })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-walk-1'), async (route) => {
      if (route.request().method() === 'PATCH') saved.push(route.request().postDataJSON())
      await route.fulfill({ json: order })
    })

    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByTestId('walk-in-toggle').click()
    const notice = page.getByTestId('walk-in-notice')
    await expect(notice).toContainText(deSales.orders.walkIn.cashReceipt)

    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /WIPER-1/ }).click()
    const done = page.getByRole('button', { name: deSales.orders.create.done })
    await expect(done).toBeEnabled()
    await expect.poll(() => saved[0]?.customer_id).toBe('cust-walk-in')

    // Above the Austrian limit on the net amount alone; the gross boundary is covered in walk-in-limit.test.ts.
    await page.locator('input[inputmode="decimal"]').nth(1).fill('500')
    await expect(done).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toContainText('400,00')
    await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
    await testInfo.attach('sales-order-walk-in-over-limit-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})

test.describe('Customer pick on a new sales order (AUT-3367)', () => {
  test.use({ viewport: PHONE })

  const part = createMockInventoryItem({ id: 'part-pick-1', sku: 'OIL-1', name: 'Oil Filter', price: 10 })

  /** Two customers of the same name, told apart by town, phone and plate; a created customer joins them. */
  async function mockCustomerPick(page: Page) {
    const huber = (id: string, address_city: string, phone: string, plate: string) =>
      createMockCustomer({ id, first_name: 'Josef', last_name: 'Huber', address_city, phone, vehicle_plates: [plate] })
    const namesakes = [huber('cust-wels', 'Wels', '0664 111111', 'WE-111A'), huber('cust-linz', 'Linz', '0650 222222', 'L-222BB')]
    const created = createMockCustomer({ id: 'cust-new', first_name: 'Anna', last_name: 'Hubber' })
    const orders: Array<Record<string, unknown>> = []
    const customerPosts: Array<Record<string, unknown>> = []
    const saved = () => ({
      ...createMockSalesOrder({ id: 'so-pick-1', order_number: 'SO-2026-0910', status: 'DRAFT', customer: created }),
      items: [],
    })

    await mockScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/duplicate-check'), (route) => route.fulfill({ json: { matches: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-new'), (route) => route.fulfill({ json: created }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      if (route.request().method() === 'POST') {
        customerPosts.push(route.request().postDataJSON())
        return route.fulfill({ status: 201, json: created })
      }
      const search = new URL(route.request().url()).searchParams.get('search')
      return route.fulfill({ json: createMockListResponse(search === 'Huber' ? namesakes : []) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) => route.fulfill({ json: createMockListResponse([part]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders'), async (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
      orders.push(route.request().postDataJSON())
      return route.fulfill({ status: 201, json: saved() })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales-orders/so-pick-1'), (route) => route.fulfill({ json: saved() }))
    return { orders, customerPosts }
  }

  async function searchCustomer(page: Page, text: string) {
    await page.getByRole('combobox').first().click()
    await page.getByPlaceholder(deCustomers.search.searchPlaceholder).fill(text)
  }

  test('WHEN two customers share a name THEN town, phone and plate tell them apart in a list as wide as the field', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page, /\/api\/customers/)
    await mockCustomerPick(page)
    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await searchCustomer(page, 'Huber')

    await expect(page.getByRole('option', { name: /Wels · 0664 111111 · WE-111A/ })).toBeVisible()
    const second = page.getByRole('option', { name: /Linz · 0650 222222 · L-222BB/ })
    await expect(second).toBeVisible()
    await expect.poll(async () => Math.round((await second.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    const field = await page.getByRole('combobox').first().boundingBox()
    // Polled: the popover zooms in, so its first box is a few pixels narrow.
    await expect.poll(async () => Math.round((await page.getByRole('dialog').boundingBox())?.width ?? 0)).toBe(Math.round(field?.width ?? 0))
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
    expect(errors).toEqual([])
    await testInfo.attach('sales-order-customer-namesakes-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the customer is unknown and gets created from the list THEN the lines stay and the order is saved for them', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page, /\/api\/(customers|sales-orders)/)
    const server = await mockCustomerPick(page)
    await new AutoCorePage(page, deSales.orders.create.title).navigate('/sales-orders/new')
    await page.getByRole('button', { name: deSales.orders.create.addLine }).click()
    await page.getByRole('option', { name: /OIL-1/ }).click()
    await searchCustomer(page, 'Anna Hubber')
    await page.getByRole('option', { name: deCustomers.search.create.replace('{{name}}', 'Anna Hubber') }).click()

    const dialog = page.getByRole('dialog', { name: deCustomers.dialog.addTitle })
    await expect(dialog.getByLabel(deCustomers.dialog.lastName)).toHaveValue('Hubber')
    await dialog.getByRole('button', { name: deCustomers.dialog.createCustomer }).click()

    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL(/\/sales-orders\/new/)
    await expect(page.getByRole('combobox').first()).toContainText('Anna Hubber')
    await expect.poll(() => server.orders.length).toBe(1)
    expect(server.customerPosts).toHaveLength(1)
    expect(server.orders[0]).toMatchObject({ customer_id: 'cust-new', items: [{ catalog_item_id: 'part-pick-1', quantity: 1 }] })
    await expect(page.getByText(deCommon.documentSave.saved)).toBeVisible()
    expect(errors).toEqual([])
    // Tall viewport: the fixed bottom navigation and the toast no longer cover the kept line.
    await page.setViewportSize({ width: PHONE.width, height: 1400 })
    await expect(page.getByText('OIL-1', { exact: true })).toBeVisible()
    await testInfo.attach('sales-order-customer-quick-create-saved-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
