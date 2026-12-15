import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockRevenueGroup } from './utils/mock-factories'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }

/** AUT-2166/AUT-2277: the rate list comes from the API (tenant countries); invalid stored rates are flagged. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const dlg = deSettings.revenueGroups.addDialog

function collectProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function openDialog(page: Page, rates: number[], posted: unknown[] = [], beforeOpen?: () => Promise<void>, openDialogButton = true) {
  const groups = [createMockRevenueGroup({ id: 1, name: 'Tippfehler', tax_rate: 205, is_default: false }), createMockRevenueGroup({ id: 2, name: 'Teile', tax_rate: 20, is_default: true }), createMockRevenueGroup({ id: 4, name: 'Halb', tax_rate: 20.5, is_default: false }), createMockRevenueGroup({ id: 5, name: 'Null', tax_rate: 0, is_default: false })]
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/legal-entities']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups/tax-rates'), (route) =>
    route.fulfill(json({ allowed_tax_rates: rates })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON())
      return route.fulfill(json({ ...createMockRevenueGroup({ id: 3 }), warnings: [] }, 201))
    }
    return route.fulfill(json(groups))
  })
  await new AutoCorePage(page, '').navigate('/settings/revenue-groups')
  await beforeOpen?.()
  if (openDialogButton) await page.getByRole('button', { name: dlg.trigger, exact: true }).click()
}

for (const width of [375, 1280] as const) {
  test.describe(`Revenue group tax rate at ${width}px (AUT-2277)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('AT tenant: only AT rates, invalid stored rate flagged, create sends the chosen rate', async ({ page }, testInfo) => {
      const posted: unknown[] = []
      const problems = collectProblems(page)
      await openDialog(page, [0, 10, 13, 20], posted, async () => {
        await expect(page.getByText(deSettings.revenueGroups.table.invalidRate)).toBeVisible()
        await expect(page.getByText('205 %')).toBeVisible()
        await expect(page.getByText('20,5 %')).toBeVisible()
        await expect(page.getByText(/^(Steuersatz: )?20 %$/)).toBeVisible()
        await expect(page.getByText(/^(Steuersatz: )?0 %$/)).toBeVisible()
        await testInfo.attach(`revenue-group-rates-de-format-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      await page.getByLabel(dlg.name).fill('Reifen 13')
      await page.getByLabel(dlg.accountNumber).fill('4011')
      const rateSelect = page.getByRole('combobox', { name: dlg.taxRate })
      await expect(rateSelect).toContainText('20 %')
      await rateSelect.click()
      await expect(page.getByRole('option')).toHaveText(['20 %', '13 %', '10 %', '0 %'])
      await testInfo.attach(`revenue-group-rate-options-at-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('option', { name: '13 %' }).click()
      await page.getByRole('button', { name: dlg.create, exact: true }).click()
      await expect.poll(() => posted.length).toBe(1)
      expect(posted[0]).toMatchObject({ tax_rate: 13, account_number: '4011' })
      expect(problems).toEqual([])
    })

    test('EN UI: list shows rates as "20.5%" and keeps the invalid-rate marker', async ({ page }, testInfo) => {
      await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
      const problems = collectProblems(page)
      await openDialog(page, [0, 10, 13, 20], [], undefined, false)
      await expect(page.getByText(enSettings.revenueGroups.table.invalidRate)).toBeVisible()
      await expect(page.getByText('205%')).toBeVisible()
      await expect(page.getByText('20.5%')).toBeVisible()
      await expect(page.getByText(/^(Tax Rate: )?20%$/)).toBeVisible()
      await expect(page.getByText(/^(Tax Rate: )?0%$/)).toBeVisible()
      await testInfo.attach(`revenue-group-rates-en-format-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('AT and DE tenant: union of both rate lists', async ({ page }, testInfo) => {
      await openDialog(page, [0, 7, 10, 13, 19, 20])
      await page.getByRole('combobox', { name: dlg.taxRate }).click()
      await expect(page.getByRole('option')).toHaveText(['20 %', '19 %', '13 %', '10 %', '7 %', '0 %'])
      await testInfo.attach(`revenue-group-rate-options-at-de-union-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('DE tenant: only DE rates, default is 19 %', async ({ page }, testInfo) => {
      await openDialog(page, [0, 7, 19])
      const rateSelect = page.getByRole('combobox', { name: dlg.taxRate })
      await expect(rateSelect).toContainText('19 %')
      await rateSelect.click()
      await expect(page.getByRole('option')).toHaveText(['19 %', '7 %', '0 %'])
      await testInfo.attach(`revenue-group-rate-options-de-only-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('rates come from the finance tax-rates endpoint (no legal_entity.read needed)', async ({ page }) => {
      const requested: string[] = []
      page.on('request', (request) => requested.push(new URL(request.url()).pathname))
      await openDialog(page, [0, 10, 13, 20])
      await expect(page.getByRole('combobox', { name: dlg.taxRate })).toContainText('20 %')
      expect(requested.some((path) => path.endsWith('/api/finance/revenue-groups/tax-rates'))).toBe(true)
    })
  })
}
