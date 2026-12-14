import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { e2eCappedCountBody } from './utils/cursor-list-mock'
import { createMockListResponse, createMockVehicleListItem } from './utils/mock-factories'

/** AUT-1748: a plate that another vehicle already carries is announced before saving; it never blocks. */
const golf = {
  ...createMockVehicleListItem({ id: 'veh-golf', make: 'VW', model: 'Golf VII', year: 2018, plate: 'W-12345AB' }),
  customer: { id: 'cust-max', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', company_name: null },
  sales_orders: [], workshop_orders: [], invoices: [],
}
const corsa = { ...golf, id: 'veh-corsa', make: 'Opel', model: 'Corsa', plate: 'K 1', customer: null }
const created = { ...corsa, id: 'veh-new', make: 'Opel', model: 'Corsa', plate: 'W 12345 AB' }
const notice = 'Kennzeichen ist bei VW Golf VII (Max Mustermann) eingetragen'

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockShell(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/capped-count'), (route) => route.fulfill(json(e2eCappedCountBody(1))))
}

/** Plate lookups (`search=`) find the Golf; every other list read is empty. */
async function mockVehicles(page: Page) {
  const calls = { posts: 0, patches: [] as unknown[] }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      calls.posts += 1
      return route.fulfill(json(created, 201))
    }
    const isPlateLookup = new URL(request.url()).searchParams.get('search')?.toUpperCase().includes('W12345AB')
    const rows = isPlateLookup ? [golf] : calls.posts > 0 ? [created] : []
    return route.fulfill(json(createMockListResponse(rows)))
  })
  // The created vehicle is loaded once so it stays visible wherever the sort puts it (AUT-2289).
  await page.route(/\/api\/vehicles\/veh-new$/, (route) => route.fulfill(json(created)))
  return calls
}

/** Side routes the vehicle detail page reads, so the page renders fully. */
async function mockDetailRoutes(page: Page, vehicleId: string) {
  for (const [path, body] of [
    [`/api/vehicles/${vehicleId}/parties`, { data: [], suggested_bill_to: null }],
    [`/api/vehicles/${vehicleId}/inspection-records`, []],
    [`/api/vehicles/${vehicleId}/pickerl-open-order`, null],
    [`/api/vehicles/${vehicleId}/notices`, { data: [], open_count: 0 }],
    ['/api/inspection-source-connections', { data: [] }],
    [`/api/tyre-sets/by-vehicle/${vehicleId}`, []],
    ['/api/tyre-sets/by-customer/cust-max', []],
  ] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await ensureDefaultScopeContextHandshake(page)
}

async function openCreateDialog(page: Page) {
  await new AutoCorePage(page, deVehicles.list.addVehicle).navigate('/vehicles')
  await page.getByRole('button', { name: deVehicles.list.addVehicle, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: deVehicles.dialog.addTitle })
  await dialog.getByLabel(deVehicles.dialog.make).fill('Opel')
  await dialog.getByLabel(deVehicles.dialog.model).fill('Corsa')
  // The build year is a required field and starts empty, so a create without it never reaches the guard.
  await dialog.getByRole('spinbutton', { name: deVehicles.dialog.year }).fill('2019')
  return dialog
}

for (const width of [375, 1280]) {
  test.describe(`create dialog ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } })

    test(`WHEN the plate exists normalized THEN a notice names the vehicle and Trotzdem anlegen creates (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockShell(page)
      const calls = await mockVehicles(page)
      const dialog = await openCreateDialog(page)
      await dialog.getByLabel(deVehicles.dialog.plate).fill('W 12345 AB')
      await dialog.getByLabel(deVehicles.dialog.model).focus()

      const hint = dialog.getByTestId('vehicle-plate-conflict')
      await expect(hint).toContainText(notice)
      expect(calls.posts).toBe(0)
      await testInfo.attach(`vehicle-plate-duplicate-notice-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await hint.getByRole('button', { name: deVehicles.plateConflict.createAnyway }).click()
      await expect(dialog).toBeHidden()
      const toast = page.locator('[data-sonner-toast]', { hasText: deVehicles.dialog.created })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await expect(page.getByText('Opel Corsa').first()).toBeVisible()
      expect(calls.posts).toBe(1)
      expect(errors).toEqual([])
      await testInfo.attach(`vehicle-plate-duplicate-created-anyway-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })

    if (width !== 375) {
      test(`WHEN Fahrzeug öffnen is chosen THEN the dialog closes and the existing vehicle opens (${width})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        await mockShell(page)
        const calls = await mockVehicles(page)
        await mockDetailRoutes(page, golf.id)
        await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-golf'), (route) => route.fulfill(json(golf)))
        const dialog = await openCreateDialog(page)
        await dialog.getByLabel(deVehicles.dialog.plate).fill('W 12345 AB')
        await dialog.getByRole('button', { name: deVehicles.dialog.create }).click()
  
        await dialog.getByTestId('vehicle-plate-conflict').getByRole('button', { name: deVehicles.plateConflict.open }).click()
        await expect(page).toHaveURL(/\/vehicles\/veh-golf$/)
        await expect(dialog).toBeHidden()
        await expect(page.getByRole('heading', { level: 1 })).toContainText('Golf VII', { timeout: 20_000 })
        await expect(page.getByRole('button', { name: 'W-12345AB', exact: true })).toBeVisible()
        expect(calls.posts).toBe(0)
        await testInfo.attach(`vehicle-plate-duplicate-opened-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })
    }
  })
}

test('WHEN the plate is new THEN no notice shows and the vehicle is created at once', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockShell(page)
  const calls = await mockVehicles(page)
  const dialog = await openCreateDialog(page)
  await dialog.getByLabel(deVehicles.dialog.plate).fill('G 999 ZZ')
  await dialog.getByRole('button', { name: deVehicles.dialog.create }).click()
  await expect(dialog).toBeHidden()
  expect(calls.posts).toBe(1)
  await expect(page.getByTestId('vehicle-plate-conflict')).toHaveCount(0)
  expect(errors).toEqual([])
  await testInfo.attach('vehicle-plate-new-created-de', { body: await page.screenshot(), contentType: 'image/png' })
})

for (const width of [375, 1280]) {
  test.describe(`detail ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } })

    test(`WHEN the plate is changed on the detail to an existing one THEN a notice shows and nothing is saved until Trotzdem speichern (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockShell(page)
      const calls = { patches: 0 }
      await mockVehicles(page)
      await mockDetailRoutes(page, corsa.id)
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${corsa.id}`), (route) => {
        if (route.request().method() === 'PATCH') {
          calls.patches += 1
          return route.fulfill(json({ ...corsa, plate: 'W 12345 AB' }))
        }
        return route.fulfill(json(corsa))
      })
      await page.goto(`/vehicles/${corsa.id}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })
      await page.waitForLoadState('networkidle')
      await page.getByRole('button', { name: 'K 1', exact: true }).click()
      const input = page.getByRole('textbox', { name: deVehicles.detail.aria.plate })
      await expect(input).toBeFocused()
      await expect(input).toHaveValue('K 1')
      await input.fill('W 12345 AB')
      await expect(input).toHaveValue('W 12345 AB')
      await input.press('Enter')

      const hint = page.getByTestId('vehicle-plate-conflict')
      await expect(hint).toContainText(notice)
      expect(calls.patches).toBe(0)
      await testInfo.attach(`vehicle-plate-duplicate-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await hint.getByRole('button', { name: deVehicles.plateConflict.saveAnyway }).click()
      await expect.poll(() => calls.patches).toBe(1)
      await expect(hint).toBeHidden()
      expect(errors).toEqual([])
    })
  })
}
