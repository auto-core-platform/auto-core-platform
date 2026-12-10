import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem } from './utils/mock-factories'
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

/**
 * Console errors, page errors and failed or >= 400 API calls of the flow. Resource-load console lines are judged by
 * the network checks instead; those cover the endpoints of the flow (`flowApi`), not unrelated background widgets.
 */
function collectFlowErrors(page: Page, flowApi: RegExp): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => flowApi.test(request.url()) && errors.push(`failed: ${request.method()} ${request.url()}`))
  page.on('response', (response) => flowApi.test(response.url()) && response.status() >= 400 && errors.push(`${response.status()} ${response.url()}`))
  return errors
}

const BOOKING_FLOW_API = /\/api\/(online-booking|search|customers\/cust-erika(?!\/(activity|notes))|vehicles\/veh-booking(?!\/))/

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
  test('WHEN the advisor types a plate in the page search THEN only matching requests show and the term is in the URL', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, {
      items: [REQUEST, { ...REQUEST, id: 'req-2', customerName: 'Anna Alpin', email: 'anna@alpin.at', plate: 'IL-4WD1', phone: '+43 664 1234567' }],
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await expect(page.getByTestId('booking-request-card')).toHaveCount(2)
      const search = page.getByRole('searchbox', { name: de.searchLabel })
      if (width === 375) expect((await search.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
      await search.fill('il4wd1')
      await expect(page.getByTestId('booking-request-card')).toHaveCount(1)
      await expect(page.getByTestId('booking-request-card')).toContainText('Anna Alpin')
      await expect(page).toHaveURL(/[?&]q=il4wd1/)
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-search-plate-de-${width}`)

      await search.fill('niemand')
      await expect(page.getByText(de.noMatch)).toBeVisible()
      await attach(page, testInfo, `booking-requests-search-empty-de-${width}`)

      await page.goto('/workshop/booking-requests?q=%2B43%20664%201234567')
      await expect(page.getByTestId('booking-request-card')).toHaveCount(1)
      await expect(search).toHaveValue('+43 664 1234567')
    }
  })

  test('WHEN Cmd+K finds an open request by plate THEN the hit opens the filtered page', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const errors = collectFlowErrors(page, BOOKING_FLOW_API)
    await mockRequests(page, { items: [{ ...REQUEST, id: 'req-2', customerName: 'Anna Alpin', plate: 'IL-4WD1' }] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: `${JSON.stringify({
          type: 'booking_request',
          results: [{ type: 'booking_request', id: 'req-2', title: 'Anna Alpin', subtitle: 'IL-4WD1 · 10.12.26, 10:00', href: '/workshop/booking-requests?q=IL-4WD1', score: 1, siteId: 'site-1' }],
        })}\n`,
      }),
    )

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/dashboard')
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
      await input.fill('IL-4WD1')
      const option = page.getByRole('option', { name: /Anna Alpin/ })
      await expect(option).toBeVisible()
      await expect(page.getByText(deNav.globalSearch.groups.bookingRequest).first()).toBeVisible()
      await attach(page, testInfo, `booking-requests-cmdk-hit-de-${width}`)
      await option.click()
      await expect(page).toHaveURL(/\/workshop\/booking-requests\?q=IL-4WD1/)
      await expect(page.getByTestId('booking-request-card')).toContainText('Anna Alpin')
      await expect(page.getByRole('searchbox', { name: de.searchLabel })).toHaveValue('IL-4WD1')
      await attach(page, testInfo, `booking-requests-cmdk-opened-de-${width}`)
    }
    expect(errors).toEqual([])
  })

  test('WHEN a customer has an open request THEN the customer detail links it with accept and reject, without console errors', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page)
    const errors = collectFlowErrors(page, BOOKING_FLOW_API)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-erika'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: 'cust-erika', first_name: 'Erika', last_name: 'Muster', email: 'Erika@Example.com' })),
      }),
    )

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/customers/cust-erika')
      const hint = page.getByTestId('open-booking-requests-hint')
      await expect(hint).toBeVisible()
      await expect(hint).toContainText(de.openHint.split('{{')[0])
      if (width === 375) await expectTapTarget(hint.getByRole('link', { name: de.accept }))
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-customer-hint-de-${width}`)

      await hint.getByRole('link', { name: de.accept }).click()
      await expect(page).toHaveURL(/\/workshop\/booking-requests/)
      await expect(page.getByRole('dialog')).toBeVisible()
    }
    expect(errors).toEqual([])
  })

  test('WHEN a vehicle has an open request THEN the vehicle detail links it with accept and reject', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, { items: [{ ...REQUEST, id: 'req-3', customerName: 'Anna Alpin', plate: 'IL-4WD1' }] })
    const errors = collectFlowErrors(page, BOOKING_FLOW_API)
    const vehicle = {
      ...createMockVehicleListItem({ id: 'veh-booking', make: 'Subaru', model: 'Forester', year: 2021, plate: 'IL 4WD1' }),
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      customer: createMockCustomer({ first_name: 'Anna', last_name: 'Alpin' }),
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-booking'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(vehicle) }),
    )

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/vehicles/veh-booking')
      const hint = page.getByTestId('open-booking-requests-hint')
      await expect(hint).toBeVisible()
      await expect(hint).toContainText(de.openHint.split('{{')[0])
      await expect(hint.getByRole('link', { name: de.reject })).toBeVisible()
      if (width === 375) await expectTapTarget(hint.getByRole('link', { name: de.accept }))
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-vehicle-hint-de-${width}`)

      await hint.getByRole('link', { name: de.reject }).click()
      await expect(page).toHaveURL(/\/workshop\/booking-requests\?.*q=IL-4WD1/)
      await expect(page.getByRole('dialog')).toBeVisible()
    }
    expect(errors).toEqual([])
  })

  test('WHEN the user has no booking-request right THEN the customer detail shows no hint', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'ACCOUNTING' })
    await mockRequests(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-erika'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: 'cust-erika', first_name: 'Erika', last_name: 'Muster', email: 'erika@example.com' })),
      }),
    )
    await page.goto('/customers/cust-erika')
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.getByTestId('open-booking-requests-hint')).toHaveCount(0)
    await attach(page, testInfo, 'booking-requests-customer-hint-no-right-de-1280')
  })
})
