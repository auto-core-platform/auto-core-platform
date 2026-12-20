import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import { createMockCustomer, createMockListResponse, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/**
 * AUT-1747: a VIN that already exists names the vehicle and links it, on create and on the inline edit.
 * AUT-2261: an invalid VIN answers VEHICLE_VIN_INVALID and the inline edit shows its text, not the generic one.
 */

const LABEL = 'VW Golf VII, W-12345AB (Max Mustermann)'
const VIN_TAKEN = {
  status: 409,
  body: {
    code: 'VEHICLE_VIN_DUPLICATE',
    message: 'Another vehicle already has this VIN.',
    existingVehicleId: 'veh-existing',
    existingVehicleLabel: LABEL,
  },
}
const VIN_INVALID = {
  status: 400,
  body: { statusCode: 400, code: 'VEHICLE_VIN_INVALID', message: 'vin must be 17 characters of A-Z (without I, O, Q) and 0-9' },
}
const TAKEN_TEXT = `Diese FIN gehört zu ${LABEL}.`

const detail = {
  ...createMockVehicleListItem({ id: 'veh-audi', make: 'Audi', model: 'A4', plate: 'W-7741UA', vin: 'WAUZZZ8K9DA123456' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function mockWrite(
  page: Page,
  path: string,
  method: 'POST' | 'PATCH',
  counter: { n: number },
  response: { status: number; body: unknown } = VIN_TAKEN,
) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== method) return route.fallback()
    counter.n += 1
    return route.fulfill({ status: response.status, contentType: 'application/json', body: JSON.stringify(response.body) })
  })
}

