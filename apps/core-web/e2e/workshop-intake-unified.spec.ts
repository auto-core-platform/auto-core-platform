import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, watchForErrors } from './helpers/quick-register'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
const SEARCH_RESULT = {
  data: {
    vehicles: [
      {
        id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-1961',
        customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', block_level: 'NONE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
      },
    ],
    customers: [],
  },
}

async function openIntake(page: Page, search: unknown) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] })
  await mockJson(page, '/api/saved-views', [])
  // AUT-1955: the dialog asks for the vehicle's other scheduled orders; none here.
  await mockJson(page, '/api/workshop/orders', createMockListResponse([]))
  await mockJson(page, '/api/workshop/search', search)
  await mockJson(page, '/api/vehicles/veh-1', { ...SEARCH_RESULT.data.vehicles[0] })
  await mockJson(page, '/api/customers/cus-1', { id: 'cus-1', phone: null })
  await mockJson(page, '/api/vehicles/veh-1/notices', { data: [], open_count: 0 })
  await mockEmptyLastOdometer(page)
  await mockJson(page, '/api/workshop/orders', { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } })
  await new AutoCorePage(page, '').navigate('/workshop/intake')
}

for (const width of [375, 1280]) {
test.describe(`AUT-1961: eine Annahme für alle Einstiege (${width}px)`, () => {
  test.use({ viewport: { width, height: width === 375 ? 812 : 900 } })

  test('Schnellanlage opens the shared dialog on the new vehicle tab with a new customer', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, { data: { vehicles: [], customers: [] } })
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()

    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    await expect(dialog.getByRole('tab', { name: deWorkshop.orderIntake.tabNewVehicle })).toHaveAttribute('aria-selected', 'true')
    await expect(dialog.getByLabel(deWorkshop.orderIntake.firstName, { exact: true })).toBeVisible()
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach(`intake-page-shared-dialog-new-vehicle-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    // AUT-2480: a private customer needs first AND last name; the missing one is named under the button.
    const oi = deWorkshop.orderIntake
    // AUT-3932/AUT-4044: the reason names the missing fields, a tap on it jumps to the first one.
    const missingVehicle = `${oi.vinPlaceholder}/${oi.platePlaceholder}, ${oi.makePlaceholder}, ${oi.modelPlaceholder}`
    const jump = dialog.getByTestId('disabled-reason').getByRole('button', { name: oi.blocked.customerFields.replace('{{fields}}', missingVehicle) })
    await expect(jump).toBeInViewport()
    await expect.poll(async () => Math.round((await jump.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await jump.click()
    await expect(dialog.getByLabel(oi.vinPlaceholder, { exact: true })).toBeFocused()
    await expect(dialog.getByLabel(oi.vinPlaceholder, { exact: true })).toBeInViewport()
    await testInfo.attach(`intake-quick-register-labels-missing-field-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByLabel(oi.vinPlaceholder, { exact: true }).fill('TMBJJ7NE0L0000009')
    await dialog.getByLabel(oi.makePlaceholder, { exact: true }).fill('Skoda')
    await dialog.getByLabel(oi.modelPlaceholder, { exact: true }).fill('Octavia')
    await dialog.getByLabel(oi.yearPlaceholder, { exact: true }).fill('2020')
    await dialog.getByLabel(oi.odometerPlaceholder).fill('12000')
    await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
    await dialog.getByLabel(oi.firstName, { exact: true }).fill('Pilot')
    await dialog.getByLabel(oi.street, { exact: true }).fill('Hauptstraße 1')
    await dialog.getByLabel(oi.zip, { exact: true }).fill('1010')
    await dialog.getByLabel(oi.city, { exact: true }).fill('Wien')
    const create = dialog.getByRole('button', { name: oi.createOrder })
    await expect(create).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(oi.blocked.customerFields.replace('{{fields}}', oi.lastName))
    await expect(create).not.toHaveAttribute('title')
    await expect(dialog.getByTestId('disabled-reason')).toBeInViewport()
    await testInfo.attach(`quick-intake-last-name-missing-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(oi.lastName, { exact: true }).fill('Customer')
    await expect(create).toBeEnabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    expect(problems, 'console, page and network errors after the whole flow').toEqual([])
    await testInfo.attach(`quick-intake-both-names-enabled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('Annehmen preselects the vehicle in the shared dialog', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, SEARCH_RESULT)
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('Skoda')
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.startService }).click()

    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    await expect(dialog.getByText('Anna Muster').first()).toBeVisible()
    await expect(dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder })).toBeDisabled()
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach(`intake-page-shared-dialog-vehicle-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    // AUT-2480: km and fuel carry the required marker and the reason is visible under the button.
    const oi = deWorkshop.orderIntake
    const create = dialog.getByRole('button', { name: oi.createOrder })
    await expect(dialog.getByLabel(oi.fuelPlaceholder)).toHaveAttribute('aria-required', 'true')
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(
      oi.blocked.customerFields.replace('{{fields}}', `${oi.odometerPlaceholder}, ${oi.fuelPlaceholder}`),
    )
    await dialog.getByLabel(oi.odometerPlaceholder).fill('12000')
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(oi.reason.fuel)
    await expect(dialog.getByTestId('disabled-reason')).toBeInViewport()
    await testInfo.attach(`intake-disabled-reason-fuel-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
    await expect(create).toBeEnabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach(`intake-enabled-no-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2480: a vehicle without customer says "Kunde fehlt" under the button and offers "Kunde zuordnen"', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const ownerless = { ...SEARCH_RESULT.data.vehicles[0], customer: null }
    await openIntake(page, { data: { vehicles: [ownerless], customers: [] } })
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()
    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    const oi = deWorkshop.orderIntake
    await dialog.getByRole('tab', { name: oi.tabExisting }).click()
    await dialog.getByPlaceholder(oi.searchPlaceholder).fill('Skoda')
    await dialog.getByRole('button', { name: /Octavia/ }).click()

    const create = dialog.getByRole('button', { name: oi.createOrder })
    await expect(create).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(oi.reason.noCustomer)
    await expect(dialog.getByTestId('disabled-reason')).not.toHaveText(oi.reason.vehicle)
    // One term for a vehicle without customer: "Kein Kunde", with the action next to it.
    await expect(dialog.getByText(oi.noCustomer, { exact: true }).first()).toBeVisible()
    const assign = dialog.getByTestId('intake-assign-owner')
    await expect(assign).toHaveText(deWorkshop.intakeDashboard.assignOwner)
    expect((await assign.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expect(dialog.getByTestId('disabled-reason')).toBeInViewport()
    expect(problems.filter((problem) => !/vehicles\/veh-1|wo-block/.test(problem)), 'console, page and network errors').toEqual([])
    await testInfo.attach(`aut-2480-intake-no-customer-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a blocked customer needs the owner override with a reason before the order is created', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'OWNER'))
    const blocked = {
      ...SEARCH_RESULT.data.vehicles[0],
      customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', block_level: 'ALL', block_reason: 'Offene Rechnungen', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
    }
    await openIntake(page, { data: { vehicles: [blocked], customers: [] } })
    await mockJson(page, '/api/vehicles/veh-1', blocked)
    const created = createMockWorkshopOrder({ id: 'wo-block', order_number: 'WO-1961-0001' })
    await mockJson(page, '/api/workshop/orders/wo-block', created)
    const bodies: Record<string, unknown>[] = []
    await mockEmptyLastOdometer(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [], meta: { total: 0, page: 1, limit: 50, pageCount: 1 } } })
      if (route.request().method() !== 'POST') return route.fallback()
      bodies.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 201, json: created })
    })
    await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('Skoda')
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.startService }).click()

    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    await dialog.getByLabel(deWorkshop.orderIntake.odometerPlaceholder).fill('12000')
    await dialog.getByLabel(deWorkshop.orderIntake.fuelPlaceholder).fill('50')
    const create = dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder })
    await expect(create).toBeDisabled()
    await dialog.getByLabel(deCustomers.block.overrideCheckbox).check()
    await expect(create).toBeDisabled()
    const reason = dialog.getByLabel(deCustomers.block.overrideReasonLabel)
    await reason.fill('Barzahlung vereinbart')
    await expect(reason).toBeInViewport()
    await expect(create).toBeEnabled()
    await testInfo.attach(`intake-blocked-customer-override-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    await create.click()

    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ overrideCustomerBlock: true, blockOverrideReason: 'Barzahlung vereinbart', customerId: 'cus-1' })
    expect(problems.filter((problem) => !/wo-block/.test(problem)), 'console, page and network errors').toEqual([])
  })
})
}

test.describe('AUT-4824: Kundensuche im Annahme-Dialog', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a customer name is typed THEN the list shows the car of one customer and "Neues Fahrzeug" for the one without a car', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    const oi = deWorkshop.orderIntake
    const golf = { id: 'veh-golf', year: 2018, make: 'Volkswagen', model: 'Golf VII', vin: 'WVWZZZAUZJW000001', plate: 'W-12345AB' }
    const anna = { id: 'cus-anna', first_name: 'Anna', last_name: 'Huber', phone: '+43 660 1234567', block_level: 'NONE', vehicles: [golf] }
    const bernd = { id: 'cus-bernd', first_name: 'Bernd', last_name: 'Huber', phone: '+43 664 7654321', block_level: 'NONE', vehicles: [] }
    await openIntake(page, { data: { vehicles: [], customers: [anna, bernd] } })
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()
    const dialog = page.getByRole('dialog', { name: oi.title })
    await dialog.getByRole('tab', { name: oi.tabExisting }).click()
    await dialog.getByLabel(oi.searchLabel, { exact: true }).fill('Huber')

    await expect(dialog.getByRole('button', { name: /Anna Huber.*W-12345AB.*Golf VII/ })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: oi.newVehicleFor.replace('{{name}}', 'Bernd Huber') })).toBeInViewport()
    await expect(dialog.getByText(oi.noVehicles)).toHaveCount(0)
    await expectNoPageScroll(page)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-dialog-customer-search-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-1965: Tastaturfluss der Annahme', () => {
  test.use({ viewport: { width: 375, height: 812 } })
  const second = { ...SEARCH_RESULT.data.vehicles[0], id: 'veh-2', vin: 'TMBJJ7NE0L0000002', plate: 'W-22222CD' }

  test('search field is focused on open and Enter on one hit opens Annehmen', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, SEARCH_RESULT)
    await expect(page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder)).toBeFocused()
    await testInfo.attach('intake-search-focused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.type('W-1961')
    await expect(page.getByRole('button', { name: deWorkshop.intakeDashboard.startService })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: deWorkshop.orderIntake.title })).toBeVisible()
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-enter-one-hit-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('arrow keys pick among several hits and Enter opens the picked one', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, { data: { vehicles: [SEARCH_RESULT.data.vehicles[0], second], customers: [] } })
    await mockJson(page, '/api/vehicles/veh-2', second)
    await mockJson(page, '/api/vehicles/veh-2/notices', { data: [], open_count: 0 })
    await page.keyboard.type('Skoda')
    await expect(page.getByRole('button', { name: deWorkshop.intakeDashboard.startService })).toHaveCount(2)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[aria-current="true"]')).toContainText('W-22222CD')
    await testInfo.attach('intake-arrow-second-hit-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: deWorkshop.orderIntake.title })).toBeVisible()
    expect(problems, 'console, page and network errors').toEqual([])
  })

  test('Enter on the settled empty state opens no dialog', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await openIntake(page, { data: { vehicles: [], customers: [] } })
    await page.keyboard.type('zzzz')
    await expect(page.getByText(deWorkshop.intakeDashboard.noResults)).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(problems, 'console, page and network errors').toEqual([])
    await testInfo.attach('intake-enter-no-hit-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
