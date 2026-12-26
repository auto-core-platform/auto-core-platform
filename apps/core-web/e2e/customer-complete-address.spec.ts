import { test, expect, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson, openIntakeNewVehicleDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import { createMockCustomer, createMockListResponse } from './utils/mock-factories'
import { DE_CUSTOMERS } from './helpers/de-customers'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2479: no order without full names and Straße, PLZ, Ort; the button says why. AUT-2711: the customer itself needs only the names. */

const oi = deWorkshop.orderIntake
const D = DE_CUSTOMERS.dialog
const BLOCKED = /^Pflichtfelder fehlen: /
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]

/** The reason line sits under the primary button, not above it. */
async function expectReasonUnder(page: Page, reason: Locator, button: Locator) {
  const reasonBox = await reason.boundingBox()
  const buttonBox = await button.boundingBox()
  expect(reasonBox && buttonBox && reasonBox.y).toBeGreaterThanOrEqual((buttonBox?.y ?? 0) + (buttonBox?.height ?? 0) - 1)
}

const LEGACY_VEHICLE = {
  id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-2479',
  customer: { id: 'cus-1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Muster', address_street: null, address_zip: null, address_city: null, address_country: null, block_level: 'NONE' },
}

async function openExistingVehicleDialog(page: Page, onPatch: (body: Record<string, unknown>) => void) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] })
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [LEGACY_VEHICLE], customers: [] } })
  await mockJson(page, '/api/vehicles/veh-1', LEGACY_VEHICLE)
  await mockJson(page, '/api/vehicles/veh-1/notices', { data: [], open_count: 0 })
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill({ json: { id: 'cus-1', phone: null } })
    onPatch(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ json: { id: 'cus-1' } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
    return route.fallback()
  })
  await new AutoCorePage(page, '').navigate('/workshop/intake')
  await page.getByPlaceholder(deWorkshop.intakeDashboard.searchPlaceholder).fill('Skoda')
  await page.getByRole('button', { name: deWorkshop.intakeDashboard.startService }).click()
  const dialog = page.getByRole('dialog', { name: oi.title })
  await dialog.getByLabel(oi.odometerPlaceholder).fill('12000')
  await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
  return dialog
}

async function openCustomerDialog(page: Page) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/labor/price-groups', { data: [] })
  await mockJson(page, '/api/parts-price-groups', [])
  await mockJson(page, '/api/customers/capped-count', { count: 0, isCapped: false })
  await mockJson(page, '/api/customers', createMockListResponse([createMockCustomer()]))
  const corePage = new AutoCorePage(page, DE_CUSTOMERS.list.addCustomer)
  await corePage.navigate('/customers')
  await corePage.createButton.first().click()
  return page.getByRole('dialog')
}