/** Opens the Audi detail page with the VIN PATCH answered by `response`. */
async function openAudiDetail(page: Page, patches: { n: number }, response: { status: number; body: unknown }) {
  await mockJson(page, `/api/vehicles/${detail.id}`, detail)
  await mockJson(page, `/api/vehicles/${detail.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${detail.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${detail.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [] })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await ensureDefaultScopeContextHandshake(page)
  await mockJson(page, `/api/vehicles/${detail.id}/notices`, { data: [] })
  await mockJson(page, `/api/tyre-sets/by-vehicle/${detail.id}`, [])
  await mockJson(page, `/api/tyre-sets/by-customer/${detail.customer.id}`, [])
  await mockWrite(page, `/api/vehicles/${detail.id}`, 'PATCH', patches, response)
  await page.goto(`/vehicles/${detail.id}`)
}

/** Console and network errors of the flow; the expected 409 is not one of them. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('409')) problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 409) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

/** Attaches the page once the field error sits fully above the fixed phone navigation (it covers the page end at 375px). */
async function attachFieldState(page: Page, testInfo: TestInfo, name: string, alertText: string | RegExp) {
  const alert = page.getByRole('alert').filter({ hasText: alertText })
  await expect(alert).toBeInViewport({ ratio: 1 })
  const nav = page.locator('nav[data-phone-nav]')
  if (await nav.isVisible()) {
    const alertBox = await alert.boundingBox()
    const navBox = await nav.boundingBox()
    expect(alertBox!.y + alertBox!.height).toBeLessThanOrEqual(navBox!.y)
  }
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function submitGolf(page: Page, counter: { n: number }, response: { status: number; body: unknown } = VIN_TAKEN) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/vehicles/capped-count', { count: 0, isCapped: false })
  await mockJson(page, '/api/vehicles', createMockListResponse([]))
  await mockWrite(page, '/api/vehicles', 'POST', counter, response)
  const corePage = new AutoCorePage(page, deVehicles.list.addVehicle)
  await corePage.navigate('/vehicles')
  await corePage.createButton.first().click()
  await page.getByRole('textbox', { name: deVehicles.dialog.make, exact: true }).fill('VW')
  await page.getByRole('textbox', { name: deVehicles.dialog.model, exact: true }).fill('Golf VII')
  await page.getByRole('spinbutton', { name: deVehicles.dialog.year }).fill('2019')
  await page.getByRole('textbox', { name: deVehicles.dialog.vin, exact: true }).fill('wvw zzz 1kz 8w 123456')
  await page.getByRole('button', { name: deVehicles.dialog.create }).click()
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Vehicle VIN taken at ${viewport.width}px (AUT-1747, AUT-2485)`, () => {
    test.use({ viewport })

    test('WHEN the VIN is taken on create THEN the dialog stays open with every entry and names the vehicle at the VIN field', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const posts = { n: 0 }
      await submitGolf(page, posts)

      const dialog = page.getByRole('dialog')
      const notice = dialog.getByRole('alert').filter({ hasText: TAKEN_TEXT })
      await expect(notice).toBeVisible()
      const link = notice.getByRole('link', { name: deVehicles.dialog.openExisting })
      await expect(link).toHaveAttribute('href', '/vehicles/veh-existing')
      if (viewport.width < 640) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect(dialog.getByRole('textbox', { name: deVehicles.dialog.make, exact: true })).toHaveValue('VW')
      await expect(dialog.getByRole('textbox', { name: deVehicles.dialog.model, exact: true })).toHaveValue('Golf VII')
      await expect(dialog.getByRole('textbox', { name: deVehicles.dialog.vin, exact: true })).toHaveValue('wvw zzz 1kz 8w 123456')
      // No list row, no placeholder and no toast: the refusal is named once, at the field.
      await expect(page.getByText(TAKEN_TEXT)).toHaveCount(1)
      await expect(page.locator('[data-table-row="true"]')).toHaveCount(0)
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      expect(posts.n).toBe(1)
      expect(problems).toEqual([])
      await attachFieldState(page, testInfo, `vehicle-vin-taken-create-de-${viewport.width}`, TAKEN_TEXT)
    })

    test('WHEN the VIN is corrected after the refusal THEN the vehicle is created and the dialog closes', async ({ page }, testInfo) => {
      const posts = { n: 0 }
      await submitGolf(page, posts)
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('alert').filter({ hasText: TAKEN_TEXT })).toBeVisible()

      await page.unroute(AutoCorePage.apiRouteMatcher('/api/vehicles'))
      await mockJson(page, '/api/vehicles', createMockListResponse([]))
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        posts.n += 1
        const created = createMockVehicleListItem({ id: 'veh-new', make: 'VW', model: 'Golf VII' })
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-new'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockVehicleListItem({ id: 'veh-new', make: 'VW', model: 'Golf VII' })) }),
      )
      await dialog.getByRole('textbox', { name: deVehicles.dialog.vin, exact: true }).fill('WVWZZZ1KZ8W123457')
      await expect(dialog.getByRole('alert').filter({ hasText: TAKEN_TEXT })).toHaveCount(0)
      await dialog.getByRole('button', { name: deVehicles.dialog.create }).click()

      await expect(dialog).toBeHidden()
      await expect(page.locator('[data-table-row="true"]', { hasText: 'VW Golf VII' })).toBeVisible()
      expect(posts.n).toBe(2)
      await testInfo.attach(`vehicle-vin-corrected-created-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the server answers 5xx on create THEN the dialog keeps its entries and no list row appears', async ({ page }, testInfo) => {
      const posts = { n: 0 }
      await submitGolf(page, posts, { status: 500, body: { statusCode: 500, message: 'boom' } })

      const dialog = page.getByRole('dialog')
      // AUT-2701: the refused create keeps the dialog open with its entries.
      await expect(dialog).toBeVisible()
      await expect(page.locator('[data-sonner-toast]', { hasText: deVehicles.dialog.saveFailed })).toBeVisible()
      await expect(dialog.getByRole('textbox', { name: deVehicles.dialog.make, exact: true })).toHaveValue('VW')
      await expect(dialog.getByRole('textbox', { name: deVehicles.dialog.vin, exact: true })).toHaveValue('wvw zzz 1kz 8w 123456')
      await expect(dialog.getByRole('button', { name: deVehicles.dialog.create })).toBeEnabled()
      await expect(page.locator('[data-table-row="true"]')).toHaveCount(0)
      expect(posts.n).toBe(1)
      await testInfo.attach(`vehicle-create-5xx-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the VIN is changed inline to a taken one THEN one PATCH is sent and the field names the vehicle', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const patches = { n: 0 }
      await openAudiDetail(page, patches, VIN_TAKEN)

      await page.getByRole('button', { name: detail.vin }).click()
      const input = page.getByRole('textbox', { name: deVehicles.detail.aria.vin })
      await input.fill('WVWZZZ1KZ8W123456')
      await input.press('Enter')

      const field = page.getByRole('alert').filter({ hasText: TAKEN_TEXT })
      await expect(field).toBeVisible()
      await expect(field.getByRole('link', { name: deVehicles.dialog.openExisting })).toHaveAttribute('href', '/vehicles/veh-existing')
      await expect(input).toHaveValue('WVWZZZ1KZ8W123456')
      // Named once, at the field: no failure toast repeats it.
      await expect(page.getByText(TAKEN_TEXT)).toHaveCount(1)
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      expect(patches.n).toBe(1)
      expect(problems).toEqual([])
      await attachFieldState(page, testInfo, `vehicle-vin-taken-inline-de-${viewport.width}`, TAKEN_TEXT)
    })

    test('WHEN the VIN is changed inline to 123 THEN the field names the length, keeps the input and sends nothing', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const patches = { n: 0 }
      await openAudiDetail(page, patches, VIN_INVALID)

      await page.getByRole('button', { name: detail.vin }).click()
      const input = page.getByRole('textbox', { name: deVehicles.detail.aria.vin })
      await input.fill('123')
      await expect(page.getByText('3/17 Zeichen')).toBeVisible()
      await input.press('Enter')

      await expect(page.getByRole('alert').filter({ hasText: deVehicles.dialog.vinLength })).toBeVisible()
      await expect(input).toHaveValue('123')
      expect(patches.n).toBe(0)
      expect(problems).toEqual([])
      await attachFieldState(page, testInfo, `vehicle-vin-short-inline-de-${viewport.width}`, deVehicles.dialog.vinLength)
    })

    test('WHEN the inline VIN has 17 characters with I, O or Q THEN the field names the letters, not the length', async ({ page }, testInfo) => {
      const patches = { n: 0 }
      await openAudiDetail(page, patches, VIN_INVALID)

      await page.getByRole('button', { name: detail.vin }).click()
      const input = page.getByRole('textbox', { name: deVehicles.detail.aria.vin })
      await input.fill('WVWZZZ1KZAWOIQ001')
      await input.press('Enter')

      await expect(page.getByRole('alert').filter({ hasText: deVehicles.dialog.vinCharset })).toBeVisible()
      await expect(page.getByText(deVehicles.dialog.vinLength)).toHaveCount(0)
      await expect(input).toHaveValue('WVWZZZ1KZAWOIQ001')
      expect(patches.n).toBe(0)
      await attachFieldState(page, testInfo, `vehicle-vin-ioq-inline-de-${viewport.width}`, deVehicles.dialog.vinCharset)
    })

    test('WHEN the server refuses the inline VIN as invalid THEN one PATCH is sent, the field stays open with the text', async ({ page }, testInfo) => {
      const patches = { n: 0 }
      await openAudiDetail(page, patches, VIN_INVALID)

      await page.getByRole('button', { name: detail.vin }).click()
      const input = page.getByRole('textbox', { name: deVehicles.detail.aria.vin })
      await input.fill('WVWZZZ1KZ8W123457')
      await input.press('Enter')

      const field = page.getByRole('alert').filter({ hasText: deErrors.codes.VEHICLE_VIN_INVALID })
      await expect(field).toBeVisible()
      await input.blur()
      await expect(input).toHaveValue('WVWZZZ1KZ8W123457')
      await expect(page.getByText(deErrors.codes.HTTP_400)).toHaveCount(0)
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
      expect(patches.n).toBe(1)
      await attachFieldState(page, testInfo, `vehicle-vin-invalid-inline-de-${viewport.width}`, deErrors.codes.VEHICLE_VIN_INVALID)
    })
  })
}
