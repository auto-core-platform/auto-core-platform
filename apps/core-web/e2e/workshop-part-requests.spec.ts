import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { createMockPickListResponse } from './utils/pick-list-rows'

const R = DE_WORKSHOP.pick.requests

const REQUEST = {
  lineItemId: 'line-1',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0003',
  taskId: 'task-1',
  taskTitle: '§57a',
  vehicleName: 'VW Golf',
  plate: 'W-123AB',
  itemNo: 'WB-1009-BOS',
  description: 'Wischerblatt',
  qty: 1,
  mechanicName: 'Lukas Hofer',
  requestedAt: '2026-03-01T08:00:00.000Z',
}

const ASSIGNED_ORDER = createMockWorkshopOrder({
  id: 'order-1',
  order_number: 'WO-2026-0003',
  status: 'IN_PROGRESS',
  tasks: [
    {
      id: 'task-1',
      title: '§57a',
      done: false,
      status: 'NOT_STARTED',
      mechanicNotes: '',
      lineItems: [
        {
          id: 'line-1',
          type: 'PART',
          catalogItemId: 'catalog-1',
          itemNo: 'WB-1034-BOS',
          description: 'Wischerblatt Bosch',
          qty: 1,
          unitPrice: 12.5,
          partExecutionStatus: 'PENDING_PICK',
        },
      ],
    },
  ],
})

