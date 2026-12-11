import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import { collectFlowErrors } from './helpers/flow-errors'
import { deVehicleStock } from '../src/test/de-vehicleStock'
import { draftPurchase } from './utils/vehicle-purchase-mocks'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockVendor } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1835: a vendor with documents is deactivated instead of deleted; inactive vendors leave the pickers (synthetic data). */
const list = DE_FINANCE.vendors.list
const detail = DE_FINANCE.vendors.detail
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type MockVendor = ReturnType<typeof createMockVendor> & { is_active: boolean }

function vendors(): MockVendor[] {
  return [
    { ...createMockVendor({ id: 'vendor-active', name: 'Aktiv Teile GmbH', account_number: 'A-1' }), is_active: true },
    { ...createMockVendor({ id: 'vendor-former', name: 'Ehemals Parts Direct', account_number: 'F-1' }), is_active: true },
  ]
}

/** Stateful vendor API: list and picker hide inactive vendors unless `includeInactive=true`, delete is refused, PUT flips the status. */
async function mockVendorApi(page: Page, rows: MockVendor[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } })))
  await mockCursorList(page, {
    path: '/api/vendors',
    rows,
    filterRows: (all, params) => (params.get('includeInactive') === 'true' ? all : all.filter((row) => row.is_active)),
  })
  await page.route(/\/api\/vendors\/vendor-[a-z]+$/, async (route) => {
    const id = route.request().url().split('/').pop()
    const vendor = rows.find((row) => row.id === id)
    const method = route.request().method()
    if (!vendor) return route.fulfill(json({}, 404))
    if (method === 'DELETE') {
      return route.fulfill(
        json(
          { statusCode: 400, code: 'VENDOR_HAS_LINKED_RECORDS', message: 'linked', purchaseOrders: '1', purchaseInvoices: '2', vehiclePurchases: '0', vendorArticles: '0' },
          400,
        ),
      )
    }
    if (method === 'PUT') {
      const body = route.request().postDataJSON() as { isActive?: boolean }
      if (body.isActive !== undefined) vendor.is_active = body.isActive
    }
    return route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] }))
  })
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/(articles|unbilled-receipts)$/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/bank-history$/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/payables$/, (route) => route.fulfill(json({ open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 })))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/invoices$/, (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/open-orders(\?.*)?$/, (route) => route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })))
}

/** Errors of a flow without the one the test provokes on purpose (the refused delete). */
function unexpected(errors: string[], allowDeleteRefusal = false) {
  return errors.filter((message) => !(allowDeleteRefusal && (message.startsWith('http 400: ') || message.includes('status of 400'))))
}

