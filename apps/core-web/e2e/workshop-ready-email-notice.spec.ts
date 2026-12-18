import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-2027: the ready-email card shows a translated text per notice code, never the backend message. */
const ORDER_ID = 'wo-ready-email-notice'
const BACKEND_MESSAGE =
  'The customer email address must be confirmed for order communication before the ready notice is sent.'

/** Collects console errors, page errors and failed API responses of the flow. */
function watchProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  return problems
}

async function mockJson(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openOrder(page: Page, code: string, phoneInformedAt?: string) {
  // Everything the order view loads besides the mocked order data: empty lists, so no request reaches a missing backend.
  await page.route(AutoCorePage.apiRouteMatcher(/^https?:\/\/[^/]+\/api\//), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) })
  })
  const order = {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-2027',
      status: 'COMPLETED',
      customer: createMockCustomer({ id: 'cust-unconfirmed', first_name: 'Max', last_name: 'Muster' }),
    }),
    customer_id: 'cust-unconfirmed',
    ready_email_notice: { code, message: BACKEND_MESSAGE, ...(phoneInformedAt ? { phone_informed_at: phoneInformedAt } : {}) },
  }
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}`, order)
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/estimates`, { data: [] })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/communications`, { data: [] })
  await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

test.describe('Ready-email notice on the workshop order (AUT-2027)', () => {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 375, height: 812 },
  ] as const) {
    test(`${viewport.width}px: unconfirmed email shows German text, no backend message, no errors`, async ({ page }, testInfo) => {
      const problems = watchProblems(page)
      await page.setViewportSize(viewport)
      await openOrder(page, 'BLOCKED_EMAIL_NOT_CONFIRMED')

      const card = page.getByRole('alert').filter({ hasText: deWorkshop.readyEmail.title })
      await expect(card).toContainText(deWorkshop.readyEmail.notice.BLOCKED_EMAIL_NOT_CONFIRMED)
      await expect(page.getByText(BACKEND_MESSAGE)).toHaveCount(0)
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`ready-email-not-confirmed-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  }

  // AUT-2635: missing/unconfirmed contact is a task (neutral), a failed delivery stays red.
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 375, height: 812 },
  ] as const) {
    for (const code of ['BLOCKED_NO_CUSTOMER', 'BLOCKED_EMAIL_MISSING', 'BLOCKED_EMAIL_NOT_CONFIRMED'] as const) {
      test(`${viewport.width}px: ${code} is not shown in error color`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport)
        await openOrder(page, code)
        const card = page.getByRole('alert').filter({ hasText: deWorkshop.readyEmail.title })
        await expect(card).toContainText(deWorkshop.readyEmail.notice[code])
        await expect(card).not.toHaveClass(/text-destructive/)
        await card.scrollIntoViewIfNeeded()
        await testInfo.attach(`ready-email-${code.toLowerCase().replace(/_/g, '-')}-neutral-de-${viewport.width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }

    test(`${viewport.width}px: FAILED delivery keeps the error color`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await openOrder(page, 'FAILED')
      const card = page.getByRole('alert').filter({ hasText: deWorkshop.readyEmail.title })
      await expect(card).toContainText(deWorkshop.readyEmail.notice.FAILED)
      await expect(card).toHaveClass(/text-destructive/)
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`ready-email-failed-error-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`${viewport.width}px: phone-informed FAILED notice is not shown in error color`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await openOrder(page, 'FAILED', new Date().toISOString())
      const card = page.getByRole('alert').filter({ hasText: 'Telefonisch informiert, ' })
      await expect(card).toBeVisible()
      await expect(card).not.toHaveClass(/text-destructive/)
      await expect(page.getByText(deWorkshop.readyEmail.notice.FAILED)).toHaveCount(0)
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`ready-email-phone-informed-neutral-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
