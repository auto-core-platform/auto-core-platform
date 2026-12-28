import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { Locator, Page, Request, Route, TestInfo } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

/**
 * Public booking page /book/<slug> (AUT-1154). The API is mocked the way the estimate approval specs mock theirs:
 * the backend contract itself (404 for flag off, no third-party data) is covered by the core-api e2e suites.
 * Every test runs without a login: no cookie, no Authorization header and no /api/auth call may happen.
 */

const SLUG = 'werkstatt-nord'
const TYPES = [
  { id: '00000000-0000-4000-8000-0000000000a1', name: 'Reifenwechsel', durationMinutes: 30 },
  { id: '00000000-0000-4000-8000-0000000000a2', name: 'Service', durationMinutes: 120 },
]
const PROFILE = {
  workshopName: 'Werkstatt Nord',
  addressStreet: 'Hauptstrasse 1',
  addressZip: '1010',
  addressCity: 'Wien',
  phone: '+43 1 234567',
  timezone: 'Europe/Vienna',
  maxDaysAhead: 42,
  minLeadHours: 24,
  holdTtlHours: 24,
  emailDeliveryAvailable: true,
  retention: { unverifiedDays: 7, decidedDays: 90 },
  appointmentTypes: TYPES,
}
const REQUEST_ID = '00000000-0000-4000-8000-0000000000c1'
const ALTCHA_SALT = 'e2e-salt?expires=4102444800'
const ALTCHA_NUMBER = 7

const VIEWPORTS = [
  { label: '375', width: 375, height: 800 },
  { label: '1280', width: 1280, height: 800 },
] as const

type MockOptions = {
  profileStatus?: number
  emailDeliveryAvailable?: boolean
  /** Overrides the profile phone; `null` = none maintained. */
  phone?: string | null
  slotCount?: number
  /** How many verify calls answer 409 ONLINE_BOOKING_SLOT_TAKEN before one succeeds. */
  slotTakenCount?: number
  verifyError?: { status: number; code: string }
  resendError?: { status: number; code: string }
  submitError?: { status: number; code: string; field_issues?: Array<{ field: string; code: string }> }
}

type MockState = {
  verifyCalls: Array<{ slotStartAt: string; key: string | undefined }>
  resendCalls: number
  submitCalls: number
  forbidden: string[]
  /** Every slots call: the calendar loads the whole window up front, in API-sized chunks. */
  slotsWindows: Array<{ from: string; to: string }>
}

function slotsFrom(from: string, count: number) {
  const base = new Date(from).getTime()
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(base + (index + 1) * 3_600_000)
    return { startAt: start.toISOString(), endAt: new Date(start.getTime() + 1_800_000).toISOString() }
  })
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockBookingApi(page: Page, options: MockOptions = {}): Promise<MockState> {
  const state: MockState = { verifyCalls: [], resendCalls: 0, submitCalls: 0, forbidden: [], slotsWindows: [] }
  let slotTakenLeft = options.slotTakenCount ?? 0
  let slotTakenServed = false
  const guard = (request: Request) => {
    const url = new URL(request.url())
    const headers = request.headers()
    if (url.pathname.startsWith('/api/auth') || headers.cookie || headers.authorization) {
      state.forbidden.push(`${request.method()} ${url.pathname}`)
    }
  }
  page.on('request', guard)

  await page.route('**/api/public/online-booking/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace(`/api/public/online-booking/${SLUG}`, '')
    if (!url.pathname.includes(`/${SLUG}`)) return json(route, 404, { code: 'ONLINE_BOOKING_NOT_FOUND' })
    if (path === '') {
      return options.profileStatus
        ? json(route, options.profileStatus, { code: 'ONLINE_BOOKING_NOT_FOUND' })
        : json(route, 200, {
            ...PROFILE,
            emailDeliveryAvailable: options.emailDeliveryAvailable ?? true,
            ...(options.phone === undefined ? {} : { phone: options.phone }),
          })
    }
    if (path === '/slots') {
      const from = url.searchParams.get('from') ?? new Date().toISOString()
      state.slotsWindows.push({ from, to: url.searchParams.get('to') ?? '' })
      // After a 409 the next listing starts later, so the taken slot is gone.
      const shifted = slotTakenServed ? new Date(new Date(from).getTime() + 3 * 3_600_000).toISOString() : from
      return json(route, 200, {
        timezone: PROFILE.timezone,
        appointmentType: TYPES[0],
        slots: slotsFrom(shifted, options.slotCount ?? 4),
      })
    }
    if (path === '/altcha-challenge') {
      const challenge = createHash('sha256').update(`${ALTCHA_SALT}${ALTCHA_NUMBER}`).digest('hex')
      return json(route, 200, { algorithm: 'SHA-256', challenge, maxnumber: 50, salt: ALTCHA_SALT, signature: 'sig' })
    }
    if (path === '/requests') {
      state.submitCalls += 1
      if (options.submitError) return json(route, options.submitError.status, options.submitError)
      return json(route, 202, { requestId: REQUEST_ID })
    }
    if (path === `/requests/${REQUEST_ID}/resend-code`) {
      state.resendCalls += 1
      if (options.resendError) return json(route, options.resendError.status, { code: options.resendError.code })
      return route.fulfill({ status: 204 })
    }
    if (path === `/requests/${REQUEST_ID}/verify`) {
      const body = request.postDataJSON() as { slotStartAt: string }
      state.verifyCalls.push({ slotStartAt: body.slotStartAt, key: request.headers()['idempotency-key'] })
      if (options.verifyError) return json(route, options.verifyError.status, { code: options.verifyError.code })
      if (slotTakenLeft > 0) {
        slotTakenLeft -= 1
        slotTakenServed = true
        return json(route, 409, { code: 'ONLINE_BOOKING_SLOT_TAKEN' })
      }
      const end = new Date(new Date(body.slotStartAt).getTime() + 1_800_000).toISOString()
      return json(route, 200, {
        requestId: REQUEST_ID,
        status: 'HELD',
        slotStartAt: body.slotStartAt,
        slotEndAt: end,
        holdExpiresAt: new Date(new Date(body.slotStartAt).getTime() - 3_600_000).toISOString(),
      })
    }
    return json(route, 404, { code: 'ONLINE_BOOKING_NOT_FOUND' })
  })
  return state
}

