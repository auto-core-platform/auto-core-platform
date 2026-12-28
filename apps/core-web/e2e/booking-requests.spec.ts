import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { heightOf } from './utils/height-of'
import { trackRequests } from './utils/settled-requests'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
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
  plateHolderName?: string | null
  openOrder?: {
    id: string
    orderNumber: string
    scheduledStartAt: string | null
    separateAllowed: boolean
    customerName?: string | null
    requesterMatches?: boolean
  } | null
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

/** The browser clock of every test: a day before the fixture hold ends, so its card stays open whatever day CI runs. */
const SPEC_NOW = '2026-12-08T09:00:00.000Z'

const ORDER_NUMBER = 'WO-2026-0010'

type MockMatch = {
  customerStatus: 'MATCHED' | 'CANDIDATES' | 'NEW'
  customer: MockCustomer | null
  candidates: MockCustomer[]
  vehicleStatus: 'KNOWN' | 'OTHER_OWNER' | 'NEW'
  vehicle: { id: string; plate: string | null; label: string | null; customerId: string | null; ownerName: string | null } | null
}
type MockCustomer = { id: string; firstName: string; lastName: string; email: string | null; phone: string | null; blockLevel: string }

const ERIKA: MockCustomer = { id: 'cust-1', firstName: 'Erika', lastName: 'Muster', email: 'erika@example.com', phone: null, blockLevel: 'NONE' }
const EXACT_MATCH: MockMatch = {
  customerStatus: 'MATCHED',
  customer: ERIKA,
  candidates: [],
  vehicleStatus: 'KNOWN',
  vehicle: { id: 'veh-1', plate: 'W 123 AB', label: 'VW Golf', customerId: 'cust-1', ownerName: 'Erika Muster' },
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
  vehicle: { id: 'veh-2', plate: 'W 123 AB', label: 'VW Golf', customerId: 'cust-9', ownerName: 'Max Mustermann' },
}

const SIZES = [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
] as const

