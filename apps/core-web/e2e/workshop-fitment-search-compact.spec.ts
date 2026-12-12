import { expect, test } from '@playwright/test'
import { WorkshopPOM } from './pom/WorkshopPOM'
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2260: the part search dialog has no explanatory subtitle and no long helper sentence. */
for (const width of [375, 1280]) {
  test.describe(`Part search dialog is compact at ${width}px (AUT-2260)`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('WHEN Passende Teile suchen is opened THEN subtitle and long banner text are gone and the search field works', async ({ page }, testInfo) => {
      const workshop = new WorkshopPOM(page)
      await workshop.mockOrderDetails('WS-COMPACT-001', { make: 'Skoda', model: 'Octavia' })
      await workshop.gotoOrder('WS-COMPACT-001')
      await workshop.openTask('General Inspection')
      await page.getByTestId('open-fitment-search-button').first().click()

      const dialog = page.getByRole('dialog')
      const fm = workshopDe.catalog.fitmentModal
      await expect(dialog.getByText(fm.title)).toBeVisible()
      // Radix needs a description for a11y; it is screen-reader-only, so nothing is rendered on screen.
      const description = dialog.getByText(fm.description)
      await expect(description).toHaveClass(/sr-only/)
      const box = await description.boundingBox()
      expect(box === null || (box.width <= 1 && box.height <= 1)).toBe(true)
      await expect(dialog.getByText(/nur Vorschau/)).toHaveCount(0)
      await expect(dialog.getByText(/FIN vor der Suche/)).toHaveCount(0)

      const input = page.getByTestId('fitment-search-input-parts')
      await input.fill('Bremse')
      await expect(input).toHaveValue('Bremse')

      await testInfo.attach(`fitment-search-compact-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
