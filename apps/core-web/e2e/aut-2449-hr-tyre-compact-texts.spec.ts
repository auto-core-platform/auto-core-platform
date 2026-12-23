import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { mockEmployeeSideEndpoints, mockEmployeesApi, watchForErrors } from './utils/hr-employee-mocks'
import { isTableRow } from './utils/list-row'

/**
 * AUT-2449: Kompakte Texte leftovers on HR employees and the tyre-set detail.
 * HR: no per-row "Ohne Konto" badge, no subtitle in "Mitarbeiter anlegen", no "Nächste Schritte" box in the drawer.
 * Tyre set: an unmeasured set shows one concise notice, not two sentences.
 */
const MECHANIC_ID = '11111111-1111-4111-8111-111111111111'
const employee = (id: string, name: string) => ({
  id,
  name,
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 0,
  userId: null as string | null,
  motherLanguageCode: null,
  hiredOn: '2026-01-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12875,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

async function openEmployees(page: Page) {
  await mockEmployeesApi(page, {
    employee: employee(MECHANIC_ID, 'Markus Huber'),
    otherEmployees: [
      employee('22222222-2222-4222-8222-222222222222', 'Eva Berger'),
      employee('33333333-3333-4333-8333-333333333333', 'Paul Leitner'),
    ],
    members: [],
  })
  await mockEmployeeSideEndpoints(page, MECHANIC_ID)
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await expect(page.getByText('Markus Huber').first()).toBeVisible()
}

for (const width of [375, 1280]) {
  test.describe(`AUT-2449 HR employees (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN several mechanics have no account THEN the "Ohne Konto: keine Warteschlange" badge is not repeated per row', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await openEmployees(page)
      await expect(page.getByText('Ohne Konto: keine Warteschlange')).toHaveCount(0)
      await expect(page.getByTestId('employee-account-row-warning')).toHaveCount(0)
      await testInfo.attach(`hr-employees-no-row-account-badge-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console/network errors').toEqual([])
    })

    test('WHEN "Mitarbeiter anlegen" opens THEN the dialog has no explanatory subtitle', async ({ page }, testInfo) => {
      await openEmployees(page)
      await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: 'Mitarbeiter anlegen' })).toBeVisible()
      await expect(dialog.getByText('Teammitglied der Werkstatt hinzufügen.')).toHaveCount(0)
      await testInfo.attach(`hr-employee-create-dialog-no-subtitle-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN an employee drawer opens THEN there is no "Nächste Schritte" box and the account hint appears once', async ({ page }, testInfo) => {
      await openEmployees(page)
      const row = page.getByRole('row', { name: /Markus Huber/ })
      if (await isTableRow(page, 'Markus Huber')) await row.first().click({ position: { x: 4, y: 4 } })
      else await page.getByRole('listitem').filter({ hasText: 'Markus Huber' }).getByRole('button').first().click({ position: { x: 4, y: 4 } })
      const sheet = page.getByTestId('employee-detail-sheet')
      await expect(sheet).toBeVisible()
      await expect(sheet.getByText('Nächste Schritte')).toHaveCount(0)
      await expect(sheet.getByTestId('employee-account-warning')).toHaveCount(1)
      await testInfo.attach(`hr-employee-drawer-no-next-steps-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

const unmeasuredTyreSet = {
  id: 'tyre-set-2449',
  number: 'TS-002449',
  customerId: 'cust-1',
  customerName: 'Max Mustermann',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  locationId: 'loc-1',
  locationCode: 'RACK-A',
  label: 'Winter 18"',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  brand: null,
  model: null,
  dimension: '225/45 R18',
  dotCodes: [],
  treadDepthMm: null,
  conditionNotes: null,
  status: 'IN_STORAGE',
  storedSince: '2026-01-01',
  plannedSwapOn: '2026-03-01',
  binLabel: 'R3-F2-07',
  vehiclePlate: 'W-TEST-1',
  events: [],
}

for (const width of [375, 1280]) {
  test(`AUT-2449: WHEN an unmeasured tyre set opens THEN only one concise unmeasured notice shows (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-2449'), (route) => route.fulfill({ json: unmeasuredTyreSet }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1'), (route) => route.fulfill({ json: { data: [] } }))

    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-2449')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible({ timeout: 15_000 })

    const recorded = page.getByTestId('tyre-set-recorded-data')
    await expect(recorded.getByText('Aus Einlagerung/Import, nicht gemessen')).toHaveCount(1)
    await expect(page.getByText('Noch keine Reifenmessung vorhanden.')).toHaveCount(0)
    await recorded.scrollIntoViewIfNeeded()
    await testInfo.attach(`tyre-set-unmeasured-single-notice-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
