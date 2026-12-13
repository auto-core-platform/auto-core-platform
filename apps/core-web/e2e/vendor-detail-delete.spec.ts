import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockVendorDetailApi } from './utils/vendor-detail-mocks'
import { createMockVendor } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1850: the vendor detail deletes via the "Weitere Aktionen" menu (no right click needed); synthetic data. */
const detail = DE_FINANCE.vendors.detail

const rows = () => [
  createMockVendor({ id: 'vendor-dup', name: 'Dublette Teile GmbH', account_number: 'D-1' }),
  createMockVendor({ id: 'vendor-keep', name: 'Behalten Teile GmbH', account_number: 'B-1' }),
]

for (const width of [1280, 375]) {
  test.describe(`AUT-1850 vendor detail delete at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN Löschen is confirmed in the detail menu THEN the list opens without the vendor', async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await mockVendorDetailApi(page, rows(), { deleteMode: 'remove', linkedRecordsCount: 0 })
      await new AutoCorePage(page, detail.moreActions).navigate('/vendors/vendor-dup')
      await page.getByRole('button', { name: detail.moreActions }).click()
      await expect(page.getByRole('menuitem', { name: DE_FINANCE.actions.delete, exact: true })).toBeEnabled()
      await testInfo.attach(`vendor-detail-more-menu-delete-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('menuitem', { name: DE_FINANCE.actions.delete, exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: DE_FINANCE.actions.delete, exact: true }).click()

      await expect(page).toHaveURL(/\/vendors$/)
      await expect(page.getByText('Behalten Teile GmbH').first()).toBeVisible()
      await expect(page.getByText('Dublette Teile GmbH')).toHaveCount(0)
      if (width < 768) expect(await pageOverflow(page), 'page is wider than the screen').toBeLessThanOrEqual(0)
      await testInfo.attach(`vendor-list-after-detail-delete-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN documents link to the vendor THEN Löschen is disabled with its reason', async ({ page }, testInfo) => {
      await mockVendorDetailApi(page, rows(), { deleteMode: 'remove', linkedRecordsCount: 3 })
      await new AutoCorePage(page, detail.moreActions).navigate('/vendors/vendor-dup')
      await page.getByRole('button', { name: detail.moreActions }).click()
      await expect(page.getByRole('menuitem', { name: DE_FINANCE.actions.delete, exact: true })).toBeDisabled()
      await expect(page.getByTestId('vendor-delete-blocked-reason')).toContainText('3 verknüpfte Belege')
      await testInfo.attach(`vendor-detail-delete-blocked-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
