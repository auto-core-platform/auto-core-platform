import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import enInventory from '../../../locales/en/inventory.json' with { type: 'json' }
import { DE_INVENTORY } from './helpers/de-inventory'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockInventoryItem, createMockListResponse, createMockStockTransfer } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

const FROM = 'site-from'
const TO = 'site-to'
const TRANSFER_ID = 'transfer-quantities-1'
const BIN_ID = 'bin-to-1'
const SITES = [
  { id: FROM, code: 'VIE', name: 'Wien', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
  { id: TO, code: 'MUC', name: 'München', legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' },
]
const detail = deInventory.stockTransfers.detail
const create = deInventory.stockTransfers.create
const field = deInventory.quantityField

type Status = 'REQUESTED' | 'APPROVED' | 'SHIPPED'

function transferOf(status: Status, unit: string) {
  const shipped = status === 'SHIPPED' ? '1500.000' : '0.000'
  return createMockStockTransfer({
    id: TRANSFER_ID,
    transferNumber: 'TR-2026-0036',
    fromSiteId: FROM,
    fromSiteName: 'Wien',
    toSiteId: TO,
    toSiteName: 'München',
    status,
    version: 3,
    requestedByMe: true,
    lines: [
      {
        id: 'line-1',
        catalogItemId: 'catalog-1',
        sku: 'CLIP-01',
        name: 'Clip',
        unit,
        requestedQty: '1500.000',
        approvedQty: status === 'REQUESTED' ? '0.000' : '1500.000',
        shippedQty: shipped,
        receivedQty: '0.000',
        returnedQty: '0.000',
        sourceLocationId: null,
        destLocationId: status === 'SHIPPED' ? BIN_ID : null,
      },
    ],
  })
}

async function mockSites(page: Page, activeSiteId: string) {
  await page.addInitScript((siteId) => window.localStorage.setItem('e2e-active-site-id', siteId), activeSiteId)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: SITES }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill({ json: SITES }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill({ json: { count: 0 } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/stock-at-site'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ json: [{ id: BIN_ID, code: 'A-1', name: 'Regal 1', type: 'bin', siteId: TO }] }),
  )
}

/** Opens the detail page and returns the bodies of the posted actions. */
async function openDetail(page: Page, status: Status, unit = 'pcs', width = 375) {
  await page.setViewportSize({ width, height: 900 })
  await mockSites(page, status === 'SHIPPED' ? TO : FROM)
  const transfer = transferOf(status, unit)
  const posted: Array<{ lines: Array<Record<string, unknown>> }> = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}`), (route) => route.fulfill({ json: transfer }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/history`), (route) => route.fulfill({ json: [] }))
  for (const action of ['approve', 'receive', 'return']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/stock-transfers/${TRANSFER_ID}/${action}`), async (route) => {
      posted.push(route.request().postDataJSON())
      await route.fulfill({ json: transfer })
    })
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/catalog-1'), (route) =>
    route.fulfill({ json: { ...createMockInventoryItem({ id: 'catalog-1', sku: 'CLIP-01', name: 'Clip' }), default_locations: [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/catalog-1/stock-by-location'), (route) => route.fulfill({ json: [] }))
  await new AutoCorePage(page, '').navigate(`/stock-transfers/${TRANSFER_ID}`)
  await expect(page.getByRole('heading', { name: /TR-2026-0036/ })).toBeVisible()
  return posted
}

async function openCreate(page: Page, unit: string, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await mockSites(page, TO)
  const posted: Array<{ lines: Array<Record<string, unknown>> }> = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: [] })
    posted.push(route.request().postDataJSON())
    await route.fulfill({ json: transferOf('REQUESTED', unit) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill({ json: createMockListResponse([{ ...createMockInventoryItem({ id: 'catalog-1', sku: 'CLIP-01', name: 'Clip' }), unit }]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => route.fulfill({ json: { data: [], meta: { total: 0 } } }))

  const corePage = new AutoCorePage(page, DE_INVENTORY.stockTransfers.list.newTransfer)
  await corePage.navigate('/stock-transfers')
  await corePage.createButton.click()
  await page.getByLabel(create.fromSite).click()
  await page.getByRole('option', { name: /Wien/ }).click()
  await page.getByLabel(create.addParts).fill('CLIP')
  await page.getByRole('option', { name: 'CLIP-01' }).click()
  return { posted, quantity: page.getByLabel(create.requestedQtyAria.replace('{{sku}}', 'CLIP-01')) }
}

/** Puts a field into the middle of the screen: at the edge it sits behind the bottom navigation. */
async function center(target: Locator) {
  await target.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await expect(target).toBeInViewport({ ratio: 1 })
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Stock transfer quantities in German writing (AUT-3541)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN "1.200" is requested at ${width}px THEN 1200 is sent`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { posted, quantity } = await openCreate(page, 'pcs', width)
      await quantity.fill('1.200')
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await attach(page, testInfo, `transfer-create-grouped-qty-de-${width}`)

      await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()
      await expect.poll(() => posted[0]?.lines[0]?.requestedQty).toBe(1200)
      expect(errors).toEqual([])
    })
  }

  test('WHEN "2,5" is requested for a piece part THEN the field and the grey button say why', async ({ page }, testInfo) => {
    const { posted, quantity } = await openCreate(page, 'pcs', 375)
    await quantity.fill('2,5')

    await expect(page.getByTestId('qty-error-CLIP-01')).toHaveText(field.notWhole)
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText(field.notWhole)
    await attach(page, testInfo, 'transfer-create-fraction-pieces-de-375')
    expect(posted).toEqual([])
  })

  test('WHEN "2,5" is requested in litres THEN 2.5 is sent', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { posted, quantity } = await openCreate(page, 'l', 375)
    await quantity.fill('2,5')
    await expect(page.getByTestId('qty-error-CLIP-01')).toHaveCount(0)
    await attach(page, testInfo, 'transfer-create-litres-de-375')

    await page.getByRole('button', { name: DE_INVENTORY.actions.submitRequest }).click()
    await expect.poll(() => posted[0]?.lines[0]?.requestedQty).toBe(2.5)
    expect(errors).toEqual([])
  })

  test('WHEN "1.200" is approved THEN 1200 is sent', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posted = await openDetail(page, 'REQUESTED')
    await page.getByLabel(detail.approveQtyLabel.replace('{{part}}', 'CLIP-01')).fill('1.200')
    await attach(page, testInfo, 'transfer-approve-grouped-qty-de-375')

    await page.getByRole('button', { name: DE_INVENTORY.actions.approve, exact: true }).click()
    await expect.poll(() => posted[0]?.lines[0]?.approvedQty).toBe(1200)
    expect(errors).toEqual([])
  })

  test('WHEN "2,5" is approved for a piece part THEN the field says why and nothing is sent', async ({ page }, testInfo) => {
    const posted = await openDetail(page, 'REQUESTED')
    const input = page.getByLabel(detail.approveQtyLabel.replace('{{part}}', 'CLIP-01'))
    await input.fill('2,5')

    await expect(page.getByRole('alert')).toHaveText(field.notWhole)
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await attach(page, testInfo, 'transfer-approve-fraction-pieces-de-375')
    await page.getByRole('button', { name: DE_INVENTORY.actions.approve, exact: true }).click()
    await expect(page.getByText(detail.toast.approveQtyInvalid)).toBeVisible()
    expect(posted).toEqual([])
  })

  test('WHEN "1.200" is received THEN 1200 is sent', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posted = await openDetail(page, 'SHIPPED')
    const input = page.getByPlaceholder(detail.receiveQtyPlaceholder)
    await expect(input).toHaveValue('1500')
    await input.fill('1.200')
    await center(input)
    await attach(page, testInfo, 'transfer-receive-grouped-qty-de-375')

    await page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true }).click()
    await expect.poll(() => posted[0]?.lines[0]?.receiveQty).toBe(1200)
    expect(errors).toEqual([])
  })

  test('WHEN "1.200" is returned THEN the dialog shows 1.200, names why confirm is grey, and sends 1200', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const posted = await openDetail(page, 'SHIPPED')
    await page.getByPlaceholder(detail.returnQtyPlaceholder).fill('1.200')
    await page.getByRole('button', { name: DE_INVENTORY.actions.returnUnreceived, exact: true }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByTestId('return-summary')).toContainText('1.200')
    const confirm = dialog.getByRole('button', { name: detail.returnDialog.confirm })
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(detail.returnDialog.reasonRequired)
    await attach(page, testInfo, 'transfer-return-grouped-qty-de-375')

    await dialog.getByRole('radio').first().check()
    await confirm.click()
    await expect.poll(() => posted[0]?.lines[0]?.returnQty).toBe(1200)
    expect(errors).toEqual([])
  })

  test('WHEN receive holds an unreadable quantity THEN the field says why and nothing is sent', async ({ page }, testInfo) => {
    const posted = await openDetail(page, 'SHIPPED')
    const input = page.getByPlaceholder(detail.receiveQtyPlaceholder)
    await input.fill('1,200.5')

    await expect(page.getByRole('alert')).toHaveText(field.unreadable)
    await center(page.getByRole('alert'))
    await expect(input).toBeInViewport({ ratio: 1 })
    await attach(page, testInfo, 'transfer-receive-unreadable-de-375')
    await page.getByRole('button', { name: DE_INVENTORY.actions.receiveStock, exact: true }).click()
    await expect(page.getByText(detail.toast.qtyInvalid)).toBeVisible()
    expect(posted).toEqual([])
  })

  test('WHEN reject has no reason THEN the grey button names why', async ({ page }, testInfo) => {
    await openDetail(page, 'REQUESTED')
    await page.getByRole('button', { name: DE_INVENTORY.actions.reject, exact: true }).click()

    await expect(page.getByTestId('disabled-reason')).toHaveText(detail.rejectDialog.reasonRequired)
    await attach(page, testInfo, 'transfer-reject-reason-missing-de-375')
  })

  test('WHEN a position has no source bin THEN the grey ship button names why', async ({ page }, testInfo) => {
    await openDetail(page, 'APPROVED')

    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.ship, exact: true })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toHaveText(detail.shipBlockedBin)
    await attach(page, testInfo, 'transfer-ship-bin-missing-de-375')
  })

  test('WHEN the UI is English THEN "1.200" still means 1200 and errors are English', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    const posted = await openDetail(page, 'REQUESTED')
    const input = page.getByLabel(enInventory.stockTransfers.detail.approveQtyLabel.replace('{{part}}', 'CLIP-01'))
    await input.fill('1.600')
    await expect(page.getByRole('alert')).toHaveText(enInventory.quantityField.aboveRequested.replace('{{max}}', '1.500'))
    await attach(page, testInfo, 'transfer-approve-above-requested-en-375')

    await input.fill('1.200')
    await page.getByRole('button', { name: enInventory.actions.approve, exact: true }).click()
    await expect.poll(() => posted[0]?.lines[0]?.approvedQty).toBe(1200)
  })
})