/** Console errors, page errors, failed requests and HTTP >= 400 responses of the flow. */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('requestfailed', (request) => errors.push(`requestfailed ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

const STOCK_HITS = [
  { id: 'catalog-1', sku: 'WB-1034-BOS', name: 'Wischerblatt Bosch', price: 12.5, quantity_on_hand: 15, quantity_available: 13, default_location: 'A-01-02' },
  { id: 'catalog-2', sku: 'WB-1022-MAN', name: 'Wischerblatt Mann', price: 9, quantity_on_hand: 3, quantity_available: 0, default_location: null },
]

async function mockPickList(page: Page, requests: unknown[], hits: unknown[] = [{ id: 'catalog-1', sku: 'WB-1034-BOS', name: 'Wischerblatt Bosch', price: 12.5 }], initialOrders: unknown[] = []) {
  await mockScopeContextHandshake(page)
  await mockInventoryPageChrome(page)
  let open = requests
  let orders: unknown[] = initialOrders
  const assigned: unknown[] = []
  await page.route(/\/api\/workshop\/part-requests\/[^/]+\/assign/, async (route) => {
    assigned.push(route.request().postDataJSON())
    open = []
    orders = [ASSIGNED_ORDER]
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'line-1', partExecutionStatus: 'PENDING_PICK' }) })
  })
  await page.route(/\/api\/workshop\/part-requests\/[^/]+\/assign\/undo/, async (route) => {
    open = requests
    orders = initialOrders
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'line-1' }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: open }) })
  })
  await page.route(/\/api\/workshop\/pick-shortages/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ shortageOrderIds: [] }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockPickListResponse(orders)) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse(hits)),
    })
  })
  return assigned
}

test.describe('Open part requests on the pick list (AUT-2048)', () => {
  test('requested part shows mechanic and time, then assigning clears it', { tag: ['@golden-stock', '@golden-workshop'] }, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    const assigned = await mockPickList(page, [REQUEST])

    await page.goto('/workshop/pick-list')
    await expect(page.getByRole('heading', { name: R.title })).toBeVisible()
    await expect(page.getByText(/WO-2026-0003 · Lukas Hofer/)).toBeVisible()
    await expect(page.getByText('Unbekannt')).toHaveCount(0)
    await testInfo.attach('part-requests-open-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: R.assign }).click()
    await page.getByText('WB-1034-BOS').click()

    await expect(page.getByRole('heading', { name: R.title })).toHaveCount(0)
    const queueRow = page.getByRole('row', { name: /WO-2026-0003/ })
    await expect(queueRow).toBeVisible()
    await expect(queueRow.locator('td[data-column-id="pickProgress"]')).toHaveText('1 / 1')
    expect(assigned).toEqual([{ catalogItemId: 'catalog-1' }])
    await testInfo.attach('part-requests-assigned-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  for (const viewport of [{ name: '375', width: 375, height: 800 }, { name: 'desktop', width: 1280, height: 800 }]) {
    test(`WHEN no mechanic is assigned THEN the line shows only order number and time (AUT-2567, ${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await mockPickList(page, [{ ...REQUEST, mechanicName: null }])

      await page.goto('/workshop/pick-list')
      const line = page.getByText(/^WO-2026-0003 · \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$/)
      await expect(line).toBeVisible()
      await expect(page.getByText('Unbekannt')).toHaveCount(0)
      await expect(page.getByText('Lukas Hofer')).toHaveCount(0)
      await testInfo.attach(`part-requests-no-mechanic-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN parts staff undo an assignment at 375px THEN the request is open again (AUT-4110)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = collectBrowserErrors(page)
    await mockPickList(page, [REQUEST], STOCK_HITS)

    await page.goto('/workshop/pick-list')
    await page.getByRole('button', { name: R.assign }).click()
    const dialog = page.getByRole('dialog')
    const search = dialog.getByRole('combobox')
    await expect(search).toHaveValue('Wischerblatt')
    await expect(search).toBeFocused()
    expect(await search.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([0, 12])
    await expect(dialog.getByTestId('assign-context')).toHaveText('WO-2026-0003 · VW Golf · W-123AB')
    await expect(dialog.getByText('3 im Regal, 0 frei')).toBeVisible()
    await testInfo.attach('part-requests-assign-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByText('WB-1034-BOS').click()
    await expect(page.getByRole('heading', { name: R.title })).toHaveCount(0)
    const undo = page.getByRole('button', { name: R.undo })
    await expect.poll(async () => Math.round((await undo.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await undo.click()

    await expect(page.getByText(R.undone)).toBeVisible()
    await expect(page.getByText(/WB-1009-BOS · Wischerblatt × 1/)).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('part-requests-assign-undone-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('lists the request at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockPickList(page, [REQUEST])

    await page.goto('/workshop/pick-list')
    const button = page.getByRole('button', { name: R.assign })
    await expect(button).toBeVisible()
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('part-requests-open-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('free-text request shows no leading separator; hits show stock and location (AUT-2309)', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await mockPickList(page, [{ ...REQUEST, itemNo: '', description: 'Kennzeichenhalter vorne' }], STOCK_HITS)

    await page.goto('/workshop/pick-list')
    await expect(page.getByText('Kennzeichenhalter vorne × 1', { exact: true })).toBeVisible()
    await testInfo.attach('part-requests-free-text-no-separator-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: R.assign }).click()
    await expect(page.getByText('15 im Regal, 13 frei · Lagerplatz: A-01-02')).toBeVisible()
    await expect(page.getByText('3 im Regal, 0 frei')).toBeVisible()
    await testInfo.attach('part-requests-assign-stock-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('assigned line keeps the mechanic text in the pick drawer (AUT-2309)', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    const order = createMockWorkshopOrder({
      ...ASSIGNED_ORDER,
      tasks: [
        {
          ...ASSIGNED_ORDER.tasks[0],
          lineItems: [{ ...ASSIGNED_ORDER.tasks[0].lineItems[0], requestedText: 'Kennzeichenhalter vorne' }],
        },
      ],
    })
    await mockPickList(page, [], undefined, [order])
    await page.route(/\/api\/workshop\/orders\/order-1\/pick-availability/, (route) => route.fulfill({ json: { lines: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
    await page.route(/\/api\/workshop\/orders\/order-1\/staging-totes/, (route) => route.fulfill({ json: { totes: [], suggestedLocationId: null } }))
    await page.route(/\/api\/workshop\/orders\/order-1(\?.*)?$/, (route) => route.fulfill({ json: order }))

    await page.goto('/workshop/pick-list')
    await page.getByRole('row', { name: /WO-2026-0003/ }).click()
    await expect(page.getByTestId('requested-text-note')).toHaveText('Angefordert: Kennzeichenhalter vorne')
    await testInfo.attach('part-requests-requested-text-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN requests were cancelled within 7 days THEN the "Storniert" filter lists them without an assign button (AUT-2506)', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await mockPickList(page, [REQUEST])
    const cancelled = { ...REQUEST, lineItemId: 'line-9', description: 'Dichtung', status: 'CANCELLED', cancelledAt: '2026-03-02T09:00:00.000Z' }
    await page.route(/\/api\/workshop\/part-requests\?status=cancelled/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [cancelled] }) })
    })

    await page.goto('/workshop/pick-list')
    await expect(page.getByText(/WB-1009-BOS · Wischerblatt × 1/)).toBeVisible()
    await page.getByRole('radio', { name: R.filter.cancelled }).click()

    await expect(page.getByText(/WB-1009-BOS · Dichtung × 1/)).toBeVisible()
    await expect(page.getByText(/ · storniert /)).toBeVisible()
    await expect(page.getByRole('button', { name: R.assign })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('part-requests-cancelled-filter-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the advisor typed a part without article THEN panel, queue and drawer show it at 375px (AUT-4089)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = collectBrowserErrors(page)
    const advisor = { ...REQUEST, itemNo: '', description: 'Keilriemen', mechanicName: null, source: 'SERVICE_ADVISOR' }
    const order = createMockWorkshopOrder({
      ...ASSIGNED_ORDER,
      tasks: [
        {
          ...ASSIGNED_ORDER.tasks[0],
          lineItems: [
            { ...ASSIGNED_ORDER.tasks[0].lineItems[0], id: 'line-staged', partExecutionStatus: 'STAGED', pickedQty: 1 },
            { id: 'line-1', type: 'PART', catalogItemId: null, itemNo: '', description: 'Keilriemen', qty: 1, unitPrice: 20, partExecutionStatus: null },
          ],
        },
      ],
    })
    await mockPickList(page, [advisor], undefined, [order])
    await page.route(/\/api\/workshop\/orders\/order-1\/pick-availability/, (route) => route.fulfill({ json: { lines: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
    await page.route(/\/api\/workshop\/orders\/order-1\/staging-totes/, (route) => route.fulfill({ json: { totes: [], suggestedLocationId: null } }))
    await page.route(/\/api\/workshop\/orders\/order-1(\?.*)?$/, (route) => route.fulfill({ json: order }))

    await page.goto('/workshop/pick-list')
    await expect(page.getByText(new RegExp(`WO-2026-0003 · ${R.source.SERVICE_ADVISOR} · `))).toBeVisible()
    const exclude = page.getByRole('button', { name: R.exclude })
    await expect.poll(async () => Math.round((await exclude.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await expect(page.getByTestId('pick-queue-progress')).toContainText('1/2 bereitgelegt')

    await page.getByTestId('pick-queue-progress').click()
    await expect(page.getByTestId('pick-free-parts')).toContainText('Keilriemen × 1')
    await testInfo.attach('pick-drawer-free-part-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
