import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

/** AUT-3634: saving the vehicle dialog must not undo what a colleague saved meanwhile. */

type Stored = Record<string, unknown>

const mustermann = createMockCustomer({ id: 'cust-mustermann', first_name: 'Max', last_name: 'Mustermann' })
const sorglos = createMockCustomer({ id: 'cust-sorglos', first_name: 'Susi', last_name: 'Sorglos' })

/** One vehicle shared by both sessions; PATCH behaves like the API: partial write, refused for a stale expected value. */
function createServer(overrides: Stored = {}) {
  const vehicle: Stored = {
    ...createMockVehicleListItem({ id: 'veh-zweier', make: 'VW', model: 'Zweier', year: 2019, plate: 'W-ZWEI1' }),
    engine_code: null,
    first_registration_date: null,
    emission_class: null,
    customer_id: mustermann.id,
    customer: mustermann,
    sales_orders: [],
    workshop_orders: [],
    invoices: [],
    ...overrides,
  }
  return { vehicle, patches: [] as Stored[] }
}

type Server = ReturnType<typeof createServer>

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      : route.fallback(),
  )
}

async function openSession(page: Page, server: Server, language: 'de' | 'en' = 'de') {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('409')) problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 409) problems.push(`${response.status()}: ${response.url()}`)
  })
  if (language === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))

  const id = String(server.vehicle.id)
  await mockJson(page, `/api/vehicles/${id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${id}/pickerl-open-order`, null)
  await mockJson(page, `/api/vehicles/${id}/notices`, { data: [] })
  await mockJson(page, `/api/tyre-sets/by-vehicle/${id}`, [])
  await mockJson(page, `/api/tyre-sets/by-customer/${mustermann.id}`, [])
  await mockJson(page, `/api/tyre-sets/by-customer/${sorglos.id}`, [])
  await mockJson(page, '/api/inspection-source-connections', { data: [] })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${id}`), (route) => {
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (route.request().method() !== 'PATCH') return json(200, server.vehicle)
    const body = route.request().postDataJSON() as Stored
    server.patches.push(body)
    const { expected_values: expected = {}, ...written } = body as Stored & { expected_values?: Stored }
    const stale = Object.entries(expected).some(
      ([field, seen]) => (server.vehicle[field] ?? null) !== seen && server.vehicle[field] !== written[field],
    )
    if (stale) return json(409, { statusCode: 409, code: 'VEHICLE_FIELD_CONFLICT', message: 'changed' })
    Object.assign(server.vehicle, written)
    return json(200, server.vehicle)
  })
  await page.goto(`/vehicles/${id}`)
  return problems
}

async function openDialog(page: Page, copy: typeof deVehicles = deVehicles) {
  await page.getByRole('button', { name: copy.detail.editVehicle }).click()
  const dialog = page.getByRole('dialog', { name: copy.dialog.editTitle })
  await expect(dialog).toBeVisible()
  return dialog
}

async function fillEngineCode(page: Page, value: string, copy: typeof deVehicles = deVehicles) {
  const dialog = page.getByRole('dialog', { name: copy.dialog.editTitle })
  await dialog.getByRole('button', { name: copy.dialog.moreDetails }).click()
  await dialog.getByRole('textbox', { name: copy.dialog.engineCode, exact: true }).fill(value)
}

async function secondSession(context: BrowserContext) {
  const other = await context.browser()!.newContext()
  return { other, page: await other.newPage() }
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Vehicle edit by two people at ${viewport.width}px (AUT-3634)`, () => {
    test.use({ viewport })

    test('WHEN A saves only the engine code after B changed owner and fields THEN only engine_code is sent and B stays', async ({ page, context }, testInfo) => {
      const server = createServer()
      const problems = await openSession(page, server)
      const dialog = await openDialog(page)

      const b = await secondSession(context)
      await openSession(b.page, server)
      const dialogB = await openDialog(b.page)
      await dialogB.getByRole('textbox', { name: deVehicles.dialog.model, exact: true }).fill('Dreier')
      await dialogB.getByRole('button', { name: deVehicles.dialog.saveChanges }).click()
      await expect(dialogB).toBeHidden()
      // The owner change and the registration data happen outside the dialog.
      Object.assign(server.vehicle, { customer: sorglos, customer_id: sorglos.id, emission_class: 'EURO6', first_registration_date: '2019-05-01' })
      await b.other.close()

      await fillEngineCode(page, 'CUUB')
      await dialog.getByRole('button', { name: deVehicles.dialog.saveChanges }).click()

      await expect(dialog).toBeHidden()
      expect(server.patches.at(-1)).toEqual({ engine_code: 'CUUB', expected_values: { engine_code: null } })
      expect(server.vehicle).toMatchObject({ engine_code: 'CUUB', model: 'Dreier', customer_id: sorglos.id, emission_class: 'EURO6', first_registration_date: '2019-05-01' })
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Dreier')
      await expect(page.getByText('Susi Sorglos').first()).toBeVisible()
      expect(problems).toEqual([])
      await testInfo.attach(`vehicle-concurrent-edit-kept-de-${viewport.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('WHEN A changes the field B changed THEN a notice names both values and only a second save overwrites', async ({ page }, testInfo) => {
      const server = createServer()
      const problems = await openSession(page, server)
      const dialog = await openDialog(page)
      server.vehicle.model = 'Dreier'

      await dialog.getByRole('textbox', { name: deVehicles.dialog.model, exact: true }).fill('Vierer')
      const save = dialog.getByRole('button', { name: deVehicles.dialog.saveChanges })
      await save.click()

      const notice = dialog.getByTestId('vehicle-field-conflict')
      await expect(notice).toContainText(deErrors.codes.VEHICLE_FIELD_CONFLICT)
      await expect(notice).toContainText('Modell: Ihr Wert „Vierer“, gespeichert „Dreier“')
      await expect(notice).toContainText(deVehicles.dialog.conflict.overwrite)
      await expect(dialog.getByRole('textbox', { name: deVehicles.dialog.model, exact: true })).toHaveValue('Vierer')
      expect(server.vehicle.model).toBe('Dreier')
      await expect(notice).toBeInViewport({ ratio: 1 })
      await testInfo.attach(`vehicle-field-conflict-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await save.click()
      await expect(dialog).toBeHidden()
      expect(server.vehicle.model).toBe('Vierer')
      expect(problems).toEqual([])
    })
  })
}

