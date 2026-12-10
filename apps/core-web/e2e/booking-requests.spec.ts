import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

type MockRequest = {
  id: string
  customerName: string
  email: string
  plate: string
  phone: string | null
  vehicleLabel: string | null
  message: string | null
  appointmentTypeName: string
  bayName: string
  slotStartAt: string
  slotEndAt: string
  holdExpiresAt: string
}

const REQUEST: MockRequest = {
  id: 'req-1',
  customerName: 'Erika Muster',
  email: 'erika@example.com',
  plate: 'W 123 AB',
  phone: null,
  vehicleLabel: 'VW Golf',
  message: 'Bremsen quietschen',
  appointmentTypeName: '§57a-Begutachtung',
  bayName: 'Bay 1',
  slotStartAt: '2026-12-10T09:00:00.000Z',
  slotEndAt: '2026-12-10T10:00:00.000Z',
  holdExpiresAt: '2026-12-09T09:00:00.000Z',
}

const SIZES = [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
] as const

async function setFlags(page: Page, flags: { enabled: boolean; role?: string; language?: 'de' | 'en' }) {
  await page.addInitScript(({ enabled, role, language }) => {
    window.localStorage.setItem('e2e-online-booking-enabled', enabled ? 'true' : 'false')
    if (role) window.localStorage.setItem('e2e-active-role', role)
    if (language) window.localStorage.setItem('acp:ui-language', language)
  }, flags)
}

type MockOptions = {
  items?: MockRequest[]
  decision?: { status: number; body: unknown }
  /** Answers per decision call in order; the last one repeats. Wins over `decision`. */
  decisionSequence?: Array<{ status: number; body: unknown }>
}

async function mockRequests(page: Page, options: MockOptions = {}) {
  let items = [...(options.items ?? [REQUEST])]
  const decisions: Array<{ url: string; body: unknown }> = []
  let listCalls = 0
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests'), async (route) => {
    listCalls += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/online-booking\/requests\/[^/]+\/(accept|reject)$/), async (route) => {
    decisions.push({ url: route.request().url(), body: route.request().postDataJSON() })
    const sequenced = options.decisionSequence?.[Math.min(decisions.length - 1, options.decisionSequence.length - 1)]
    const decision = sequenced ?? options.decision ?? {
      status: 200,
      body: { requestId: REQUEST.id, status: 'ACCEPTED', orderId: 'order-1' },
    }
    if (decision.status < 300) items = []
    await route.fulfill({
      status: decision.status,
      contentType: 'application/json',
      body: JSON.stringify(decision.body),
    })
  })
  return Object.assign(decisions, {
    listCalls: () => listCalls,
    reset: () => {
      items = [...(options.items ?? [REQUEST])]
    },
  })
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(overflow).toBe(false)
}

async function expectTapTarget(locator: ReturnType<Page['getByRole']>) {
  const box = await locator.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5)
}

const de = deWorkshop.bookingRequests
const en = enWorkshop.bookingRequests

