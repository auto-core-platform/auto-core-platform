import { test, expect, type Locator, type Page } from '@playwright/test'
import type { PlannerBooking } from '../src/api/workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { mockRescheduleNoticeStatus } from './helpers/reschedule-notice-status'
import { createMockBay, createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'

const P = DE_WORKSHOP.planner
const BAY = createMockBay({ id: 'bay-notice-001', name: 'Notice Bay 01', isActive: true, sortOrder: 1 })
const OTHER_BAY = createMockBay({ id: 'bay-notice-002', name: 'Notice Bay 02', isActive: true, sortOrder: 2 })
const MONDAY = '2026-08-17'
const ORDER_PATH = '/api/workshop/orders/0011'
const NOTICE_PATH = '/api/workshop/orders/0011/reschedule-notice'

const OPENINGS = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  isClosed: false,
  openTime: '07:30',
  closeTime: '17:00',
}))

function customerBooking(overrides: Partial<PlannerBooking> = {}): PlannerBooking {
  return {
    orderId: '0011',
    orderNumber: 'WO-2026-0011',
    bayId: BAY.id,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    scheduledStartAt: `${MONDAY}T05:30:00.000Z`,
    scheduledEndAt: `${MONDAY}T07:00:00.000Z`,
    customer: { id: 'cust-1', displayName: 'Susi Sorglos' },
    vehicle: { id: 'veh-1', make: 'Audi', model: 'A4', year: 2020, plate: 'W-0011A' },
    ...overrides,
  } as PlannerBooking
}

function collectErrors(page: Page, expectedRefusalPath?: string) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text())
    }
  })
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    // Only the refusal scenario expects the 422 of the notice endpoint.
    if (response.status() >= 400 && pathname.startsWith('/api/workshop') && pathname !== expectedRefusalPath) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

/** "Kunde informieren" reads the order for its promised pickup (AUT-4146); these cases promise none. */
async function mockOrderRead(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), (route) =>
    route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } }),
  )
}

async function openPlanner(page: Page, bookings: PlannerBooking[]) {
  await page.clock.setFixedTime(new Date('2026-08-17T04:00:00.000Z'))
  const planner = {
    timezone: 'Europe/Vienna',
    slotMinutes: 60,
    range: { from: `${MONDAY}T05:30:00.000Z`, to: '2026-08-18T05:30:00.000Z' },
    bays: [BAY, OTHER_BAY],
    openings: OPENINGS,
    holidays: [],
    employeesAway: [],
    onlineRequests: [],
    bookings,
  }
  await mockRescheduleNoticeStatus(page, '0011')
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill({
      json: { timezone: planner.timezone, slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: OPENINGS },
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) => route.fulfill({ json: planner }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({ json: { mechanics: [], bays: planner.bays } }),
  )
  await page.addInitScript(() => {
    window.localStorage.setItem('workshop-planner-view', 'day')
    window.localStorage.setItem('acp:sidebar-collapsed', 'true')
  })
  await new AutoCorePage(page, P.page.title).navigate(`/workshop/planner?date=${MONDAY}`)
}

async function dragCard(page: Page, card: Locator, target: Locator) {
  const [source, destination] = await Promise.all([card.boundingBox(), target.boundingBox()])
  if (!source || !destination) throw new Error('Expected visible planner elements')
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 12 })
  await page.mouse.up()
}

