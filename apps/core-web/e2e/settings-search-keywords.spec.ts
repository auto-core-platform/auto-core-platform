import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-1659: field terms and synonyms find the settings page in the settings search and in Cmd+K. */
const TERMS = [
  { term: 'Firma', tab: 'legal-entities', label: deSettings.tabs.legalEntities },
  { term: 'IBAN', tab: 'legal-entities', label: deSettings.tabs.legalEntities },
  { term: 'Logo', tab: 'legal-entities', label: deSettings.tabs.legalEntities },
  { term: 'Stundensatz', tab: 'labor', label: deSettings.tabs.labor },
  { term: 'Mitglied einladen', tab: 'team', label: deSettings.tabs.team },
] as const

async function mockPalette(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
}

test.describe('AUT-1659: settings search finds pages by field terms', () => {
  test.use({ viewport: { width: 1280, height: 900 } })

  for (const { term, tab, label } of TERMS) {
    test(`WHEN ${term} is searched in the settings overview THEN ${tab} is the hit`, async ({ page }, testInfo) => {
      await new AutoCorePage(page, '').navigate('/settings')
      await page.getByRole('searchbox', { name: deSettings.overview.searchLabel }).fill(term)

      const tiles = page.locator('[data-testid^="settings-group-"] a')
      await expect(tiles.filter({ hasText: label })).toHaveAttribute('href', `/settings/${tab}`)
      await testInfo.attach(`aut-1659-overview-${tab}-${term.toLowerCase().replace(/\s+/g, '-')}-de-1280`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN Rechnungsnummern is searched in Cmd+K THEN the finance settings page is offered', async ({ page }, testInfo) => {
    await mockPalette(page)
    await page.goto('/dashboard')
    await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('Rechnungsnummern')

    await page.getByRole('option').first().click()
    await expect(page).toHaveURL(/\/settings\/finance$/)
    await testInfo.attach('aut-1659-cmdk-finance-rechnungsnummern-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN a non-admin searches IBAN THEN no admin-only page appears and the empty state shows', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    await new AutoCorePage(page, '').navigate('/settings')
    await page.getByRole('searchbox', { name: deSettings.overview.searchLabel }).fill('IBAN')

    await expect(page.getByText(deSettings.overview.empty)).toBeVisible()
    await expect(page.locator('[data-testid^="settings-group-"] a')).toHaveCount(0)
    await testInfo.attach('aut-1659-overview-sales-iban-empty-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN Mitglied einladen is searched at 375px THEN the team tile is a 44px target', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, '').navigate('/settings')
    await page.getByRole('searchbox', { name: deSettings.overview.searchLabel }).fill('Mitglied einladen')

    const tile = page.locator('[data-testid^="settings-group-"] a').filter({ hasText: deSettings.tabs.team })
    await expect(tile).toBeVisible()
    expect((await tile.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-1659-overview-team-mitglied-einladen-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
