import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { e2eCappedCountBody } from './utils/cursor-list-mock'
import { createMockListResponse, createMockVehicleListItem } from './utils/mock-factories'

/** AUT-1745: make and model of only spaces are refused at the field; nothing is sent. */
const vehicle = { ...createMockVehicleListItem({ id: 'veh-blank-1', make: 'Audi', model: 'A4', year: 2020 }), sales_orders: [], workshop_orders: [], invoices: [], customer: null }

async function mockShell(page: Page) {
  const ok = (body: unknown) => (route: { fulfill: (o: object) => Promise<void> }) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), ok([]))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), ok({ data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/capped-count'), ok(e2eCappedCountBody(0)))
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

for (const width of [375, 1280]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } })

    test(`create dialog refuses spaces-only make and model and keeps the input (${width})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockShell(page)
      const corePage = new AutoCorePage(page, deVehicles.list.addVehicle)
      let posts = 0
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
        if (route.request().method() === 'POST') {
          posts += 1
          return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'x' }) })
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) })
      })
      await corePage.navigate('/vehicles')
      await corePage.createButton.click()
      const dialog = page.getByRole('dialog', { name: deVehicles.dialog.addTitle })
      await dialog.getByLabel(deVehicles.dialog.make).fill('   ')
      await dialog.getByLabel(deVehicles.dialog.model).fill('   ')
      await dialog.getByLabel(deVehicles.dialog.plate).fill('ABC')
      await dialog.getByRole('button', { name: deVehicles.dialog.create }).click()

      await expect(dialog.getByText(deVehicles.dialog.makeRequired)).toBeVisible()
      await expect(dialog.getByText(deVehicles.dialog.modelRequired)).toBeVisible()
      await expect(dialog.getByLabel(deVehicles.dialog.plate)).toHaveValue('ABC')
      await expect(dialog).toBeVisible()
      expect(posts).toBe(0)
      expect(errors).toEqual([])
      await testInfo.attach(`vehicle-dialog-blank-make-model-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

test('inline edit on the detail refuses a spaces-only make and sends no PATCH', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockShell(page)
  let patches = 0
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [], open_count: 0 })
  await mockJson(page, '/api/inspection-source-connections', { data: [] })
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => {
    if (route.request().method() === 'PATCH') patches += 1
    return route.fallback()
  })
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Audi', exact: true }).click()
  const input = page.getByRole('textbox', { name: deVehicles.detail.aria.make })
  await expect(input).toBeVisible()
  await input.fill('   ')
  await expect(input).toHaveValue('   ')
  await input.press('Enter')
  await expect(page.getByText(deVehicles.detail.requiredText)).toBeVisible()
  expect(patches).toBe(0)
  expect(errors).toEqual([])
  await testInfo.attach('vehicle-detail-inline-blank-make-de', { body: await page.screenshot(), contentType: 'image/png' })
})
