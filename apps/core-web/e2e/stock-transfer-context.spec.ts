import { test, expect, type Page } from '@playwright/test'
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse, createMockStockTransfer, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'

const FROM_SITE_ID = 'site-from'
const TO_SITE_ID = 'site-to'
const TRANSFER_ID = 'transfer-context-1'
const ORDER_ID = 'order-ctx-1'
const ORDER_NUMBER = 'WA-2026-0042'
const NOTE = 'Kunde holt morgen früh ab'
const copy = DE_INVENTORY.stockTransfers

const SITES = [
  { id: FROM_SITE_ID, code: 'VIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
  { id: TO_SITE_ID, code: 'GRZ', name: 'Graz', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
]

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type MockOptions = { createStatus?: number; stored?: ReturnType<typeof createMockStockTransfer>[] }

/** Routes for the list, the create dialog and the detail; returns the POST bodies the page sent. */
async function mockTransferApi(page: Page, options: MockOptions = {}) {
  const posted: Array<Record<string, unknown>> = []
  let transfer = createMockStockTransfer({ id: TRANSFER_ID, transferNumber: 'TR-2026-0077', fromSiteId: FROM_SITE_ID, fromSiteName: 'Wien', toSiteId: TO_SITE_ID, toSiteName: 'Graz', requestedByMe: true })
  await ensureDefaultScopeContextHandshake(page)
  await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), TO_SITE_ID)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json(SITES)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json(SITES)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/history`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse([createMockInventoryItem({ id: 'catalog-1', sku: 'FILTER-01', name: 'Oil Filter' })]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill(json(createMockListResponse([createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER })]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fulfill(json(options.stored ?? []))
      return
    }
    const body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>
    posted.push(body)
    if (options.createStatus && options.createStatus >= 400) {
      await route.fulfill(json({ statusCode: options.createStatus, message: 'The workshop order does not exist in this tenant.' }, options.createStatus))
      return
    }
    transfer = {
      ...transfer,
      note: (body.note as string | undefined) ?? null,
      neededBy: (body.neededBy as string | undefined) ?? null,
      workshopOrderId: (body.workshopOrderId as string | undefined) ?? null,
      workshopOrderNumber: body.workshopOrderId ? ORDER_NUMBER : null,
    }
    await route.fulfill(json(transfer, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}`), (route) => route.fulfill(json(transfer)))
  return posted
}

async function openCreateDialog(page: Page) {
  const corePage = new AutoCorePage(page, copy.list.newTransfer)
  await corePage.navigate('/stock-transfers')
  await corePage.createButton.click()
  await page.getByLabel(copy.create.addParts).fill('FILTER')
  await page.getByRole('option', { name: 'FILTER-01' }).click()
}

for (const width of [375, 1280]) {
  test.describe(`Stock transfer request context at ${width}px (AUT-1670)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test(`WHEN a request is filed with note, needed-by date and workshop order THEN the detail shows all three and the order is a link`, async ({ page }, testInfo) => {
      const posted = await mockTransferApi(page)
      const errors = trackErrors(page)
      await openCreateDialog(page)

      await page.locator('#transfer-needed-by').fill('15.12.2026')
      await page.locator('#transfer-workshop-order').click()
      await page.getByRole('option', { name: new RegExp(ORDER_NUMBER) }).click()
      await page.getByLabel(copy.create.note).fill(NOTE)
      await expect(page.locator('#transfer-workshop-order')).toContainText(ORDER_NUMBER)
      await expect(page.locator('#transfer-needed-by')).toHaveValue('15.12.2026')
      await expect(page.locator('#transfer-note')).toHaveValue(NOTE)
      if (width === 375) {
        expect(await controlsShorterThan44(page.getByTestId('transfer-context-fields'))).toEqual([])
      }
      await testInfo.attach(`transfer-context-create-filled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()
      await expect(page).toHaveURL(`/stock-transfers/${TRANSFER_ID}`)

      expect(posted[0]).toMatchObject({ note: NOTE, neededBy: '2026-12-15', workshopOrderId: ORDER_ID })
      await expect(page.getByText(copy.detail.note, { exact: true })).toBeVisible()
      await expect(page.getByText(NOTE)).toBeVisible()
      await expect(page.getByText('15.12.2026')).toBeVisible()
      const link = page.getByRole('link', { name: ORDER_NUMBER })
      await expect(link).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}`)
      if (width === 375) expect(await pageOverflow(page)).toBe(0)
      await testInfo.attach(`transfer-context-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN a request is filed without context THEN nothing extra is sent and the detail shows no context fields`, async ({ page }, testInfo) => {
      const posted = await mockTransferApi(page)
      const errors = trackErrors(page)
      await openCreateDialog(page)
      await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()
      await expect(page).toHaveURL(`/stock-transfers/${TRANSFER_ID}`)

      expect(posted[0]).not.toHaveProperty('note')
      expect(posted[0]).not.toHaveProperty('neededBy')
      expect(posted[0]).not.toHaveProperty('workshopOrderId')
      await expect(page.getByRole('heading', { name: 'TR-2026-0077' })).toBeVisible()
      await expect(page.getByText(copy.detail.note, { exact: true })).toHaveCount(0)
      await expect(page.getByText(copy.detail.neededBy, { exact: true })).toHaveCount(0)
      await expect(page.getByText(copy.detail.workshopOrder, { exact: true })).toHaveCount(0)
      await testInfo.attach(`transfer-context-detail-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN the API rejects the workshop order THEN the user sees the failure and stays on the list`, async ({ page }, testInfo) => {
      await mockTransferApi(page, { createStatus: 400 })
      await openCreateDialog(page)
      await page.locator('#transfer-workshop-order').click()
      await page.getByRole('option', { name: new RegExp(ORDER_NUMBER) }).click()
      await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()

      await expect(page).toHaveURL(/\/stock-transfers$/)
      await expect(page.getByText(copy.create.failed).first()).toBeVisible()
      await expect(page.locator('[data-table-row="true"]').first()).not.toContainText(ORDER_ID)
      await expect(page.locator('body')).not.toContainText(ORDER_ID)
      await testInfo.attach(`transfer-context-create-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN the list has a request with context THEN the needed-by date and the order link show in the row`, async ({ page }, testInfo) => {
      const stored = [
        createMockStockTransfer({
          id: TRANSFER_ID,
          transferNumber: 'TR-2026-0077',
          fromSiteId: FROM_SITE_ID,
          fromSiteName: 'Wien',
          toSiteId: TO_SITE_ID,
          toSiteName: 'Graz',
          neededBy: '2026-12-15',
          workshopOrderId: ORDER_ID,
          workshopOrderNumber: ORDER_NUMBER,
        }),
      ]
      await mockTransferApi(page, { stored })
      const errors = trackErrors(page)
      await page.goto('/stock-transfers')

      const row = page.locator('[data-table-row="true"]').first()
      await expect(row).toContainText('15.12.2026')
      await expect(row.getByRole('link', { name: ORDER_NUMBER })).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}`)
      await testInfo.attach(`transfer-context-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