for (const viewport of VIEWPORTS) {
  test.describe(`AUT-2479 at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('WHEN a new customer is created in the quick intake without Straße, PLZ or Ort THEN the fields are required and "Auftrag anlegen" is disabled with the reason under it', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const values = { ...shopFormValues(oi, false), [oi.street]: '', [oi.zip]: '', [oi.city]: '' }
      const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, values)

      for (const label of [oi.firstName, oi.lastName, oi.street, oi.zip, oi.city]) {
        await expect(dialog.getByLabel(label, { exact: true })).toHaveAttribute('aria-required', 'true')
      }
      await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeDisabled()
      const reason = dialog.getByTestId('disabled-reason')
      await expect(reason).toHaveText(`Pflichtfelder fehlen: ${oi.street}, ${oi.zip}, ${oi.city}`)
      await reason.scrollIntoViewIfNeeded()
      await expect(reason).toBeInViewport()
      expect(problems, 'console, page and network errors').toEqual([])
      await testInfo.attach(`intake-quick-no-address-blocked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN a private customer has only a Vorname or only a Nachname THEN the quick intake blocks with the missing name named', async ({ page }, testInfo) => {
      const values = { ...shopFormValues(oi, false), [oi.lastName]: '' }
      const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, values)

      await expect(dialog.getByRole('button', { name: oi.createOrder })).toBeDisabled()
      const reason = dialog.getByTestId('disabled-reason')
      await expect(reason).toHaveText(`Pflichtfelder fehlen: ${D.lastName}`)
      await reason.scrollIntoViewIfNeeded()
      await expect(reason).toBeInViewport()
      await testInfo.attach(`intake-quick-one-name-blocked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN an existing customer without address is picked THEN "Adresse ergänzen" asks for it and the order can be created after saving', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const patched: Record<string, unknown>[] = []
      const ordered: Record<string, unknown>[] = []
      const dialog = await openExistingVehicleDialog(page, (body) => patched.push(body))

      const prompt = dialog.getByTestId('intake-customer-completion')
      await expect(prompt.getByText(oi.completeCustomer.title)).toBeVisible()
      const create = dialog.getByRole('button', { name: oi.createOrder })
      await expect(create).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(`Pflichtfelder fehlen: ${D.street}, ${D.zip}, ${D.city}`)
      await testInfo.attach(`intake-existing-customer-address-prompt-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await prompt.getByLabel(D.street).fill('Hauptstraße 1')
      await prompt.getByLabel(D.zip).fill('1010')
      await prompt.getByLabel(D.city).fill('Wien')
      await prompt.getByRole('button', { name: oi.completeCustomer.save }).click()

      await expect(create).toBeEnabled()
      expect(patched).toEqual([{ address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' }])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
        if (route.request().method() !== 'POST') return route.fulfill({ json: createMockListResponse([]) })
        ordered.push(route.request().postDataJSON() as Record<string, unknown>)
        return route.fulfill({ status: 201, json: { id: 'wo-2479', order_number: 'WO-2479-0001' } })
      })
      await testInfo.attach(`intake-existing-customer-address-saved-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await create.click()
      await expect.poll(() => ordered.length).toBe(1)
      expect(ordered[0]).toMatchObject({ customerId: 'cus-1', vehicleId: 'veh-1' })
      expect(problems.filter((problem) => !/wo-2479/.test(problem)), 'console, page and network errors').toEqual([])
    })

    test('AUT-2711: WHEN a customer is created in the customer dialog without Straße, PLZ or Ort THEN it is created and the fields say "Für Aufträge nötig"', async ({ page }, testInfo) => {
      const dialog = await openCustomerDialog(page)
      const posted: Record<string, unknown>[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        posted.push(route.request().postDataJSON() as Record<string, unknown>)
        return route.fulfill({ status: 201, json: { id: 'cus-new', first_name: 'Anna', last_name: 'Muster' } })
      })
      await dialog.getByLabel(D.firstName).fill('Anna')
      await dialog.getByLabel(D.lastName).fill('Muster')

      for (const label of [D.street, D.zip, D.city]) {
        await expect(dialog.getByLabel(label)).not.toHaveAttribute('aria-required')
      }
      await expect(dialog.getByText(D.neededForOrders)).toHaveCount(3)
      await expect(dialog.getByText(BLOCKED)).toHaveCount(0)
      await dialog.getByLabel(D.city).scrollIntoViewIfNeeded()
      await testInfo.attach(`customer-dialog-address-needed-for-orders-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: D.createCustomer }).click()
      await expect.poll(() => posted.length).toBe(1)
      expect(posted[0]).toMatchObject({ first_name: 'Anna', last_name: 'Muster' })
      expect(posted[0].address_street ?? '').toBe('')
    })

    test('WHEN a private customer has only one name or a company has no Firmenname THEN the customer dialog blocks the create', async ({ page }, testInfo) => {
      const dialog = await openCustomerDialog(page)
      await dialog.getByLabel(D.firstName).fill('Anna')
      await dialog.getByLabel(D.street).fill('Hauptstraße 1')
      await dialog.getByLabel(D.zip).fill('1010')
      await dialog.getByLabel(D.city).fill('Wien')

      await expect(dialog.getByRole('button', { name: D.createCustomer })).toBeDisabled()
      await expect(dialog.getByText(BLOCKED)).toHaveText(`Pflichtfelder fehlen: ${D.lastName}`)
      await dialog.getByLabel(D.lastName).scrollIntoViewIfNeeded()
      await expect(dialog.getByLabel(D.lastName)).toHaveAttribute('aria-required', 'true')
      await expect(dialog.getByLabel(D.lastName)).toBeInViewport()
      await expect(dialog.getByText(BLOCKED)).toBeInViewport()
      await expectReasonUnder(page, dialog.getByText(BLOCKED), dialog.getByRole('button', { name: D.createCustomer }).last())
      await testInfo.attach(`customer-dialog-one-name-blocked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('combobox', { name: D.type }).click()
      await page.getByRole('option', { name: D.company }).click()
      await expect(dialog.getByRole('button', { name: D.createCustomer })).toBeDisabled()
      await expect(dialog.getByText(BLOCKED)).toHaveText(`Pflichtfelder fehlen: ${D.companyName}`)
      await expect(dialog.getByText(BLOCKED)).toBeInViewport()
      await testInfo.attach(`customer-dialog-company-no-name-blocked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
