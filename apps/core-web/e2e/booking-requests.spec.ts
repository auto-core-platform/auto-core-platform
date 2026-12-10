import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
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
  customerStatus?: MockMatch['customerStatus']
  vehicleStatus?: MockMatch['vehicleStatus']
  openOrder?: { id: string; orderNumber: string; scheduledStartAt: string | null } | null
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

const ORDER_NUMBER = 'WO-2026-0010'

const WITH_OPEN_ORDER: MockRequest = {
  ...REQUEST,
  openOrder: { id: 'order-9', orderNumber: ORDER_NUMBER, scheduledStartAt: '2026-12-07T09:00:00.000Z' },
}

type MockMatch = {
  customerStatus: 'MATCHED' | 'CANDIDATES' | 'NEW'
  customer: MockCustomer | null
  candidates: MockCustomer[]
  vehicleStatus: 'KNOWN' | 'OTHER_OWNER' | 'NEW'
  vehicle: { id: string; plate: string | null; label: string | null; customerId: string | null } | null
}
type MockCustomer = { id: string; firstName: string; lastName: string; email: string | null; phone: string | null; blockLevel: string }

const ERIKA: MockCustomer = { id: 'cust-1', firstName: 'Erika', lastName: 'Muster', email: 'erika@example.com', phone: null, blockLevel: 'NONE' }
const EXACT_MATCH: MockMatch = {
  customerStatus: 'MATCHED',
  customer: ERIKA,
  candidates: [],
  vehicleStatus: 'KNOWN',
  vehicle: { id: 'veh-1', plate: 'W 123 AB', label: 'VW Golf', customerId: 'cust-1' },
}
const NEW_MATCH: MockMatch = { customerStatus: 'NEW', customer: null, candidates: [], vehicleStatus: 'NEW', vehicle: null }
const CANDIDATE_MATCH: MockMatch = {
  customerStatus: 'CANDIDATES',
  customer: null,
  candidates: [
    { id: 'cust-2', firstName: 'Susi', lastName: 'Sorglos', email: 'susi@sorglos.at', phone: '+43 676 9876543', blockLevel: 'NONE' },
    { id: 'cust-3', firstName: 'Susi', lastName: 'Sorglos', email: null, phone: '+43 676 9876543', blockLevel: 'ALL' },
  ],
  vehicleStatus: 'OTHER_OWNER',
  vehicle: { id: 'veh-2', plate: 'W 123 AB', label: 'VW Golf', customerId: 'cust-9' },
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
  match?: MockMatch
  /** Answers the match preview with this status and no body when it is an error. */
  matchStatus?: number
}

async function mockRequests(page: Page, options: MockOptions = {}) {
  // The list carries the same statuses as the match preview (one batch query on the server).
  const withStatus = (list: MockRequest[]) =>
    list.map((item) => ({
      customerStatus: (options.match ?? EXACT_MATCH).customerStatus,
      vehicleStatus: (options.match ?? EXACT_MATCH).vehicleStatus,
      openOrder: null,
      ...item,
    }))
  let items = withStatus(options.items ?? [REQUEST])
  const decisions: Array<{ url: string; body: unknown }> = []
  let listCalls = 0
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests'), async (route) => {
    listCalls += 1
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/summary'), async (route) => {
    const next = items.map((item) => item.holdExpiresAt).sort()[0] ?? null
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: items.length, nextExpiresAt: next }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/online-booking\/requests\/[^/]+\/match$/), async (route) => {
    const status = options.matchStatus ?? 200
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(status < 300 ? (options.match ?? EXACT_MATCH) : { statusCode: status, message: 'Internal error' }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/online-booking\/requests\/[^/]+\/(accept|reject)$/), async (route) => {
    decisions.push({ url: route.request().url(), body: route.request().postDataJSON() })
    const sequenced = options.decisionSequence?.[Math.min(decisions.length - 1, options.decisionSequence.length - 1)]
    const decision = sequenced ?? options.decision ?? {
      status: 200,
      body: { requestId: REQUEST.id, status: 'ACCEPTED', orderId: 'order-1', orderNumber: ORDER_NUMBER },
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
      items = withStatus(options.items ?? [REQUEST])
    },
  })
}

