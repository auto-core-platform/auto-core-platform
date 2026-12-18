import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-2028: the ready-notice card offers the fix that matches the blocking reason, shows the reason when a resend
 * fails, and records a phone call in the communication timeline. The API is mocked like the other workshop specs;
 * the backend contract is covered by the unit specs in apps/core-api.
 */

const ORDER_ID = 'order-ready-email-actions'
const READY_EMAIL = `/api/workshop/orders/${ORDER_ID}/ready-email`
const COMMUNICATIONS = `/api/workshop/orders/${ORDER_ID}/communications`

type Notice = { code: string; message: string }

const NOT_CONFIRMED: Notice = {
  code: 'BLOCKED_EMAIL_NOT_CONFIRMED',
  message: 'Confirm the customer email for order communication before sending the ready notice.',
}
const PHONE_AT = '2026-10-13T09:30:00.000Z'
const FAILED: Notice = {
  code: 'FAILED',
  message: 'The ready notice could not be delivered.',
}

/** The requests this spec mocks; other requests of the order page are unmocked shell calls. */
const FLOW_PATHS = new RegExp(
  `^/api/(workshop/orders/${ORDER_ID}(/estimates|/communications|/ready-email/[a-z-]+)?|customers/[^/]+)$`,
)

const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

/**
 * Console errors, uncaught page errors and every failed response of the order, customer and ready-notice requests (unmocked shell calls are not part of the flow). A response in `allowed`
 * (method + path suffix) is the failure the test provokes on purpose.
 */
function trackFlowErrors(page: Page, allowed: string[] = []): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    // Chromium logs a failed request as "Failed to load resource"; the response listener below covers those.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    const url = new URL(response.url())
    const key = `${response.request().method()} ${url.pathname}`
    const isFlowUrl = FLOW_PATHS.test(url.pathname)
    if (isFlowUrl && response.status() >= 400 && !allowed.includes(key)) {
      errors.push(`${response.status()} ${key}`)
    }
  })
  return errors
}

