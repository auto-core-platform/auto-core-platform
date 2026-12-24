import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'
import { collectPickerlBrowserErrors } from './utils/pickerl-browser-errors'
import { clickPickerlRowAction } from './helpers/pickerl-card-action'

/** AUT-2360: vehicle without Erstzulassung gets no silent "today + 2 years" default, but a hint with a way to fix it. */
async function mockPickerl(
  page: Page,
  firstRegistration: string | null,
  nextSuggestion: Record<string, unknown> | null = null,
) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
    if (route.request().url().includes('/export')) return route.continue()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([
        {
          id: 'vehicle-pknoez',
          make: 'VW',
          model: 'Golf',
          plate: 'W-PKNOEZ',
          customer: { id: 'c1', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE' },
          open_pickerl_order: null,
          pickerl_due: { status: 'DUE_SOON', due_month: '2026-12', warnings: [] },
        },
      ], 1)),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-pknoez/pickerl-open-order'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-pknoez'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'vehicle-pknoez',
        plate: 'W-PKNOEZ',
        first_registration_date: firstRegistration,
        pickerl_due: { status: 'DUE_SOON', due_month: '2026-12', warnings: [], next_suggestion: nextSuggestion },
      }),
    }),
  )
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: '375', width: 375, height: 800 },
]) {
  test(`WHEN the vehicle has no first registration THEN year and month stay empty and the hint is shown (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const browserErrors = collectPickerlBrowserErrors(page)
    await mockPickerl(page, null)
    await page.goto('/vehicles/pickerl-due')
    await clickPickerlRowAction(page, 'Neue Plakette eintragen')
    const dialog = page.getByRole('dialog')

    await expect(dialog.getByTestId('pickerl-first-registration-missing')).toContainText('Erstzulassung fehlt')
    await expect(dialog.getByRole('link', { name: 'Erstzulassung nachtragen' })).toBeVisible()
    await expect(dialog.getByLabel('Plakette Fälligkeit Jahr')).toContainText('Jahr wählen')
    await expect(dialog.getByLabel('Monat')).toContainText('Monat wählen')
    const link = await dialog.getByRole('link', { name: 'Erstzulassung nachtragen' }).boundingBox()
    expect(link?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(browserErrors).toEqual([])
    await testInfo.attach(`pickerl-first-registration-missing-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

test('WHEN the vehicle has a first registration THEN suggestion and reason are shown and no missing hint', async ({ page }, testInfo) => {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const browserErrors = collectPickerlBrowserErrors(page)
  await mockPickerl(page, '2018-05-04', {
    inspected_on: today,
    year: 2027,
    month: 8,
    reason: 'TOLERANCE_MONTH_KEPT',
    interval_years: 1,
    annual_from_age_years: null,
  })
  await page.goto('/vehicles/pickerl-due')
  await clickPickerlRowAction(page, 'Neue Plakette eintragen')
  const dialog = page.getByRole('dialog')

  await expect(dialog.getByTestId('pickerl-suggestion-reason')).toContainText('Monat bleibt 08')
  await expect(dialog.getByLabel('Plakette Fälligkeit Jahr')).toContainText('2027')
  await expect(dialog.getByLabel('Monat')).toContainText('August')
  await expect(dialog.getByTestId('pickerl-first-registration-missing')).toHaveCount(0)
  expect(browserErrors).toEqual([])
  await testInfo.attach('pickerl-first-registration-present-de-desktop', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