/** The toast slides in; capture only once it is mounted and has stopped moving. */
async function settledToast(page: Page) {
  const toast = page.locator('[data-sonner-toast][data-mounted="true"]').first()
  await expect(toast).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: de.openOrder })).toBeInViewport({ ratio: 1 })
  await expect(toast).toHaveCSS('opacity', '1')
  return toast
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

/** Collects console errors, page errors and failed online-booking request responses. */
function collectErrors(page: Page) {
  const consoleErrors: string[] = []
  const failedResponses: number[] = []
  // Resource-load console lines (unmocked background calls) are judged by URL and status instead.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      consoleErrors.push(message.text())
    }
  })
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  page.on('response', (response) => {
    if (response.url().includes('/api/online-booking/requests') && response.status() >= 400) {
      failedResponses.push(response.status())
    }
  })
  return { consoleErrors, failedResponses }
}

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()

const de = deWorkshop.bookingRequests
const en = enWorkshop.bookingRequests

const FREE_SLOT = {
  bayId: 'bay-2',
  bayName: 'Bühne 2',
  startAt: '2026-12-11T09:00:00.000Z',
  endAt: '2026-12-11T10:00:00.000Z',
}

async function mockFreeSlots(page: Page, slots: Array<typeof FREE_SLOT>) {
  const queries: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner/slots'), async (route) => {
    queries.push(new URL(route.request().url()).search)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ timezone: 'Europe/Vienna', durationMinutes: 60, slots }),
    })
  })
  return queries
}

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
      await expect(card.getByTestId('booking-request-match-badges')).toContainText(de.match.customer.MATCHED)
      await expect(card.getByTestId('booking-request-match-badges')).toContainText(de.match.vehicle.KNOWN)
      await attach(page, testInfo, `booking-requests-list-de-${width}`)

      await card.getByRole('button', { name: de.accept }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('booking-request-candidates')).toContainText('Erika Muster')
      await expect(dialog.getByRole('link', { name: `${de.open}: Erika Muster` })).toHaveAttribute('href', '/customers/cust-1')
      await expect(dialog.getByRole('link', { name: `${de.open}: W 123 AB` })).toHaveAttribute('href', '/vehicles/veh-1')
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-accept-preselected-de-${width}`)
      await dialog.getByRole('button', { name: de.acceptConfirm }).click()
      await expect(page.getByText(de.empty)).toBeVisible()
      await expect(page.getByText(new RegExp(`^${ORDER_NUMBER} für .+ angelegt$`))).toBeVisible()
      await settledToast(page)
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-accepted-de-${width}`)
    }
    expect(decisions.length).toBe(2)
    expect(decisions[0]?.url).toContain('/requests/req-1/accept')
    expect(decisions[0]?.body).toEqual({ customerId: 'cust-1', vehicleId: 'veh-1' })
  })

  test('WHEN the accepted toast action is used THEN the new order opens', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockRequests(page)
    const order = createMockWorkshopOrder({ id: 'order-1', order_number: ORDER_NUMBER, status: 'SCHEDULED' })
    const mockGet = (path: string, body: unknown) =>
      page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
          : route.fallback(),
      )
    await mockGet('/api/workshop/orders/order-1', order)
    await mockGet('/api/workshop/orders/order-1/estimates', { data: [] })
    await mockGet('/api/workshop/orders/order-1/communications', { data: [] })
    await mockGet('/api/workshop/orders/order-1/mechanic-findings', [])
    await mockGet('/api/workshop-orders/order-1/tyre-measurements', { data: [] })
    await mockGet('/api/workshop-orders/order-1/tyre-measurements/media', { data: [] })
    await mockGet('/api/workshop-orders/order-1/measurements', {
      data: [],
      meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 },
    })
    await mockGet('/api/workshop-orders/inspection-device-sources', { data: [] })
    await mockGet('/api/workshop/resources', { mechanics: [], bays: [] })
    await mockGet('/api/me/sites', [])
    await page.goto('/workshop/booking-requests')
    await page.getByTestId('booking-request-card').getByRole('button', { name: de.accept }).click()
    await page.getByRole('dialog').getByRole('button', { name: de.acceptConfirm }).click()
    await settledToast(page)
    await attach(page, testInfo, 'booking-requests-accepted-toast-action-de-1280')
    await page.getByRole('button', { name: de.openOrder }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\/order-1$/)
    // Content only the loaded order page renders (the toast is gone after the action and sits outside main).
    await expect(page).toHaveTitle(new RegExp(ORDER_NUMBER))
    await expect(page.getByRole('main').getByText(ORDER_NUMBER).first()).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await attach(page, testInfo, 'booking-requests-toast-action-order-de-1280')
  })

  test('WHEN a request has phone and email THEN the card shows tel/mailto links and the bay with 44px targets', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, { items: [{ ...REQUEST, phone: '+43 676 1234567' }] })
    const { consoleErrors, failedResponses } = collectErrors(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      const phone = card.locator('a[href^="tel:"]')
      const mail = card.locator('a[href^="mailto:"]')
      await expect(phone).toHaveAttribute('href', 'tel:+436761234567')
      await expect(mail).toHaveAttribute('href', 'mailto:erika@example.com')
      await expect(card).toContainText(de.bay)
      await expect(card).toContainText('Bay 1')
      await expectNoOverflow(page)
      if (width === 375) {
        await expectTapTarget(phone)
        await expectTapTarget(mail)
      }
      await attach(page, testInfo, `booking-requests-contact-bay-de-${width}`)
    }
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test.describe('touch tablet', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 768, height: 1024 } })

    test('WHEN a request has phone and email THEN the links are 44px tall on a touch tablet', async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true, role: 'SALES' })
      await mockRequests(page, { items: [{ ...REQUEST, phone: '+43 676 1234567' }] })
      const { consoleErrors, failedResponses } = collectErrors(page)
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      const phone = card.locator('a[href^="tel:"]')
      const mail = card.locator('a[href^="mailto:"]')
      await expect(phone).toBeVisible()
      await expectTapTarget(phone)
      await expectTapTarget(mail)
      await expectNoOverflow(page)
      await attach(page, testInfo, 'booking-requests-contact-bay-de-768')
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])
    })
  })

  test('WHEN a request has no phone THEN only the email link shows', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language: 'en' })
    await mockRequests(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/booking-requests')
    const card = page.getByTestId('booking-request-card')
    await expect(card.locator('a[href^="mailto:"]')).toHaveCount(1)
    await expect(card.locator('a[href^="tel:"]')).toHaveCount(0)
    await expect(card).toContainText(en.bay)
    await expect(card).toContainText('Bay 1')
    await attach(page, testInfo, 'booking-requests-no-phone-en-375')
  })

  test('WHEN the phone matches an existing customer THEN the advisor picks customer and vehicle and accept sends both ids without console errors', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { match: CANDIDATE_MATCH })
    const { consoleErrors, failedResponses: failedBookingCalls } = collectErrors(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.length = 0
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      await expect(card.getByTestId('booking-request-match-badges')).toContainText(de.match.customer.CANDIDATES)
      await expect(card.getByTestId('booking-request-match-badges')).toContainText(de.match.vehicle.OTHER_OWNER)
      await card.getByRole('button', { name: de.accept }).click()
      const dialog = page.getByRole('dialog')
      const picker = dialog.getByTestId('booking-request-candidates')
      await expect(picker).toContainText('Susi Sorglos')
      await expect(picker).toContainText(de.candidateBlocked)
      await expect(dialog.getByTestId('booking-request-vehicle')).toContainText(de.ownerOther)
      const confirm = dialog.getByRole('button', { name: de.acceptConfirm })
      await expect(confirm).toBeDisabled()
      await expectNoOverflow(page)
      if (width === 375) await expectTapTarget(confirm)
      await attach(page, testInfo, `booking-requests-candidates-de-${width}`)

      await picker.getByRole('radio').first().check()
      await expect(confirm).toBeDisabled()
      await dialog.getByTestId('booking-request-vehicle').getByRole('radio').first().check()
      await expect(confirm).toBeEnabled()
      await attach(page, testInfo, `booking-requests-candidate-chosen-de-${width}`)
      await confirm.click()
      await expect(page.getByText(de.empty)).toBeVisible()
      expect(decisions[0]?.body).toEqual({ customerId: 'cust-2', vehicleId: 'veh-2' })
    }
    expect(consoleErrors).toEqual([])
    expect(failedBookingCalls).toEqual([])
  })

  test('WHEN nothing matches THEN creating a new customer is the explicit, preselected choice and accept sends createCustomer', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { match: NEW_MATCH })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.length = 0
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      await expect(card.getByTestId('booking-request-match-badges')).toContainText(de.match.customer.NEW)
      await expect(card.getByTestId('booking-request-match-badges')).toContainText(de.match.vehicle.NEW)
      await attach(page, testInfo, `booking-requests-new-badges-de-${width}`)
      await card.getByRole('button', { name: de.accept }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByTestId('booking-request-candidates').getByRole('radio', { name: de.createNew })).toBeChecked()
      await expect(dialog.getByTestId('booking-request-vehicle').getByRole('radio', { name: de.createNew })).toBeChecked()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-accept-new-de-${width}`)
      await dialog.getByRole('button', { name: de.acceptConfirm }).click()
      await expect(page.getByText(de.empty)).toBeVisible()
      expect(decisions[0]?.body).toEqual({ createCustomer: true })
    }
  })

  test('WHEN the advisor searches another customer and vehicle THEN accept sends the searched ids', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { match: NEW_MATCH })
    const meta = { total: 1, page: 1, pageSize: 10, pageCount: 1 }
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'cust-7', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', email: null, phone: null }],
          meta,
        }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'veh-7', plate: 'W 777 XY', make: 'Skoda', model: 'Octavia' }], meta }),
      })
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.length = 0
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      await page.getByTestId('booking-request-card').getByRole('button', { name: de.accept }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox', { name: de.customerSearch }).click()
      await page.getByRole('option', { name: 'Max Mustermann' }).click()
      await dialog.getByRole('combobox', { name: de.vehicleSearch }).click()
      await page.getByRole('option', { name: /W 777 XY/ }).click()
      await expect(dialog.getByTestId('booking-request-candidates').getByRole('radio', { name: /Max Mustermann/ })).toBeChecked()
      await expect(dialog.getByTestId('booking-request-vehicle').getByRole('radio', { name: /W 777 XY/ })).toBeChecked()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-searched-de-${width}`)
      await dialog.getByRole('button', { name: de.acceptConfirm }).click()
      await expect(page.getByText(de.empty)).toBeVisible()
      expect(decisions[0]?.body).toEqual({ customerId: 'cust-7', vehicleId: 'veh-7' })
    }
  })

  test('WHEN the match preview fails THEN the dialog shows an error with retry and offers no accept', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language: 'en' })
    await mockRequests(page, { matchStatus: 500 })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByTestId('booking-request-card').getByRole('button', { name: en.accept }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('alert')).toContainText(en.matchFailed)
      await expect(dialog.getByRole('button', { name: en.acceptConfirm })).toHaveCount(0)
      if (width === 375) await expectTapTarget(dialog.getByRole('button', { name: en.retry }))
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-match-failed-en-${width}`)
    }
  })

  test('WHEN the vehicle has an open order THEN the card links it and attach closes the request with attachToOrderId', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { items: [WITH_OPEN_ORDER] })
    const consoleErrors: string[] = []
    // Resource-load console lines (unmocked background calls) are judged below by URL and status instead.
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
        consoleErrors.push(message.text())
      }
    })
    page.on('pageerror', (error) => consoleErrors.push(error.message))
    const failedBookingCalls: number[] = []
    page.on('response', (response) => {
      if (response.url().includes('/api/online-booking/requests') && response.status() >= 400) {
        failedBookingCalls.push(response.status())
      }
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.length = 0
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      const notice = card.getByTestId('booking-request-open-order')
      await expect(notice).toContainText('WO-2026-0010')
      await expect(notice).toHaveAttribute('href', '/workshop/orders/order-9')
      await expect(card.getByRole('button', { name: de.accept, exact: true })).toHaveCount(0)
      const attachButton = card.getByRole('button', { name: de.attach })
      await expectNoOverflow(page)
      if (width === 375) {
        await expectTapTarget(attachButton)
        await expectTapTarget(notice)
      }
      await attach(page, testInfo, `booking-requests-open-order-de-${width}`)

      await attachButton.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText(de.attachTitle)
      await expect(dialog.getByTestId('booking-request-open-order')).toBeVisible()
      await attach(page, testInfo, `booking-requests-attach-dialog-de-${width}`)
      await dialog.getByRole('button', { name: de.attachConfirm }).click()
      await expect(page.getByText(de.empty)).toBeVisible()
      await expect(page.locator('[data-sonner-toast]').first()).toContainText('WO-2026-0010')
      await attach(page, testInfo, `booking-requests-attached-de-${width}`)
      expect(decisions[0]?.body).toEqual({ attachToOrderId: 'order-9' })
    }
    expect(consoleErrors).toEqual([])
    expect(failedBookingCalls).toEqual([])
  })

  test('WHEN accept answers VEHICLE_HAS_ACTIVE_ORDER THEN the toast offers "open order" and opens it', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, {
      decision: {
        status: 409,
        body: { statusCode: 409, code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'order-9', orderNumber: 'WO-2026-0010' },
      },
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByRole('button', { name: de.accept }).click()
      await page.getByRole('dialog').getByRole('button', { name: de.acceptConfirm }).click()
      const toast = page.locator('[data-sonner-toast]').first()
      await expect(toast).toContainText('WO-2026-0010')
      const open = toast.getByRole('button', { name: de.openOrderAction })
      await expect(open).toBeVisible()
      await expect(toast).toHaveCSS('opacity', '1')
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-active-order-toast-de-${width}`)
      await open.click()
      await expect(page).toHaveURL(/\/workshop\/orders\/order-9/)
    }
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

  test('AUT-1887: WHEN the advisor picks another free slot and bay THEN accept sends that window and the request leaves the list', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page)
    const queries = await mockFreeSlots(page, [FREE_SLOT])

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      if (width === 375) await expectTapTarget(card.getByRole('button', { name: de.reschedule }))
      await card.getByRole('button', { name: de.reschedule }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: de.rescheduleTitle })).toBeVisible()
      const confirm = dialog.getByRole('button', { name: de.rescheduleConfirm })
      await expect(confirm).toBeDisabled()
      const slot = dialog.getByTestId('booking-request-slots').getByRole('radio')
      await expect(dialog.getByTestId('booking-request-slots')).toContainText('Bühne 2')
      await expectNoOverflow(page)
      if (width === 375) expect((await slot.locator('xpath=ancestor::label').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
      await attach(page, testInfo, `booking-requests-reschedule-slots-de-${width}`)

      await slot.check()
      await expect(confirm).toBeEnabled()
      await expect(slot).toBeChecked()
      await attach(page, testInfo, `booking-requests-reschedule-selected-de-${width}`)
      await confirm.click()
      await expect(page.getByText(de.empty)).toBeVisible()
      await attach(page, testInfo, `booking-requests-rescheduled-de-${width}`)
    }
    expect(decisions[0]?.body).toEqual({
      customerId: 'cust-1',
      vehicleId: 'veh-1',
      bayId: FREE_SLOT.bayId,
      scheduledStartAt: FREE_SLOT.startAt,
      scheduledEndAt: FREE_SLOT.endAt,
    })
    // The search starts with the reserved length (1 h = 60 min).
    expect(queries[0]).toContain('durationMinutes=60')
  })

  test('AUT-1887: WHEN the chosen slot was taken meanwhile (409) THEN the translated error shows in EN and the request stays', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language: 'en' })
    await mockFreeSlots(page, [FREE_SLOT])
    const mock = await mockRequests(page, {
      decision: { status: 409, body: { statusCode: 409, code: 'ONLINE_BOOKING_SLOT_TAKEN', message: 'Slot taken' } },
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByRole('button', { name: en.reschedule }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByTestId('booking-request-slots').getByRole('radio').check()
      await dialog.getByRole('button', { name: en.rescheduleConfirm }).click()
      const toast = page.locator('[data-sonner-toast]').first()
      await expect(toast).toContainText(enErrors.codes.ONLINE_BOOKING_SLOT_TAKEN)
      await expect(toast).toHaveCSS('opacity', '1')
      await expect.poll(() => mock.listCalls()).toBeGreaterThanOrEqual(2)
      await expect(page.getByTestId('booking-request-card')).toBeVisible()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-reschedule-slot-taken-en-${width}`)
    }
  })

  test('AUT-1887: WHEN no slot is free THEN the empty state shows and accept stays disabled', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page)
    await mockFreeSlots(page, [])

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByRole('button', { name: de.reschedule }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(de.slotsEmpty)).toBeVisible()
      await expect(dialog.getByRole('button', { name: de.rescheduleConfirm })).toBeDisabled()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-reschedule-empty-de-${width}`)
    }
  })

  test('AUT-1887: WHEN a mechanic opens the page THEN no reschedule button is offered', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'TECH' })
    await mockRequests(page)
    await page.goto('/workshop/booking-requests')
    await expect(page.getByRole('heading', { name: deWorkshop.mechanic.accessDenied.title })).toBeVisible()
    await expect(page.getByRole('button', { name: de.reschedule })).toHaveCount(0)
    await attach(page, testInfo, 'booking-requests-reschedule-mechanic-de-1280')
  })

  test('AUT-1887: WHEN Cmd+K opens the reschedule link THEN the reschedule dialog opens', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page)
    await mockFreeSlots(page, [FREE_SLOT])
    await page.goto('/workshop/booking-requests?action=bookingRequest.reschedule.req1')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: de.rescheduleTitle })).toBeVisible()
    await attach(page, testInfo, 'booking-requests-reschedule-cmdk-de-1280')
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
      const search = page.getByTestId('booking-requests-open-search')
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
      await expect(page.getByTestId('booking-requests-open-search')).toHaveValue('IL-4WD1')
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

  test('AUT-1885: WHEN requests are open THEN the menu counter and the dashboard card show count and next expiry', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, {
      items: [
        { ...REQUEST, id: 'req-a', holdExpiresAt: inHours(10) },
        { ...REQUEST, id: 'req-b', holdExpiresAt: inHours(20) },
      ],
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/dashboard')
      const card = page.getByRole('link', { name: de.dashboardTitle })
      await expect(card).toHaveAttribute('href', '/workshop/booking-requests')
      await expect(page.getByTestId('booking-requests-dashboard-count')).toHaveText('2')
      await expectNoOverflow(page)
      if (width === 1280) {
        const badge = page.getByTestId('booking-requests-open-count')
        await expect(badge).toHaveText('2')
        await expect(badge).toHaveAttribute('data-expiring', 'false')
      } else {
        await expectTapTarget(card)
        // Centre it: the fixed phone bottom bar would otherwise cover a card that is only partly in view.
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await expect(card).toBeInViewport({ ratio: 1 })
      }
      await attach(page, testInfo, `booking-requests-counter-dashboard-de-${width}`)
      if (width === 375) {
        await page.getByRole('navigation', { name: deNav.phoneNav.aria }).getByRole('button', { name: deNav.phoneNav.more }).click()
        const menu = page.getByRole('dialog')
        const entry = menu.getByRole('link', { name: deNav.modules.workshopBookingRequests })
        await expect(entry).toBeVisible()
        await expectTapTarget(entry)
        await entry.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await expect(menu.getByTestId('booking-requests-open-count')).toHaveText('2')
        await expect(menu.getByTestId('booking-requests-open-count')).toBeInViewport({ ratio: 1 })
        await attach(page, testInfo, 'booking-requests-counter-menu-de-375')
      }
    }
  })

  test('AUT-1885: WHEN one request expires within two hours THEN the menu counter and the card are red', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, { items: [{ ...REQUEST, holdExpiresAt: inHours(1) }] })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/dashboard')
    const badge = page.getByTestId('booking-requests-open-count')
    await expect(badge).toHaveAttribute('data-expiring', 'true')
    await expect(badge).toHaveAccessibleName(deNav.aria.bookingRequestsOpenExpiring_one.replace('{{count}}', '1'))
    await expect(page.getByTestId('booking-requests-dashboard-count')).toHaveText('1')
    await attach(page, testInfo, 'booking-requests-counter-expiring-de-1280')
  })

  test('AUT-1885: WHEN the last request is decided THEN the counter disappears without a reload and the card shows the empty state', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, { items: [{ ...REQUEST, holdExpiresAt: inHours(10) }] })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/workshop/booking-requests')
    const badge = page.getByTestId('booking-requests-open-count')
    await expect(badge).toHaveText('1')
    const card = page.getByTestId('booking-request-card')
    await card.getByRole('button', { name: de.accept }).click()
    await page.getByRole('dialog').getByRole('button', { name: de.acceptConfirm }).click()
    await expect(page.getByText(de.empty)).toBeVisible()
    await expect(badge).toHaveCount(0)
    await attach(page, testInfo, 'booking-requests-counter-cleared-de-1280')
    await page.goto('/dashboard')
    await expect(page.getByTestId('booking-requests-dashboard-count')).toHaveText('0')
    await expect(page.getByText(/Läuft ab/)).toHaveCount(0)
    await attach(page, testInfo, 'booking-requests-dashboard-empty-de-1280')
  })

  test('AUT-1885: WHEN a mechanic or a disabled tenant opens the dashboard THEN neither counter nor card is offered', async ({ page }, testInfo) => {
    const summaryCalls: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/api/online-booking/requests/summary')) summaryCalls.push(request.url())
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const flags of [{ enabled: true, role: 'TECH' }, { enabled: false, role: 'SALES' }]) {
      await setFlags(page, flags)
      await mockRequests(page)
      await page.goto('/dashboard')
      await page.waitForLoadState('networkidle')
      await expect(page.getByTestId('booking-requests-open-count')).toHaveCount(0)
      await expect(page.getByRole('link', { name: de.dashboardTitle })).toHaveCount(0)
      await attach(page, testInfo, `booking-requests-counter-hidden-${flags.role.toLowerCase()}-de-1280`)
    }
    expect(summaryCalls).toEqual([])
  })

  test('AUT-1885: WHEN the UI language is English THEN counter label and card are translated', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language: 'en' })
    await mockRequests(page, { items: [{ ...REQUEST, holdExpiresAt: inHours(10) }] })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/dashboard')
    await expect(page.getByRole('link', { name: en.dashboardTitle })).toBeVisible()
    await expect(page.getByTestId('booking-requests-open-count')).toHaveAccessibleName('1 open booking request')
    await attach(page, testInfo, 'booking-requests-counter-dashboard-en-1280')
  })
})
