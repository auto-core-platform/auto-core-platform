import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { createMockVehicleListItem } from './utils/mock-factories'

/** AUT-1759: Pickerl "Begutachtet" and Erstzulassung show as TT.MM.JJJJ; editing still works on the ISO value. */
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-dates-1', make: 'Audi', model: 'A4', year: 2021 }),
  first_registration_date: '2021-04-10',
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: null,
}

const inspection = {
  id: 'rec-dates-1',
  inspected_on: '2025-11-06',
  plaketten_valid_until_year: 2026,
  plaketten_valid_until_month: 11,
  source: 'MANUAL',
  station_name: null,
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openVehicle(page: Page, patches: Array<Record<string, unknown>>) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [inspection])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [], open_count: 0 })
  await mockJson(page, '/api/inspection-source-connections', { data: [] })
  await ensureDefaultScopeContextHandshake(page)
  let current: Record<string, unknown> = vehicle
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => {
    const request = route.request()
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON() as Record<string, unknown>
      patches.push(body)
      current = { ...current, ...body }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current) })
  })
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 })
  await page.waitForLoadState('networkidle')
}

test.describe('AUT-1759: Fahrzeugdetail Datumsformat', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('WHEN the vehicle detail opens THEN Begutachtet and Erstzulassung show as TT.MM.JJJJ', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openVehicle(page, [])

    const section = page.getByTestId('pickerl-section')
    await expect(section.getByText('06.11.2025', { exact: true })).toBeVisible()
    await expect(section.getByText('2025-11-06')).toHaveCount(0)
    await section.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach('aut-1759-pickerl-begutachtet-de-1440', { body: await section.screenshot(), contentType: 'image/png' })

    const field = page.getByRole('button', { name: '10.04.2021', exact: true })
    await expect(field).toBeVisible()
    await expect(page.getByText('2021-04-10')).toHaveCount(0)
    await field.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1759-erstzulassung-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN the Erstzulassung is edited THEN the input shows TT.MM.JJJJ, the PATCH is ISO and the display is TT.MM.JJJJ', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const patches: Array<Record<string, unknown>> = []
    await openVehicle(page, patches)

    await page.getByRole('button', { name: '10.04.2021', exact: true }).click()
    const input = page.getByRole('textbox', { name: 'Erstzulassung' })
    await expect(input).toHaveValue('10.04.2021')
    await testInfo.attach('aut-1759-erstzulassung-edit-de-1440', { body: await page.screenshot(), contentType: 'image/png' })

    await input.fill('11.05.2021')
    await input.press('Enter')
    await expect(page.getByRole('button', { name: '11.05.2021', exact: true })).toBeVisible()
    expect(patches).toEqual([{ first_registration_date: '2021-05-11' }])
    await page.getByRole('button', { name: '11.05.2021', exact: true }).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1759-erstzulassung-saved-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})

test.describe('AUT-3645: Erstzulassung per Kalender', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN a day is picked in the calendar and the field is left THEN that day is saved', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const patches: Array<Record<string, unknown>> = []
    await openVehicle(page, patches)

    await page.getByRole('button', { name: '10.04.2021', exact: true }).click()
    await page.getByRole('button', { name: 'Kalender öffnen: Erstzulassung' }).click()
    await page.getByRole('grid').getByRole('button', { name: /15\. April 2021/ }).click()
    await expect(page.getByRole('textbox', { name: 'Erstzulassung' })).toHaveValue('15.04.2021')
    await page.getByRole('heading', { level: 1 }).click()

    const saved = page.getByRole('button', { name: '15.04.2021', exact: true })
    await expect(saved).toBeVisible()
    expect(patches).toEqual([{ first_registration_date: '2021-04-15' }])
    await saved.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-3645-erstzulassung-calendar-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})

test.describe('AUT-3645: abgelehnte Erstzulassung bleibt am Feld', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the server refuses the Erstzulassung THEN the field stays open with the text and the reason, without a page error', async ({ page }, testInfo) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await openVehicle(page, [])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 400, code: 'VEHICLE_FIRST_REGISTRATION_DATE_FUTURE' }),
      })
    })

    await page.getByRole('button', { name: '10.04.2021', exact: true }).click()
    const input = page.getByRole('textbox', { name: 'Erstzulassung' })
    await input.fill('1.5.2090')
    await input.press('Enter')

    const reason = page.getByRole('alert').filter({ hasText: 'liegt in der Zukunft' })
    await expect(reason).toBeVisible()
    await expect(input).toHaveValue('01.05.2090')
    await expect(input).toBeInViewport({ ratio: 1 })
    expect(await input.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await input.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach('aut-3645-erstzulassung-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(pageErrors).toEqual([])
  })
})
