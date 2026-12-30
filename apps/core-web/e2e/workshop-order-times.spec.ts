import { expect, test, type Page } from '@playwright/test'
import { mockRescheduleNoticeStatus } from './helpers/reschedule-notice-status'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectReasonUnderButton } from './utils/reason-under-button'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockBay, createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { openMoreDetails } from './utils/workshop-order-page'

const ORDER_ID = 'wo-times-2073'

function runningOrder() {
  return {
    ...createMockWorkshopOrder({
      id: ORDER_ID,
      order_number: 'WO-2026-0004',
      status: 'IN_PROGRESS',
      customer: createMockCustomer({ first_name: 'Alex', last_name: 'Example' }),
    }),
    bayId: 'bay-1',
    bay_id: 'bay-1',
    scheduledStartAt: '2026-08-21T06:00:00.000Z',
    scheduledEndAt: '2026-08-21T07:00:00.000Z',
    scheduled_start_at: '2026-08-21T06:00:00.000Z',
    scheduled_end_at: '2026-08-21T07:00:00.000Z',
  }
}

test.describe('AUT-2073: order detail times', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  // Page errors and console errors; the mocked 409 shows up only as a failed resource load.
  function collectBrowserErrors(page: Page) {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
    })
    // Real 4xx/5xx from unmocked workshop endpoints fail the test; only the mocked 409 PATCH is allowed.
    page.on('response', (response) => {
      const { pathname } = new URL(response.url())
      const mockedConflict = response.status() === 409 && response.request().method() === 'PATCH'
      if (response.status() >= 400 && pathname.startsWith('/api/workshop') && !mockedConflict) {
        errors.push(`${response.status()} ${pathname}`)
      }
    })
    return errors
  }

  async function openOrder(
    page: Page,
    patchStatus: number,
    now = '2026-08-21T06:30:00.000Z',
    current: () => object = runningOrder,
  ) {
    // The fixed clock keeps the order running and not overdue unless a test moves it on.
    await page.clock.setFixedTime(now)
    let patchBody: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), async (route) => {
      if (route.request().method() === 'PATCH') {
        patchBody = route.request().postDataJSON() as Record<string, unknown>
        await route.fulfill({
          status: patchStatus,
          json:
            patchStatus === 200
              ? current()
              : {
                  statusCode: patchStatus,
                  message: 'Bay is already occupied by WO-2026-0012',
                  code: 'WORKSHOP_BAY_OCCUPIED',
                  orderNumber: 'WO-2026-0012',
                  startAt: '2026-08-21T07:00:00.000Z',
                  endAt: '2026-08-21T09:00:00.000Z',
                },
        })
        return
      }
      await route.fulfill({ status: 200, json: current() })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ json: null }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill({ json: [] }))
    // The detail page's side panels; empty so the error guard only sees the mocked 409.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/mechanic-findings`), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements`), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/measurements`), (route) =>
      route.fulfill({ json: { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop-orders/inspection-device-sources'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ json: { mechanics: [], bays: [createMockBay({ id: 'bay-1', name: 'Bay 01' })] } }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await openMoreDetails(page)
    return () => patchBody
  }

  test('WHEN the end of a running order is extended THEN only the end is sent', async ({ page }, testInfo) => {
    const consoleErrors = collectBrowserErrors(page)
    const body = await openOrder(page, 200)
    await page.getByTestId('order-times-trigger').click()
    await expect(page.getByLabel('Beginn')).toBeDisabled()
    await page.locator('#order-times-end').fill('11:00')
    await expect(page.getByTestId('order-times-editor')).toBeVisible()
    await testInfo.attach('aut-2073-order-times-running-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('order-times-save').click()

    await expect.poll(body).toMatchObject({
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T06:00:00.000Z',
      scheduledEndAt: '2026-08-21T09:00:00.000Z',
    })
    expect(consoleErrors).toEqual([])
  })

  test('WHEN the server reports a conflicting following booking THEN the editor stays open with an error toast', async ({ page }, testInfo) => {
    const consoleErrors = collectBrowserErrors(page)
    await openOrder(page, 409)
    await page.getByTestId('order-times-trigger').click()
    await page.locator('#order-times-end').fill('11:00')
    await page.getByTestId('order-times-save').click()

    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: /durch WO-2026-0012 belegt/i })
    await expect(toast).toBeVisible()
    await expect(toast).toBeInViewport({ ratio: 1 })
    // Sonner fades and slides the toast in: wait until it is fully opaque and nothing covers it.
    await expect
      .poll(() =>
        toast.evaluate((el) => {
          const box = el.getBoundingClientRect()
          const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          return getComputedStyle(el).opacity === '1' && !!top && el.contains(top)
        }),
      )
      .toBe(true)
    await expect(page.getByTestId('order-times-editor')).toBeVisible()
    expect(consoleErrors).toEqual([])
    await testInfo.attach('aut-2073-order-times-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a running order is overdue THEN the end date offers today and a later day is sent', async ({ page }, testInfo) => {
    const consoleErrors = collectBrowserErrors(page)
    const body = await openOrder(page, 200, '2026-08-22T08:00:00.000Z')
    await page.getByTestId('order-times-trigger').click()
    const endDate = page.getByTestId('order-times-end-date')
    await expect(endDate).toContainText(/22/)
    await testInfo.attach('aut-2410-order-times-overdue-today-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.locator('#order-times-end').fill('11:00')
    await endDate.click()
    await page.getByRole('option', { name: /23/ }).click()
    await expect(page.getByTestId('order-times-save')).toBeEnabled()
    await testInfo.attach('aut-2410-order-times-end-date-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('order-times-save').click()

    await expect.poll(body).toMatchObject({
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T06:00:00.000Z',
      scheduledEndAt: '2026-08-23T09:00:00.000Z',
    })
    expect(consoleErrors).toEqual([])
  })

  test('WHEN the start of a booked order moves THEN the customer question opens and the open case stays on the order', async ({ page }, testInfo) => {
    const consoleErrors = collectBrowserErrors(page)
    let start = '2026-08-21T06:00:00.000Z'
    let marker: string | null = null
    const booked = () => ({
      ...runningOrder(),
      status: 'SCHEDULED',
      scheduledStartAt: start,
      scheduled_start_at: start,
      scheduledEndAt: new Date(Date.parse(start) + 90 * 60_000).toISOString(),
      reschedule_notice_from_start_at: marker,
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/reschedule-notice`), async (route) => {
      marker = null
      await route.fulfill({ status: 201 })
    })
    const body = await openOrder(page, 200, '2026-08-20T08:00:00.000Z', booked)
    await mockRescheduleNoticeStatus(page, ORDER_ID)
    await page.getByTestId('order-times-trigger').click()
    await page.locator('#order-times-start').fill('14:00')
    await page.locator('#order-times-end').fill('15:30')
    marker = start
    start = '2026-08-21T12:00:00.000Z'
    await page.getByTestId('order-times-save').click()

    await expect.poll(body).toMatchObject({ scheduledStartAt: '2026-08-21T12:00:00.000Z' })
    const dialog = page.getByTestId('planner-reschedule-notice-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByText(deWorkshop.orderPage.appointmentSaved)).toBeVisible()
    await dialog.getByRole('button', { name: deWorkshop.planner.rescheduleNotice.later }).click()
    // The pointer may now rest on the toast, which would pause its timer.
    await page.mouse.move(0, 0)
    const notice = page.getByTestId('order-not-informed')
    await expect(notice).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(notice).toBeInViewport()
    await expect(page.getByText(deWorkshop.orderPage.appointmentSaved)).toHaveCount(0)
    await testInfo.attach('aut-4125-order-not-informed-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('document-notices').getByRole('button', { name: deWorkshop.planner.bookingMenu.informCustomer }).click()
    await page.getByTestId('planner-reschedule-notice-PHONE').click()
    await page.getByTestId('planner-reschedule-notice-reached').click()
    await expect(notice).toHaveCount(0)
    expect(consoleErrors).toEqual([])
  })

  // AUT-2480: a disabled "Speichern" says why directly under the button, at 375 and 1280 px.
  for (const width of [375, 1280]) {
    test(`WHEN the end is not after the start THEN Speichern is disabled with the reason below it at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const consoleErrors = collectBrowserErrors(page)
      await openOrder(page, 200)
      await page.getByTestId('order-times-trigger').click()
      const save = page.getByTestId('order-times-save')
      const reason = page.getByTestId('order-times-editor').getByTestId('disabled-reason')
      await expect(page.locator('#order-times-end')).toHaveAttribute('aria-required', 'true')
      await page.locator('#order-times-end').fill('06:00')
      await expectReasonUnderButton(save, reason, deWorkshop.orderHeader.times.invalid)
      await testInfo.attach(`aut-2480-order-times-reason-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.locator('#order-times-end').fill('11:00')
      await expect(save).toBeEnabled()
      await expect(reason).toHaveCount(0)
      expect(consoleErrors).toEqual([])
    })
  }
})
