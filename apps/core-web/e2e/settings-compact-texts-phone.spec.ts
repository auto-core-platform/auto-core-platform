import { test, expect, type Locator, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { captureDocScreenshot } from './utils/doc-screenshot'
import { controlsShorterThan44, expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import { createMockAccountingProfile, createMockLegalEntity, createMockListResponse } from './utils/mock-factories'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const documentBranding = {
  revision: 1,
  activeRevision: 1,
  activeTheme: {
    schemaVersion: 1,
    presetId: 'standard-v1',
    logoAssetId: null,
    primaryColor: '#111827',
    secondaryColor: '#E5E7EB',
    fontId: 'acp-sans-v1',
    headerBand: 'none',
    footerBand: 'none',
    headerText: '',
    footerText: '',
  },
  draftTheme: null,
  confirmedAt: null,
  confirmedByUserId: null,
  capabilities: {
    extractionAvailable: false,
    theme: { decorativeTextMaxCodePoints: 120 },
    uploads: {
      logo: { maxBytes: 2 * 1024 * 1024, mimeTypes: ['image/png'], accept: 'image/png,.png', requirementLabel: 'PNG' },
      source: { maxBytes: 10 * 1024 * 1024, mimeTypes: ['application/pdf', 'image/png'], accept: 'application/pdf,image/png,.pdf,.png', requirementLabel: 'PDF / PNG' },
    },
  },
  draftSourceAssetId: null,
  draftSourceAsset: null,
}

/** The labor page also loads the lists behind its other tabs. */
async function mockEmptyLaborLists(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/operations'), (route) => route.fulfill(json(createMockListResponse([]))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/price-groups'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-price-groups'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/packages'), (route) => route.fulfill(json({ items: [], nextCursor: null })))
}

/** The row a control sits in must stay reachable by touch, not shrink the icon to a 16px dot. */
async function expectReachableRow(trigger: Locator) {
  expect(await controlsShorterThan44(trigger.locator('xpath=..')), 'controls below the 44px target').toEqual([])
}

/** The app resolves the UI language from localStorage on boot; switching the key and reloading avoids stacking one init script per language. */
async function ensureUiLanguage(page: Page, language: 'de' | 'en') {
  const current = await page.evaluate((key) => window.localStorage.getItem(key), UI_LANGUAGE_STORAGE_KEY)
  if (current === language) return
  await page.evaluate(
    ({ key, language }) => window.localStorage.setItem(key, language),
    { key: UI_LANGUAGE_STORAGE_KEY, language },
  )
  await page.reload({ waitUntil: 'networkidle' })
}

test.describe('Settings compact texts on 375px mobile (AUT-843)', () => {
  test.use({ viewport: { width: PHONE_WIDTHS[0], height: 812 } })

  test('letterhead: info triggers stay 44px and open by click and keyboard at 375px in DE and EN', async ({ page }, testInfo) => {
    await mockCommonSettingsApi(page)
    const entity = createMockLegalEntity()
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
      await route.fulfill(json([entity]))
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/accounting-profile`), async (route) => {
      await route.fulfill(json(createMockAccountingProfile({ legal_entity_id: entity.id })))
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${entity.id}/document-branding`), async (route) => {
      await route.fulfill(json(documentBranding))
    })

    await new AutoCorePage(page, '').navigate(`/settings/legal-entities/${entity.id}/branding`)

    for (const language of ['de', 'en'] as const) {
      await ensureUiLanguage(page, language)
      const copy = language === 'de' ? deSettings : enSettings

      const letterheadBtn = page.getByRole('button', { name: copy.documentBranding.letterheadSource.infoAria })
      await expect(letterheadBtn).toBeVisible()
      await expectReachableRow(letterheadBtn)
      await letterheadBtn.click()
      await expect(page.getByText(copy.documentBranding.letterheadSource.info)).toBeVisible()
      await page.keyboard.press('Escape')
      await letterheadBtn.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByText(copy.documentBranding.letterheadSource.info)).toBeVisible()
      await page.keyboard.press('Escape')

      // The translated logo hint must fit one line at 375px in both languages (AUT-904).
      const logoHint = copy.documentBranding.logo.hint
        .replaceAll('{{types}}', 'PNG')
        .replaceAll('{{maxMiB}}', '2')
      const logoHintEl = page.getByText(logoHint, { exact: true })
      await expect(logoHintEl).toBeVisible()
      const logoHintLayout = await logoHintEl.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return {
          lines: Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0).length,
          clipped: el.scrollWidth > el.clientWidth,
        }
      })
      expect(logoHintLayout.lines, 'logo hint wraps to several lines at 375px').toBe(1)
      expect(logoHintLayout.clipped, 'logo hint is clipped at 375px').toBe(false)

      await expectNoPageScroll(page)
      await page.screenshot({ path: testInfo.outputPath(`aut-901-settings-info-icons-375-${language}.png`), fullPage: true })
    }
  })

  test('labor: categories tab has discoverable delete action and no right-click description at 375px', async ({ page }, testInfo) => {
    await mockCommonSettingsApi(page)
    await mockEmptyLaborLists(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), async (route) => {
      await route.fulfill(json({
        data: [
          {
            id: 'cat-1',
            name: 'Engine',
            description: null,
            sort_order: 1,
            parent_id: null,
            default_hourly_rate: 120,
            is_active: true,
            children: [],
          },
        ],
      }))
    })

    await new AutoCorePage(page, '').navigate('/settings/labor')
    await expect(page.getByRole('heading', { level: 3, name: deSettings.labor.categories.title })).toBeVisible()

    // Delete button is discoverable on the row
    const deleteBtn = page.getByRole('button', {
      name: deSettings.labor.categories.tree.deleteAria.replace('{{name}}', 'Engine'),
    })
    await expect(deleteBtn).toBeVisible()
    await expectReachableRow(deleteBtn)

    await expectNoPageScroll(page)
    await page.screenshot({ path: testInfo.outputPath('aut-843-settings-labor-375.png'), fullPage: true })
  })
})

