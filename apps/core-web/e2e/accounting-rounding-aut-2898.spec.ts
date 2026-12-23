import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockAccountingReadinessPage } from './utils/accounting-readiness-mock'
import {
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
} from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'

const AT_ENTITY = createMockLegalEntity({ id: 'le-1', name: 'Autohaus AT GmbH', country_iso: 'AT' })
const SETTINGS_URL = `/settings/finance?subtab=accounting-export&legalEntityId=${AT_ENTITY.id}`
const ROUNDING = deSettings.legalEntities.profile.rounding
const REASON = deFinance.accountingExportReadiness.blockers.ROUNDING_ACCOUNT_MISSING

/** Mocks the export settings page of an Austrian RZL profile; returns the saved serializer params. */
async function mockRzlProfileSettings(page: Page) {
  const saved: Array<Record<string, unknown>> = []
  let profile = createMockAccountingProfile({
    legal_entity_id: AT_ENTITY.id,
    is_enabled: true,
    profile_code: 'ACP-RZL-AT-EUR-1',
    format_version: 'RZL-FIBU-IMPORT-ACP-DRAFT-1',
    serializer_params: { rzl: { firmNumber: 'FN-1', steuercodes: { vat20: '20', vat13: '13', vat10: '10' } } },
  })
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const emptyList = createMockListResponse([])
  const routes: Array<[string, unknown]> = [
    ['/api/finance/settings', createMockFinanceSettings()],
    ['/api/finance/revenue-groups', []],
    ['/api/brands', emptyList],
    ['/api/tenant-members', emptyList],
    ['/api/legal-entities', [AT_ENTITY]],
    ['/api/finance/accounting-exports', emptyList],
    ['/api/saved-views', []],
    ['/api/me/sites', []],
  ]
  await ensureDefaultScopeContextHandshake(page)
  for (const [path, body] of routes) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${AT_ENTITY.id}/accounting-profile`), (route) => {
    if (route.request().method() !== 'GET') {
      const body = route.request().postDataJSON() as { serializerParams: typeof profile.serializer_params }
      saved.push(body.serializerParams)
      profile = { ...profile, version: profile.version + 1, serializer_params: body.serializerParams }
    }
    return route.fulfill(json(profile))
  })
  return saved
}

const openSettings = (page: Page) => new AutoCorePage(page, DE_SETTINGS.tabs.finance).navigate(SETTINGS_URL)

test.describe('AUT-2898: rounding account in the accounting profile', () => {
  for (const width of [1280, 375]) {
    test(`${width}px DE: WHEN rounding account and Steuercode are entered THEN they are saved and shown after reload`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = collectFlowErrors(page)
      const saved = await mockRzlProfileSettings(page)
      await openSettings(page)

      const account = page.getByRole('textbox', { name: ROUNDING.accountLabel })
      const steuercode = page.getByRole('textbox', { name: ROUNDING.steuercodeLabel })
      await expect(account).toHaveValue('')
      await account.fill('4900')
      await steuercode.fill('0')
      await expect.poll(() => saved.at(-1)).toMatchObject({ roundingAccount: '4900', roundingSteuercode: '0' })

      await page.reload()
      await expect(account).toHaveValue('4900')
      await expect(steuercode).toHaveValue('0')
      for (const field of [account, steuercode]) {
        expect((await field.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      }
      if (width < 600) expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await steuercode.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`rounding-fields-saved-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test(`${width}px DE: WHEN a document is blocked for the missing rounding account THEN the link leads to the field`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await mockAccountingReadinessPage(
        page,
        [{ id: 'inv-rounded', number: 'RE-2026-0001', status: 'BLOCKED', blockerCode: 'ROUNDING_ACCOUNT_MISSING' }],
        { summary: { reasons: [{ code: 'ROUNDING_ACCOUNT_MISSING', documentCount: 1 }] }, session: { role: 'ADMIN' } },
      )
      await mockRzlProfileSettings(page)
      const errors = collectFlowErrors(page)
      await page.goto('/finance/accounting-export-readiness')
      await page.waitForLoadState('networkidle')

      const link = page.getByRole('link', { name: deFinance.accountingExportReadiness.actionSettings }).first()
      await expect(page.getByText(REASON).filter({ visible: true }).first()).toBeVisible()
      await link.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`rounding-blocker-reason-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await link.click()
      await expect(page).toHaveURL(/#profile-rounding-account$/)
      const account = page.getByRole('textbox', { name: ROUNDING.accountLabel })
      await expect(account).toBeFocused()
      await expect(account).toBeInViewport()
      await testInfo.attach(`rounding-blocker-field-focused-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})
