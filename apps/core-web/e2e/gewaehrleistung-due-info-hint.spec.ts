import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockCursorList } from './utils/cursor-list-mock'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1783: both deadline columns explain their term; the description names the target group and next step. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const saleRow = {
  id: 'gwl-hint-1',
  sale_number: 'V-4001',
  vehicle_id: 'veh-hint-1',
  customer_id: 'cust-hint-1',
  vehicle: { id: 'veh-hint-1', make: 'Opel', model: 'Corsa', year: 2021, plate: 'W-GW41', vin: null },
  customer: { id: 'cust-hint-1', first_name: 'Susi', last_name: 'Sorglos', company_name: null },
  handed_over_at: '2025-12-05T00:00:00.000Z',
  gewaehrleistung_ends_on: '2027-01-20T00:00:00.000Z',
  presumption_ends_on: '2027-06-20T00:00:00.000Z',
  gewaehrleistung_rule_version: null,
}

async function open(page: Page, rows: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await mockCursorList(page, { path: API, rows: rows as never[] })
  await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
}

test.describe('Gewährleistung fällig: Fachbegriffe erklärt (AUT-1783)', () => {
  test('presumption hint opens its explanation and the description names the next step', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page, [saleRow])
    await expect(page.getByText(deVehicles.gewaehrleistungDue.description)).toBeVisible()

    await page.getByRole('button', { name: deVehicles.gewaehrleistungDue.presumptionEndsInfoAria }).click()
    await expect(page.getByRole('dialog').getByText(deVehicles.gewaehrleistungDue.presumptionEndsInfo)).toBeVisible()
    await testInfo.attach('gewaehrleistung-due-presumption-hint-open-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('base period hint opens its explanation', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page, [saleRow])
    await page.getByRole('button', { name: deVehicles.gewaehrleistungDue.warrantyEndsInfoAria }).click()
    await expect(page.getByRole('dialog').getByText(deVehicles.gewaehrleistungDue.warrantyEndsInfo)).toBeVisible()
    await testInfo.attach('gewaehrleistung-due-base-hint-open-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('empty list still shows the description (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await open(page, [])
    await expect(page.getByText(deVehicles.gewaehrleistungDue.description)).toBeVisible()
    await expect(page.getByText(deVehicles.gewaehrleistungDue.empty)).toBeVisible()
    await testInfo.attach('gewaehrleistung-due-empty-description-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
