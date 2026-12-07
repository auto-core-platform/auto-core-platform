import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { mockInventoryPageChrome } from './utils/inventory-chrome-mock'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'

const R = DE_WORKSHOP.pick.requests

const REQUEST = {
  lineItemId: 'line-1',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0003',
  taskId: 'task-1',
  taskTitle: '§57a',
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

async function mockPickList(page: Page, requests: unknown[]) {
  await mockScopeContextHandshake(page)
  await mockInventoryPageChrome(page)
  let open = requests
  let orders: unknown[] = []
  const assigned: unknown[] = []
  await page.route(/\/api\/workshop\/part-requests\/[^/]+\/assign/, async (route) => {
    assigned.push(route.request().postDataJSON())
    open = []
    orders = [ASSIGNED_ORDER]
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'line-1', partExecutionStatus: 'PENDING_PICK' }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: open }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(orders)) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([{ id: 'catalog-1', sku: 'WB-1034-BOS', name: 'Wischerblatt Bosch', price: 12.5 }])),
    })
  })
  return assigned
}

test.describe('Open part requests on the pick list (AUT-2048)', () => {
  test('requested part shows mechanic and time, then assigning clears it', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    const assigned = await mockPickList(page, [REQUEST])

    await page.goto('/workshop/pick-list')
    await expect(page.getByRole('heading', { name: R.title })).toBeVisible()
    await expect(page.getByText(/WO-2026-0003 · Lukas Hofer/)).toBeVisible()
    await testInfo.attach('part-requests-open-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: R.assign }).click()
    await page.getByText('WB-1034-BOS').click()

    await expect(page.getByRole('heading', { name: R.title })).toHaveCount(0)
    const queueRow = page.getByRole('row', { name: /WO-2026-0003/ })
    await expect(queueRow).toBeVisible()
    await expect(queueRow.locator('td[data-column-id="partLines"]')).toHaveText('1')
    expect(assigned).toEqual([{ catalogItemId: 'catalog-1' }])
    await testInfo.attach('part-requests-assigned-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('shows no requests section without requests at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockPickList(page, [])

    await page.goto('/workshop/pick-list')
    await expect(page.getByRole('heading', { name: /Kommissionierung/ }).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: R.title })).toHaveCount(0)
    await testInfo.attach('part-requests-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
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
})
