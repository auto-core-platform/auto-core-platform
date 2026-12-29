import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { WorkshopPOM } from './pom/WorkshopPOM'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import workshopEn from '../../../locales/en/workshop.json' with { type: 'json' }

/** AUT-2260: the part search dialog has no explanatory subtitle and no banner while search works. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const RESOLVED_VEHICLE = {
  id: 'VEH-1',
  make: 'Skoda',
  model: 'Octavia',
  year: 2020,
  plate: 'TEST-1',
  vin: 'TMBJJ7NE0L0000001',
  make_brand_id: 'brand-skoda',
  identity_input_fingerprint: 'fp-1',
  identity_resolved_at: '2026-01-01T10:00:00.000Z',
}

const HIT = {
  externalId: 'ext-1',
  sourceSystem: 'TECDOC',
  name: 'Bremsscheibe vorne',
  articleNumber: 'BS-100',
  brandLabel: 'Brembo',
  unitPrice: 59.9,
  oemNumbers: ['1K0615301'],
  hitToken: 'hit-1',
}

async function openFitmentSearch(
  page: Page,
  language: 'de' | 'en',
  vehicle: Record<string, unknown>,
  searchRequests: { count: number } = { count: 0 },
) {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  const workshop = new WorkshopPOM(page)
  await workshop.mockOrderDetails('WS-COMPACT-001', { make: 'Skoda', model: 'Octavia' })
  // The re-resolve action is offered only with a data provider (AUT-4745).
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/identity-lookup'), (route) =>
    route.fulfill(json({ available: true, suggestion: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/VEH-1'), (route) => route.fulfill(json(vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/external/assembly-groups'), (route) =>
    route.fulfill(json({ groups: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/external/search'), (route) => {
    searchRequests.count += 1
    return route.fulfill(
      json({
        concern: 'PARTS',
        sourceUsed: 'AFTERMARKET',
        oemStatus: 'NOT_CONFIGURED',
        fallbackRequired: false,
        fallbackReason: null,
        retryOemAvailable: false,
        items: [HIT],
      }),
    )
  })
  await workshop.gotoOrder('WS-COMPACT-001')
  // WorkshopPOM.openTask waits for a German placeholder, so open the task row directly for EN.
  await page.locator('[data-workshop-task-row="true"]').filter({ hasText: 'General Inspection' }).first().click()
  await page.getByTestId('open-fitment-search-button').first().click()
  return page.getByRole('dialog')
}

const CASES = [
  { language: 'de', copy: workshopDe, width: 375 },
  { language: 'de', copy: workshopDe, width: 1280 },
  { language: 'en', copy: workshopEn, width: 375 },
] as const

for (const { language, copy, width } of CASES) {
  test.describe(`Part search dialog is compact (${language}, ${width}px, AUT-2260)`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN Passende Teile suchen is opened THEN no subtitle or stale banner is shown and search shows a stable result', async ({ page }, testInfo) => {
      const searchRequests = { count: 0 }
      const dialog = await openFitmentSearch(page, language, RESOLVED_VEHICLE, searchRequests)
      const fm = copy.catalog.fitmentModal
      await expect(dialog.getByText(fm.title)).toBeVisible()

      // AUT-2447: no subtitle, no internal IDs, no milestone note.
      await expect(dialog.getByText(/Katalogsuche für dieses Fahrzeug|Catalog search for this vehicle/i)).toHaveCount(0)
      await expect(dialog.getByText(/in M1|(Aufgabe|Task|Fahrzeug|Vehicle) [0-9a-f]{8}\b/)).toHaveCount(0)
      await expect(dialog.getByText(fm.identityStale)).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: fm.reResolve })).toHaveCount(0)

      await page.getByTestId('fitment-search-input-parts').fill('Bremse')
      const result = dialog.getByTestId('fitment-search-parts-result')
      await expect(result).toHaveCount(1)
      await expect(result).toContainText(HIT.name)
      await expect(result).toContainText(HIT.articleNumber)
      // The result must stay: a re-created callback used to re-run the search in a loop (skeletons, repeated requests).
      await page.waitForTimeout(1000)
      await expect(result).toBeVisible()
      expect(searchRequests.count).toBe(1)

      await testInfo.attach(`fitment-search-compact-${language}-${width}`, {
        body: await dialog.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Part search dialog keeps the blocking identity banner (AUT-2260)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the vehicle identity is missing THEN the short banner with the re-resolve action stays', async ({ page }, testInfo) => {
    const dialog = await openFitmentSearch(page, 'de', { ...RESOLVED_VEHICLE, make_brand_id: null })
    const fm = workshopDe.catalog.fitmentModal
    await expect(dialog.getByText(fm.identityStale)).toBeVisible()
    await expect(dialog.getByRole('button', { name: fm.reResolve })).toBeVisible()
    await testInfo.attach('fitment-search-identity-blocked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
