import { test, expect } from '@playwright/test'
import { trackErrors } from './utils/track-errors'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { openAbrechnung } from './utils/checkout-abrechnung'

const ids = { orderId: 'wo-aut-2030', orderNumber: 'WO-2026-2030' }

test.describe('Abrechnung: Aufgabe-Button heißt „Zu den Positionen“ (AUT-2030, AUT-2634)', () => {
  for (const [language, width] of [['de', 375], ['en', 1280]] as const) {
    test(`${language} ${width}px: label matches effect and scrolls to the opened task`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height: 812 })
      const copy = await openAbrechnung(page, language, [{ id: 'T1', title: 'Batterie testen', status: 'NOT_STARTED' }], ids)

      await expect(page.getByRole('button', { name: /wieder öffnen|reopen/i })).toHaveCount(0)
      const button = page.getByRole('button', { name: copy.checkoutSummary.reopenTask, exact: true })
      await expect(button).toBeVisible()
      await button.scrollIntoViewIfNeeded()
      expect(await pageOverflow(page)).toBe(0)
      if (width < 768) expect(await controlsShorterThan44(button), 'button under 44px').toEqual([])
      await testInfo.attach(`aut-2030-edit-positions-label-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await button.click()

      const openedTask = page.locator('[data-workshop-task-id="T1"]')
      await expect(openedTask.getByRole('button', { expanded: true })).toBeVisible()
      await expect(openedTask).toBeInViewport()
      await testInfo.attach(`aut-2030-edit-positions-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors.filter((e) => !/^502: |Failed to load resource/.test(e))).toEqual([])
    })
  }
})