test.describe('Settings repeated OK-state badges (AUT-952)', () => {
  test.use({ viewport: { width: PHONE_WIDTHS[0], height: 812 } })

  // Scenario 3
  for (const language of ['de', 'en'] as const) {
    test(`WHEN settings labor, team, legal-entities, sites and bays are opened THEN no Aktiv badge repeats on active rows (${language})`, async ({ page }, testInfo) => {
      await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, language])
      await mockCommonSettingsApi(page)
      await mockEmptyLaborLists(page)
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/legal-entities\/[^/]+\/document-branding$/), (route) => route.fulfill(json(documentBranding)))
      await page.route(AutoCorePage.apiRouteMatcher(/\/api\/legal-entities\/[^/]+\/accounting-profile$/), (route) =>
        route.fulfill(json(createMockAccountingProfile({ issuance_unmapped_tax_rates: [], mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] } }))),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites/site-1/memberships'), (route) => route.fulfill(json([])))
      await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), async (route) => {
        await route.fulfill(json([createMockLegalEntity({ is_active: true, seller_readiness: { is_ready: true, missing_fields: [] } })]))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), async (route) => {
        await route.fulfill(json([{ id: 'site-1', code: 'WIE', name: 'Wien', is_active: true, legal_entity: { name: 'Example GmbH' }, _count: { memberships: 1 } }]))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), async (route) => {
        await route.fulfill(json({ data: [{ id: 'bay-1', name: 'Bühne 1', isActive: true, sortOrder: 1 }], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } }))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), async (route) => {
        await route.fulfill(json({
          data: [{ id: 'cat-1', name: 'Wartung', description: null, is_active: true, default_hourly_rate: 120, sort_order: 1, parent_id: null, children: [] }],
        }))
      })
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), async (route) => {
        await route.fulfill(json({ data: [{ id: 'tm-1', firstName: 'Max', lastName: 'Muster', email: 'max@example.com', role: 'ADMIN', isActive: true }], meta: { total: 1, page: 1, limit: 20, pageCount: 1 } }))
      })

      const tabs: Array<{ tab: 'legal-entities' | 'sites' | 'bays' | 'labor' | 'team'; rowText: string }> = [
        { tab: 'legal-entities', rowText: 'Example GmbH' },
        { tab: 'sites', rowText: 'Wien' },
        { tab: 'bays', rowText: 'Bühne 1' },
        { tab: 'labor', rowText: 'Wartung' },
        { tab: 'team', rowText: 'Max Muster' },
      ]

      const okBadgeLabel = language === 'de' ? 'Aktiv' : 'Active'
      for (const { tab, rowText } of tabs) {
        await new AutoCorePage(page, '').navigate(`/settings/${tab}`)

        if (tab === 'labor') {
          const wartungRow = page.getByRole('button', { name: rowText, exact: true }).locator('xpath=..')
          await expect(wartungRow).toBeVisible()
          await expect(wartungRow.getByText(okBadgeLabel, { exact: true })).toHaveCount(0)
        } else if (tab === 'legal-entities') {
          // AUT-1650: the legal-entity list deliberately shows Aktiv (Status) and Bereit (Bereitschaft) per row.
          const scope = page.locator('main')
          await expect(scope.getByText(rowText).first()).toBeVisible()
          await expect(scope.getByText(okBadgeLabel, { exact: true })).toHaveCount(1)
          await testInfo.attach(`legal-entities-active-ready-${language}-375`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
        } else if (tab === 'team') {
          // AUT-2613: the team list deliberately shows Aktiv for active members (the status column was empty).
          const scope = page.locator('main')
          await expect(scope.getByText(rowText).first()).toBeVisible()
          await expect(scope.getByText(okBadgeLabel, { exact: true })).toHaveCount(1)
        } else {
          const scope = page.locator('main')
          await expect(scope.getByText(rowText).first()).toBeVisible()
          await expect(scope.getByText(okBadgeLabel, { exact: true })).toHaveCount(0)
        }

        if (language === 'de') {
          await captureDocScreenshot(page, `aut-952-settings-${tab}-de-375.png`, { fullPage: true })
        }
      }
    })
  }
})