async function useEnglish(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
}

/** Collects what the "no new console or network errors" criterion forbids. */
function watchBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  return errors
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

async function expectTargetsAtLeast44(page: Page, selector: string) {
  const heights = await page
    .locator(selector)
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getBoundingClientRect().width > 0)
        .map((element) => element.getBoundingClientRect().height),
    )
  expect(heights.length).toBeGreaterThan(0)
  for (const height of heights) expect(height).toBeGreaterThanOrEqual(43.5)
}

async function pickTypeAndSlot(page: Page) {
  await page.getByRole('radio', { name: /Reifenwechsel/ }).check()
  const slot = page.locator('[data-testid="booking-slots"] button[aria-pressed]').first()
  await expect(slot).toBeVisible()
  await slot.click()
}

async function fillContact(page: Page, labels: typeof deWorkshop.publicBooking.fields) {
  await page.getByLabel(labels.name, { exact: true }).fill('Erika Muster')
  await page.getByLabel(labels.email, { exact: true }).fill('erika@example.com')
  await page.getByLabel(labels.plate, { exact: true }).fill('W-12345X')
}

async function completeBooking(page: Page, copy: typeof deWorkshop.publicBooking) {
  await pickTypeAndSlot(page)
  await fillContact(page, copy.fields)
  await page.getByRole('button', { name: copy.submit, exact: true }).click()
  await page.getByLabel(copy.fields.code, { exact: true }).fill('123456')
}

