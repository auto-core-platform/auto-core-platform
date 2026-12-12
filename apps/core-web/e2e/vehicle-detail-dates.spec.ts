import { expect, test, type Page } from '@playwright/test'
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

  test('WHEN the Erstzulassung is edited THEN the input holds the ISO date, the PATCH is ISO and the display is TT.MM.JJJJ', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const patches: Array<Record<string, unknown>> = []
    await openVehicle(page, patches)

    await page.getByRole('button', { name: '10.04.2021', exact: true }).click()
    const input = page.getByRole('textbox', { name: 'Erstzulassung' })
    await expect(input).toHaveValue('2021-04-10')
    await testInfo.attach('aut-1759-erstzulassung-edit-iso-de-1440', { body: await page.screenshot(), contentType: 'image/png' })

    await input.fill('2021-05-11')
    await input.press('Enter')
    await expect(page.getByRole('button', { name: '11.05.2021', exact: true })).toBeVisible()
    expect(patches).toEqual([{ first_registration_date: '2021-05-11' }])
    await page.getByRole('button', { name: '11.05.2021', exact: true }).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1759-erstzulassung-saved-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
