import { expect, test, type Page, type TestInfo } from './fixtures/test'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockBay, createMockListResponse } from './utils/mock-factories'
import { mockPlannerApi } from './utils/planner-mocks'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { mockEmptyLastOdometer, mockJson } from './utils/start-service-mocks'
import { trackErrors } from './utils/track-errors'

const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }
const FLAGS = '/api/finance/legacy-open-items/overdue-flags'

const address = { address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT', block_level: 'NONE' }
const OVERDUE = { id: 'cus-overdue', first_name: 'Taxi', last_name: 'Muster', email: 'taxi@example.com', phone: '+43 1 111', ...address }
const CLEAN = { id: 'cus-clean', first_name: 'Bernd', last_name: 'Muster', email: 'bernd@example.com', phone: '+43 1 222', ...address }
const VEHICLE = { id: 'veh-overdue', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-AUT2981', customer: OVERDUE }

async function setup(page: Page, { overdueIds = [OVERDUE.id], lang = 'de' }: { overdueIds?: string[]; lang?: 'de' | 'en' } = {}) {
  await page.addInitScript((l) => {
    window.localStorage.setItem('e2e-active-role', 'SALES')
    window.localStorage.setItem('acp:ui-language', l)
  }, lang)
  const calls = { batch: [] as string[], single: 0 }
  await ensureDefaultScopeContextHandshake(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, '/api/workshop/orders', createMockListResponse([]))
  await mockJson(page, '/api/workshop/settings', { timezone: 'Europe/Vienna' })
  await mockJson(page, '/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] })
  await mockJson(page, '/api/workshop/search', { data: { vehicles: [VEHICLE], customers: [{ ...OVERDUE, vehicles: [] }, { ...CLEAN, vehicles: [] }] } })
  await mockJson(page, `/api/vehicles/${VEHICLE.id}`, VEHICLE)
  await mockJson(page, `/api/vehicles/${VEHICLE.id}/notices`, { data: [], open_count: 0 })
  await mockJson(page, `/api/customers/${OVERDUE.id}`, { ...OVERDUE, vehicles: [] })
  await mockEmptyLastOdometer(page)
  await page.route(AutoCorePage.apiRouteMatcher(FLAGS), (route) => {
    const ids = new URL(route.request().url()).searchParams.get('customerIds') ?? ''
    calls.batch.push(ids)
    const customers = ids.split(',').filter((id) => overdueIds.includes(id)).map((id) => ({ customer_id: id, as_of: null }))
    return route.fulfill({ json: { customers } })
  })
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp('/api/finance/legacy-open-items/customers/[^/]+/overdue-flag')), (route) => {
    calls.single += 1
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    return route.fulfill({ json: { customer_id: id, has_overdue: overdueIds.includes(id), as_of: null } })
  })
  return calls
}

async function searchIntake(page: Page) {
  await new AutoCorePage(page, '').navigate('/workshop/intake')
  await page.locator('[data-list-filter]').first().fill('Muster')
  await expect(page.getByText('W-AUT2981')).toBeVisible()
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

const hint = (page: Page) => page.getByTestId('overdue-invoices-hint')
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test.describe('Payment hint in the workshop intake (AUT-2981)', () => {
  for (const { lang, viewport, workshop, customers } of [
    { lang: 'de', viewport: PHONE, workshop: deWorkshop, customers: deCustomers },
    { lang: 'en', viewport: DESKTOP, workshop: enWorkshop, customers: enCustomers },
  ] as const) {
    test(`WHEN SALES searches a customer with overdue items THEN the hits show the hint from one request (${lang})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = trackErrors(page)
      const calls = await setup(page, { lang })
      await searchIntake(page)

      // The vehicle hit (by its owner) and the customer hit of the same customer, not the other customer.
      await expect(hint(page)).toHaveCount(2)
      for (const badge of await hint(page).all()) {
        await expect(badge).toHaveText(customers.detail.overdueInvoicesHint)
        await expect(badge).not.toContainText(/\d/)
      }
      expect(calls.batch).toEqual([`${CLEAN.id},${OVERDUE.id}`])
      expect(calls.single).toBe(0)
      await expect(page.getByRole('button', { name: workshop.intakeDashboard.startService })).toBeEnabled()
      expect(await fitsWidth(page)).toBe(true)
      expect(errors).toEqual([])
      await shot(page, testInfo, `intake-payment-hint-hits-${lang}-${viewport.width}`)
    })

    test(`WHEN SALES takes in the vehicle THEN the order dialog shows the hint and blocks nothing (${lang})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = trackErrors(page)
      await setup(page, { lang })
      await searchIntake(page)
      await page.getByRole('button', { name: workshop.intakeDashboard.startService }).click()
      const dialog = page.getByRole('dialog', { name: workshop.orderIntake.title })

      await expect(dialog.getByTestId('overdue-invoices-hint')).toHaveText(customers.detail.overdueInvoicesHint)
      await dialog.getByLabel(workshop.orderIntake.odometerPlaceholder).fill('12000')
      await dialog.getByLabel(workshop.orderIntake.fuelPlaceholder).fill('50')
      await expect(dialog.getByRole('button', { name: workshop.orderIntake.createOrder })).toBeEnabled()
      await dialog.getByTestId('overdue-invoices-hint').scrollIntoViewIfNeeded()
      expect(errors).toEqual([])
      await shot(page, testInfo, `intake-payment-hint-order-dialog-${lang}-${viewport.width}`)
    })
  }

  test('WHEN SALES adds a vehicle for such a customer THEN the picked customer carries the hint', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const errors = trackErrors(page)
    await setup(page)
    await searchIntake(page)
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.addVehicle }).first().click()
    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })

    await expect(dialog.getByTestId('overdue-invoices-hint')).toHaveText(deCustomers.detail.overdueInvoicesHint)
    await dialog.getByTestId('overdue-invoices-hint').scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await shot(page, testInfo, 'intake-payment-hint-new-vehicle-de-375')
  })

  test('WHEN nothing is overdue THEN the hits and the order dialog show no hint', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const errors = trackErrors(page)
    const calls = await setup(page, { overdueIds: [] })
    await searchIntake(page)
    await expect.poll(() => calls.batch.length).toBe(1)
    await expect(hint(page)).toHaveCount(0)
    await shot(page, testInfo, 'intake-payment-hint-none-de-375')

    await page.getByRole('button', { name: deWorkshop.intakeDashboard.startService }).click()
    await expect.poll(() => calls.single).toBeGreaterThan(0)
    await expect(hint(page)).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('WHEN SALES picks such a vehicle in the planner THEN the create sheet shows the hint', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const errors = trackErrors(page)
    await setup(page)
    const bay = createMockBay({ id: 'bay-2981', name: 'Bay 01', isActive: true, sortOrder: 1 })
    await mockPlannerApi(page, {
      planner: {
        timezone: 'Europe/Vienna', slotMinutes: 60,
        range: { from: '2026-12-06T23:00:00.000Z', to: '2026-12-13T23:00:00.000Z' },
        openings: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '08:00', closeTime: '16:00' })),
        holidays: [], bays: [bay], employeesAway: [], bookings: [],
      },
      bays: [bay], mechanics: [], viewMode: 'week',
    })
    await mockJson(page, '/api/workshop/search', { data: { vehicles: [VEHICLE], customers: [] } })
    await new AutoCorePage(page, deWorkshop.planner.page.title).navigate('/workshop/planner?date=2026-12-07')
    await page.getByRole('button', { name: '+ Werkstattauftrag' }).click()
    const sheet = page.getByRole('dialog', { name: 'Werkstattauftrag planen' })
    await sheet.getByLabel(deWorkshop.planner.createSheet.searchLabel).fill('W-AUT2981')
    await sheet.getByRole('button', { name: /W-AUT2981/ }).click()

    await expect(sheet.getByTestId('overdue-invoices-hint')).toHaveText(deCustomers.detail.overdueInvoicesHint)
    expect(errors).toEqual([])
    await shot(page, testInfo, 'intake-payment-hint-planner-de-375')
  })

  test('WHEN SALES reads a registration document of such a customer THEN the hint shows before the check-in', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    const errors = trackErrors(page)
    await setup(page)
    const intake = {
      id: 'intake-2981', state: 'APPLIED', appliedCustomerId: OVERDUE.id, appliedWorkshopOrderId: null,
      evidence: { documentKind: 'AT_ZULASSUNGSSCHEIN', warnings: [], fields: {} },
      matchSnapshot: { cases: [], customers: [], vehicles: [] },
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/registration-intakes'), (route) => route.fulfill({ status: 201, json: intake }))
    await mockJson(page, `/api/workshop/registration-intakes/${intake.id}`, intake)
    await new AutoCorePage(page, '').navigate('/workshop/intake')
    await page.getByRole('button', { name: deWorkshop.intakeDashboard.quickRegister }).click()
    const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
    await dialog.getByRole('tab', { name: deWorkshop.orderIntake.tabRegistration }).click()
    await dialog.getByLabel(deWorkshop.registrationIntake.frontLabel).setInputFiles({ name: 'front.png', mimeType: 'image/png', buffer: Buffer.from('png') })
    await dialog.getByRole('button', { name: deWorkshop.registrationIntake.uploadReview }).click()

    await expect(dialog.getByTestId('overdue-invoices-hint')).toHaveText(deCustomers.detail.overdueInvoicesHint)
    await dialog.getByTestId('overdue-invoices-hint').scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await shot(page, testInfo, 'intake-payment-hint-registration-document-de-375')
  })
})