test.describe('Booking requests (AUT-1153)', () => {
  test('WHEN an advisor accepts a held request THEN it is confirmed and leaves the list', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      await expect(card).toContainText('Erika Muster')
      await expectNoOverflow(page)
      if (width === 375) {
        await expectTapTarget(card.getByRole('button', { name: de.accept }))
        await expectTapTarget(card.getByRole('button', { name: de.reject }))
      }
      await attach(page, testInfo, `booking-requests-list-de-${width}`)

      await card.getByRole('button', { name: de.accept }).click()
      await page.getByRole('dialog').getByRole('button', { name: de.acceptConfirm }).click()
      await expect(page.getByText(de.empty)).toBeVisible()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-accepted-de-${width}`)
    }
    expect(decisions.length).toBe(2)
    expect(decisions[0]?.url).toContain('/requests/req-1/accept')
  })

  test('WHEN the phone matches an existing customer THEN the advisor picks the customer and accept sends customerId without console errors', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, {
      decisionSequence: [
        {
          status: 409,
          body: {
            statusCode: 409,
            code: 'ONLINE_BOOKING_CUSTOMER_CANDIDATES',
            message: 'Matching customers already exist.',
            candidates: [
              { id: 'cust-1', firstName: 'Susi', lastName: 'Sorglos', email: 'susi@sorglos.at', phone: '+43 676 9876543', blockLevel: 'NONE' },
              { id: 'cust-2', firstName: 'Susi', lastName: 'Sorglos', email: null, phone: '+43 676 9876543', blockLevel: 'ALL' },
            ],
          },
        },
        { status: 200, body: { requestId: REQUEST.id, status: 'ACCEPTED', orderId: 'order-1' } },
      ],
    })
    const consoleErrors: string[] = []
    // Resource-load console lines (unmocked background calls) are judged below by URL and status instead.
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        consoleErrors.push(message.text())
      }
    })
    page.on('pageerror', (error) => consoleErrors.push(error.message))
    const failedDecisions: number[] = []
    page.on('response', (response) => {
      if (response.url().includes('/api/online-booking/requests') && response.status() >= 400) {
        failedDecisions.push(response.status())
      }
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.length = 0
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      await page.getByTestId('booking-request-card').getByRole('button', { name: de.accept }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: de.acceptConfirm }).click()
      const picker = dialog.getByTestId('booking-request-candidates')
      await expect(picker).toContainText('Susi Sorglos')
      await expect(picker).toContainText(de.candidateBlocked)
      const confirm = dialog.getByRole('button', { name: de.candidateConfirm })
      await expect(confirm).toBeDisabled()
      await expectNoOverflow(page)
      if (width === 375) await expectTapTarget(confirm)
      await attach(page, testInfo, `booking-requests-candidates-de-${width}`)

      await picker.getByRole('radio').first().check()
      await confirm.click()
      await expect(page.getByText(de.empty)).toBeVisible()
      await attach(page, testInfo, `booking-requests-candidate-accepted-de-${width}`)
      expect(decisions[0]?.body).toEqual({})
      expect(decisions[1]?.body).toEqual({ customerId: 'cust-1' })
    }
    expect(consoleErrors).toEqual([])
    // Only the expected candidates answer fails, once per viewport.
    expect(failedDecisions).toEqual([409, 409])
  })

  test('WHEN an advisor rejects with a reason THEN the reason is sent', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, {
      decision: { status: 200, body: { requestId: REQUEST.id, status: 'REJECTED', orderId: null } },
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      await page.getByRole('button', { name: de.reject }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expectNoOverflow(page)
      if (width === 375) await expectTapTarget(dialog.getByRole('button', { name: de.rejectConfirm }))
      await attach(page, testInfo, `booking-requests-reject-dialog-de-${width}`)

      await dialog.getByRole('button', { name: de.rejectConfirm }).click()
      await expect(page.getByText(de.empty)).toBeVisible()
      await attach(page, testInfo, `booking-requests-rejected-de-${width}`)
    }
    expect(decisions[0]?.url).toContain('/requests/req-1/reject')
    expect(decisions[0]?.body).toEqual({ reason: 'NO_CAPACITY' })
  })

  test('AUT-1891: WHEN an advisor rejected a request THEN it is found in the done tab with reason and date, search filters it and the filter stays in the URL', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const rejected = {
      id: 'req-1',
      customerName: 'Erika Muster',
      email: 'erika@example.com',
      plate: 'W 123 AB',
      vehicleLabel: 'VW Golf',
      appointmentTypeName: '§57a-Begutachtung',
      slotStartAt: '2026-12-10T09:00:00.000Z',
      status: 'REJECTED',
      reason: 'NO_CAPACITY',
      decidedAt: '2026-12-09T08:30:00.000Z',
      orderId: null,
      orderNumber: null,
    }
    const accepted = { ...rejected, id: 'req-2', customerName: 'Lena Huber-Schmid', plate: 'W 777 LH', status: 'ACCEPTED', reason: null, orderId: 'order-7', orderNumber: 'WO-7' }
    const lapsed = { ...rejected, id: 'req-3', customerName: 'Max Abgelaufen', plate: 'G 55 XY', status: 'EXPIRED', reason: 'EXPIRED' }
    const searches: string[] = []
    await mockRequests(page, { items: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/history'), async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q') ?? ''
      searches.push(q)
      const needle = q.toLowerCase()
      const items = [rejected, accepted, lapsed].filter(
        (item) => !needle || `${item.customerName} ${item.plate} ${item.email}`.toLowerCase().includes(needle),
      )
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items, nextCursor: null, expiredThisWeek: 1 }),
      })
    })
    const consoleErrors: string[] = []
    // Resource-load lines (unmocked background calls) are judged below by URL and status instead.
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        consoleErrors.push(message.text())
      }
    })
    const failedRequests: string[] = []
    page.on('response', (response) => {
      if (response.url().includes('/api/online-booking/requests') && response.status() >= 400) {
        failedRequests.push(response.url())
      }
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByRole('tab', { name: de.tabDone }).click()
      await expect(page).toHaveURL(/tab=done/)
      const cards = page.getByTestId('booking-request-history-card')
      await expect(cards).toHaveCount(3)
      await expect(cards.first()).toContainText(de.reasons.NO_CAPACITY)
      await expect(cards.first()).toContainText(de.status.REJECTED)
      await expect(cards.nth(1).getByRole('link')).toHaveAttribute('href', '/workshop/orders/order-7')
      await expect(page.getByTestId('booking-requests-expired-week')).toContainText('1')
      await expectNoOverflow(page)
      if (width === 375) await expectTapTarget(page.getByRole('tab', { name: de.tabDone }))
      await attach(page, testInfo, `booking-requests-done-de-${width}`)

      await page.getByTestId('booking-requests-search').fill('w 777')
      await expect(page).toHaveURL(/q=w\+777|q=w%20777/)
      await expect(cards).toHaveCount(1)
      await expect(cards.first()).toContainText('Lena Huber-Schmid')
      await attach(page, testInfo, `booking-requests-done-search-de-${width}`)

      await page.reload()
      await expect(page.getByTestId('booking-requests-search')).toHaveValue('w 777')
      await expect(cards).toHaveCount(1)

      await page.getByTestId('booking-requests-search').fill('nichts')
      await expect(page.getByText(de.historyNoMatch)).toBeVisible()
      await attach(page, testInfo, `booking-requests-done-nomatch-de-${width}`)
    }
    expect(searches).toContain('w 777')
    expect(consoleErrors).toEqual([])
    expect(failedRequests).toEqual([])
  })

  test('AUT-1891: WHEN the history cannot be loaded THEN the error message shows', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, { items: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/history'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ statusCode: 500, message: 'x' }) }),
    )
    await page.goto('/workshop/booking-requests?tab=done')
    await expect(page.getByRole('alert')).toContainText(de.loadFailed)
    await attach(page, testInfo, 'booking-requests-done-error-de-1280')
  })

  test('WHEN the slot was taken (409) THEN the translated error shows and the list refetches', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language: 'en' })
    const mock = await mockRequests(page, {
      decision: {
        status: 409,
        body: { statusCode: 409, code: 'ONLINE_BOOKING_SLOT_TAKEN', message: 'Slot taken' },
      },
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await expect(page.getByTestId('booking-request-card')).toBeVisible()
      await page.getByRole('button', { name: en.accept }).click()
      await page.getByRole('dialog').getByRole('button', { name: en.acceptConfirm }).click()
      const toast = page.locator('[data-sonner-toast]').first()
      await expect(toast).toContainText(enErrors.codes.ONLINE_BOOKING_SLOT_TAKEN)
      await expect(toast).toHaveCSS('opacity', '1')
      // The failed decision refetches the list: a second list request follows the first.
      await expect.poll(() => mock.listCalls()).toBeGreaterThanOrEqual(2)
      await expect(page.getByTestId('booking-request-card')).toBeVisible()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-slot-taken-en-${width}`)
    }
  })

  test('WHEN a mechanic opens the page THEN the office-access notice shows and no decision buttons are offered', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'TECH' })
    await mockRequests(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      // Wait for the rendered page (not the splash) before asserting what a mechanic is offered.
      await expect(page.getByRole('heading', { name: deWorkshop.mechanic.accessDenied.title })).toBeVisible()
      await expect(page.getByRole('button', { name: de.accept })).toHaveCount(0)
      await expect(page.getByRole('button', { name: de.reject })).toHaveCount(0)
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-mechanic-de-${width}`)
    }
  })

  test('WHEN online booking is off THEN the nav entry is hidden and the page is not found', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: false })
    await mockRequests(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/dashboard')
      await expect(page.locator('a[href="/workshop/booking-requests"]')).toHaveCount(0)
      await page.goto('/workshop/booking-requests')
      await expect(page.getByRole('heading', { name: deNav.routeTitles.notFound })).toBeVisible()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-flag-off-de-${width}`)
    }
  })

  test('WHEN online booking is on THEN Cmd+K reaches the page', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/dashboard')
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
      await expect(input).toBeVisible()
      await input.fill(deNav.modules.workshopBookingRequests)
      const option = page.getByRole('option', { name: new RegExp(deNav.modules.workshopBookingRequests) })
      await expect(option.first()).toBeVisible()
      await attach(page, testInfo, `booking-requests-cmdk-de-${width}`)
      await option.first().click()
      await expect(page).toHaveURL(/\/workshop\/booking-requests/)
      await expect(page.getByTestId('booking-request-card')).toBeVisible()
    }
  })
})
