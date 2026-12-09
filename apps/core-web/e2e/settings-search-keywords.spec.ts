import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import enNav from '../../../locales/en/nav.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }

/** AUT-1659: field terms and synonyms find the settings page in the settings search and in Cmd+K (DE and EN). */
const LOCALES = {
  de: {
    settings: deSettings,
    nav: deNav,
    common: deCommon,
    terms: [
      { term: 'Firma', tab: 'legal-entities', label: deSettings.tabs.legalEntities },
      { term: 'IBAN', tab: 'legal-entities', label: deSettings.tabs.legalEntities },
      { term: 'Logo', tab: 'legal-entities', label: deSettings.tabs.legalEntities },
      { term: 'Stundensatz', tab: 'labor', label: deSettings.tabs.labor },
      { term: 'Mitglied einladen', tab: 'team', label: deSettings.tabs.team },
    ],
    cmdk: 'Rechnungsnummern',
  },
  en: {
    settings: enSettings,
    nav: enNav,
    common: enCommon,
    terms: [
      { term: 'Company', tab: 'legal-entities', label: enSettings.tabs.legalEntities },
      { term: 'IBAN', tab: 'legal-entities', label: enSettings.tabs.legalEntities },
      { term: 'Logo', tab: 'legal-entities', label: enSettings.tabs.legalEntities },
      { term: 'Hourly rate', tab: 'labor', label: enSettings.tabs.labor },
      { term: 'Invite member', tab: 'team', label: enSettings.tabs.team },
    ],
    cmdk: 'Invoice numbers',
  },
} as const

const slug = (term: string) => term.toLowerCase().replace(/\s+/g, '-')

async function useLocale(page: Page, locale: keyof typeof LOCALES, role?: string) {
  await page.addInitScript(
    ([lang, activeRole]) => {
      window.localStorage.setItem('acp:ui-language', lang)
      if (activeRole) window.localStorage.setItem('e2e-active-role', activeRole)
    },
    [locale, role ?? ''],
  )
}

async function mockPalette(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
}

for (const locale of ['de', 'en'] as const) {
  const copy = LOCALES[locale]
  const searchbox = (page: Page) => page.getByRole('searchbox', { name: copy.settings.overview.searchLabel })

  test.describe(`AUT-1659: settings search finds pages by field terms (${locale})`, () => {
    test.use({ viewport: { width: 1280, height: 900 } })

    for (const { term, tab, label } of copy.terms) {
      test(`WHEN ${term} is searched in the settings overview THEN ${tab} is the hit (${locale})`, async ({ page }, testInfo) => {
        await useLocale(page, locale)
        await new AutoCorePage(page, '').navigate('/settings')
        await searchbox(page).fill(term)

        const tiles = page.locator('[data-testid^="settings-group-"] a')
        await expect(tiles.filter({ hasText: label })).toHaveAttribute('href', `/settings/${tab}`)
        await testInfo.attach(`aut-1659-overview-${tab}-${slug(term)}-${locale}-1280`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }

    test(`WHEN ${copy.cmdk} is searched in Cmd+K THEN the finance settings entry is offered and opens (${locale})`, async ({ page }, testInfo) => {
      await useLocale(page, locale)
      await mockPalette(page)
      await page.goto('/dashboard')
      await expect(page.locator('#main-content').getByRole('button', { name: copy.common.sidebar.toggle })).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByPlaceholder(copy.nav.globalSearch.placeholder).fill(copy.cmdk)

      const option = page.getByRole('option', { name: new RegExp(copy.nav.modules.finance) })
      await expect(option).toBeVisible()
      await testInfo.attach(`aut-1659-cmdk-finance-${slug(copy.cmdk)}-${locale}-1280`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await option.click()
      await expect(page).toHaveURL(/\/settings\/finance$/)
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(copy.settings.tabs.finance)
    })
  })
}

test.describe('AUT-1659: role and phone variants', () => {
  test('WHEN a non-admin searches IBAN THEN no admin-only page appears and the empty state shows', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await useLocale(page, 'de', 'SALES')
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
    await useLocale(page, 'de')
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
