import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockPickerlVehicleDetail } from './helpers/pickerl-vehicle-detail-mocks'
import { collectPickerlBrowserErrors } from './utils/pickerl-browser-errors'
import { createMockListResponse } from './utils/mock-factories'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }

/** AUT-3664: vehicles due every year (taxi, class N, bus, ...) are marked at the vehicle. */
const VEHICLE_ID = 'veh-taxi'
// The record dialog applies a suggestion only for today's date, so the browser clock is fixed to it.
const TODAY = '2026-12-10'
// After the 12/2026 due month the server suggests one year from the inspection, not the kept month.
const LATE = '2027-02-10'
const FIRST_REGISTRATION = '2025-12-05'

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

function pickerlDue(annual: boolean, today = TODAY) {
  const late = today === LATE
  return {
    due_month: annual ? '2026-12' : '2028-12',
    status: annual ? (late ? 'OVERDUE' : 'DUE_SOON') : 'OK',
    rule_id: 'm1-legacy-pre-2027',
    warnings: [],
    next_suggestion: {
      inspected_on: today,
      year: annual ? (late ? 2028 : 2027) : 2030,
      month: late ? 2 : 12,
      reason: annual ? (late ? 'ANNUAL_VEHICLE' : 'TOLERANCE_MONTH_KEPT') : 'INTERVAL_FROM_INSPECTION',
      interval_years: annual ? 1 : 2,
      annual_from_age_years: null,
    },
  }
}

/** Vehicle detail whose flag follows the PATCH, as the server does. */
async function mockDetail(page: Page, options: { locale?: 'de' | 'en'; annual?: boolean; today?: string } = {}) {
  const state = { annual: options.annual ?? false, patches: [] as unknown[] }
  const today = options.today ?? TODAY
  await page.clock.setFixedTime(new Date(`${today}T10:00:00.000Z`))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/by-vehicle/${VEHICLE_ID}`), (route) => route.fulfill(json([])))
  await mockPickerlVehicleDetail(page, {
    vehicleId: VEHICLE_ID,
    pickerlDue: pickerlDue(false),
    locale: options.locale,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON() as { pickerl_annual?: boolean }
      state.patches.push(patch)
      state.annual = patch.pickerl_annual ?? state.annual
    }
    await route.fulfill(
      json({
        id: VEHICLE_ID,
        make: 'VW',
        model: 'Caddy',
        year: 2025,
        plate: 'W-TX3664',
        first_registration_date: FIRST_REGISTRATION,
        pickerl_annual: state.annual,
        pickerl_due: pickerlDue(state.annual, today),
        sales: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
        customer: { id: 'cust-1', first_name: 'Max', last_name: 'Mustermann' },
      }),
    )
  })
  return state
}

/** The switch row in the middle of the screen, clear of the fixed phone navigation. */
async function center(page: Page, label: string) {
  const box = page.getByRole('checkbox', { name: label })
  await box.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  return box
}

for (const { locale, copy } of [
  { locale: 'de', copy: deVehicles },
  { locale: 'en', copy: enVehicles },
] as const) {
  test(`WHEN the vehicle is marked as due every year THEN it is saved and the due month moves (${locale}, 375)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = collectPickerlBrowserErrors(page)
    const state = await mockDetail(page, { locale })
    await page.goto(`/vehicles/${VEHICLE_ID}`)

    const box = await center(page, copy.pickerlAnnual.label)
    await expect(box).not.toBeChecked()
    const row = page.locator('label', { hasText: copy.pickerlAnnual.label })
    expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await row.click()

    await expect(box).toBeChecked()
    expect(state.patches).toEqual([{ pickerl_annual: true }])
    await expect(page.getByTestId('pickerl-due-month')).toContainText('2026')
    await page.getByRole('button', { name: copy.pickerlAnnual.classInfoAria }).click()
    await expect(page.getByRole('dialog', { name: copy.pickerlAnnual.classInfoAria })).toContainText(copy.pickerlAnnual.classInfo)
    expect(errors).toEqual([])
    await testInfo.attach(`pickerl-annual-marked-${locale}-375`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

test('WHEN a new Pickerl is recorded for an annual vehicle THEN one year is suggested', async ({ page }, testInfo) => {
  const errors = collectPickerlBrowserErrors(page)
  await mockDetail(page, { annual: true, today: LATE })
  await page.goto(`/vehicles/${VEHICLE_ID}`)

  await page.getByRole('button', { name: 'Neue Plakette eintragen' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('pickerl-suggestion-reason')).toHaveText(deVehicles.recordPickerlDialog.reason.annualVehicle)
  await expect(dialog.getByLabel('Plakette Fälligkeit Jahr')).toContainText('2028')
  expect(errors).toEqual([])
  await testInfo.attach('pickerl-annual-suggestion-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN the business is not Austrian THEN there is no annual switch', async ({ page }, testInfo) => {
  // The E2E session carries no Pickerl capability then, as for a business outside Austria.
  await page.addInitScript(() => window.localStorage.setItem('e2e-pickerl-disabled', 'true'))
  await mockDetail(page)
  await page.goto(`/vehicles/${VEHICLE_ID}`)

  await expect(page.getByText('W-TX3664').first()).toBeVisible()
  await expect(page.getByRole('checkbox', { name: deVehicles.pickerlAnnual.label })).toHaveCount(0)
  await testInfo.attach('pickerl-annual-hidden-de-tenant-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN a vehicle is created as annual THEN the flag is sent (375)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await mockDetail(page)
  let created: { pickerl_annual?: boolean } | null = null
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill(json(createMockListResponse([], 0)))
    created = route.request().postDataJSON() as { pickerl_annual?: boolean }
    await route.fulfill({ ...json({ id: VEHICLE_ID }), status: 201 })
  })
  await page.goto('/vehicles')
  await page.getByRole('button', { name: deVehicles.list.addVehicle }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(deVehicles.dialog.make).fill('VW')
  await dialog.getByLabel(deVehicles.dialog.model).fill('Caddy')
  await dialog.getByLabel(deVehicles.dialog.year).fill('2025')
  await dialog.getByTestId('vehicle-dialog-more-details').click()
  const box = dialog.getByRole('checkbox', { name: deVehicles.pickerlAnnual.label })
  await box.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await box.click()
  await expect(box).toBeChecked()
  await testInfo.attach('pickerl-annual-create-dialog-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await dialog.getByRole('button', { name: deVehicles.dialog.create }).click()
  await expect.poll(() => created?.pickerl_annual).toBe(true)
})
