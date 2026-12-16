import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockRevenueGroup } from './utils/mock-factories'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/** AUT-2167: blank values and duplicate names show field errors in the dialog; a used account number shows a hint. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const dlg = deSettings.revenueGroups.addDialog

for (const width of [375, 1280] as const) {
  test.describe(`Revenue group validation at ${width}px (AUT-2167)`, () => {
    test.use({ viewport: { width, height: 900 } })

    async function open(page: import('@playwright/test').Page, onPost: (body: unknown) => ReturnType<typeof json>) {
      const posted: unknown[] = []
      const errors: string[] = []
      page.on('console', (message) => {
        // Browser "Failed to load resource" lines have no URL; failed flow requests are covered by the response check below.
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
      })
      page.on('response', (response) => {
        if (response.url().includes('/api/finance/revenue-groups') && response.status() >= 400) {
          errors.push(`${response.request().method()} ${response.status()}`)
        }
      })
      page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
      const groups = [createMockRevenueGroup({ id: 1, name: 'Teile', account_number: '4000' })]
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups/tax-rates'), (route) =>
        route.fulfill(json({ allowed_tax_rates: [0, 10, 13, 20] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON()
          posted.push(body)
          return route.fulfill(onPost(body))
        }
        return route.fulfill(json(groups))
      })
      await new AutoCorePage(page, '').navigate('/settings/revenue-groups')
      await page.getByRole('button', { name: dlg.trigger, exact: true }).click()
      return { posted, errors }
    }

    test('whitespace-only name and account number show field errors and send nothing', async ({ page }, testInfo) => {
      const { posted, errors } = await open(page, () => json(createMockRevenueGroup({ id: 2 }), 201))
      await page.getByLabel(dlg.name).fill('   ')
      await page.getByLabel(dlg.accountNumber).fill('   ')
      await page.getByRole('button', { name: dlg.create, exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: deErrors.codes.REVENUE_GROUP_FIELD_BLANK })).toHaveCount(2)
      expect(posted).toHaveLength(0)
      expect(errors).toEqual([])
      await testInfo.attach(`revenue-group-blank-fields-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('duplicate name shows the field error and keeps the inputs', async ({ page }, testInfo) => {
      const { errors } = await open(page, () => json({ statusCode: 409, code: 'REVENUE_GROUP_NAME_TAKEN' }, 409))
      await page.getByLabel(dlg.name).fill('Teile')
      await page.getByLabel(dlg.accountNumber).fill('4100')
      await page.getByRole('button', { name: dlg.create, exact: true }).click()
      await expect(page.getByRole('alert')).toHaveText(deErrors.codes.REVENUE_GROUP_NAME_TAKEN)
      await expect(page.getByLabel(dlg.name)).toHaveValue('Teile')
      await expect(page.getByLabel(dlg.accountNumber)).toHaveValue('4100')
      // The expected 409 on the create call is the only failed request; no page errors or console errors.
      expect(errors).toEqual(['POST 409'])
      await testInfo.attach(`revenue-group-duplicate-name-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('account number used by another group shows a hint with its name', async ({ page }, testInfo) => {
      const { errors } = await open(page, () => json(createMockRevenueGroup({ id: 2 }), 201))
      await page.getByLabel(dlg.accountNumber).fill('4000')
      await expect(page.getByRole('status')).toHaveText(dlg.accountInUse.replace('{{name}}', 'Teile'))
      expect(errors).toEqual([])
      await testInfo.attach(`revenue-group-account-in-use-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    test('account number with letters shows the field message and sends nothing (AUT-2277)', async ({ page }, testInfo) => {
      const { posted, errors } = await open(page, () => json(createMockRevenueGroup({ id: 2 }), 201))
      await page.getByLabel(dlg.name).fill('Reifen')
      await page.getByLabel(dlg.accountNumber).fill('ABC%_')
      await expect(page.getByRole('alert').filter({ hasText: deErrors.codes.ACCOUNTING_ACCOUNT_NUMBER_INVALID })).toHaveCount(1)
      await page.getByRole('button', { name: dlg.create, exact: true }).click()
      expect(posted).toHaveLength(0)
      expect(errors).toEqual([])
      await testInfo.attach(`revenue-group-account-invalid-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('API tax rate error shows the field message at the rate (AUT-2277)', async ({ page }, testInfo) => {
      const { errors } = await open(page, () =>
        json({ statusCode: 400, code: 'REVENUE_GROUP_TAX_RATE_INVALID', field_issues: [{ field: 'tax_rate', code: 'REVENUE_GROUP_TAX_RATE_INVALID' }] }, 400),
      )
      await page.getByLabel(dlg.name).fill('Reifen')
      await page.getByLabel(dlg.accountNumber).fill('4110')
      await page.getByRole('button', { name: dlg.create, exact: true }).click()
      await expect(page.getByRole('alert')).toHaveText(deErrors.codes.REVENUE_GROUP_TAX_RATE_INVALID)
      expect(errors).toEqual(['POST 400'])
      await testInfo.attach(`revenue-group-tax-rate-invalid-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('generic API issues show one German hint per field and never raw validator text (AUT-2477)', async ({ page }, testInfo) => {
      const { errors } = await open(page, () =>
        json({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'Validation failed',
          field_issues: [
            { field: 'name', code: 'required' },
            { field: 'account_number', code: 'invalid_format' },
          ],
        }, 400),
      )
      await page.getByLabel(dlg.name).fill('Reifen')
      await page.getByLabel(dlg.accountNumber).fill('4110')
      await page.getByRole('button', { name: dlg.create, exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: deErrors.issues.required })).toHaveCount(1)
      await expect(page.getByRole('alert').filter({ hasText: deErrors.issues.invalid_format })).toHaveCount(1)
      await expect(page.getByText(/regular expression|must be/)).toHaveCount(0)
      expect(errors).toEqual(['POST 400'])
      await testInfo.attach(`revenue-group-generic-issues-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('same account with another rate is created and shows a warning (AUT-2277)', async ({ page }, testInfo) => {
      const warning = { code: 'REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE', field: 'account_number', group_names: ['Teile'] }
      const { posted, errors } = await open(page, () => json({ ...createMockRevenueGroup({ id: 2 }), warnings: [warning] }, 201))
      await page.getByLabel(dlg.name).fill('Reifen 10')
      await page.getByLabel(dlg.accountNumber).fill('4000')
      await page.getByRole('button', { name: dlg.create, exact: true }).click()
      await expect.poll(() => posted.length).toBe(1)
      const toast = page.locator('[data-sonner-toast]').filter({ hasText: deSettings.revenueGroups.toast.accountShared.replace('{{names}}', 'Teile') })
      await expect(toast).toBeVisible()
      await expect(toast).toContainText(deSettings.revenueGroups.toast.created)
      await expect(toast).toHaveCSS('opacity', '1')
      expect(errors).toEqual([])
      await testInfo.attach(`revenue-group-account-shared-warning-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
