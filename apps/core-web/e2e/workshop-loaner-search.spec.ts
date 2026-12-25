import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const DAY_MS = 86_400_000
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString()

function fleetVehicle(n: number, displayName: string, make: string, model: string, dailyRateCents: number, status: string) {
  return {
    id: `loaner-${n}`,
    siteId: 'site-1',
    vehicleId: `veh-${n}`,
    displayName,
    status,
    dailyRateCents,
    insuranceNote: null,
    active: true,
    prepareAfterReturn: false,
    createdAt: daysFromNow(-30),
    updatedAt: daysFromNow(-30),
    vehicle: { id: `veh-${n}`, make, model, year: 2021, plate: `W-ERS${n}UA`, vin: null },
  }
}

const fleet = [
  fleetVehicle(1, 'Alpha', 'VW', 'Polo', 5000, 'ON_LOAN'),
  fleetVehicle(2, 'Bravo', 'Renault', 'Captur', 3000, 'ON_LOAN'),
  fleetVehicle(3, 'Charlie', 'Skoda', 'Fabia', 9000, 'AVAILABLE'),
]

function loan(n: number, lastName: string, dueInDays: number) {
  return {
    id: `booking-${n}`,
    loanerVehicleId: `loaner-${n}`,
    workshopOrderId: null,
    customerId: `cust-${n}`,
    plannedFrom: daysFromNow(-1),
    plannedTo: daysFromNow(dueInDays),
    status: 'HANDED_OVER',
    handedOverAt: daysFromNow(-1),
    returnedAt: null,
    odometerOut: 1000,
    odometerIn: null,
    fuelOut: 80,
    fuelIn: null,
    driverLicenceChecked: true,
    licenceCheckedById: null,
    notes: null,
    createdAt: daysFromNow(-2),
    updatedAt: daysFromNow(-2),
    customer: { id: `cust-${n}`, firstName: 'Test', lastName, companyName: null },
  }
}

const bookings = [loan(1, 'Moser', 5), loan(2, 'Huber', 2)]

async function setupRoutes(page: Page) {
  await mockScopeContextHandshake(page)
  const answers: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', { data: [] }],
    ['/api/workshop/orders', { data: [], total: 0, page: 1, pageSize: 50 }],
    ['/api/workshop/loaner-vehicles', { data: fleet }],
    ['/api/workshop/loaner-bookings', { data: bookings }],
    ['/api/workshop/loaner-bookings/overdue', { data: [] }],
    ['/api/workshop/loaner-bookings/not-picked-up', { data: [] }],
    ['/api/workshop/loaner-fees', { data: [] }],
  ]
  for (const [path, body] of answers) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
    )
  }
}

test.describe('Workshop loaner fleet: search and sort (AUT-3977)', () => {
  test.beforeEach(async ({ page }) => {
    await setupRoutes(page)
  })

  test('plate, model and customer search show only the matching vehicle', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/workshop/loaner-vehicles')
    const rows = page.locator('tbody tr')
    await expect(rows).toHaveCount(3)
    const search = page.getByPlaceholder('Ersatzfahrzeuge suchen…')

    for (const [term, name] of [['W-ERS1UA', 'Alpha'], ['wers1ua', 'Alpha'], ['Polo', 'Alpha'], ['Moser', 'Alpha'], ['Captru', 'Bravo']]) {
      await search.fill(term)
      await expect(rows).toHaveCount(1)
      await expect(rows.first()).toContainText(name)
      if (term !== 'Captru') await testInfo.attach(`loaner-search-${term.toLowerCase()}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
    }
    expect(errors).toEqual([])
  })

  test('a search in the address bar filters again after a reload', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/loaner-vehicles?search=Captur')
    await expect(page.getByText('W-ERS2UA').first()).toBeVisible()
    await expect(page.getByText('W-ERS1UA')).toHaveCount(0)
    await page.reload()
    await expect(page.getByText('W-ERS2UA').first()).toBeVisible()
    await expect(page.getByText('W-ERS3UA')).toHaveCount(0)
    await testInfo.attach('loaner-search-url-captur-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('every column with a sort arrow reorders the list, also "Zurück am"', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/workshop/loaner-vehicles')
    const rows = page.locator('tbody tr')
    const expectOrder = async (names: string[]) => {
      await expect(rows).toHaveCount(names.length)
      for (const [index, name] of names.entries()) await expect(rows.nth(index)).toContainText(name)
    }
    const sortBy = (title: string) => page.getByRole('columnheader').getByRole('button', { name: title, exact: true }).click()

    await sortBy('Name')
    await expectOrder(['Alpha', 'Bravo', 'Charlie'])
    await sortBy('Name')
    await expectOrder(['Charlie', 'Bravo', 'Alpha'])
    // "2021 Renault Captur" < "2021 Skoda Fabia" < "2021 VW Polo"
    await sortBy('Fahrzeug')
    await expectOrder(['Bravo', 'Charlie', 'Alpha'])
    await sortBy('Tagessatz inkl. USt')
    await expectOrder(['Bravo', 'Alpha', 'Charlie'])
    // "Ausgeliehen" comes before "Verfügbar", so descending puts the free car on top
    await sortBy('Status')
    await expectOrder(['Alpha', 'Bravo', 'Charlie'])
    await sortBy('Status')
    await expectOrder(['Charlie', 'Alpha', 'Bravo'])
    await sortBy('Zurück am')
    await expectOrder(['Bravo', 'Alpha', 'Charlie'])
    await testInfo.attach('loaner-sort-return-due-asc-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await sortBy('Zurück am')
    await expectOrder(['Alpha', 'Bravo', 'Charlie'])
    await testInfo.attach('loaner-sort-return-due-desc-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('no match shows a hint and "Suche zurücksetzen" brings the fleet back', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/loaner-vehicles?search=Passat')
    await expect(page.getByText('Keine Treffer für „Passat“')).toBeVisible()
    const reset = page.getByRole('button', { name: 'Suche zurücksetzen' })
    await expect(reset).toBeVisible()
    expect((await reset.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('loaner-search-no-match-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await reset.click()
    await expect(page.getByText('W-ERS3UA').first()).toBeVisible()
    await expect(page.getByPlaceholder('Ersatzfahrzeuge suchen…')).toHaveValue('')
    await testInfo.attach('loaner-search-reset-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
