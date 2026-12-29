import { expect, test } from '@playwright/test'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { WorkshopPOM } from './pom/WorkshopPOM'
import { settledBoxes } from './utils/settled-boxes'

/** AUT-2707: the expanded task's action row wraps inside the card; the order detail never scrolls sideways at 375/390px. */
for (const width of [375, 390, 1280] as const) {
  test.describe(`Order detail with an expanded task (${width}px, AUT-2707)`, () => {
    test.use({ viewport: { width, height: 812 }, hasTouch: width < 768 })

    test('WHEN the order detail is opened with an expanded task THEN the page does not scroll horizontally and both actions stay in the card and are reachable by keyboard', async ({
      page,
    }, testInfo) => {
      const workshop = new WorkshopPOM(page)
      await workshop.mockOrderDetails('WS-OVERFLOW-001', { make: 'Skoda', model: 'Octavia' })
      await workshop.gotoOrder('WS-OVERFLOW-001')
      const row = page.locator('[data-workshop-task-row="true"]').filter({ hasText: 'General Inspection' }).first()
      await row.click()

      const fitment = page.getByTestId('open-fitment-search-button').first()
      const menu = page.getByRole('button', { name: deWorkshop.taskList.taskMenu.replace('{{title}}', 'General Inspection') })
      await expect(fitment).toBeVisible()
      await expect(menu).toBeVisible()

      // Read together: apart, a section above that loads in between moves only the second button.
      const settled = await settledBoxes(page, { row, fitment, menu })
      const widths = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }))
      expect(widths.scroll).toBeLessThanOrEqual(widths.inner)

      for (const box of [settled.fitment, settled.menu]) {
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x).toBeGreaterThanOrEqual(settled.row.x)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
        expect(box.x + box.width).toBeLessThanOrEqual(settled.row.x + settled.row.width)
        if (width < 768) expect(Math.round(box.height)).toBeGreaterThanOrEqual(44)
        else expect(Math.round(box.height)).toBe(32)
      }
      // Desktop keeps one row.
      if (width >= 768) expect(Math.abs(settled.fitment.y - settled.menu.y)).toBeLessThan(2)

      await fitment.focus()
      await expect(fitment).toBeFocused()
      // Package and deduction stand between the two.
      await expect(async () => {
        await page.keyboard.press('Tab')
        await expect(menu).toBeFocused({ timeout: 100 })
      }).toPass()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('menuitem', { name: deWorkshop.taskList.deleteTask })).toBeVisible()
      await page.keyboard.press('Escape')

      await fitment.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`order-detail-task-actions-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
