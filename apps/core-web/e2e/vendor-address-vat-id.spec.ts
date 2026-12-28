import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockVendor } from './utils/mock-factories'
import { trackFlowErrors } from './helpers/flow-errors'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }

/** AUT-1829: address, country and VAT ID of a vendor (synthetic data). */
const VENDOR_ID = 'vendor-address-1829'
const L = deFinance.vendors.detail.address
const O = deFinance.vendors.detail.ordering
const field = (page: Page, label: string) => page.getByTestId('vendor-address-form').getByLabel(label, { exact: true })
const saveButton = (page: Page) => page.getByTestId('vendor-save-bar').getByRole('button', { name: deFinance.vendors.detail.saveBar.save })
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type StoredVendor = ReturnType<typeof createMockVendor> & Record<string, unknown>

async function mockVendor(page: Page, options: { rejectWith?: string } = {}) {
  const vendor: StoredVendor = createMockVendor({ id: VENDOR_ID, name: 'Mahle Filter' })
  const puts: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/duplicates'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/bank-history`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/articles`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/payables`), (route) =>
    route.fulfill(json({ open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/invoices`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}/open-orders`), (route) =>
    route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR_ID}`), (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, string>
      puts.push(body)
      if (options.rejectWith) {
        return route.fulfill(json({ statusCode: 400, code: options.rejectWith, message: 'invalid' }, 400))
      }
      Object.assign(vendor, {
        address_street: body.addressStreet || null,
        address_zip: body.addressZip || null,
        address_city: body.addressCity || null,
        address_country: body.addressCountry || null,
        vat_id: body.vatId || null,
      })
    }
    return route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [] }))
  })
  return puts
}

/** Every failed /api/vendors response of the flow (trackFlowErrors only watches purchase and inventory calls). */
function trackApiFailures(page: Page) {
  const failed: string[] = []
  page.on('response', (res) => {
    if (res.url().includes('/api/vendors') && res.status() >= 400) failed.push(`${res.request().method()} ${res.url()} ${res.status()}`)
  })
  return failed
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

async function open(page: Page) {
  await new AutoCorePage(page, 'Mahle Filter').navigate(`/vendors/${VENDOR_ID}`)
  await expect(page.getByTestId('vendor-address-form')).toBeVisible()
}

async function expectTouchTargets(page: Page, width: number) {
  if (width >= 640) return
  for (const label of [L.street, L.zip, L.city, L.country, L.vatId]) {
    expect((await field(page, label).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  const form = (await page.getByTestId('vendor-address-form').boundingBox())!
  expect(form.x + form.width).toBeLessThanOrEqual(width)
}

for (const width of [375, 1280]) {
  test.describe(`Vendor address and VAT ID at ${width}px (AUT-1829)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN address, country and a spaced UID are saved THEN the UID is sent without spaces and survives a reload', async ({ page }, testInfo) => {
      const errors = trackFlowErrors(page)
      const apiFailures = trackApiFailures(page)
      const puts = await mockVendor(page)
      await open(page)

      await test.step('WHEN the vendor has no address yet THEN all address fields are empty and touch-sized', async () => {
        for (const label of [L.street, L.zip, L.city, L.country, L.vatId]) {
          await expect(field(page, label)).toHaveValue('')
        }
        await expectTouchTargets(page, width)
        await shot(page, testInfo, `vendor-address-empty-de-${width}`)
        expect(errors.consoleErrors).toEqual([])
        expect(apiFailures).toEqual([])
      })

      await test.step('WHEN address, country and a spaced UID are saved THEN the UID is sent without spaces and survives the reload', async () => {
        await field(page, L.street).fill('Ring 1')
        await field(page, L.zip).fill('1010')
        await field(page, L.city).fill('Wien')
        await field(page, L.country).fill('at')
        await field(page, L.vatId).fill('atu 1234 5678')
        await expect(saveButton(page)).toBeInViewport()
        expect((await saveButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await testInfo.attach(`vendor-save-bar-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        const saved = page.waitForResponse((res) => res.request().method() === 'PUT' && res.url().includes(VENDOR_ID))
        await saveButton(page).click()
        await saved

        expect(puts[0]).toMatchObject({ addressCountry: 'AT', vatId: 'ATU12345678', addressStreet: 'Ring 1' })
        await expect(page.getByText(L.saved)).toBeVisible()
        await shot(page, testInfo, `vendor-address-saved-de-${width}`)

        await page.reload()
        await expect(field(page, L.vatId)).toHaveValue('ATU12345678')
        await expect(field(page, L.city)).toHaveValue('Wien')
        await expect(field(page, L.country)).toHaveValue('AT')
        await shot(page, testInfo, `vendor-address-reloaded-de-${width}`)
      })
      expect(errors.consoleErrors).toEqual([])
      expect(apiFailures).toEqual([])
    })
  })
}

test.describe('Vendor ordering and delivery card (AUT-3723)', () => {
  test.use({ viewport: { width: 375, height: 900 } })

  test('WHEN a return address is added at 375px THEN the card fits, its targets are touch-sized and no errors occur', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    const apiFailures = trackApiFailures(page)
    await mockVendor(page)
    await open(page)
    const card = page.getByTestId('vendor-ordering-form')

    await card.getByRole('button', { name: O.add.RETURN }).click()
    await card.getByLabel(O.parts.street, { exact: true }).fill('Dock 3')

    for (const control of [
      card.getByLabel(O.leadDays, { exact: true }),
      card.getByLabel(O.cutoff, { exact: true }),
      card.getByLabel(O.portalUrl, { exact: true }),
      card.getByRole('button', { name: O.add.PICKUP }),
      card.getByRole('button', { name: O.save }),
    ]) {
      await expect.poll(async () => Math.round((await control.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    await expect.poll(async () => {
      const box = await card.boundingBox()
      return box ? Math.round(box.x + box.width) : Infinity
    }).toBeLessThanOrEqual(375)
    await shot(page, testInfo, 'vendor-ordering-card-de-375')
    expect(errors.consoleErrors).toEqual([])
    expect(apiFailures).toEqual([])
  })
})
