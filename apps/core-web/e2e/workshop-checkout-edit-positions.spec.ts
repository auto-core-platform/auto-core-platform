import { test, expect, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

const orderId = 'wo-aut-2030'

async function openAbrechnung(page: Page, language: 'de' | 'en') {
  if (language === 'en') {
    await page.addInitScript((key) => window.localStorage.setItem(key, 'en'), UI_LANGUAGE_STORAGE_KEY)
  }
  const order = createMockWorkshopOrder({
    id: orderId,
    order_number: 'WO-2026-2030',
    status: 'IN_PROGRESS',
    tasks: [
      {
        id: 'T1',
        title: 'Batterie testen',
        done: false,
        status: 'NOT_STARTED',
        lineItems: [{ id: 'l-T1', type: 'LABOR', itemNo: 'LAB', description: 'Batterie testen', qty: 1, unitPrice: 50 }],
        mechanicNotes: '',
      },
    ],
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

test.describe('Abrechnung: Aufgabe-Button heißt „Positionen bearbeiten“ (AUT-2030)', () => {
  for (const [language, width] of [['de', 375], ['en', 1280]] as const) {
    test(`${language} ${width}px: label matches effect and scrolls to the opened task`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await page.setViewportSize({ width, height: 812 })
      const copy = await openAbrechnung(page, language)

      await expect(page.getByRole('button', { name: /wieder öffnen|reopen/i })).toHaveCount(0)
      const button = page.getByRole('button', { name: copy.checkoutSummary.reopenTask, exact: true })
      await expect(button).toBeVisible()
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
