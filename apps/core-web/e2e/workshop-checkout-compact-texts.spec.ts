import { test, expect } from '@playwright/test'
import { trackErrors } from './utils/track-errors'
import { pageOverflow } from './utils/phone-layout'
import { openAbrechnung } from './utils/checkout-abrechnung'

const ids = { orderId: 'wo-aut-2437', orderNumber: 'WO-2026-2437' }

test.describe('Abrechnungspanel ohne Hilfesatz (AUT-2437)', () => {
  for (const width of [375, 1280]) {
    test(`WHEN the Abrechnungspanel is open THEN no help sentence shows and Schließen stays at ${width}px`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height: 812 })
      const copy = await openAbrechnung(page, 'de', [{ id: 'T1', title: 'Batterie testen', status: 'DONE' }], ids)

      const heading = page.getByRole('heading', { level: 2, name: copy.checkoutSummary.title, exact: true })
      await expect(heading).toBeVisible()
      await expect(page.getByText('Rabatte prüfen und Rechnung stellen')).toHaveCount(0)
      // The second help paragraph sits behind an info icon next to "Rechnungsentwurf".
      await expect(page.getByText('Nach Aufgaben gruppiert')).toHaveCount(0)
      await expect(page.getByTestId('checkout-summary-hint')).toBeVisible()
      const close = page.getByRole('button', { name: copy.checkout.close, exact: true })
      await expect(close).toBeVisible()
      expect(await pageOverflow(page)).toBe(0)
      await heading.scrollIntoViewIfNeeded()
      await testInfo.attach(`checkout-panel-compact-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors.filter((e) => !/^502: |Failed to load resource/.test(e))).toEqual([])
    })
  }
})

test.describe('Abrechnungspanel: Aufgabenrabatt ohne wiederholte Beschriftung (AUT-2548)', () => {
  for (const language of ['de', 'en'] as const) {
    test(`WHEN two tasks are listed (${language}) THEN the discount label is not repeated per row and the hint explains it`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const tasks = [
        { id: 'T1', title: 'Batterie testen', status: 'DONE' as const },
        { id: 'T2', title: 'Bremsen prüfen', status: 'DONE' as const },
      ]
      const copy = await openAbrechnung(page, language, tasks, ids)
      const heading = page.getByRole('heading', { level: 2, name: copy.checkoutSummary.title, exact: true })
      await expect(heading).toBeVisible()
      const labelOld = language === 'de' ? 'Gesamtrabatt Aufgabe' : 'Discount whole task'
      await expect(page.getByText(labelOld)).toHaveCount(0)
      await expect(page.getByText(/fiskalisier|fiscalis|fiscaliz/i)).toHaveCount(0)
      await expect(page.getByTestId('checkout-task-discount-caption')).toHaveText(language === 'de' ? 'Rabatt % je Aufgabe' : 'Discount % per task')
      await expect(page.getByTestId('checkout-task-discount-caption')).toBeVisible()
      await expect(page.getByRole('textbox', { name: /Batterie testen/ })).toBeVisible()
      await expect(page.getByRole('textbox', { name: /Bremsen prüfen/ })).toBeVisible()
      await page.getByTestId('checkout-summary-hint').click()
      await expect(page.getByText(copy.checkoutSummary.infoText).last()).toBeVisible()
      await testInfo.attach(`checkout-panel-discount-hint-${language}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
