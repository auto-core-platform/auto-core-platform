import { test, expect } from '@playwright/test'
import { trackErrors } from './utils/track-errors'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import { checkoutTask, openAbrechnung } from './utils/checkout-abrechnung'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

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

test.describe('Abrechnung: gestempelte Zeit (AUT-4060)', () => {
  test('WHEN clocked time exceeds the billed hour THEN "Übernehmen" sets the quantity and running time stays marked', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const brakes = { trackedHours: 2.5 }
    // The page has a fixed time: with the real one the minute may change while it loads.
    const now = new Date()
    await page.clock.setFixedTime(now)
    const diagnosis = { lineItems: [], runningStartedAt: [new Date(now.getTime() - 75 * 60_000).toISOString()] }
    let savedQty: number | undefined
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ids.orderId}/tasks/T1/line-items`), (route) => {
      savedQty = route.request().postDataJSON().items[0].qty
      const task = { ...checkoutTask('T1', 'Bremsen', 'NOT_STARTED'), ...brakes }
      task.lineItems[0].qty = 2.5
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockWorkshopOrder({ id: ids.orderId, order_number: ids.orderNumber, status: 'IN_PROGRESS', tasks: [task, { ...checkoutTask('T2', 'Diagnose', 'NOT_STARTED'), ...diagnosis }] })) })
    })
    const copy = await openAbrechnung(page, 'de', [
      { id: 'T1', title: 'Bremsen', status: 'NOT_STARTED', extra: brakes },
      { id: 'T2', title: 'Diagnose', status: 'NOT_STARTED', extra: diagnosis },
    ], ids)

    const missing = page.getByTestId('checkout-missing-work')
    await expect(missing).toContainText('Bremsen: 2,50 h gestempelt, 1,00 h verrechnet')
    await expect(missing).toContainText('Diagnose: 1,25 h gestempelt, keine Arbeit · läuft')
    await expect(page.getByTestId('task-clocked-T2')).toContainText('Gestempelt 1,25')
    await expect(page.getByRole('button', { name: copy.checkoutSummary.title })).toBeVisible()
    const apply = missing.getByRole('button', { name: 'Zeit übernehmen: Bremsen' })
    expect(await controlsShorterThan44(apply), 'button under 44px').toEqual([])
    expect(await pageOverflow(page)).toBe(0)
    await apply.click()

    await expect(missing).not.toContainText('Bremsen')
    await expect(page.getByTestId('task-clocked-T1')).toContainText('Verrechnet 2,50')
    expect(savedQty).toBe(2.5)
    await missing.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4060-missing-work-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors.filter((e) => !/^502: |Failed to load resource/.test(e))).toEqual([])
  })
})