test.describe('AUT-2078: customer notice after the appointment moved', () => {
  test('WHEN a customer appointment is dragged to another time THEN the planner asks how to inform the customer and records the email', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = collectErrors(page)
    const bookings = [customerBooking()]
    let notice: unknown = null
    await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), async (route) => {
      if (route.request().method() === 'PATCH') {
        Object.assign(bookings[0]!, route.request().postDataJSON(), { customerNotInformed: true })
      }
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    await page.route(AutoCorePage.apiRouteMatcher(NOTICE_PATH), async (route) => {
      notice = route.request().postDataJSON()
      delete bookings[0]!.customerNotInformed
      await route.fulfill({ status: 204 })
    })
    await openPlanner(page, bookings)

    await dragCard(page, page.getByTestId('planner-booking-0011'), page.getByTestId(`planner-slot-${BAY.id}__${MONDAY}T08:30:00.000Z`))

    const dialog = page.getByTestId('planner-reschedule-notice-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('WO-2026-0011')
    await expect(dialog).toContainText('Susi Sorglos')
    await expect(page.getByTestId('planner-booking-customer-not-informed')).toBeVisible()
    await testInfo.attach('aut-2078-notice-dialog-after-drag-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('planner-reschedule-notice-EMAIL').click()

    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: /E-Mail an den Kunden/ })).toBeVisible()
    await expect(page.getByTestId('planner-booking-customer-not-informed')).toHaveCount(0)
    expect(notice).toEqual({ decision: 'EMAIL' })
    expect(errors).toEqual([])
    await testInfo.attach('aut-2078-notice-email-recorded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the same appointment only changes the bay THEN no notice is offered and nothing is sent', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = collectErrors(page)
    const bookings = [customerBooking()]
    let noticeCalls = 0
    await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), async (route) => {
      if (route.request().method() === 'PATCH') Object.assign(bookings[0]!, route.request().postDataJSON())
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    await page.route(AutoCorePage.apiRouteMatcher(NOTICE_PATH), async (route) => {
      noticeCalls += 1
      await route.fulfill({ status: 204 })
    })
    await openPlanner(page, bookings)
    const patch = page.waitForRequest((request) => new URL(request.url()).pathname === ORDER_PATH && request.method() === 'PATCH')

    await dragCard(page, page.getByTestId('planner-booking-0011'), page.getByTestId(`planner-slot-${OTHER_BAY.id}__${MONDAY}T05:30:00.000Z`))

    expect((await patch).postDataJSON()).toMatchObject({ bayId: OTHER_BAY.id, scheduledStartAt: `${MONDAY}T05:30:00.000Z` })
    // The drag overlay renders a second copy of the card until its drop animation ends.
    await expect(page.getByTestId('planner-booking-0011')).toHaveCount(1)
    await expect(page.getByTestId('planner-booking-0011')).not.toHaveAttribute('aria-busy', 'true')
    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toHaveCount(0)
    await expect(page.getByTestId('planner-booking-customer-not-informed')).toHaveCount(0)
    expect(noticeCalls).toBe(0)
    expect(errors).toEqual([])
    await testInfo.attach('aut-2078-bay-change-no-notice-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the email is refused for missing contact permission THEN the dialog stays open with the reason', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = collectErrors(page, NOTICE_PATH)
    await page.route(AutoCorePage.apiRouteMatcher(NOTICE_PATH), (route) =>
      route.fulfill({
        status: 422,
        json: { code: 'RESCHEDULE_NOTICE_CONTACT_CONSENT_BLOCKED', message: 'blocked' },
      }),
    )
    await mockOrderRead(page)
    await openPlanner(page, [customerBooking({ customerNotInformed: true })])
    await page.getByTestId('planner-booking-menu-0011').click()
    await page.getByTestId('planner-inform-customer-0011').click()

    await page.getByTestId('planner-reschedule-notice-EMAIL').click()

    await expect(page.getByTestId('planner-reschedule-notice-error')).toContainText('Kontakterlaubnis')
    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('aut-2078-notice-email-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the decisions were recorded THEN the order history lists email, phone call and "not needed"', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 1100 })
    const errors = collectErrors(page)
    const mockGet = (path: string, body: unknown) =>
      page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback(),
      )
    await mockGet(
      '/api/workshop/orders/0011',
      createMockWorkshopOrder({
        id: '0011',
        order_number: 'WO-2026-0011',
        status: 'SCHEDULED',
        customer: createMockCustomer({ id: 'cust-1', first_name: 'Susi', last_name: 'Sorglos' }),
      }),
    )
    await mockGet('/api/workshop/orders/0011/estimates', { data: [] })
    await mockGet('/api/workshop/orders/0011/communications', {
      data: [
        { id: 'c3', kind: 'RESCHEDULE_NOT_NEEDED', channel: null, version: null, occurred_at: '2026-08-17T09:30:00.000Z', status: null, decision: null, actor_name: 'Anna Berater' },
        { id: 'c2', kind: 'RESCHEDULE_PHONE', channel: 'PHONE', version: null, occurred_at: '2026-08-17T08:30:00.000Z', status: null, decision: null, actor_name: 'Anna Berater' },
        { id: 'c1', kind: 'RESCHEDULE_EMAIL', channel: 'EMAIL', version: null, occurred_at: '2026-08-17T07:30:00.000Z', status: 'SENT', decision: null, actor_name: null },
      ],
    })
    await mockGet('/api/workshop/orders/0011/mechanic-findings', [])
    await mockGet('/api/workshop-orders/0011/tyre-measurements', { data: [] })
    await mockGet('/api/workshop-orders/0011/tyre-measurements/media', { data: [] })
    await mockGet('/api/workshop-orders/0011/measurements', { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 0 } })
    await mockGet('/api/workshop-orders/inspection-device-sources', { data: [] })
    await mockGet('/api/workshop/resources', { mechanics: [], bays: [] })
    await mockGet('/api/me/sites', [])
    await mockGet(/\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
    await new AutoCorePage(page, 'Order').navigate('/workshop/orders/0011')

    const timeline = page.locator('main')
    await expect(timeline).toContainText('Die Terminverschiebung wurde dem Kunden per E-Mail mitgeteilt')
    await expect(timeline).toContainText('Kunde über die Terminverschiebung telefonisch informiert (von Anna Berater)')
    await expect(timeline).toContainText('Terminverschiebung: keine Benachrichtigung nötig (von Anna Berater)')
    await page.getByText('Terminverschiebung: keine Benachrichtigung nötig (von Anna Berater)').scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await testInfo.attach('aut-2078-timeline-entries-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const decision of ['PHONE', 'NOT_NEEDED'] as const) {
    test(`WHEN an open case is resolved with ${decision} at 375px THEN the marker disappears`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = collectErrors(page)
      const bookings = [customerBooking({ customerNotInformed: true })]
      let notice: unknown = null
      await page.route(AutoCorePage.apiRouteMatcher(NOTICE_PATH), async (route) => {
        notice = route.request().postDataJSON()
        delete bookings[0]!.customerNotInformed
        await route.fulfill({ status: 204 })
      })
      await mockOrderRead(page)
      await openPlanner(page, bookings)
      await expect(page.getByTestId('planner-booking-customer-not-informed')).toBeVisible()
      await testInfo.attach(`aut-2078-open-case-marker-de-375-${decision}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByTestId('planner-booking-menu-0011').click()
      await page.getByTestId('planner-inform-customer-0011').click()
      const option = page.getByTestId(`planner-reschedule-notice-${decision}`)
      expect((await option.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await option.click()
      if (decision === 'PHONE') await page.getByTestId('planner-reschedule-notice-reached').click()

      await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeHidden()
      await expect(page.getByTestId('planner-booking-customer-not-informed')).toHaveCount(0)
      expect(notice).toEqual({ decision })
      expect(errors).toEqual([])
      await testInfo.attach(`aut-2078-case-resolved-de-375-${decision}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

test.describe('AUT-4147: what "Kunde informieren" shows', () => {
  test('WHEN the customer refused emails and has no phone THEN the email is blocked with the reason and "not reached" keeps the case open', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectErrors(page)
    let noticeCalls = 0
    await page.route(AutoCorePage.apiRouteMatcher(NOTICE_PATH), async (route) => {
      noticeCalls += 1
      await route.fulfill({ status: 204 })
    })
    await mockOrderRead(page)
    await openPlanner(page, [customerBooking({ customerNotInformed: true })])
    await mockRescheduleNoticeStatus(page, '0011', { phone: null, emailBlock: 'NO_CONSENT' })
    await page.getByTestId('planner-booking-menu-0011').click()
    await page.getByTestId('planner-inform-customer-0011').click()

    const email = page.getByTestId('planner-reschedule-notice-EMAIL')
    await expect(email).toBeDisabled()
    await expect(email).toHaveAccessibleDescription('Keine Zustimmung zu E-Mails')
    await expect(page.getByTestId('planner-reschedule-notice-contact-phone')).toContainText('Keine Telefonnummer')
    await expect(page.getByTestId('planner-reschedule-notice-contact-email')).toContainText('susi.sorglos@example.at')
    const dialog = page.getByTestId('planner-reschedule-notice-dialog')
    expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
    await testInfo.attach('aut-4147-notice-dialog-blocked-email-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('planner-reschedule-notice-PHONE').click()
    await page.getByTestId('planner-reschedule-notice-missed').click()

    await expect(dialog).toBeHidden()
    await expect(page.getByTestId('planner-booking-customer-not-informed')).toBeVisible()
    expect(noticeCalls).toBe(0)
    expect(errors).toEqual([])
  })
})

test.describe('AUT-4120: take an accidental move back', () => {
  const ORIGINAL = {
    bayId: BAY.id,
    scheduledStartAt: `${MONDAY}T05:30:00.000Z`,
    scheduledEndAt: `${MONDAY}T07:00:00.000Z`,
  }

  /** The undo restores the original slot and names the moved one as the appointment it expects (AUT-4121). */
  const undoBody = (move: Record<string, unknown>) => ({
    ...ORIGINAL,
    expectedBayId: move.bayId,
    expectedScheduledStartAt: move.scheduledStartAt,
    expectedScheduledEndAt: move.scheduledEndAt,
    // AUT-4622: undo also puts the bring time back; this booking had none of its own.
    restoreBringAt: null,
    restoreBringManual: false,
    customerWaits: false,
    keyDrop: false,
  })
  const movedToast = (page: Page) =>
    page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: /WO-2026-0011 verschoben:/ })

  /** Drags the card to another bay and time; the mock marks the move and unmarks it on the original start. */
  async function moveAppointment(page: Page, options: { refuseUndo?: boolean } = {}) {
    await page.setViewportSize({ width: 1280, height: 812 })
    const bookings = [customerBooking()]
    const patches: Array<Record<string, unknown>> = []
    const notices: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        patches.push(body)
        if (options.refuseUndo && patches.length > 1) {
          await route.fulfill({
            status: 409,
            json: { code: 'WORKSHOP_BAY_OCCUPIED', orderNumber: 'WO-2026-0001', startAt: ORIGINAL.scheduledStartAt, endAt: ORIGINAL.scheduledEndAt },
          })
          return
        }
        Object.assign(bookings[0]!, body, {
          customerNotInformed: body.scheduledStartAt !== ORIGINAL.scheduledStartAt,
        })
      }
      await route.fulfill({ json: { id: '0011', status: 'SCHEDULED' } })
    })
    await page.route(AutoCorePage.apiRouteMatcher(NOTICE_PATH), async (route) => {
      notices.push(route.request().postDataJSON())
      delete bookings[0]!.customerNotInformed
      await route.fulfill({ status: 204 })
    })
    await openPlanner(page, bookings)
    const card = page.getByTestId('planner-booking-0011')
    const originalBox = await card.boundingBox()
    await dragCard(page, card, page.getByTestId(`planner-slot-${OTHER_BAY.id}__${MONDAY}T08:30:00.000Z`))
    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeVisible()
    return { patches, notices, originalBox }
  }

  for (const width of [1280, 375]) {
    test(`WHEN the move is undone in the dialog at ${width}px THEN bay and time are restored and the customer gets nothing`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      const { patches, notices, originalBox } = await moveAppointment(page)
      await page.setViewportSize({ width, height: 812 })
      const summary = page.getByTestId('planner-reschedule-notice-move')
      await expect(summary).toContainText(/Alt: Notice Bay 01, .*07:30–09:00/)
      await expect(summary).toContainText(/Neu: Notice Bay 02, .*10:30–12:00/)
      const undo = page.getByRole('button', { name: 'Verschieben rückgängig machen' })
      expect((await undo.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`aut-4120-dialog-old-new-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await undo.click()

      await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeHidden()
      await expect(page.getByText(P.page.rescheduleUndone)).toBeVisible()
      expect(patches[1]).toEqual(undoBody(patches[0]!))
      expect(notices).toEqual([])
      await expect(page.getByTestId('planner-booking-customer-not-informed')).toHaveCount(0)
      // Back on its old bay lane and time: compare at the width the move was made in.
      await page.setViewportSize({ width: 1280, height: 812 })
      await expect(page.getByTestId('planner-booking-0011')).toHaveCount(1)
      await expect.poll(() => page.getByTestId('planner-booking-0011').boundingBox()).toEqual(originalBox)
      await page.setViewportSize({ width, height: 812 })
      await expect(movedToast(page)).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`aut-4120-undone-in-dialog-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const [button, name] of [['planner-reschedule-notice-EMAIL', 'email'], ['later', 'later']] as const) {
    test(`WHEN the dialog is closed with ${name} THEN "Rückgängig" is still reachable after 5 seconds`, async ({ page }, testInfo) => {
      const errors = collectErrors(page)
      const { patches } = await moveAppointment(page)
      // Reading the dialog takes longer than the old 4 second toast.
      await page.waitForTimeout(5_000)
      if (name === 'later') await page.getByRole('button', { name: 'Später' }).click()
      else await page.getByTestId(button).click()
      await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeHidden()

      await page.waitForTimeout(5_000)
      const toast = movedToast(page)
      await expect(toast).toBeVisible()
      await testInfo.attach(`aut-4120-undo-toast-after-${name}-de-1280`, { body: await page.screenshot(), contentType: 'image/png' })
      await toast.getByRole('button', { name: P.page.undo }).click()

      await expect(page.getByText(P.page.rescheduleUndone)).toBeVisible()
      expect(patches[1]).toEqual(undoBody(patches[0]!))
      expect(errors).toEqual([])
    })
  }

  test('WHEN the old bay window is taken meanwhile THEN the dialog stays open with the reason', async ({ page }, testInfo) => {
    const errors = collectErrors(page, ORDER_PATH)
    const { notices } = await moveAppointment(page, { refuseUndo: true })

    await page.getByTestId('planner-reschedule-notice-undo').click()

    await expect(page.getByTestId('planner-reschedule-notice-error')).toContainText('WO-2026-0001')
    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeVisible()
    expect(notices).toEqual([])
    expect(errors).toEqual([])
    await testInfo.attach('aut-4120-undo-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-4148: call off an appointment from the planner', () => {
  const ORDER = createMockWorkshopOrder({ id: '0011', order_number: 'WO-2026-0011', status: 'SCHEDULED', tasks: [] })

  for (const sendMail of [true, false]) {
    test(`WHEN the appointment is called off ${sendMail ? 'with' : 'without'} mail at 375px THEN three clicks cancel it and the slot is free`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = collectErrors(page)
      const bookings = [customerBooking()]
      const cancelBodies: unknown[] = []
      await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), (route) => route.fulfill({ json: ORDER }))
      await page.route(AutoCorePage.apiRouteMatcher(`${ORDER_PATH}/cancel-preview`), (route) =>
        route.fulfill({ json: { stagedParts: [], customerNotice: { email: 'susi@example.com' } } }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`${ORDER_PATH}/cancel`), (route) => {
        cancelBodies.push(route.request().postDataJSON())
        bookings.length = 0
        return route.fulfill({ json: { ...ORDER, status: 'CANCELLED' } })
      })
      await openPlanner(page, bookings)

      await page.getByTestId('planner-booking-menu-0011').click()
      await page.getByTestId('planner-cancel-appointment-0011').click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByRole('radio', { name: 'Kunde abgesagt' })).toBeChecked()
      expect(cancelBodies, 'nothing is sent before the advisor confirms').toEqual([])
      const offer = dialog.getByRole('checkbox', { name: /Kunde per E-Mail absagen/ })
      await expect(offer).toBeChecked()
      // Unticking is the one extra click of the case without mail.
      if (!sendMail) await offer.click()
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      await expect(dialog).toHaveCount(0)
      await expect(page.getByTestId('planner-booking-menu-0011')).toHaveCount(0)
      expect(cancelBodies).toEqual([
        { reason: 'CUSTOMER_CANCELLED', ...(sendMail ? { notifyCustomer: true } : {}) },
      ])
      await testInfo.attach(`aut4148-planner-cancelled-${sendMail ? 'mail' : 'no-mail'}-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }
})

test.describe('AUT-4146: the promised pickup after a move', () => {
  test('WHEN an appointment is moved past its promised pickup THEN one click takes the new time over and undo restores it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 812 })
    const errors = collectErrors(page)
    // Promised for 09:30 local; the appointment now ends at 12:00.
    const promised = `${MONDAY}T07:30:00.000Z`
    let pickup = promised
    const bookings = [customerBooking()]
    const patches: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        patches.push(body)
        if (typeof body.pickupPromisedAt === 'string') pickup = body.pickupPromisedAt
        if (body.scheduledStartAt) Object.assign(bookings[0]!, body)
      }
      await route.fulfill({
        json: { id: '0011', status: 'SCHEDULED', pickup_promised_at: pickup, scheduled_end_at: bookings[0]!.scheduledEndAt },
      })
    })
    await openPlanner(page, bookings)
    await dragCard(page, page.getByTestId('planner-booking-0011'), page.getByTestId(`planner-slot-${BAY.id}__${MONDAY}T08:30:00.000Z`))
    await page.setViewportSize({ width: 375, height: 812 })

    const offer = page.getByTestId('planner-pickup-offer')
    await expect(offer).toContainText('17.08.2026, 09:30')
    await expect(offer).toContainText('17.08.2026, 12:00')
    const adopt = offer.getByRole('button', { name: 'Neue Abholzeit übernehmen' })
    await expect.poll(async () => Math.round((await adopt.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-4146-pickup-offer-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await adopt.click()

    await expect(page.getByTestId('planner-pickup-adopted')).toContainText('17.08.2026, 12:00')
    expect(patches[1]).toEqual({ pickupPromisedAt: `${MONDAY}T10:00:00.000Z`, expectedPickupPromisedAt: promised })

    await page.getByTestId('planner-reschedule-notice-undo').click()

    await expect(page.getByTestId('planner-reschedule-notice-dialog')).toBeHidden()
    expect(patches[2]).toMatchObject({
      scheduledStartAt: `${MONDAY}T05:30:00.000Z`,
      pickupPromisedAt: promised,
      expectedPickupPromisedAt: `${MONDAY}T10:00:00.000Z`,
    })
    expect(errors).toEqual([])
  })
})