test.describe('Public booking page /book/<slug>', () => {
  for (const viewport of VIEWPORTS) {
    test(`valid slug shows types and free slots without overflow at ${viewport.label}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const state = await mockBookingApi(page)
      await page.goto(`/book/${SLUG}`)

      await expect(page.getByRole('heading', { name: deWorkshop.publicBooking.title })).toBeVisible()
      await expect(page.getByText(PROFILE.workshopName, { exact: true }).first()).toBeVisible()
      for (const type of TYPES) await expect(page.getByRole('radio', { name: new RegExp(type.name) })).toBeVisible()
      await page.getByRole('radio', { name: /Reifenwechsel/ }).check()
      await expect(page.locator('[data-testid="booking-slots"] button[aria-pressed]').first()).toBeVisible()
      // One calendar for the whole window: no paging, the first free day is preselected and its times show below.
      await expect(page.getByTestId('booking-calendar')).toBeVisible()
      await expect(page.getByTestId('booking-calendar').getByRole('gridcell', { selected: true })).toHaveCount(1)
      await expect(page.getByRole('button', { name: /^(Früher|Später)$/ })).toHaveCount(0)
      // maxDaysAhead 42 is capped at four weeks: four chunks of at most 7 days (the API allows 8).
      expect(state.slotsWindows).toHaveLength(4)
      for (const window of state.slotsWindows) {
        expect(new Date(window.to).getTime() - new Date(window.from).getTime()).toBeLessThanOrEqual(7 * 86_400_000)
      }

      await expectNoHorizontalOverflow(page)
      // The 44px rule is a phone rule: desktop inputs keep their compact size.
      if (viewport.width === 375) {
        await expectTargetsAtLeast44(
          page,
          'label:has(input[type=radio]), [data-testid="booking-slots"] button, main input:not([type=radio]), main button',
        )
      }
      expect(state.forbidden).toEqual([])
      await attach(page, testInfo, `booking-types-slots-de-${viewport.label}`)
    })
  }

  test('without outgoing email the notice and the header show the phone as a tel link', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockBookingApi(page, { emailDeliveryAvailable: false })
    const errors = watchBrowserErrors(page)
    await page.goto(`/book/${SLUG}`)

    const notice = page.getByTestId('booking-email-unavailable')
    await expect(notice).toContainText(deWorkshop.publicBooking.emailUnavailable.title)
    await expect(notice).toContainText(deWorkshop.publicBooking.emailUnavailable.body)
    await expect(notice).toContainText(deWorkshop.publicBooking.emailUnavailable.callUs)
    const noticeLink = notice.getByTestId('booking-phone-link')
    await expect(noticeLink).toHaveAttribute('href', 'tel:+431234567')
    const headerLink = page.locator('header').getByTestId('booking-phone-link')
    await expect(headerLink).toHaveAttribute('href', 'tel:+431234567')
    for (const link of [noticeLink, headerLink]) {
      const box = await link.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    await expect(
      page.getByRole('button', {
        name: deWorkshop.publicBooking.submit,
        exact: true,
      }),
    ).toHaveCount(0)
    await expect(page.getByText(/Code gesendet/)).toHaveCount(0)
    await expectNoHorizontalOverflow(page)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'booking-email-unavailable-phone-de-390')
  })

  test('without outgoing email and without a phone the page never asks to call', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockBookingApi(page, { emailDeliveryAvailable: false, phone: null })
    const errors = watchBrowserErrors(page)
    await page.goto(`/book/${SLUG}`)

    const notice = page.getByTestId('booking-email-unavailable')
    await expect(notice).toContainText(deWorkshop.publicBooking.emailUnavailable.body)
    await expect(notice).not.toContainText(deWorkshop.publicBooking.emailUnavailable.callUs)
    await expect(notice).not.toContainText(/rufen Sie uns an/i)
    await expect(page.getByTestId('booking-phone-link')).toHaveCount(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'booking-email-unavailable-no-phone-de-390')
  })

  test('the email notice and phone link are translated in English', async ({ page }, testInfo) => {
    await useEnglish(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await mockBookingApi(page, { emailDeliveryAvailable: false })
    const errors = watchBrowserErrors(page)
    await page.goto(`/book/${SLUG}`)

    const notice = page.getByTestId('booking-email-unavailable')
    await expect(notice).toContainText(enWorkshop.publicBooking.emailUnavailable.title)
    await expect(notice).toContainText(enWorkshop.publicBooking.emailUnavailable.callUs)
    await expect(notice.getByTestId('booking-phone-link')).toHaveAttribute('aria-label', 'Call +43 1 234567')
    expect(errors).toEqual([])
    await attach(page, testInfo, 'booking-email-unavailable-phone-en-375')
  })

  test('with mail available the header shows the phone and no call prompt', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    await expect(page.locator('header').getByTestId('booking-phone-link')).toHaveAttribute('href', 'tel:+431234567')
    await expect(page.getByTestId('booking-email-unavailable')).toHaveCount(0)
    await attach(page, testInfo, 'booking-header-phone-de-390')
  })

  test('submit bar is pinned inside the viewport at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 640 })
    await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    const submit = page.getByRole('button', { name: deWorkshop.publicBooking.submit, exact: true })
    await expect(submit).toBeVisible()
    const box = await submit.boundingBox()
    expect(box).not.toBeNull()
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(640)
    await attach(page, testInfo, 'booking-pinned-submit-de-375')
  })

  for (const viewport of [
    { label: '375', width: 375, height: 640 },
    { label: '1280', width: 1280, height: 800 },
  ]) {
    test(`AUT-2270: booking root uses dvh, has no overflow and the submit action is reachable at ${viewport.label}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await mockBookingApi(page)
      await page.goto(`/book/${SLUG}`)

      const submit = page.getByRole('button', { name: deWorkshop.publicBooking.submit, exact: true })
      await expect(submit).toBeVisible()
      await submit.scrollIntoViewIfNeeded()
      await expect(submit).toBeInViewport()
      const root = page.locator('main.min-h-dvh')
      await expect(root).toHaveCount(1)
      const minHeight = await root.evaluate((el) => getComputedStyle(el).minHeight)
      expect(minHeight).toBe(`${viewport.height}px`)
      await expectNoHorizontalOverflow(page)
      await attach(page, testInfo, `dvh-booking-form-de-${viewport.label}`)
    })
  }

  for (const [label, slug, options, key] of [
    ['an unknown slug', 'no-such-shop', {}, 'unknown-slug'],
    ['online booking switched off', SLUG, { profileStatus: 404 }, 'flag-off'],
  ] as const) {
    test(`${label} shows a 404 page, not a shop calendar or a login wall`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 800 })
      const state = await mockBookingApi(page, options)
      await page.goto(`/book/${slug}`)

      const notFound = page.getByTestId('booking-not-found')
      await expect(notFound).toBeVisible()
      await expect(notFound).toContainText(deWorkshop.publicBooking.notFoundTitle)
      await expect(page.getByRole('radio')).toHaveCount(0)
      await expect(page.getByTestId('booking-slots')).toHaveCount(0)
      await expect(page.getByLabel('Passwort')).toHaveCount(0)
      expect(new URL(page.url()).pathname).toBe(`/book/${slug}`)
      expect(state.forbidden).toEqual([])
      await attach(page, testInfo, `booking-not-found-${key}-de-375`)
    })
  }

  for (const viewport of VIEWPORTS) {
    test(`AUT-2516: the page shows exactly the slots the API lists, none outside the booking window, at ${viewport.label}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await mockBookingApi(page)
      const HOUR = 3_600_000
      const listed = new Set<string>()
      // Server behaviour of the fix: a pool with past, too-early and too-late starts is cut to the booking window
      // [now + minLeadHours, now + maxDaysAhead] and to the requested range.
      await page.route('**/api/public/online-booking/*/slots*', (route) => {
        const url = new URL(route.request().url())
        const now = Date.now()
        const earliest = now + PROFILE.minLeadHours * HOUR
        const horizon = now + PROFILE.maxDaysAhead * 24 * HOUR
        const from = Date.parse(url.searchParams.get('from') ?? '')
        const to = Date.parse(url.searchParams.get('to') ?? '')
        const offsets = [-48, -1, 1, 12, 25, 26, 49, 50, PROFILE.maxDaysAhead * 24 + 5]
        const slots = offsets
          .map((offset) => now + offset * HOUR)
          .filter((start) => start >= earliest && start <= horizon && start >= from && start <= to)
          .map((start) => ({
            startAt: new Date(start).toISOString(),
            endAt: new Date(start + 1_800_000).toISOString(),
          }))
        for (const slot of slots) listed.add(slot.startAt)
        return json(route, 200, { timezone: PROFILE.timezone, appointmentType: TYPES[0], slots })
      })
      await page.goto(`/book/${SLUG}`)
      await page.getByRole('radio', { name: /Reifenwechsel/ }).check()
      const buttons = page.locator('[data-testid="booking-slots"] button[aria-pressed]')
      await expect(buttons.first()).toBeVisible()

      expect(listed.size).toBe(4)
      const dayButtons = page.locator('[data-testid="booking-calendar"] button:not([disabled])')
      const dayCount = await dayButtons.count()
      expect(dayCount).toBeGreaterThan(0)
      let shownCount = 0
      for (let index = 0; index < dayCount; index += 1) {
        await dayButtons.nth(index).click()
        shownCount += await buttons.count()
      }
      expect(shownCount).toBe(listed.size)
      const now = Date.now()
      for (const startAt of listed) {
        expect(Date.parse(startAt)).toBeGreaterThanOrEqual(now - 60_000 + PROFILE.minLeadHours * HOUR)
        expect(Date.parse(startAt)).toBeLessThanOrEqual(now + PROFILE.maxDaysAhead * 24 * HOUR)
      }
      await expectNoHorizontalOverflow(page)
      await attach(page, testInfo, `booking-slots-match-api-de-${viewport.label}`)
    })
  }

  test('no free slots shows the empty state', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockBookingApi(page, { slotCount: 0 })
    await page.goto(`/book/${SLUG}`)
    await page.getByRole('radio', { name: /Reifenwechsel/ }).check()
    await expect(page.getByText(deWorkshop.publicBooking.noSlots)).toBeVisible()
    await attach(page, testInfo, 'booking-no-slots-de-375')
  })

  for (const viewport of VIEWPORTS) {
    test(`verified submit creates a hold and shows success without an order number at ${viewport.label}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const state = await mockBookingApi(page)
      const errors = watchBrowserErrors(page)
      await page.goto(`/book/${SLUG}`)
      await completeBooking(page, deWorkshop.publicBooking)
      await page.getByRole('button', { name: deWorkshop.publicBooking.verify, exact: true }).click()

      const done = page.getByTestId('booking-done')
      await expect(done).toBeVisible()
      await expect(done).toContainText(deWorkshop.publicBooking.done.title)
      await expect(done).toContainText('Reifenwechsel')
      await expect(done).toContainText('W-12345X')
      await expect(done).toContainText('Hauptstrasse 1, 1010 Wien')
      await expectNoHorizontalOverflow(page)
      await expect(page.locator('body')).not.toContainText(/WO-\d|Auftragsnummer|Arbeitsauftrag/)
      expect(state.verifyCalls).toHaveLength(1)
      expect(state.verifyCalls[0].key).toMatch(/^[A-Za-z0-9_-]{8,80}$/)
      expect(state.forbidden).toEqual([])
      expect(errors).toEqual([])
      await attach(page, testInfo, `booking-success-de-${viewport.label}`)
    })
  }

  test('the same flow works in English', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await useEnglish(page)
    await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    await expect(page.getByRole('heading', { name: enWorkshop.publicBooking.title })).toBeVisible()
    await completeBooking(page, enWorkshop.publicBooking as typeof deWorkshop.publicBooking)
    await page.getByRole('button', { name: enWorkshop.publicBooking.verify, exact: true }).click()
    await expect(page.getByTestId('booking-done')).toContainText(enWorkshop.publicBooking.done.title)
    await attach(page, testInfo, 'booking-success-en-375')
  })

  test('a 409 on the chosen slot offers the next free slots and does not claim success', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const state = await mockBookingApi(page, { slotTakenCount: 1 })
    await page.goto(`/book/${SLUG}`)
    await completeBooking(page, deWorkshop.publicBooking)
    await page.getByRole('button', { name: deWorkshop.publicBooking.verify, exact: true }).click()

    await expect(page.getByText(deWorkshop.publicBooking.slotTaken)).toBeVisible()
    await expect(page.getByText(deWorkshop.publicBooking.nextSlots)).toBeVisible()
    await expect(page.getByTestId('booking-done')).toHaveCount(0)
    const nextSlot = page.locator('[data-testid="booking-slots"] button[aria-pressed]').first()
    await expect(nextSlot).toBeVisible()
    await attach(page, testInfo, 'booking-slot-taken-next-slots-de-375')

    await nextSlot.click()
    await page.getByRole('button', { name: deWorkshop.publicBooking.verify, exact: true }).click()
    await expect(page.getByTestId('booking-done')).toBeVisible()
    expect(state.verifyCalls).toHaveLength(2)
    expect(state.verifyCalls[1].slotStartAt).not.toBe(state.verifyCalls[0].slotStartAt)
    expect(state.verifyCalls[1].key).not.toBe(state.verifyCalls[0].key)
  })

  test('"Resend code" sends one new code for the same request and keeps the slot', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const errors = watchBrowserErrors(page)
    const state = await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    await completeBooking(page, deWorkshop.publicBooking)
    const copy = deWorkshop.publicBooking
    await expect(page.getByText(copy.codeSpamHint)).toBeVisible()
    await page.getByRole('button', { name: copy.resendCode, exact: true }).click()
    await expect(page.getByTestId('booking-code-resent')).toHaveText(copy.resendDone)
    expect(state.resendCalls).toBe(1)
    expect(state.submitCalls).toBe(1)
    await expect(page.getByLabel(copy.fields.code, { exact: true })).toHaveValue('')
    await expectTargetsAtLeast44(page, 'main button')
    await expectNoHorizontalOverflow(page)
    await attach(page, testInfo, 'booking-code-resent-de-375')

    await page.getByLabel(copy.fields.code, { exact: true }).fill('654321')
    await page.getByRole('button', { name: copy.verify, exact: true }).click()
    await expect(page.getByTestId('booking-done')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('"Resend code" too early shows the throttle message', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockBookingApi(page, { resendError: { status: 429, code: 'ONLINE_BOOKING_OTP_RESEND_THROTTLED' } })
    await page.goto(`/book/${SLUG}`)
    await completeBooking(page, deWorkshop.publicBooking)
    await page.getByRole('button', { name: deWorkshop.publicBooking.resendCode, exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Bitte warten Sie kurz')
    await expect(page.getByTestId('booking-code-resent')).toHaveCount(0)
    await attach(page, testInfo, 'booking-code-resend-throttled-de-375')
  })

  test('"Change email address" goes back with all inputs and the slot kept', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await useEnglish(page)
    const errors = watchBrowserErrors(page)
    const state = await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    const copy = enWorkshop.publicBooking
    await pickTypeAndSlot(page)
    await fillContact(page, copy.fields)
    await page.getByRole('button', { name: copy.submit, exact: true }).click()
    await expect(page.getByText(copy.codeSpamHint)).toBeVisible()
    await expect(page.getByRole('button', { name: copy.resendCode, exact: true })).toBeVisible()
    await attach(page, testInfo, 'booking-code-step-en-375')
    await page.getByRole('button', { name: copy.changeEmail, exact: true }).click()

    await expect(page.getByLabel(copy.fields.email, { exact: true })).toHaveValue('erika@example.com')
    await expect(page.getByLabel(copy.fields.name, { exact: true })).toHaveValue('Erika Muster')
    await expect(page.getByLabel(copy.fields.plate, { exact: true })).toHaveValue('W-12345X')
    await expect(page.getByRole('radio', { name: /Reifenwechsel/ })).toBeChecked()
    await expect(page.locator('[data-testid="booking-slots"] button[aria-pressed="true"]')).toHaveCount(1)
    await attach(page, testInfo, 'booking-change-email-back-en-375')

    await page.getByLabel(copy.fields.email, { exact: true }).fill('erika.neu@example.com')
    await page.getByRole('button', { name: copy.submit, exact: true }).click()
    await expect(page.getByText('Code sent to erika.neu@example.com.')).toBeVisible()
    expect(state.submitCalls).toBe(2)
    expect(errors).toEqual([])
  })

  test('a wrong code shows the API error and keeps the form', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await mockBookingApi(page, { verifyError: { status: 400, code: 'ONLINE_BOOKING_OTP_INVALID' } })
    await page.goto(`/book/${SLUG}`)
    await completeBooking(page, deWorkshop.publicBooking)
    await page.getByRole('button', { name: deWorkshop.publicBooking.verify, exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Der Code ist nicht korrekt.')
    await expect(page.getByTestId('booking-done')).toHaveCount(0)
    await attach(page, testInfo, 'booking-code-invalid-de-375')
  })

  for (const viewport of VIEWPORTS) {
    test(`the privacy notice is visible above the submit button, with no marketing box, at ${viewport.label}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await mockBookingApi(page)
      await page.goto(`/book/${SLUG}`)

      const notice = page.getByTestId('booking-privacy-notice')
      await expect(notice).toBeVisible()
      await expect(notice).toContainText(PROFILE.workshopName)
      await expect(notice).toContainText('Art. 6 Abs. 1 lit. b DSGVO')
      await expect(notice).toContainText('löschen wir sie 7 Tage nach Ablauf')
      await expect(notice).toContainText('90 Tage nach der Entscheidung')
      await expect(page.locator('input[type=checkbox]')).toHaveCount(0)
      await expect(page.getByText(/Newsletter|Marketing-Einwilligung/i)).toHaveCount(0)
      // The submit bar is sticky: at the end of the page it sits in its natural place, below the notice.
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      const noticeBox = await notice.boundingBox()
      const submitBox = await page
        .getByRole('button', { name: deWorkshop.publicBooking.submit, exact: true })
        .boundingBox()
      expect((noticeBox?.y ?? 0) + (noticeBox?.height ?? 0)).toBeLessThanOrEqual((submitBox?.y ?? 0) + 1)
      const lastField = await page.getByLabel(deWorkshop.publicBooking.fields.message).boundingBox()
      expect(noticeBox?.y ?? 0).toBeGreaterThan(lastField?.y ?? 0)
      await attach(page, testInfo, `booking-privacy-notice-de-${viewport.label}`)
    })
  }

  /** The field carries `aria-invalid` and is described by the visible text. */
  async function expectFieldError(page: Page, field: Locator, message: string) {
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(field).toHaveAccessibleDescription(message)
    await expect(page.getByText(message, { exact: true })).toHaveCount(1)
  }

  for (const [language, workshop, width, height] of [
    ['de', deWorkshop, 390, 844],
    ['en', enWorkshop, 375, 800],
  ] as const) {
    test(`AUT-3796: an empty form shows every error at its field and focuses the first one (${language})`, async ({
      page,
    }, testInfo) => {
      if (language === 'en') await useEnglish(page)
      await page.setViewportSize({ width, height })
      const state = await mockBookingApi(page)
      const errors = watchBrowserErrors(page)
      const copy = workshop.publicBooking
      await page.goto(`/book/${SLUG}`)
      await page.getByRole('button', { name: copy.submit, exact: true }).click()

      const radio = page.getByRole('radio', { name: /Reifenwechsel/ })
      await expect(radio).toBeFocused()
      await expect(radio).toBeInViewport()
      await expect(page.getByText(copy.validation.type, { exact: true })).toBeInViewport()
      await expectFieldError(page, page.getByRole('radiogroup'), copy.validation.type)
      await expectFieldError(page, page.getByRole('group', { name: copy.step.slot, exact: true }), copy.validation.slot)
      for (const key of ['name', 'email', 'plate'] as const) {
        await expectFieldError(page, page.getByLabel(copy.fields[key], { exact: true }), copy.validation[key])
      }
      await expect(page.locator('[aria-invalid="true"]')).toHaveCount(5)
      expect(state.submitCalls).toBe(0)
      await expectNoHorizontalOverflow(page)
      expect(errors).toEqual([])
      await attach(page, testInfo, `booking-errors-empty-form-${language}-${width}`)
    })
  }

  test('AUT-3796: the first remaining error is focused and a corrected field loses its error', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    const copy = deWorkshop.publicBooking
    await pickTypeAndSlot(page)
    const submit = page.getByRole('button', { name: copy.submit, exact: true })
    await submit.click()
    const name = page.getByLabel(copy.fields.name, { exact: true })
    await expect(name).toBeFocused()
    await expect(name).toBeInViewport()
    await expectFieldError(page, name, copy.validation.name)
    await attach(page, testInfo, 'booking-errors-name-first-de-390')

    await name.fill('Erika Muster')
    await expect(name).not.toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByText(copy.validation.name, { exact: true })).toHaveCount(0)
    await submit.click()
    await expect(page.getByLabel(copy.fields.email, { exact: true })).toBeFocused()
  })

  test('AUT-3796: a missing time is focused with its message on screen', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    const copy = deWorkshop.publicBooking
    await page.getByRole('radio', { name: /Reifenwechsel/ }).check()
    await expect(page.getByTestId('booking-calendar')).toBeVisible()
    await fillContact(page, copy.fields)
    await page.getByRole('button', { name: copy.submit, exact: true }).click()

    const group = page.getByRole('group', { name: copy.step.slot, exact: true })
    await expect(group).toBeFocused()
    await expect(page.getByText(copy.validation.slot, { exact: true })).toBeInViewport()
    await expectFieldError(page, group, copy.validation.slot)
    await attach(page, testInfo, 'booking-errors-missing-slot-de-390')
  })

  test('AUT-3796: the phone "abc" is rejected at the field before anything is sent', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const state = await mockBookingApi(page)
    const errors = watchBrowserErrors(page)
    await page.goto(`/book/${SLUG}`)
    const copy = deWorkshop.publicBooking
    await pickTypeAndSlot(page)
    await fillContact(page, copy.fields)
    const phone = page.getByLabel(copy.fields.phone, { exact: true })
    await phone.fill('abc')
    const submit = page.getByRole('button', { name: copy.submit, exact: true })
    await submit.click()

    await expect(phone).toBeFocused()
    await expect(phone).toBeInViewport()
    await expectFieldError(page, phone, copy.validation.phone)
    expect(state.submitCalls).toBe(0)
    await attach(page, testInfo, 'booking-errors-phone-de-390')

    await phone.fill('+43 664 1234567')
    await submit.click()
    await expect(page.getByLabel(copy.fields.code, { exact: true })).toBeVisible()
    expect(state.submitCalls).toBe(1)
    expect(errors).toEqual([])
  })

  test('AUT-3796: a field rejected by the server shows its error at that field', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockBookingApi(page, {
      submitError: { status: 400, code: 'VALIDATION_FAILED', field_issues: [{ field: 'email', code: 'invalid_email' }] },
    })
    await page.goto(`/book/${SLUG}`)
    const copy = deWorkshop.publicBooking
    await pickTypeAndSlot(page)
    await fillContact(page, copy.fields)
    await page.getByRole('button', { name: copy.submit, exact: true }).click()

    const email = page.getByLabel(copy.fields.email, { exact: true })
    await expect(email).toBeFocused()
    await expect(email).toBeInViewport()
    await expectFieldError(page, email, deErrors.issues.invalid_email)
    await expect(page.getByRole('alert')).toHaveCount(1)
    await attach(page, testInfo, 'booking-errors-server-field-de-390')
  })

  test('AUT-3796: a failure without a field is brought on screen', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await mockBookingApi(page, { submitError: { status: 429, code: 'UNKNOWN' } })
    await page.goto(`/book/${SLUG}`)
    const copy = deWorkshop.publicBooking
    await pickTypeAndSlot(page)
    await fillContact(page, copy.fields)
    await page.getByRole('button', { name: copy.submit, exact: true }).click()

    const alert = page.getByRole('alert')
    await expect(alert).toHaveText(copy.errors['429'])
    await expect(alert).toBeFocused()
    await expect(alert).toBeInViewport()
    await attach(page, testInfo, 'booking-errors-general-de-390')
  })

  test('AUT-3796: a too short code is marked at the code field', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const state = await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    const copy = deWorkshop.publicBooking
    await completeBooking(page, copy)
    const code = page.getByLabel(copy.fields.code, { exact: true })
    await code.fill('123')
    await page.getByRole('button', { name: copy.verify, exact: true }).click()

    await expect(code).toBeFocused()
    await expectFieldError(page, code, copy.validation.code)
    expect(state.verifyCalls).toHaveLength(0)
    await attach(page, testInfo, 'booking-errors-code-de-390')
  })

  test('works without a login and shows no app chrome', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const state = await mockBookingApi(page)
    await page.goto(`/book/${SLUG}`)
    await page.getByRole('radio', { name: /Reifenwechsel/ }).check()
    await expect(page.locator('[data-testid="booking-slots"] button[aria-pressed]').first()).toBeVisible()

    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('navigation')).toHaveCount(0)
    // Third-party data is excluded by the API (checked in core-api e2e with a scheduled-order fixture); the mocked
    // responses here carry none, so the page can only show the workshop name, types and times.
    expect(state.forbidden).toEqual([])
    expect(await page.context().cookies()).toEqual([])
    await attach(page, testInfo, 'booking-no-chrome-no-session-de-1280')
  })

  /**
   * AUT-3432, daily cap 1: the listing has two days, a held day disappears from it, and verify answers DAY_FULL for
   * a day that someone else holds. `takeFirstDay` is that other customer.
   */
  async function mockCappedDays(page: Page) {
    const firstStart = Date.now() + 48 * 3_600_000
    const starts = [firstStart, firstStart + 3 * 86_400_000].map((start) => new Date(start).toISOString())
    const taken = new Set<string>()
    await page.route('**/api/public/online-booking/*/slots*', (route) => {
      const url = new URL(route.request().url())
      const from = Date.parse(url.searchParams.get('from') ?? '')
      const to = Date.parse(url.searchParams.get('to') ?? '')
      const slots = starts
        .filter((start) => !taken.has(start) && Date.parse(start) >= from && Date.parse(start) <= to)
        .map((startAt) => ({ startAt, endAt: new Date(Date.parse(startAt) + 1_800_000).toISOString() }))
      return json(route, 200, { timezone: PROFILE.timezone, appointmentType: TYPES[0], slots })
    })
    await page.route('**/api/public/online-booking/*/requests/*/verify', (route) => {
      const { slotStartAt } = route.request().postDataJSON() as { slotStartAt: string }
      if (taken.has(slotStartAt)) return json(route, 409, { code: 'ONLINE_BOOKING_DAY_FULL' })
      taken.add(slotStartAt)
      return json(route, 200, {
        requestId: REQUEST_ID,
        status: 'HELD',
        slotStartAt,
        slotEndAt: new Date(Date.parse(slotStartAt) + 1_800_000).toISOString(),
        holdExpiresAt: new Date(Date.parse(slotStartAt) - 3_600_000).toISOString(),
      })
    })
    return { starts, takeFirstDay: () => taken.add(starts[0]) }
  }

  const freeDays = (page: Page) => page.getByTestId('booking-calendar').locator('button:enabled')

  test('AUT-3432: after the first booking the full day is no longer selectable at 390px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const errors = watchBrowserErrors(page)
    await mockBookingApi(page)
    await mockCappedDays(page)
    const copy = deWorkshop.publicBooking
    await page.goto(`/book/${SLUG}`)
    await completeBooking(page, copy)
    await page.getByRole('button', { name: copy.verify, exact: true }).click()
    await expect(page.getByTestId('booking-done')).toBeVisible()

    await page.goto(`/book/${SLUG}`)
    await page.getByRole('radio', { name: /Reifenwechsel/ }).check()
    await expect(freeDays(page)).toHaveCount(1)
    await page.getByTestId('booking-calendar').scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await attach(page, testInfo, 'booking-full-day-hidden-de-390')
  })

  for (const [lang, copy] of [
    ['de', deWorkshop.publicBooking],
    ['en', enWorkshop.publicBooking as typeof deWorkshop.publicBooking],
  ] as const) {
    test(`AUT-3432: a day that fills up leads back to the calendar and keeps the inputs (${lang})`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 })
      if (lang === 'en') await useEnglish(page)
      await mockBookingApi(page)
      const days = await mockCappedDays(page)
      await page.goto(`/book/${SLUG}`)
      await completeBooking(page, copy)
      days.takeFirstDay()
      await page.getByRole('button', { name: copy.verify, exact: true }).click()

      const alert = page.getByRole('alert').filter({ hasText: copy.dayFull })
      await expect(alert).toBeInViewport()
      await expect(freeDays(page)).toHaveCount(1)
      await expect(page.getByLabel(copy.fields.code, { exact: true })).toHaveValue('123456')
      await expectNoHorizontalOverflow(page)
      await attach(page, testInfo, `booking-day-full-next-days-${lang}-390`)

      await page.locator('[data-testid="booking-slots"] button[aria-pressed]').first().click()
      await page.getByRole('button', { name: copy.verify, exact: true }).click()
      await expect(page.getByTestId('booking-done')).toBeVisible()
    })
  }

  test('AUT-3432: inputs stay after a full day when going back to the contact step', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockBookingApi(page)
    const days = await mockCappedDays(page)
    const copy = deWorkshop.publicBooking
    await page.goto(`/book/${SLUG}`)
    await completeBooking(page, copy)
    days.takeFirstDay()
    await page.getByRole('button', { name: copy.verify, exact: true }).click()
    await expect(page.getByText(copy.dayFull)).toBeVisible()
    await page.getByRole('button', { name: copy.changeEmail, exact: true }).click()

    await expect(page.getByLabel(copy.fields.name, { exact: true })).toHaveValue('Erika Muster')
    await expect(page.getByLabel(copy.fields.email, { exact: true })).toHaveValue('erika@example.com')
    await expect(page.getByLabel(copy.fields.plate, { exact: true })).toHaveValue('W-12345X')
    await testInfo.attach('booking-day-full-inputs-kept-de-390', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