async function mockOrder(page: Page, notice: Notice) {
  const customer = createMockCustomer({
    email: 'kundin@example.com',
    contact_email_ok: false,
  })
  const order = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-0009',
    status: 'COMPLETED',
    customer,
  })
  const calls = { patch: 0, resend: 0, phone: 0 }
  let phoneEntries: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(
      json({
        ...order,
        ready_email_notice:
          calls.phone > 0
            ? { ...notice, phone_informed_at: PHONE_AT }
            : calls.resend > 0 && notice.code !== 'FAILED'
              ? { code: 'QUEUED', message: 'The ready notice is queued for delivery.' }
              : notice,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(COMMUNICATIONS), (route) => route.fulfill(json({ data: phoneEntries })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), async (route) => {
    if (route.request().method() === 'PATCH') {
      calls.patch += 1
      await route.fulfill(json({ ...customer, contact_email_ok: true }))
      return
    }
    await route.fulfill(json(customer))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${READY_EMAIL}/resend`), async (route) => {
    calls.resend += 1
    if (notice.code === 'FAILED') {
      await route.fulfill(
        json(
          {
            statusCode: 422,
            code: 'READY_EMAIL_BLOCKED',
            message: 'The ready notice cannot be sent.',
          },
          422,
        ),
      )
      return
    }
    await route.fulfill(
      json({
        code: 'QUEUED',
        message: 'The ready notice is queued for delivery.',
      }),
    )
  })
  await page.route(AutoCorePage.apiRouteMatcher(`${READY_EMAIL}/phone-informed`), async (route) => {
    calls.phone += 1
    phoneEntries = [
      {
        id: 'audit-1',
        kind: 'READY_PHONE',
        channel: 'PHONE',
        version: null,
        occurred_at: PHONE_AT,
        status: null,
        decision: null,
        actor_name: 'Anna Berger',
      },
    ]
    await route.fulfill({ status: 204 })
  })
  return calls
}

test.describe('Workshop order: ready notice actions', () => {
  for (const width of [1280, 375]) {
    test(`unconfirmed email offers "E-Mail bestätigen" and sends after the confirmation (${width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = trackFlowErrors(page)
      const calls = await mockOrder(page, NOT_CONFIRMED)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

      await expect(page.getByText('E-Mail-Adresse des Kunden für Auftragskommunikation bestätigen.')).toBeVisible()
      const confirm = page.getByRole('button', { name: 'E-Mail bestätigen' })
      await expect(confirm).toBeVisible()
      await expect(page.getByRole('button', { name: 'Erneut senden' })).toHaveCount(0)
      await confirm.scrollIntoViewIfNeeded()
      await testInfo.attach(`ready-email-confirm-offered-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await confirm.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('kundin@example.com')).toBeVisible()
      await testInfo.attach(`ready-email-confirm-dialog-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByRole('button', { name: 'Bestätigen und senden' }).click()

      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('Abholbenachrichtigung erneut in die Warteschlange gestellt.')).toBeVisible()
      await expect(page.getByText('Abholbenachrichtigung wartet auf Versand.')).toBeVisible()
      expect(calls.patch).toBe(1)
      expect(calls.resend).toBe(1)
      await testInfo.attach(`ready-email-confirmed-and-queued-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('a failed resend names the reason', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page, [`POST ${READY_EMAIL}/resend`])
    await mockOrder(page, FAILED)
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    await expect(page.getByText('Abholbenachrichtigung konnte nicht zugestellt werden.')).toBeVisible()
    await page.getByRole('button', { name: 'Erneut senden' }).click()

    await expect(
      page.getByText(
        'Die Abholbenachrichtigung kann erst gesendet werden, wenn die Kundenkontaktdaten vollständig sind.',
      ),
    ).toBeVisible()
    await testInfo.attach('ready-email-resend-failed-reason-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('"Telefonisch informiert" adds a timeline entry with the user', async ({ page }, testInfo) => {
    const errors = trackFlowErrors(page)
    const calls = await mockOrder(page, NOT_CONFIRMED)
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await expect(page.getByText('Noch keine Kommunikation mit dem Kunden.')).toBeVisible()

    await page.getByRole('button', { name: 'Telefonisch informiert' }).click()

    const entry = page.getByText('Kunde telefonisch informiert, dass das Auto fertig ist (von Anna Berger)')
    await expect(entry).toBeVisible()
    expect(calls.phone).toBe(1)
    await entry.scrollIntoViewIfNeeded()
    await testInfo.attach('ready-phone-informed-timeline-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  for (const width of [1280, 375]) {
    test(`phone call ends the blocked hint and a second click is not offered (${width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = trackFlowErrors(page)
      const calls = await mockOrder(page, NOT_CONFIRMED)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
      await expect(page.getByText('E-Mail-Adresse des Kunden für Auftragskommunikation bestätigen.')).toBeVisible()
      // The German text comes from the code, never the English API fallback.
      await expect(page.getByText(NOT_CONFIRMED.message)).toHaveCount(0)

      await page.getByRole('button', { name: 'Telefonisch informiert' }).click()

      await expect(page.getByText(/^Telefonisch informiert, /)).toBeVisible()
      await expect(page.getByText('E-Mail-Adresse des Kunden für Auftragskommunikation bestätigen.')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Telefonisch informiert' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'E-Mail bestätigen' })).toHaveCount(0)
      expect(calls.phone).toBe(1)
      await testInfo.attach(`ready-phone-informed-resolved-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('English UI shows the notice and the phone state from i18n', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    const errors = trackFlowErrors(page)
    await mockOrder(page, NOT_CONFIRMED)
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    const hint = page.getByText('Confirm the customer email for order communication.', { exact: true })
    await expect(hint).toBeVisible()
    await expect(page.getByText(NOT_CONFIRMED.message)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Informed by phone' })).toBeVisible()
    await hint.scrollIntoViewIfNeeded()
    await testInfo.attach('ready-email-not-confirmed-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Informed by phone' }).click()
    await expect(page.getByText(/^Informed by phone, /)).toBeVisible()
    await testInfo.attach('ready-phone-informed-resolved-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
