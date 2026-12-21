import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_SETTINGS } from './helpers/de-settings'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import { createMockFinanceSettings } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2599 (R20 F8): no duplicated section title, no {YYYY} help line, no instruction sentence in the empty state. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openFinance(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(json(createMockFinanceSettings({ invoice_prefix: 'RE-{YYYY}-', next_invoice_number: 84 }))),
  )
  await page.goto('/settings/finance')
}

for (const width of [375, 1280] as const) {
  test(`WHEN /settings/finance opens at ${width}px THEN Fiskalsteuerung is not repeated and the {YYYY} line is an info hint`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await openFinance(page)
    await expect(page.getByLabel(DE_SETTINGS.finance.invoicing.prefix)).toBeVisible()
    await expect(page.getByText(DE_SETTINGS.finance.fiscal.title, { exact: true })).toHaveCount(1)
    await expect(page.getByText(DE_SETTINGS.finance.subTabs.fiscal, { exact: true })).toHaveCount(1)
    await expect(page.getByText(DE_SETTINGS.finance.invoicing.prefixHint)).toHaveCount(0)
    await page.getByRole('button', { name: DE_SETTINGS.finance.invoicing.prefixHintLabel }).click()
    await expect(page.getByText(DE_SETTINGS.finance.invoicing.prefixHint)).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach(`aut-2599-settings-finance-compact-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test(`WHEN /settings/margin-rules has no rules at ${width}px THEN a short empty line and a create button show`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
    await page.route(/\/api\/margin-rules(\/threshold)?(\?.*)?$/, (route) =>
      route.fulfill(json(route.request().url().includes('threshold') ? { thresholdPercent: 10 } : [])),
    )
    await new AutoCorePage(page, '').navigate('/settings/margin-rules')
    await expect(page.getByText(DE_SETTINGS.marginRules.empty, { exact: true })).toBeVisible()
    await expect(page.getByText(/Erstellen Sie eine neue Regel/)).toHaveCount(0)
    const create = page.getByRole('button', { name: DE_SETTINGS.marginRules.createButton })
    await expect(create).toHaveCount(2)
    await testInfo.attach(`aut-2599-margin-rules-empty-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await create.last().click()
    await expect(page.getByText(DE_SETTINGS.marginRules.dialog.createTitle)).toBeVisible()
    await testInfo.attach(`aut-2599-margin-rules-create-dialog-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