/** Waits until the sonner toast with this text has finished fading in, so a screenshot shows it. */
async function toastShown(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
  await page.waitForTimeout(400)
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

async function mockVehiclePurchaseBase(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/vin-check'), (route) =>
    route.fulfill(json({ inStock: false, vehicleId: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => route.fulfill(json(createMockListResponse([]))))
}

async function openRowMenu(page: Page, name: string) {
  const row = page.getByRole('row').filter({ hasText: name })
  if (await row.count()) {
    await row.getByRole('cell').first().click({ button: 'right' })
  } else {
    await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: /Zeilenaktionen/ }).click()
  }
}

for (const width of [1280, 375]) {
  test.describe(`AUT-1835 vendor deactivation at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN deleting a vendor with documents fails THEN "Stattdessen deaktivieren" hides it from the list and "Inaktive anzeigen" brings it back', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      const deactivateInstead = page.getByRole('button', { name: list.deactivateInstead })
      await test.step('WHEN a vendor with documents is deleted THEN the refusal toast offers to deactivate instead', async () => {
        await mockVendorApi(page, vendors())
        await new AutoCorePage(page, list.title).navigate('/vendors')
        await expect(page.getByText('Ehemals Parts Direct').first()).toBeVisible()

        await openRowMenu(page, 'Ehemals Parts Direct')
        await page.getByRole('menuitem', { name: DE_FINANCE.actions.delete, exact: true }).or(page.getByRole('button', { name: DE_FINANCE.actions.delete, exact: true })).click()
        await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.delete, exact: true }).click()

        await expect(deactivateInstead).toBeVisible()
        await toastShown(page, list.deactivateInstead)
        await attach(page, testInfo, `vendor-delete-blocked-deactivate-offer-de-${width}`)
      })

      await test.step('WHEN the delete is refused THEN the toast names the reason and the link counts', async () => {
        const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Löschen nicht möglich' })
        await expect(toast).toContainText('1 Bestellung, 2 Eingangsrechnungen')
        await expect(toast).toContainText('Erst Verknüpfungen lösen')
        await expect(toast).not.toContainText('Fahrzeugank')
        await expect(toast).not.toContainText('Artikelzuordnung')
        await expect(toast.getByRole('button', { name: 'Stattdessen deaktivieren' })).toBeVisible()
        await expect(toast).toHaveCSS('opacity', '1')
        await testInfo.attach(`vendor-delete-linked-toast-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      await test.step('WHEN "Stattdessen deaktivieren" is clicked THEN the vendor leaves the list and "Inaktive anzeigen" brings it back', async () => {
        await deactivateInstead.click()
        await expect(page.getByText(list.deactivated).first()).toBeVisible()
        await page.getByRole('button', { name: deCommon.dataTable.refreshList }).click()
        await expect(page.getByText('Ehemals Parts Direct')).toHaveCount(0)
        await expect(page.getByText('Aktiv Teile GmbH').first()).toBeVisible()
        await attach(page, testInfo, `vendor-list-inactive-hidden-de-${width}`)

        await page.getByLabel(list.showInactive).click()
        await expect(page.getByText('Ehemals Parts Direct').first()).toBeVisible()
        await expect(page.getByText(list.statusInactive, { exact: true }).first()).toBeVisible()
        if (width < 768) expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
        await attach(page, testInfo, `vendor-list-show-inactive-de-${width}`)
      })
      expect(unexpected(errors, true)).toEqual([])
    })

    test('WHEN a vendor is deactivated and reactivated on the detail page THEN the badge and the button follow', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockVendorApi(page, vendors())
      await new AutoCorePage(page, detail.deactivate).navigate('/vendors/vendor-former')

      await page.getByRole('button', { name: detail.deactivate }).click()
      await expect(page.getByTestId('vendor-inactive-badge')).toBeVisible()
      const reactivate = page.getByRole('button', { name: detail.activate })
      await expect(reactivate).toBeVisible()
      if (width < 768) {
        const box = await reactivate.boundingBox()
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
      }
      await attach(page, testInfo, `vendor-detail-inactive-de-${width}`)

      await reactivate.click()
      await expect(page.getByTestId('vendor-inactive-badge')).toHaveCount(0)
      await expect(page.getByRole('button', { name: detail.deactivate })).toBeVisible()
      await attach(page, testInfo, `vendor-detail-reactivated-de-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN a vendor is inactive THEN the purchase order vendor picker does not offer it', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      const rows = vendors()
      rows[1].is_active = false
      await mockVendorApi(page, rows)
      await new AutoCorePage(page, DE_FINANCE.purchaseOrders.create.createButton).navigate('/purchase-orders/new')

      await expect(page.getByRole('option', { name: /Aktiv Teile GmbH/ })).toBeVisible()
      await expect(page.getByRole('option', { name: /Ehemals Parts Direct/ })).toHaveCount(0)
      await attach(page, testInfo, `po-vendor-picker-without-inactive-de-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN a vendor is inactive THEN the vehicle purchase picker does not offer it', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      const rows = vendors()
      rows[1].is_active = false
      await mockVendorApi(page, rows)
      await mockVehiclePurchaseBase(page)
      await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/new')

      const picker = page.locator('select').filter({ hasText: deVehicleStock.purchase.selectVendor })
      await expect(picker.locator('option', { hasText: 'Aktiv Teile GmbH' })).toHaveCount(1)
      await expect(picker.locator('option', { hasText: 'Ehemals Parts Direct' })).toHaveCount(0)
      // Render the native option list inline so the screenshot shows which suppliers are offered.
      await picker.evaluate((el: HTMLSelectElement) => {
        el.size = el.options.length
        el.style.height = 'auto'
      })
      // Every option must be fully visible in the screenshot (nothing clipped).
      expect(await picker.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
      await attach(page, testInfo, `vehicle-purchase-vendor-picker-without-inactive-de-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN an existing vehicle purchase belongs to an inactive vendor THEN the vendor is still shown', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      const rows = vendors()
      rows[1].is_active = false
      await mockVendorApi(page, rows)
      await mockVehiclePurchaseBase(page)
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/purchase-inactive'), (route) =>
        route.fulfill(json(draftPurchase('purchase-inactive', { vin: 'WVWZZZ1JZXW000001', vendor_id: 'vendor-former' }))),
      )
      await new AutoCorePage(page, deVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/purchase-inactive')

      const picker = page.locator('select').filter({ hasText: deVehicleStock.purchase.selectVendor })
      await expect(picker.locator('option:checked')).toHaveText('Ehemals Parts Direct')
      await attach(page, testInfo, `vehicle-purchase-inactive-vendor-kept-de-${width}`)
      expect(errors).toEqual([])
    })
  })
}
