import { test, expect, type Page } from '@playwright/test'
import { openAbrechnung } from './utils/checkout-abrechnung'
import { trackErrors } from './utils/track-errors'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'

const ids = { orderId: 'wo-aut-2029', orderNumber: 'WO-2026-2029' }

function openTasks(statuses: Array<'NOT_STARTED' | 'DONE'>, language: 'de' | 'en', page: Page) {
  return openAbrechnung(
    page,
    language,
    statuses.map((status, index) => ({ id: `T${index + 1}`, title: `Aufgabe ${index + 1}`, status })),
    ids,
  )
}

test.describe('Abrechnung: reason for disabled draft button (AUT-2029)', () => {
  test('DE 375px: names the open tasks and opens one from the list', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const copy = await openTasks(['NOT_STARTED', 'NOT_STARTED'], 'de', page)

    const reason = page.getByTestId('checkout-draft-block-reason')
    await expect(reason).toContainText(copy.checkoutSummary.draftBlockedOpenTasks_other.replace('{{count}}', '2'))
    await expect(reason).toContainText('Aufgabe 1')
    await expect(reason).toContainText('Aufgabe 2')
    await expect(page.getByRole('button', { name: copy.checkoutSummary.createDraft, exact: true })).toBeDisabled()
    expect(await pageOverflow(page)).toBe(0)
    expect(await controlsShorterThan44(reason), 'reason controls under 44px').toEqual([])
    await testInfo.attach('aut-2029-draft-blocked-open-tasks-de-375', {
      body: await reason.screenshot(),
      contentType: 'image/png',
    })

    await reason.getByRole('button', { name: copy.checkoutSummary.openTaskLabel.replace('{{task}}', 'Aufgabe 2') }).click()
    await expect(page.getByTestId('checkout-draft-block-reason')).toHaveCount(0)
    const openedTask = page.locator('[data-workshop-task-id="T2"]')
    await expect(openedTask.getByRole('button', { expanded: true })).toBeVisible()
    await expect(openedTask).toBeInViewport()
    await expect(openedTask).toBeFocused()
    await expect(openedTask.getByTestId('task-status-picker-T2')).toBeVisible()
    await testInfo.attach('aut-2029-open-task-from-checkout-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors.filter((e) => !/^502: |Failed to load resource/.test(e))).toEqual([])
  })

  test('EN 375px: all tasks done but order not completed shows the order reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const copy = await openTasks(['DONE'], 'en', page)

    const reason = page.getByTestId('checkout-draft-block-reason')
    await expect(reason).toHaveText(copy.checkoutSummary.draftBlockedNotCompleted)
    await expect(reason.getByRole('button')).toHaveCount(0)
    await testInfo.attach('aut-2029-draft-blocked-not-completed-en-375', {
      body: await reason.screenshot(),
      contentType: 'image/png',
    })
  })
})
