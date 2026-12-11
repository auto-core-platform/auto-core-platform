import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { controlsShorterThan44, pageOverflow } from './utils/phone-layout'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const orderId = 'wo-aut-2029'

function task(id: string, title: string, status: 'NOT_STARTED' | 'DONE') {
  return {
    id,
    title,
    done: status === 'DONE',
    status,
    lineItems: [{ id: `l-${id}`, type: 'LABOR', itemNo: 'LAB', description: title, qty: 1, unitPrice: 50 }],
    mechanicNotes: '',
  }
}

async function openAbrechnung(page: Page, language: 'de' | 'en', statuses: Array<'NOT_STARTED' | 'DONE'>) {
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }
  const order = createMockWorkshopOrder({
    id: orderId,
    order_number: 'WO-2026-2029',
    status: 'IN_PROGRESS',
    tasks: statuses.map((status, index) => task(`T${index + 1}`, `Aufgabe ${index + 1}`, status)),
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
  )
  const copy = language === 'en' ? enWorkshop : deWorkshop
  await new AutoCorePage(page, copy.checkout.primaryAction).navigate(`/workshop/orders/${orderId}`)
  await page.getByRole('button', { name: copy.checkout.primaryAction, exact: true }).click()
  return copy
}

test.describe('Abrechnung: reason for disabled draft button (AUT-2029)', () => {
  test('DE 375px: names the open tasks and opens one from the list', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const copy = await openAbrechnung(page, 'de', ['NOT_STARTED', 'NOT_STARTED'])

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
    await expect(openedTask.getByRole('checkbox')).toBeVisible()
    await testInfo.attach('aut-2029-open-task-from-checkout-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors.filter((e) => !/^502: |Failed to load resource/.test(e))).toEqual([])
  })

  test('EN 375px: all tasks done but order not completed shows the order reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const copy = await openAbrechnung(page, 'en', ['DONE'])

    const reason = page.getByTestId('checkout-draft-block-reason')
    await expect(reason).toHaveText(copy.checkoutSummary.draftBlockedNotCompleted)
    await expect(reason.getByRole('button')).toHaveCount(0)
    await testInfo.attach('aut-2029-draft-blocked-not-completed-en-375', {
      body: await reason.screenshot(),
      contentType: 'image/png',
    })
  })
})