test.describe('Vehicle edit conflict edge cases (AUT-3634)', () => {
  test('WHEN nothing was changed THEN saving closes the dialog without a request', async ({ page }, testInfo) => {
    const server = createServer()
    await openSession(page, server)
    const dialog = await openDialog(page)

    await dialog.getByRole('button', { name: deVehicles.dialog.saveChanges }).click()

    await expect(dialog).toBeHidden()
    expect(server.patches).toEqual([])
    await testInfo.attach('vehicle-edit-unchanged-closed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN B set an owner on an ownerless vehicle first THEN A sees both owners and B stays', async ({ page }, testInfo) => {
    const server = createServer({ customer: null, customer_id: null })
    await mockJson(page, '/api/customers', { data: [mustermann], meta: { total: 1, page: 1, pageSize: 20, pageCount: 1 } })
    await openSession(page, server)
    const dialog = await openDialog(page)
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: /Mustermann/ }).click()
    Object.assign(server.vehicle, { customer: sorglos, customer_id: sorglos.id })

    await dialog.getByRole('button', { name: deVehicles.dialog.saveChanges }).click()

    const notice = dialog.getByTestId('vehicle-field-conflict')
    await expect(notice).toContainText('Halter: Ihr Wert „Max Mustermann“, gespeichert „Susi Sorglos“')
    await expect(notice).not.toContainText(deVehicles.dialog.conflict.overwrite)
    expect(server.vehicle.customer_id).toBe(sorglos.id)
    await testInfo.attach('vehicle-owner-conflict-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the UI is English THEN the conflict notice is English', async ({ page }, testInfo) => {
    const server = createServer()
    await openSession(page, server, 'en')
    const dialog = await openDialog(page, enVehicles)
    server.vehicle.engine_code = 'CAXA'

    await fillEngineCode(page, 'CUUB', enVehicles)
    await dialog.getByRole('button', { name: enVehicles.dialog.saveChanges }).click()

    const notice = dialog.getByTestId('vehicle-field-conflict')
    await expect(notice).toContainText(enErrors.codes.VEHICLE_FIELD_CONFLICT)
    await expect(notice).toContainText('Engine code: yours “CUUB”, saved “CAXA”')
    await testInfo.attach('vehicle-field-conflict-en-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
