import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockRevenueGroup } from './utils/mock-factories'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-2166/AUT-2277: the rate list follows the tenant's countries; invalid stored rates are flagged. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const dlg = deSettings.revenueGroups.addDialog

async function openDialog(page: Page, countries: string[], posted: unknown[] = []) {
  const groups = [createMockRevenueGroup({ id: 1, name: 'Tippfehler', tax_rate: 205 }), createMockRevenueGroup({ id: 2, name: 'Teile', tax_rate: 20 })]
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) =>
    route.fulfill(json(countries.map((country_iso, index) => ({ id: `le-${index}`, name: `LE ${country_iso}`, country_iso })))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON())
      return route.fulfill(json({ ...createMockRevenueGroup({ id: 3 }), warnings: [] }, 201))
    }
    return route.fulfill(json(groups))
  })
  await new AutoCorePage(page, '').navigate('/settings/revenue-groups')
  await page.getByRole('button', { name: dlg.trigger, exact: true }).click()
}

for (const width of [375, 1280] as const) {
  test.describe(`Revenue group tax rate at ${width}px (AUT-2277)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('AT tenant: only AT rates, invalid stored rate flagged, create sends the chosen rate', async ({ page }, testInfo) => {
      const posted: unknown[] = []
      await openDialog(page, ['AT'], posted)
      await expect(page.getByText(deSettings.revenueGroups.table.invalidRate)).toHaveCount(1)
      await testInfo.attach(`revenue-group-invalid-rate-flagged-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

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
    })

    test('AT and DE tenant: union of both rate lists', async ({ page }, testInfo) => {
      await openDialog(page, ['AT', 'DE'])
      await page.getByRole('combobox', { name: dlg.taxRate }).click()
      await expect(page.getByRole('option')).toHaveText(['20 %', '19 %', '13 %', '10 %', '7 %', '0 %'])
      await testInfo.attach(`revenue-group-rate-options-at-de-union-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('DE tenant: only DE rates, default is 19 %', async ({ page }, testInfo) => {
      await openDialog(page, ['DE'])
      const rateSelect = page.getByRole('combobox', { name: dlg.taxRate })
      await expect(rateSelect).toContainText('19 %')
      await rateSelect.click()
      await expect(page.getByRole('option')).toHaveText(['19 %', '7 %', '0 %'])
      await testInfo.attach(`revenue-group-rate-options-de-only-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
