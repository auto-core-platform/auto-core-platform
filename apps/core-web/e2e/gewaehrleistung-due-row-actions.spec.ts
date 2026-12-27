import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockEmptyPayerProposal } from './utils/start-service-mocks'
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

async function setup(page: Page, width: number, consent: boolean, openMenu = true) {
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
  if (openMenu) await row.first().getByRole('button', { name: /Aktionen für/ }).click()
  return row.first().getByRole('button', { name: /Aktionen für/ })
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Gewährleistung fällig row actions (AUT-1768)', () => {
  for (const width of [375, 1280]) {
    test(`menu offers plan, call and customer at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const trigger = await setup(page, width, true, false)
      expect((await trigger.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await trigger.click()
      const plan = page.getByRole('menuitem', { name: deVehicles.dueRowActions.plan })
      await expect(plan).toBeVisible()
      await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.call })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.openCustomer })).toBeVisible()
      expect((await plan.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      expect(errors).toEqual([])
      await attach(testInfo, `gewaehrleistung-due-row-actions-de-${width}`, page)
    })
  }

  test('keyboard opens the menu and activates Kunde öffnen', async ({ page }) => {
    const trigger = await setup(page, 1280, true, false)
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.plan })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.call })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.openCustomer })).toBeFocused()
    await page.keyboard.press('Enter')
    await page.waitForURL(/\/customers\/cust-act-1/)
  })

  test('call is hidden without phone consent', async ({ page }, testInfo) => {
    await setup(page, 1280, false)
    await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.plan })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: deVehicles.dueRowActions.call })).toHaveCount(0)
    await attach(testInfo, 'gewaehrleistung-due-row-actions-no-call-de-1280', page)
  })

  test('plan opens the planner with vehicle, customer and reason prefilled', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: [] }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          timezone: 'Europe/Vienna',
          slotMinutes: 60,
          range: { from: '2026-12-14T05:30:00.000Z', to: '2026-12-15T05:30:00.000Z' },
          bays: [],
          openings: [],
          holidays: [],
          employeesAway: [],
          bookings: [],
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mechanics: [], bays: [] }) }),
    )
    // AUT-3682: the create sheet asks for the vehicle's open notices.
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-act-1/notices'), (route) => route.fulfill({ json: { data: [], open_count: 0 } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-act-1'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'veh-act-1',
          make: 'Skoda',
          model: 'Octavia',
          year: 2020,
          plate: 'W-3001',
          customer: { id: 'cust-act-1', first_name: 'Andrea', last_name: 'Steiner 1' },
        }),
      }),
    )
    // AUT-3776: the create sheet asks for the prefilled vehicle's open orders.
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, pageSize: 5, pageCount: 0 } }) }),
    )
    await mockEmptyPayerProposal(page)
    await setup(page, 1280, true)
    await page.getByRole('menuitem', { name: deVehicles.dueRowActions.plan }).click()
    await page.waitForURL(/\/workshop\/planner\?/)
    const params = new URL(page.url()).searchParams
    expect(params.get('vehicleId')).toBe('veh-act-1')
    const selected = page.getByTestId('planner-selected-vehicle')
    await expect(selected).toContainText('W-3001')
    await expect(selected).toContainText('Andrea Steiner 1')
    await expect(page.locator('#planner-issue')).toHaveValue('Gewährleistungs-Check vor Ablauf 10.01.2027')
    expect(errors).toEqual([])
    await attach(testInfo, 'gewaehrleistung-due-row-actions-plan-prefill-de-1280', page)
  })
})
