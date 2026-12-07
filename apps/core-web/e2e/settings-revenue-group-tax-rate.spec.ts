import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockRevenueGroup } from './utils/mock-factories'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-2166: revenue group tax rate is a rate selection; non-standard rates need confirmation; invalid stored rates are flagged. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const dlg = deSettings.revenueGroups.addDialog

for (const width of [375, 1280] as const) {
  test.describe(`Revenue group tax rate at ${width}px (AUT-2166)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('selection, comma input with confirmation, invalid rate blocked, invalid stored rate flagged', async ({ page }, testInfo) => {
      const posted: unknown[] = []
      const groups = [createMockRevenueGroup({ id: 1, name: 'Tippfehler', tax_rate: 205 }), createMockRevenueGroup({ id: 2, name: 'Teile', tax_rate: 20 })]
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
        if (route.request().method() === 'POST') {
          posted.push(route.request().postDataJSON())
          return route.fulfill(json(createMockRevenueGroup({ id: 3 }), 201))
        }
        return route.fulfill(json(groups))
      })
      await new AutoCorePage(page, '').navigate('/settings/revenue-groups')

      await expect(page.getByText(deSettings.revenueGroups.table.invalidRate)).toHaveCount(1)
      await testInfo.attach(`revenue-group-invalid-rate-flagged-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: dlg.trigger, exact: true }).click()
      await page.getByLabel(dlg.name).fill('Reifen 20,5')
      await page.getByLabel(dlg.accountNumber).fill('4011')
      const rateSelect = page.getByRole('combobox', { name: dlg.taxRate })
      await expect(rateSelect).toContainText('20 %')
      await rateSelect.click()
      await expect(page.getByRole('option')).toHaveText(['20 %', '19 %', '13 %', '10 %', '7 %', '0 %', dlg.taxRateOther])
      await testInfo.attach(`revenue-group-rate-options-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByRole('option', { name: dlg.taxRateOther }).click()

      const submit = page.getByRole('button', { name: dlg.create, exact: true })
      await page.getByLabel(dlg.taxRateCustom).fill('150')
      await expect(page.getByRole('alert')).toHaveText(dlg.taxRateError)
      await expect(submit).toBeDisabled()
      await testInfo.attach(`revenue-group-rate-150-rejected-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByLabel(dlg.taxRateCustom).fill('20,5')
      await expect(submit).toBeDisabled()
      await page.getByLabel(dlg.taxRateConfirm).click()
      if (width === 375) {
        const box = await page.locator('label[for="tax_rate_confirm"]').boundingBox()
        expect(box!.height).toBeGreaterThanOrEqual(44)
      }
      await expect(submit).toBeEnabled()
      await testInfo.attach(`revenue-group-rate-comma-confirmed-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await submit.click()
      await expect.poll(() => posted.length).toBe(1)
      expect(posted[0]).toMatchObject({ tax_rate: 20.5, account_number: '4011' })
    })
  })
}
