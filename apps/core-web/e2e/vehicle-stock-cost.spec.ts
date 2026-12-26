import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { createMockVehicleStockRow } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1706: external cost (paint shop, transport, external inspection) is booked on the stock vehicle and can be cancelled. */
const cost = deVehicleStock.stockDetail.cost
const VEHICLE_ID = 'veh-cost-1'

type Entry = Record<string, unknown>

function purchaseEntry(): Entry {
  return { id: 'p1', entry_type: 'PURCHASE', amount: '10000.00', posting_date: '2026-12-01', notes: null }
}

/** A stateful vehicle backend: booking and cancelling change the ledger and the cost basis the detail returns. */
async function mockVehicle(page: Page, options: { failBooking?: boolean } = {}) {
  const entries: Entry[] = [purchaseEntry()]
  const requests: Array<{ url: string; body: unknown }> = []
  const basis = () => entries.reduce((sum, entry) => sum + Number(entry.amount), 0).toFixed(2)

  await mockVehicleNovaStatus(page, VEHICLE_ID)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...createMockVehicleStockRow({ id: VEHICLE_ID, make: 'Audi', model: 'A4', stock_status: 'IN_STOCK' }),
        cost_basis: basis(),
        key_number: null,
        registration_certificate_no: null,
        reserved_for_customer_id: null,
        reserved_for_customer: null,
        location_id: null,
        ledger_entries: entries,
        purchases: [],
        sales: [],
        workshop_orders: [],
      }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/costs`), (route) => {
    const body = route.request().postDataJSON()
    requests.push({ url: route.request().url(), body })
    if (options.failBooking) {
      return route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 422, code: 'VEHICLE_COST_NOT_ALLOWED', message: 'not allowed' }),
      })
    }
    entries.push({
      id: 'c1',
      entry_type: 'ADJUSTMENT',
      amount: Number(body.amount).toFixed(2),
      posting_date: '2026-12-02',
      notes: null,
      cost_category: body.category,
      supplier: body.supplier ?? null,
      document_reference: body.documentReference ?? null,
    })
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(entries.at(-1)) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/costs/c1/reverse`), (route) => {
    requests.push({ url: route.request().url(), body: null })
    const original = entries.find((entry) => entry.id === 'c1')!
    entries.push({
      id: 'c2',
      entry_type: 'ADJUSTMENT',
      amount: (-Number(original.amount)).toFixed(2),
      posting_date: '2026-12-03',
      notes: null,
      cost_category: original.cost_category,
      reversal_of_id: 'c1',
    })
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(entries.at(-1)) })
  })
  return requests
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

async function fillCost(page: Page) {
  await page.getByRole('button', { name: cost.add }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(cost.amount).fill('350,00')
  await dialog.getByLabel(cost.supplier).fill('Smart Repair GmbH')
  await dialog.getByLabel(cost.document).fill('RE-1')
  return dialog
}

for (const width of [1280, 375]) {
  test.describe(`Vehicle stock external cost at ${width}px (AUT-1706)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
    })

    test(`WHEN 350 EUR is booked THEN cost basis rises by 350 and the journal names type, supplier and receipt (${width})`, { tag: ['@golden-vehicle'] }, async ({
      page,
    }, testInfo) => {
      const requests = await mockVehicle(page)
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
      await expect(page.getByText(/10\.000,00/).first()).toBeVisible()

      const dialog = await fillCost(page)
      await attach(page, testInfo, `vehicle-cost-dialog-filled-de-${width}`)
      for (const button of await dialog.getByRole('button').all()) {
        if (await button.isVisible()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(width === 375 ? 44 : 30)
      }
      await dialog.getByRole('button', { name: cost.save }).click()

      await expect(page.getByText(/10\.350,00/).first()).toBeVisible()
      await expect(page.getByText('Smart Repair GmbH · RE-1')).toBeVisible()
      await expect(page.getByText(cost.categories.REPAIR)).toBeVisible()
      expect(requests[0].body).toMatchObject({ amount: 350, category: 'REPAIR', supplier: 'Smart Repair GmbH', documentReference: 'RE-1' })
      expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await attach(page, testInfo, `vehicle-cost-booked-de-${width}`)
    })

    test(`WHEN a booked cost is cancelled THEN a Storno row appears and cost basis drops back (${width})`, async ({
      page,
    }, testInfo) => {
      await mockVehicle(page)
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
      const dialog = await fillCost(page)
      await dialog.getByRole('button', { name: cost.save }).click()
      await expect(page.getByText(/10\.350,00/).first()).toBeVisible()

      await page.getByRole('button', { name: cost.reverse }).click()
      await attach(page, testInfo, `vehicle-cost-reverse-confirm-de-${width}`)
      await page.getByRole('alertdialog').getByRole('button', { name: cost.reverse }).click()

      await expect(page.getByText(`${cost.reversal}: ${cost.categories.REPAIR}`)).toBeVisible()
      await expect(page.getByText(/10\.000,00/).first()).toBeVisible()
      await expect(page.getByRole('button', { name: cost.reverse })).toHaveCount(0)
      await attach(page, testInfo, `vehicle-cost-reversed-de-${width}`)
    })

    test(`WHEN the amount is invalid THEN an inline error shows and no request is sent (${width})`, async ({ page }, testInfo) => {
      const requests = await mockVehicle(page)
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
      await page.getByRole('button', { name: cost.add }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(cost.amount).fill('abc')
      await dialog.getByRole('button', { name: cost.save }).click()

      await expect(dialog.getByRole('alert')).toHaveText(cost.amountInvalid)
      expect(requests).toHaveLength(0)
      await attach(page, testInfo, `vehicle-cost-invalid-amount-de-${width}`)
    })

    test(`WHEN the server refuses the booking THEN the translated error shows and the ledger is unchanged (${width})`, async ({
      page,
    }, testInfo) => {
      await mockVehicle(page, { failBooking: true })
      await page.goto(`/vehicle-stock/${VEHICLE_ID}`)
      const dialog = await fillCost(page)
      await dialog.getByRole('button', { name: cost.save }).click()

      await expect(page.getByText(deErrors.codes.VEHICLE_COST_NOT_ALLOWED).first()).toBeVisible()
      await expect(page.getByText(/10\.000,00/).first()).toBeVisible()
      await attach(page, testInfo, `vehicle-cost-error-de-${width}`)
    })
  })
}
