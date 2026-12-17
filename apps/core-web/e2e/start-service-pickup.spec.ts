import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'

/** AUT-1962: the intake dialog captures the promised pickup, the callback number and the approval limit. */
const ss = deWorkshop.startService
const oi = deWorkshop.orderIntake
const customer = createMockCustomer({ id: 'cust-pickup', first_name: 'Anna', last_name: 'Muster', phone: '+43 660 1234567' })
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-pickup', year: 2021, make: 'VW', model: 'Golf', plate: 'W-1962AB' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer,
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openDialog(page: Page, customerBody: unknown, created: unknown[]) {
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/customers/${customer.id}`, customerBody)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await mockScopeContextHandshake(page)
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, [])
  await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicle.id}`, [])
  await mockJson(page, `/api/tyre-sets/by-customer/${customer.id}`, [])
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    created.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'order-1962' }) })
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/vehicles/${vehicle.id}`)
  await page.getByRole('button', { name: deVehicles.detail.serviceOrder }).first().click()
  const dialog = page.getByRole('dialog', { name: oi.title })
  await dialog.getByLabel(oi.odometerPlaceholder).fill('12000')
  await dialog.getByLabel(oi.fuelPlaceholder).fill('50')
  return dialog
}

test.describe('Service starten: Abholung und Rückruf (AUT-1962)', () => {
  test('happy path: quick pick, prefilled callback number and limit are sent', { tag: ['@golden-workshop'] }, async ({ page }, testInfo) => {
    const created: Array<Record<string, unknown>> = []
    const dialog = await openDialog(page, customer, created)
    await expect(dialog.getByLabel(ss.callbackPhone)).toHaveValue('+43 660 1234567')
    await dialog.getByRole('button', { name: ss.pickup.tomorrow }).click()
    await dialog.getByLabel(ss.approvalLimit).fill('200')
    await dialog.getByLabel(ss.approvalLimit).scrollIntoViewIfNeeded()
    await expect(dialog.getByLabel(ss.pickup.label, { exact: true })).toHaveValue(/^\d{2}\.\d{2}\.\d{4}$/)
    await expect(dialog.getByLabel(ss.pickup.timeLabel)).toHaveValue('17:00')
    for (const label of [ss.pickup.today, ss.pickup.tomorrow]) {
      expect((await dialog.getByRole('button', { name: label }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    await testInfo.attach('aut1962-intake-pickup-filled-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect.poll(() => created.length).toBe(1)
    expect(created[0]).toMatchObject({ callbackPhone: '+43 660 1234567', approvalLimitCents: 20000 })
    expect(typeof created[0].pickupPromisedAt).toBe('string')
  })

  test('error: a pickup in the past is refused and nothing is sent', async ({ page }, testInfo) => {
    const created: unknown[] = []
    const dialog = await openDialog(page, customer, created)
    await dialog.getByLabel(ss.pickup.label, { exact: true }).fill('01.01.2001')
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect(dialog.getByText(ss.pickup.past)).toBeVisible()
    await dialog.getByText(ss.pickup.past).scrollIntoViewIfNeeded()
    await testInfo.attach('aut1962-intake-pickup-past-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(created).toEqual([])
  })

  test('error: a half-typed pickup date is refused and the last valid pickup is not sent (AUT-2639)', async ({ page }, testInfo) => {
    const created: unknown[] = []
    const dialog = await openDialog(page, customer, created)
    await dialog.getByRole('button', { name: ss.pickup.tomorrow }).click()
    const dateInput = dialog.getByLabel(ss.pickup.label, { exact: true })
    await dateInput.fill('19.12.20')
    await dateInput.blur()
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect(dialog.getByText(ss.pickup.invalid)).toBeVisible()
    await expect(dateInput).toHaveValue('19.12.20')
    await dialog.getByText(ss.pickup.invalid).scrollIntoViewIfNeeded()
    await testInfo.attach('aut2639-intake-pickup-invalid-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(created).toEqual([])
  })

  test('empty: customer without phone leaves callback empty and sends no commitments', async ({ page }, testInfo) => {
    const created: Array<Record<string, unknown>> = []
    const dialog = await openDialog(page, { ...customer, phone: null }, created)
    await expect(dialog.getByLabel(ss.callbackPhone)).toHaveValue('')
    await dialog.getByLabel(ss.callbackPhone).scrollIntoViewIfNeeded()
    await testInfo.attach('aut1962-intake-no-phone-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: oi.createOrder }).click()
    await expect.poll(() => created.length).toBe(1)
    expect(created[0]).not.toHaveProperty('pickupPromisedAt')
    expect(created[0]).not.toHaveProperty('callbackPhone')
    expect(created[0]).not.toHaveProperty('approvalLimitCents')
  })
})
