import { expect, test, type Page } from './fixtures/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { collectFlowErrors } from './helpers/flow-errors'
import {
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-2896: the accounting profile explains an invalid value at its field and does not send it. */
const ENTITY = createMockLegalEntity({ id: 'legal-entity-at-2896', name: 'Beispiel GmbH', country_iso: 'AT' })
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function openProfile(page: Page, settingsTab: string, options: { reject?: boolean } = {}) {
  const patches: Array<{ chart?: string; serializerParams?: { purchaseExpenseAccount?: string | null } }> = []
  let profile = createMockAccountingProfile({
    legal_entity_id: ENTITY.id,
    profile_code: 'ACP-RZL-AT-EUR-1',
    format_version: 'RZL-FIBU-IMPORT-ACP-DRAFT-1',
    serializer_params: { purchaseExpenseAccount: '5000' },
  })
  const mocks: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/finance/settings', createMockFinanceSettings()],
    ['/api/finance/revenue-groups', []],
    ['/api/brands', createMockListResponse([])],
    ['/api/tenant-members', createMockListResponse([])],
    ['/api/legal-entities', [ENTITY]],
    ['/api/finance/accounting-exports', createMockListResponse([])],
  ]
  for (const [path, body] of mocks) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${ENTITY.id}/accounting-profile`), (route) => {
    if (route.request().method() !== 'PATCH') return route.fulfill(json(profile))
    const body = route.request().postDataJSON() as (typeof patches)[number]
    patches.push(body)
    if (options.reject) {
      return route.fulfill(
        json(
          {
            code: 'VALIDATION_FAILED',
            message: 'Validation failed',
            field_issues: [{ field: 'serializerParams.purchaseExpenseAccount', code: 'invalid_format' }],
          },
          400,
        ),
      )
    }
    profile = { ...profile, version: profile.version + 1, serializer_params: body.serializerParams ?? {} }
    return route.fulfill(json(profile))
  })
  // The tests run the autosave debounce forward instead of waiting for it.
  await page.clock.install()
  await new AutoCorePage(page, settingsTab).navigate('/settings/finance?subtab=accounting-export')
  return patches
}

const LANGUAGES = [
  { lang: 'de', texts: deSettings, common: deCommon, tab: DE_SETTINGS.tabs.finance },
  { lang: 'en', texts: enSettings, common: enCommon, tab: enSettings.tabs.finance },
] as const

for (const { lang, texts, common, tab } of LANGUAGES) {
  for (const width of [1280, 375]) {
    test(`AUT-2896 ${lang} ${width}px: WHEN letters are typed into the expense account THEN the field explains it and nothing is sent`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      if (lang === 'en') await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
      const errors = collectFlowErrors(page)
      const patches = await openProfile(page, tab)
      const profileTexts = texts.legalEntities.profile
      const input = page.getByLabel(profileTexts.purchaseExpenseAccount.label, { exact: true })
      const message = profileTexts.fieldErrors.digits.replace('{{max}}', '9')

      for (const value of ['abc', '12a']) {
        await input.fill(value)
        await expect(input).toHaveAttribute('aria-invalid', 'true')
        await expect(input).toHaveAccessibleDescription(message)
      }
      // Past the autosave debounce.
      await page.clock.runFor(1500)
      expect(patches).toEqual([])
      await expect(page.getByText(message)).toBeVisible()
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await input.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`profile-account-invalid-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const indicator = page.getByText(common.documentSave.invalid)
      await indicator.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`profile-save-indicator-invalid-${lang}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await input.fill('1200')
      await expect(input).not.toHaveAttribute('aria-invalid', 'true')
      await page.clock.runFor(1500)
      // The valid value is the first and only request, so no invalid one left before it.
      await expect.poll(() => patches.map((patch) => patch.serializerParams?.purchaseExpenseAccount)).toEqual(['1200'])
      expect(errors).toEqual([])
    })
  }
}

for (const width of [1280, 375]) {
  test(`AUT-2896 de ${width}px: WHEN the server refuses the account THEN the message and the field use its visible name`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    await openProfile(page, DE_SETTINGS.tabs.finance, { reject: true })
    const profileTexts = deSettings.legalEntities.profile
    const input = page.getByLabel(profileTexts.purchaseExpenseAccount.label, { exact: true })

    await input.fill('1200')

    await expect(input).toHaveAccessibleDescription(profileTexts.fieldErrors.rejected)
    await expect(page.getByText(`Eingabe ungültig: ${profileTexts.purchaseExpenseAccount.label}`)).toBeVisible()
    await expect(page.getByText(/serializerParams/)).toHaveCount(0)
    await input.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach(`profile-account-rejected-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}

for (const width of [1280, 375]) {
  test(`AUT-2896 de ${width}px: WHEN chart and revenue account are invalid THEN each field explains it and nothing is sent`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const patches = await openProfile(page, DE_SETTINGS.tabs.finance)
    const profileTexts = deSettings.legalEntities.profile
    const fields = [
      {
        input: page.getByLabel(profileTexts.fields.chart, { exact: true }),
        value: 'EKR',
        message: profileTexts.fieldErrors.chart.replace('{{options}}', 'UGB, EA'),
        name: 'profile-chart-invalid',
      },
      {
        input: page.getByRole('textbox', { name: profileTexts.mappings.revenueAccount }).first(),
        value: 'abc',
        message: profileTexts.fieldErrors.digits.replace('{{max}}', '9'),
        name: 'profile-revenue-account-invalid',
      },
    ]

    for (const { input, value, message, name } of fields) {
      await input.fill(value)
      await expect(input).toHaveAttribute('aria-invalid', 'true')
      await expect(input).toHaveAccessibleDescription(message)
      await input.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`${name}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    }
    // Past the autosave debounce.
    await page.clock.runFor(1500)
    expect(patches).toEqual([])
    // A valid chart still saves and is the first request, so none with an invalid value left before it.
    await fields[0].input.fill('EA')
    await page.clock.runFor(1500)
    await expect.poll(() => patches.map((patch) => patch.chart)).toEqual(['EA'])
  })
}
