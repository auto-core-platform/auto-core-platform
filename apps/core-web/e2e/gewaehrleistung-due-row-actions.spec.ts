import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { trackErrors } from './utils/track-errors'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1768: row actions "Termin planen", "Anrufen", "Kunde öffnen" on the warranty-due list. */
const PATH = '/vehicles/gewaehrleistung-due'
const API = '/api/vehicle-stock/gewaehrleistung-due'

const dueRow = (index: number, consent: boolean) => ({
  id: `gwl-actions-${index}`,
  sale_number: `V-${3000 + index}`,
  vehicle_id: `veh-act-${index}`,
  customer_id: `cust-act-${index}`,
  vehicle: { id: `veh-act-${index}`, make: 'Skoda', model: 'Octavia', year: 2020, plate: `W-${3000 + index}`, vin: null },
  customer: {
    id: `cust-act-${index}`,
    first_name: 'Andrea',
    last_name: `Steiner ${index}`,
    company_name: null,
    email: null,
    phone: `+43 660 123456${index}`,
  },
  phone_consent_allowed: consent,
  handed_over_at: '2026-01-10T00:00:00.000Z',
  gewaehrleistung_ends_on: '2027-01-10T00:00:00.000Z',
  presumption_ends_on: null,
  gewaehrleistung_rule_version: null,
})

async function setup(page: Page, width: number, consent: boolean) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  await mockCursorList(page, { path: API, rows: [dueRow(1, consent)] })
  await page.setViewportSize({ width, height: width < 768 ? 812 : 800 })
  await new AutoCorePage(page, deVehicles.gewaehrleistungDue.title).navigate(PATH)
  const row = width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')
  await expect(row.first()).toBeVisible()
  await row.first().getByRole('button', { name: /Aktionen für/ }).click()
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Gewährleistung fällig row actions (AUT-1768)', () => {
  for (const width of [375, 1280]) {
    test(`menu offers plan, call and customer at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await setup(page, width, true)
      const plan = page.getByRole('menuitem', { name: deVehicles.dueRowActions.plan })
      await expect(plan).toBeVisible()
      await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.call })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.openCustomer })).toBeVisible()
      expect((await plan.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect(errors).toEqual([])
      await attach(testInfo, `gewaehrleistung-due-row-actions-de-${width}`, page)
    })
  }

  test('call is hidden without phone consent', async ({ page }, testInfo) => {
    await setup(page, 1280, false)
    await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.plan })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.call })).toHaveCount(0)
    await attach(testInfo, 'gewaehrleistung-due-row-actions-no-call-de-1280', page)
  })

  test('plan opens the planner with vehicle and reason prefilled', async ({ page }) => {
    await setup(page, 1280, true)
    await page.getByRole('menuitem', { name: deVehicles.dueRowActions.plan }).click()
    await page.waitForURL(/\/workshop\/planner\?/)
    const params = new URL(page.url()).searchParams
    expect(params.get('vehicleId')).toBe('veh-act-1')
    expect(params.get('reason')).toContain('Gewährleistungs-Check vor Ablauf')
  })
})