async function setFlags(
  page: Page,
  flags: { enabled: boolean; role?: string; language?: 'de' | 'en' },
  options: { fixedClock?: boolean } = {},
) {
  if (options.fixedClock ?? true) await page.clock.setFixedTime(new Date(SPEC_NOW))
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
      plateHolderName: options.match?.vehicleStatus === 'OTHER_OWNER' ? options.match.vehicle?.ownerName : null,
      ...item,
      // AUT-3816: a mocked order belongs to the requester unless the test says otherwise.
      ...(item.openOrder ? { openOrder: { customerName: item.customerName, requesterMatches: true, ...item.openOrder } } : {}),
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
async function settledToast(page: Page, actionLabel: string = de.openOrder.replace('{{number}}', ORDER_NUMBER)) {
  const toast = page.locator('[data-sonner-toast][data-mounted="true"]').first()
  await expect(toast).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: actionLabel })).toBeInViewport({ ratio: 1 })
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
    const decisions = await mockRequests(page, { items: [{ ...REQUEST, phone: '+43 676 1234567' }] })
    const { consoleErrors, failedResponses } = collectErrors(page)

    await test.step('card shows tel/mailto links and the bay', async () => {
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

    await test.step('accept a held request and see it leave the list', async () => {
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
        // AUT-2522: the request label (customer · vehicle) stands once in the dialog header.
        await expect(dialog.getByText(/^Erika Muster · W 123 AB · /)).toHaveCount(1)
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
  })

  test('AUT-1888: WHEN an advisor rejects THEN the button stays locked until a reason is chosen, the preview shows the mail and the note is sent', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, {
      decision: { status: 200, body: { requestId: REQUEST.id, status: 'REJECTED', orderId: null, orderNumber: null } },
    })
    const { consoleErrors, failedResponses } = collectErrors(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.reset()
      decisions.length = 0
      await page.goto('/workshop/booking-requests')
      await page.getByTestId('booking-request-card').getByRole('button', { name: de.reject }).click()
      const dialog = page.getByRole('dialog')
      const confirm = dialog.getByRole('button', { name: de.rejectConfirm })
      await expect(confirm).toBeDisabled()
      await expect(dialog.getByTestId('booking-reject-preview')).toHaveCount(0)
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-reject-locked-de-${width}`)

      await dialog.getByRole('combobox').click()
      await page.getByRole('option', { name: de.reasons.OTHER }).click()
      await expect(confirm).toBeDisabled()
      await expect(dialog.getByTestId('booking-reject-preview')).toContainText(de.previewReasons.OTHER)
      await dialog.getByRole('textbox').fill('  Reifenwechsel nur mit eingelagerten Reifen, bitte melden.  ')
      await expect(confirm).toBeEnabled()
      await expect(dialog.getByTestId('booking-reject-preview')).toContainText('Reifenwechsel nur mit eingelagerten Reifen')
      await expectNoOverflow(page)
      if (width === 375) await expectTapTarget(confirm)
      await attach(page, testInfo, `booking-reject-preview-note-de-${width}`)

      await confirm.click()
      await expect(page.getByText(de.empty)).toBeVisible()
      expect(decisions[0]?.url).toContain('/requests/req-1/reject')
      expect(decisions[0]?.body).toEqual({
        reason: 'OTHER',
        note: 'Reifenwechsel nur mit eingelagerten Reifen, bitte melden.',
      })
    }
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('AUT-2526: WHEN "Anfrage ablehnen" opens THEN the required "Grund" has the focus and the star', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, {
      decision: { status: 200, body: { requestId: REQUEST.id, status: 'REJECTED', orderId: null, orderNumber: null } },
    })
    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByTestId('booking-request-card').getByRole('button', { name: de.reject }).click()
      const dialog = page.getByRole('dialog')
      const reason = dialog.getByRole('combobox')
      await expect(reason).toBeFocused()
      await expect(reason).toHaveAttribute('aria-required', 'true')
      await expect(dialog.locator('label[for="booking-request-reason"]')).toHaveText(de.reason)
      await expect(dialog.getByRole('textbox')).not.toBeFocused()
      await attach(page, testInfo, `booking-reject-reason-focused-de-${width}`)
      await page.keyboard.press('Escape')
    }
  })

  test('AUT-1888: WHEN the server rejects a missing note with 400 THEN the localized error shows and the request stays', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language: 'en' })
    await mockRequests(page, {
      decision: {
        status: 400,
        body: { statusCode: 400, code: 'ONLINE_BOOKING_REJECT_NOTE_REQUIRED', message: 'Note required' },
      },
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/booking-requests')
    await page.getByRole('button', { name: en.reject }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: en.reasons.CONTACT_US }).click()
    await dialog.getByRole('button', { name: en.rejectConfirm }).click()
    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toContainText(enErrors.codes.ONLINE_BOOKING_REJECT_NOTE_REQUIRED)
    await expect(toast).toHaveCSS('opacity', '1')
    await attach(page, testInfo, 'booking-reject-note-required-error-en-375')
  })

  for (const { language, copy, width, height } of [
    { language: 'de', copy: de, width: 1280, height: 800 },
    { language: 'en', copy: en, width: 375, height: 667 },
  ] as const) {
  test(`WHEN the accepted toast action is used THEN it names the real order number and the order opens (${language}, ${width})`, async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language })
    await page.setViewportSize({ width, height })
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
    const actionLabel = copy.openOrder.replace('{{number}}', ORDER_NUMBER)
    await page.getByTestId('booking-request-card').getByRole('button', { name: copy.accept }).click()
    await page.getByRole('dialog').getByRole('button', { name: copy.acceptConfirm }).click()
    await settledToast(page, actionLabel)
    await expect(page.locator('[data-sonner-toast]').first()).not.toContainText('{{')
    await attach(page, testInfo, `booking-requests-accepted-toast-action-${language}-${width}`)
    await page.getByRole('button', { name: actionLabel }).click()
    await expect(page).toHaveURL(/\/workshop\/orders\/order-1$/)
    // Content only the loaded order page renders (the toast is gone after the action and sits outside main).
    await expect(page).toHaveTitle(new RegExp(ORDER_NUMBER))
    await expect(page.getByRole('main').getByText(ORDER_NUMBER).first()).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    await attach(page, testInfo, `booking-requests-toast-action-order-${language}-${width}`)
  })
  }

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
      const holder = de.plateHolder.replace('{{plate}}', 'W 123 AB').replace('{{owner}}', 'Max Mustermann')
      await expect(card).toContainText(holder)
      await card.getByRole('button', { name: de.accept }).click()
      const dialog = page.getByRole('dialog')
      const picker = dialog.getByTestId('booking-request-candidates')
      await expect(picker).toContainText('Susi Sorglos')
      await expect(picker).toContainText(de.candidateBlocked)
      await expect(dialog.getByTestId('booking-request-vehicle')).toContainText(de.ownerOther)
      await expect(dialog.getByTestId('booking-request-vehicle')).toContainText(holder)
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

  test('AUT-3779: WHEN another person books with a known e-mail THEN the dialog names the difference and accepts a new customer', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { items: [{ ...REQUEST, customerName: 'Petra Muster' }] })
    const { consoleErrors, failedResponses } = collectErrors(page)
    await page.setViewportSize(SIZES[1])
    await page.goto('/workshop/booking-requests')
    await page.getByTestId('booking-request-card').getByRole('button', { name: de.accept }).click()
    const dialog = page.getByRole('dialog')
    const picker = dialog.getByTestId('booking-request-candidates')
    await expect(picker).toContainText(de.nameDiffers.replace('{{name}}', 'Petra Muster'))
    await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: de.acceptConfirm })).toBeDisabled()
    await expectNoOverflow(page)
    await attach(page, testInfo, 'booking-requests-name-differs-de-375')

    await picker.getByRole('radio', { name: de.createNew }).check()
    await dialog.getByTestId('booking-request-vehicle').getByRole('radio', { name: /W 123 AB/ }).check()
    await dialog.getByRole('button', { name: de.acceptConfirm }).click()
    await expect(page.getByText(de.empty)).toBeVisible()
    expect(decisions[0]?.body).toEqual({ createCustomer: true, vehicleId: 'veh-1' })
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('WHEN a single-word name is accepted as new company THEN the checkbox is offered and accept sends newCustomerCompany', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { match: NEW_MATCH, items: [{ ...REQUEST, customerName: 'Schmidt', email: 'office@schmidt-bau.at' }] })
    const { consoleErrors, failedResponses } = collectErrors(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      decisions.length = 0
      decisions.reset()
      await page.goto('/workshop/booking-requests')
      await page.getByTestId('booking-request-card').getByRole('button', { name: de.accept }).click()
      const dialog = page.getByRole('dialog')
      const company = dialog.getByRole('checkbox', { name: de.newCustomerCompany })
      await expect(company).not.toBeChecked()
      await company.check()
      await expectNoOverflow(page)
      if (width === 375) await expectTapTarget(dialog.getByText(de.newCustomerCompany))
      await attach(page, testInfo, `booking-requests-new-company-de-${width}`)
      await dialog.getByRole('button', { name: de.acceptConfirm }).click()
      await expect(page.getByText(de.empty)).toBeVisible()
      expect(decisions[0]?.body).toEqual({ newCustomerCompany: true })
    }
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('AUT-3807: WHEN a new customer\'s mistyped name is corrected in the accept dialog THEN accept sends the correction', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { match: NEW_MATCH, items: [{ ...REQUEST, customerName: 'Erika Mustr', phone: '0660 111111' }] })
    const { consoleErrors, failedResponses } = collectErrors(page)
    await page.goto('/workshop/booking-requests')
    await page.getByTestId('booking-request-card').getByRole('button', { name: de.accept }).click()
    const dialog = page.getByRole('dialog')
    const confirm = dialog.getByRole('button', { name: de.acceptConfirm })
    await expect(confirm).toBeFocused()

    const lastName = dialog.getByLabel(de.newRecord.lastName)
    await expect(lastName).toHaveValue('Mustr')
    await expectTapTarget(lastName)
    await lastName.fill('Muster')
    await lastName.scrollIntoViewIfNeeded()
    await expectNoOverflow(page)
    await attach(page, testInfo, 'booking-requests-new-record-fields-de-375')
    await confirm.click()

    await expect(page.getByText(de.empty)).toBeVisible()
    expect(decisions[0]?.body).toEqual({ newCustomer: { lastName: 'Muster' } })
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('WHEN a company name with a legal form is accepted THEN the company checkbox is preticked and accept sends newCustomerCompany', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const decisions = await mockRequests(page, { match: NEW_MATCH, items: [{ ...REQUEST, customerName: 'Elektro Huber GmbH' }] })
    const { consoleErrors, failedResponses } = collectErrors(page)

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/booking-requests')
    await page.getByTestId('booking-request-card').getByRole('button', { name: de.accept }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('checkbox', { name: de.newCustomerCompany })).toBeChecked()
    await attach(page, testInfo, 'booking-requests-company-preticked-de-375')
    await dialog.getByRole('button', { name: de.acceptConfirm }).click()
    await expect(page.getByText(de.empty)).toBeVisible()
    expect(decisions[0]?.body).toEqual({ newCustomerCompany: true })
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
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
      attached: false,
      decidedByName: 'Anna Berger',
    }
    const accepted = { ...rejected, id: 'req-2', customerName: 'Lena Huber-Schmid', plate: 'W 777 LH', status: 'ACCEPTED', reason: null, orderId: 'order-7', orderNumber: 'WO-7' }
    const lapsed = { ...rejected, id: 'req-3', customerName: 'Max Abgelaufen', plate: 'G 55 XY', status: 'EXPIRED', reason: 'EXPIRED', decidedByName: null }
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
      await expect(cards.first().getByTestId('booking-request-decided')).toContainText('von Anna Berger')
      await expect(cards.nth(2).getByTestId('booking-request-decided')).not.toContainText('von ')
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

  test('AUT-1896: WHEN loading the requests fails (500) THEN the error offers "Erneut versuchen" and the retry shows the list', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page)
    const { consoleErrors, failedResponses } = collectErrors(page)
    let failing = true
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests'), async (route) => {
      if (failing) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
        return
      }
      await route.fallback()
    })

    for (const { width, height } of SIZES) {
      failing = true
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      const alert = page.getByRole('alert').filter({ hasText: deWorkshop.bookingRequests.loadFailed })
      await expect(alert).toBeVisible()
      await expect(page.getByText(deWorkshop.bookingRequests.empty)).toHaveCount(0)
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-load-error-de-${width}`)
      failing = false
      await alert.getByRole('button', { name: 'Erneut versuchen' }).click()
      await expect(page.getByTestId('booking-request-card')).toHaveCount(1)
      await expect(alert).toHaveCount(0)
      // Only the intentional 500s of the failing list call; the retry adds none.
      const failedBeforeRetry = failedResponses.length
      await page.reload()
      await expect(page.getByTestId('booking-request-card')).toHaveCount(1)
      expect(failedResponses).toHaveLength(failedBeforeRetry)
    }
    expect(failedResponses.length).toBeGreaterThan(0)
    expect(failedResponses.every((status) => status === 500)).toBe(true)
    expect(consoleErrors).toEqual([])
  })

  test('AUT-1896: WHEN there are no open requests THEN the empty state copies the booking link and links to the history', async ({ page, context }, testInfo) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, { items: [] })
    const { consoleErrors, failedResponses } = collectErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/settings'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ enabled: true, publicSlug: 'autohaus-test', siteName: 'Graz' }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/history'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], nextCursor: null }) })
    })

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await expect(page.getByText(deWorkshop.bookingRequests.empty)).toBeVisible()
      const copy = page.getByRole('button', { name: deWorkshop.bookingRequests.copyLink })
      await expect(copy).toBeVisible()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-empty-de-${width}`)
      await copy.click()
      await expect(page.getByText(deWorkshop.bookingRequests.linkCopied).first()).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/book\/autohaus-test$/)
    }
    await page.getByRole('button', { name: deWorkshop.bookingRequests.viewHistory }).click()
    await expect(page).toHaveURL(/tab=done/)
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('WHEN the slot was taken (409) THEN the translated error shows and the list refetches', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES', language: 'en' })
    await mockFreeSlots(page, [FREE_SLOT])
    const mock = await mockRequests(page, {
      decision: {
        status: 409,
        body: { statusCode: 409, code: 'ONLINE_BOOKING_SLOT_TAKEN', message: 'Slot taken' },
      },
    })

    await test.step('accept: slot taken (409) refetches the list', async () => {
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

    await test.step('reschedule: slot taken meanwhile (409) keeps the request', async () => {
      for (const { width, height } of SIZES) {
        await page.setViewportSize({ width, height })
        const listCallsBefore = mock.listCalls()
        await page.goto('/workshop/booking-requests')
        await page.getByRole('button', { name: en.reschedule }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByTestId('booking-request-slots').getByRole('radio').check()
        await dialog.getByRole('button', { name: en.rescheduleConfirm }).click()
        const toast = page.locator('[data-sonner-toast]').first()
        await expect(toast).toContainText(enErrors.codes.ONLINE_BOOKING_SLOT_TAKEN)
        await expect(toast).toHaveCSS('opacity', '1')
        await expect.poll(() => mock.listCalls()).toBeGreaterThanOrEqual(listCallsBefore + 2)
        await expect(page.getByTestId('booking-request-card')).toBeVisible()
        await expectNoOverflow(page)
        await attach(page, testInfo, `booking-requests-reschedule-slot-taken-en-${width}`)
      }
    })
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
      if (width === 375) await expect.poll(heightOf(slot.locator('xpath=ancestor::label'))).toBeGreaterThanOrEqual(44)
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

  test('AUT-3816: WHEN a stranger uses the plate of a car in work THEN adding names both people and needs a tick', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setFlags(page, { enabled: true, role: 'SALES' })
    const openOrder = {
      id: 'order-1',
      orderNumber: ORDER_NUMBER,
      scheduledStartAt: '2026-12-08T07:00:00.000Z',
      separateAllowed: false,
      customerName: 'Elisabeth Wagner',
      requesterMatches: false,
    }
    const decisions = await mockRequests(page, { items: [{ ...REQUEST, customerName: 'Egon Fremd', openOrder }] })
    const { consoleErrors, failedResponses } = collectErrors(page)

    await page.goto('/workshop/booking-requests')
    await page.getByRole('button', { name: de.attach }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(
      de.attachOtherPerson.replace('{{customer}}', 'Elisabeth Wagner').replace('{{requester}}', 'Egon Fremd'),
    )
    const confirm = dialog.getByRole('button', { name: de.attachConfirm })
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByText(de.attachOtherReason)).toBeVisible()
    await expectNoOverflow(page)
    await attach(page, testInfo, 'booking-requests-attach-other-person-de-375')

    await dialog.getByRole('checkbox', { name: de.attachOtherConfirm }).check()
    await confirm.click()
    await expect.poll(() => decisions.length).toBe(1)
    expect(decisions[0].body).toEqual({ attachToOrderId: 'order-1', confirmOtherRequester: true })
    await expect(dialog).toBeHidden()
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('WHEN a mechanic opens the page THEN the office-access notice shows and no decision buttons are offered', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'TECH' })
    await mockRequests(page)

    await test.step('mechanic: no reschedule button', async () => {
      await page.goto('/workshop/booking-requests')
      await expect(page.getByRole('heading', { name: deWorkshop.mechanic.accessDenied.title })).toBeVisible()
      await expect(page.getByRole('button', { name: de.reschedule })).toHaveCount(0)
      await attach(page, testInfo, 'booking-requests-reschedule-mechanic-de-1280')
    })

    await test.step('mechanic: office-access notice without decision buttons', async () => {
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
  })

  test('AUT-3782: WHEN online booking is off THEN only the decided requests show and a Sperrvermerk can be set', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: false, role: 'SALES' })
    const mock = await mockRequests(page)
    const decided = {
      id: 'h-1',
      customerName: 'Lena Huber',
      email: 'lena@example.com',
      plate: 'W 777 LH',
      vehicleLabel: null,
      appointmentTypeName: 'Service',
      status: 'REJECTED',
      reason: 'NO_CAPACITY',
      slotStartAt: '2026-09-11T09:00:00.000Z',
      requestedStartAt: null,
      decidedAt: '2026-09-09T08:00:00.000Z',
      orderId: null,
      orderNumber: null,
      attached: false,
      decidedByName: 'Anna Berger',
      anonymized: false,
    }
    let held = false
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/history'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [{ ...decided, retentionHold: held }], nextCursor: null, expiredThisWeek: 0 }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/online-booking\/requests\/h-1\/retention-hold$/), (route) => {
      held = (route.request().postDataJSON() as { hold: boolean }).hold
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ requestId: 'h-1', retentionHold: held }) })
    })
    const { consoleErrors, failedResponses } = collectErrors(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      held = false
      await page.goto('/dashboard')
      await expect(page.locator('a[href="/workshop/booking-requests"]')).toHaveCount(0)
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-history-card')
      await expect(card).toContainText('Lena Huber')
      await expect(page.getByRole('tab', { name: de.tabDone })).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('tab', { name: de.tabOpen })).toHaveCount(0)
      const add = card.getByRole('button', { name: de.holdAdd })
      if (width === 375) await expectTapTarget(add)
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-flag-off-de-${width}`)

      await add.click()
      await expect(card.getByText(de.holdBadge, { exact: true })).toBeVisible()
      await expect(card.getByRole('button', { name: de.holdLift })).toBeVisible()
      await card.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `booking-requests-flag-off-hold-set-de-${width}`)
    }
    expect(mock.listCalls()).toBe(0)
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('WHEN a role without the request permission opens the page with online booking off THEN it is not found', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: false, role: 'ACCOUNTING' })
    await mockRequests(page)

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await expect(page.getByRole('heading', { name: deNav.routeTitles.notFound })).toBeVisible()
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-flag-off-not-found-de-${width}`)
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
      if (width === 375) await expect.poll(heightOf(search)).toBeGreaterThanOrEqual(44)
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
    const requestsSettled = trackRequests(page)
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

    await test.step('Cmd+K reaches the booking requests page', async () => {
      for (const { width, height } of SIZES) {
        await requestsSettled()
        await page.setViewportSize({ width, height })
        await page.goto('/dashboard')
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
        await page.keyboard.press('ControlOrMeta+k')
        const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
        await expect(input).toBeVisible()
        // Leaving the palette while the search still runs would cancel it.
        const searched = page.waitForResponse(/\/api\/search\/stream/)
        await input.fill(deNav.modules.workshopBookingRequests)
        await (await searched).finished()
        const option = page.getByRole('option', { name: new RegExp(deNav.modules.workshopBookingRequests) })
        await expect(option.first()).toBeVisible()
        await attach(page, testInfo, `booking-requests-cmdk-de-${width}`)
        await requestsSettled()
        await option.first().click()
        await expect(page).toHaveURL(/\/workshop\/booking-requests/)
        await expect(page.getByTestId('booking-request-card')).toBeVisible()
      }
    })

    await test.step('Cmd+K plate hit opens the filtered page', async () => {
      for (const { width, height } of SIZES) {
        await requestsSettled()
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
        await requestsSettled()
        await option.click()
        await expect(page).toHaveURL(/\/workshop\/booking-requests\?q=IL-4WD1/)
        await expect(page.getByTestId('booking-request-card')).toContainText('Anna Alpin')
        await expect(page.getByTestId('booking-requests-open-search')).toHaveValue('IL-4WD1')
        await attach(page, testInfo, `booking-requests-cmdk-opened-de-${width}`)
      }
      expect(errors).toEqual([])
    })
  })

  test('WHEN a customer has an open request THEN the customer detail links it with accept and reject, without console errors', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page)
    const errors = collectFlowErrors(page, BOOKING_FLOW_API)
    const requestsSettled = trackRequests(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-erika'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: 'cust-erika', first_name: 'Erika', last_name: 'Muster', email: 'Erika@Example.com' })),
      }),
    )

    for (const { width, height } of SIZES) {
      await requestsSettled()
      await page.setViewportSize({ width, height })
      await page.goto('/customers/cust-erika')
      const hint = page.getByTestId('open-booking-requests-hint')
      await expect(hint).toBeVisible()
      await expect(hint).toContainText(de.openHint.split('{{')[0])
      if (width === 375) await expectTapTarget(hint.getByRole('link', { name: de.accept }))
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-customer-hint-de-${width}`)

      await requestsSettled()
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

  test('AUT-1893: WHEN holds differ THEN only the card under 4 h shows the remaining time (red), sorted by expiry, with weekday and one date', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const at = (hours: number) => new Date(Date.parse(SPEC_NOW) + hours * 3_600_000).toISOString()
    await mockRequests(page, {
      items: [
        { ...REQUEST, id: 'req-late', customerName: 'Spaet Kunde', holdExpiresAt: at(10) },
        { ...REQUEST, id: 'req-soon', customerName: 'Bald Kunde', holdExpiresAt: at(2.25) },
      ],
    })
    const { consoleErrors, failedResponses } = collectErrors(page)
    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      const cards = page.getByTestId('booking-request-card')
      await expect(cards).toHaveCount(2)
      await expect(cards.first()).toContainText('Bald Kunde')
      await expect(cards.first()).toContainText(de.expiresIn.replace('{{duration}}', '2 h 15 min'))
      await expect(cards.first().locator('[data-urgent="true"]')).toBeVisible()
      await expect(cards.last()).not.toContainText(de.expiresIn.replace('{{duration}}', '10 h'))
      await expect(cards.last()).not.toContainText('Läuft in')
      await expect(cards.last().locator('[data-urgent="true"]')).toHaveCount(0)
      await expect(cards.first()).toContainText(/Do\.?, 10\.12\., 10:00–11:00/)
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-remaining-urgent-de-${width}`)
    }
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('AUT-1893: WHEN a hold runs out while the page is open THEN the card is greyed with "Abgelaufen" and offers no accept', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' }, { fixedClock: false })
    await page.clock.install({ time: new Date(SPEC_NOW) })
    const soon = new Date(Date.parse(SPEC_NOW) + 10 * 60_000).toISOString()
    await mockRequests(page, { items: [{ ...REQUEST, holdExpiresAt: soon }] })
    const { consoleErrors, failedResponses } = collectErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/workshop/booking-requests')
    const card = page.getByTestId('booking-request-card')
    await expect(card.getByRole('button', { name: de.accept })).toBeVisible()
    await page.clock.fastForward('15:00')
    await expect(card).toHaveAttribute('data-expired', 'true')
    await expect(card).toContainText(de.expired)
    await expect(card.getByRole('button', { name: de.accept })).toHaveCount(0)
    await expect(card.getByRole('button', { name: de.reject })).toHaveCount(0)
    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await expectNoOverflow(page)
      await attach(page, testInfo, `booking-requests-expired-greyed-de-${width}`)
    }
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('AUT-1893: WHEN a colleague accepted or the hold expired THEN the 409 names the reason, with an order link', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const mock = await mockRequests(page, {
      decisionSequence: [
        {
          status: 409,
          body: { statusCode: 409, code: 'ONLINE_BOOKING_REQUEST_ACCEPTED', message: 'accepted', orderId: 'order-77', orderNumber: 'WO-2026-0077' },
        },
        { status: 409, body: { statusCode: 409, code: 'ONLINE_BOOKING_REQUEST_EXPIRED', message: 'expired' } },
      ],
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/workshop/booking-requests')
    await page.getByRole('button', { name: de.accept }).click()
    await page.getByRole('dialog').getByRole('button', { name: de.acceptConfirm }).click()
    const toast = page.locator('[data-sonner-toast]').first()
    await expect(toast).toContainText('WO-2026-0077')
    await expect(toast.getByRole('button', { name: de.openOrderAction })).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await attach(page, testInfo, 'booking-requests-409-accepted-order-link-de-1280')

    // The first toast leaves before the second decision, so the screenshot shows only the expired reason.
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(() => mock.listCalls()).toBeGreaterThanOrEqual(2)
    await page.getByRole('button', { name: de.accept }).click()
    await page.getByRole('dialog').getByRole('button', { name: de.acceptConfirm }).click()
    const expiredToast = page.locator('[data-sonner-toast]').first()
    await expect(expiredToast).toContainText(deErrors.codes.ONLINE_BOOKING_REQUEST_EXPIRED)
    await expect(expiredToast).toBeInViewport({ ratio: 1 })
    await expect(expiredToast).toHaveCSS('opacity', '1')
    await attach(page, testInfo, 'booking-requests-409-expired-de-1280')
  })
  for (const { language, copy, width, height } of [
    { language: 'de', copy: de, width: 1280, height: 800 },
    { language: 'en', copy: en, width: 375, height: 812 },
  ] as const) {
    test(`AUT-2330: WHEN the plate belongs to another customer (409) THEN the dialog stays open, names the owner and "use this vehicle" accepts (${language})`, async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true, role: 'SALES', language })
      const decisions = await mockRequests(page, {
        decisionSequence: [
          {
            status: 409,
            body: {
              statusCode: 409,
              code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH',
              message: 'A vehicle with this plate belongs to another customer.',
              vehicle: { id: 'veh-7', plate: 'W 123 AB', label: 'VW Golf VII', ownerName: 'Max Mustermann' },
            },
          },
          { status: 200, body: { requestId: REQUEST.id, status: 'ACCEPTED', orderId: 'order-1', orderNumber: ORDER_NUMBER } },
        ],
      })
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByRole('button', { name: copy.accept }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: copy.acceptConfirm }).click()
      const notice = dialog.getByTestId('booking-request-owner-conflict')
      await expect(notice).toContainText('Max Mustermann')
      await expect(notice).toContainText('W 123 AB')
      await expectNoOverflow(page)
      const use = notice.getByRole('button', { name: copy.useVehicle })
      await expectTapTarget(use)
      await attach(page, testInfo, `booking-requests-owner-conflict-${language}-${width}`)

      await use.click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(decisions[1]?.body).toEqual({ customerId: 'cust-1', vehicleId: 'veh-7' })
      await attach(page, testInfo, `booking-requests-owner-conflict-accepted-${language}-${width}`)
    })
  }

  for (const { language, copy, width, height } of [
    { language: 'de', copy: de, width: 1280, height: 800 },
    { language: 'de', copy: de, width: 375, height: 812 },
    { language: 'en', copy: en, width: 375, height: 812 },
  ] as const) {
    test(`AUT-3776: WHEN the open order is on another day THEN the request is accepted as its own appointment (${language}, ${width})`, async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true, role: 'SALES', language })
      const decisions = await mockRequests(page, {
        items: [{ ...REQUEST, openOrder: { id: 'order-9', orderNumber: 'WO-2026-0070', scheduledStartAt: SPEC_NOW, separateAllowed: true } }],
      })
      const { consoleErrors, failedResponses } = collectErrors(page)
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      const card = page.getByTestId('booking-request-card')
      await expect(card.getByTestId('booking-request-open-order')).toContainText('WO-2026-0070')
      for (const name of [copy.acceptSeparate, copy.attach, copy.reschedule, copy.reject]) {
        const button = card.getByRole('button', { name })
        await expect(button).toBeVisible()
        if (width === 375) await expectTapTarget(button)
      }
      await expectNoOverflow(page)
      await attach(page, testInfo, `aut-3776-card-other-day-${language}-${width}`)

      await card.getByRole('button', { name: copy.acceptSeparate }).click()
      await page.getByRole('dialog').getByRole('button', { name: copy.acceptConfirm }).click()
      await expect(page.getByText(copy.empty)).toBeVisible()
      await settledToast(page, copy.openOrder.replace('{{number}}', ORDER_NUMBER))
      expect(decisions[0]?.body).toEqual({ customerId: 'cust-1', vehicleId: 'veh-1' })
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])
      await attach(page, testInfo, `aut-3776-accepted-own-appointment-${language}-${width}`)
    })
  }

  test('AUT-3776: WHEN the open order is on the requested day THEN only adding to the order and rejecting are offered', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, {
      items: [{ ...REQUEST, openOrder: { id: 'order-9', orderNumber: ORDER_NUMBER, scheduledStartAt: REQUEST.slotStartAt, separateAllowed: false } }],
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/booking-requests')
    const card = page.getByTestId('booking-request-card')
    await expect(card.getByRole('button', { name: de.attach })).toBeVisible()
    await expect(card.getByRole('button', { name: de.reject })).toBeVisible()
    await expect(card.getByRole('button', { name: de.acceptSeparate })).toHaveCount(0)
    await expect(card.getByRole('button', { name: de.reschedule })).toHaveCount(0)
    await expectNoOverflow(page)
    await attach(page, testInfo, 'aut-3776-card-same-day-de-375')
  })

  test('AUT-3776: WHEN the separate appointment is refused with 409 THEN the error links the order and the request stays', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockRequests(page, {
      items: [{ ...REQUEST, openOrder: { id: 'order-9', orderNumber: ORDER_NUMBER, scheduledStartAt: SPEC_NOW, separateAllowed: true } }],
      decision: { status: 409, body: { statusCode: 409, code: 'VEHICLE_HAS_ACTIVE_ORDER', message: 'x', orderId: 'order-9', orderNumber: ORDER_NUMBER } },
    })
    await page.goto('/workshop/booking-requests')
    await page.getByRole('button', { name: de.acceptSeparate }).click()
    await page.getByRole('dialog').getByRole('button', { name: de.acceptConfirm }).click()
    await settledToast(page, de.openOrderAction)
    await expect(page.getByTestId('booking-request-card')).toBeVisible()
    await attach(page, testInfo, 'aut-3776-refused-409-de-1280')
  })

  test('AUT-2713: WHEN the add-to-order dialog opens THEN one line names the order slot and the released wish slot', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const orderStart = '2026-12-07T09:00:00.000Z'
    const decisions = await mockRequests(page, {
      items: [{ ...REQUEST, openOrder: { id: 'order-9', orderNumber: ORDER_NUMBER, scheduledStartAt: orderStart, separateAllowed: false } }],
    })
    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests')
      await page.getByRole('button', { name: de.attach }).click()
      const dialog = page.getByRole('dialog')
      const line = dialog.getByTestId('booking-request-attach-release')
      await expect(line).toHaveCount(1)
      const text = (await line.textContent()) ?? ''
      expect(text).toMatch(/^Auftrag behält Termin .+, Wunschtermin .+ wird freigegeben\.$/)
      expect(text).not.toContain('{{')
      await expectNoOverflow(page)
      await attach(page, testInfo, `aut-2713-attach-dialog-release-de-${width}`)
      expect(decisions).toHaveLength(0)
    }
  })

  for (const { language, copy } of [
    { language: 'de', copy: de },
    { language: 'en', copy: en },
  ] as const) {
    test(`AUT-3791: WHEN the advisor books another time THEN done shows the requested and the new time (${language})`, async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true, role: 'SALES', language })
      await mockRequests(page)
      await mockFreeSlots(page, [FREE_SLOT])
      const moved = {
        id: REQUEST.id,
        customerName: REQUEST.customerName,
        email: REQUEST.email,
        plate: REQUEST.plate,
        vehicleLabel: REQUEST.vehicleLabel,
        appointmentTypeName: REQUEST.appointmentTypeName,
        slotStartAt: FREE_SLOT.startAt,
        requestedStartAt: REQUEST.slotStartAt,
        status: 'ACCEPTED',
        reason: null,
        decidedAt: SPEC_NOW,
        decidedByName: 'Anna Berger',
        orderId: 'order-1',
        orderNumber: ORDER_NUMBER,
        attached: false,
      }
      const kept = { ...moved, id: 'req-kept', customerName: 'Lena Huber-Schmid', requestedStartAt: null }
      await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/history'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items: [moved, kept], nextCursor: null, expiredThisWeek: 0 }),
        })
      })
      const { consoleErrors, failedResponses } = collectErrors(page)

      for (const { width, height } of SIZES) {
        await page.setViewportSize({ width, height })
        await page.goto('/workshop/booking-requests')
        // The first width decides the request; the mocked list stays empty afterwards.
        if (width === SIZES[0].width) {
          await page.getByTestId('booking-request-card').getByRole('button', { name: copy.reschedule }).click()
          const dialog = page.getByRole('dialog')
          await dialog.getByTestId('booking-request-slots').getByRole('radio').check()
          await dialog.getByRole('button', { name: copy.rescheduleConfirm }).click()
          await expect(dialog).toHaveCount(0)
        }
        await page.getByRole('tab', { name: copy.tabDone }).click()
        const cards = page.getByTestId('booking-request-history-card')
        await expect(cards).toHaveCount(2)
        const movedCard = cards.nth(0)
        await expect(movedCard.getByText(copy.slotRequested, { exact: true })).toBeVisible()
        await expect(movedCard.getByText(copy.slot, { exact: true })).toBeVisible()
        // Fixture dates: the requested day is the 10th, the booked one the 11th.
        await expect(movedCard).toContainText(/10\.12\.2026|10\/12\/2026|Dec 10|10 Dec/)
        await expect(movedCard).toContainText(/11\.12\.2026|11\/12\/2026|Dec 11|11 Dec/)
        await expect(cards.nth(1).getByText(copy.slotRequested, { exact: true })).toHaveCount(0)
        await expectNoOverflow(page)
        // The toast of the decision would cover the card.
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 })
        await attach(page, testInfo, `aut-3791-done-requested-slot-${language}-${width}`)
      }
      expect(consoleErrors).toEqual([])
      expect(failedResponses).toEqual([])
    })
  }

  test('AUT-2713: WHEN an attached request is shown under done THEN it reads "Wunschtermin (freigegeben)" with the order link, never "Termin"', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    const base = {
      email: 'erika@example.com',
      vehicleLabel: 'VW Golf',
      appointmentTypeName: '§57a-Begutachtung',
      slotStartAt: '2026-12-10T09:00:00.000Z',
      status: 'ACCEPTED',
      reason: null,
      decidedAt: '2026-12-09T08:30:00.000Z',
      decidedByName: 'Anna Berger',
    }
    const attachedItem = { ...base, id: 'req-a', customerName: 'Erika Muster', plate: 'W 123 AB', orderId: 'order-9', orderNumber: ORDER_NUMBER, attached: true }
    const createdItem = { ...base, id: 'req-b', customerName: 'Lena Huber-Schmid', plate: 'W 777 LH', orderId: 'order-7', orderNumber: 'WO-7', attached: false }
    await mockRequests(page, { items: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/history'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [attachedItem, createdItem], nextCursor: null, expiredThisWeek: 0 }),
      })
    })
    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/booking-requests?tab=done')
      const cards = page.getByTestId('booking-request-history-card')
      await expect(cards).toHaveCount(2)
      const attachedCard = cards.nth(0)
      await expect(attachedCard.getByText(de.slotReleased, { exact: true })).toBeVisible()
      await expect(attachedCard.getByText(de.slot, { exact: true })).toHaveCount(0)
      await expect(attachedCard.getByRole('link', { name: de.openOrder.replace('{{number}}', ORDER_NUMBER) })).toHaveAttribute('href', '/workshop/orders/order-9')
      await expect(cards.nth(1).getByText(de.slot, { exact: true })).toBeVisible()
      await expect(cards.nth(1).getByText(de.slotReleased, { exact: true })).toHaveCount(0)
      await expectNoOverflow(page)
      await attach(page, testInfo, `aut-2713-done-attached-de-${width}`)
    }
  })
})

for (const { language, copy, width, height } of [
  { language: 'de', copy: deWorkshop.bookingRequests, width: 1280, height: 800 },
  { language: 'de', copy: deWorkshop.bookingRequests, width: 375, height: 812 },
  { language: 'en', copy: enWorkshop.bookingRequests, width: 375, height: 812 },
] as const) {
  test(`AUT-3778: WHEN a known customer asks with a new number THEN it is saved to the customer only on an explicit tick (${language}, ${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await setFlags(page, { enabled: true, role: 'SALES', language })
    const decisions = await mockRequests(page, {
      items: [{ ...REQUEST, phone: '+43 699 11122233' }],
      match: { ...EXACT_MATCH, customer: { ...ERIKA, phone: '0664 1234567' } },
    })
    const { consoleErrors, failedResponses } = collectErrors(page)
    await page.goto('/workshop/booking-requests')

    const open = async () => {
      await page.getByTestId('booking-request-card').getByRole('button', { name: copy.accept }).click()
      return page.getByRole('dialog')
    }
    let dialog = await open()
    let box = dialog.getByRole('checkbox', { name: new RegExp(copy.savePhone) })
    await expect(box).not.toBeChecked()
    await expect(dialog.getByTestId('booking-request-save-phone')).toContainText('+43 699 11122233')
    await dialog.getByRole('button', { name: copy.acceptConfirm }).click()
    await expect(page.getByText(copy.empty)).toBeVisible()
    expect(decisions[0]?.body).toEqual({ customerId: 'cust-1', vehicleId: 'veh-1' })

    decisions.reset()
    await page.goto('/workshop/booking-requests')
    dialog = await open()
    box = dialog.getByRole('checkbox', { name: new RegExp(copy.savePhone) })
    await box.check()
    if (width === 375) await expectTapTarget(dialog.getByTestId('booking-request-save-phone').locator('label'))
    await expectNoOverflow(page)
    await attach(page, testInfo, `aut-3778-save-phone-ticked-${language}-${width}`)
    await dialog.getByRole('button', { name: copy.acceptConfirm }).click()
    await expect(page.getByText(copy.empty)).toBeVisible()
    expect(decisions[1]?.body).toEqual({ customerId: 'cust-1', vehicleId: 'veh-1', savePhoneToCustomer: true })
    expect(consoleErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })
}
