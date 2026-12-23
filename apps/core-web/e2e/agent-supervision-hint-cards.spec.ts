import { test, expect, type Page } from '@playwright/test'
import { openSupervision, watchErrors } from './helpers/agent-proposals'
import { DE_AGENT } from './helpers/de-agent'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-2796: hint cards name customer, plate and order, open the record and can be marked as seen. */
const COPY = DE_AGENT.approvals
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

const subject = (over: object = {}) => ({
  customer_name: 'Lena Muster',
  customer_phone: '+43 660 111 22 33',
  vehicle_plate: 'W-AB 123',
  order_number: 'WO-2026-0101',
  loaner_name: null,
  loaner_plate: null,
  other_site_name: null,
  ...over,
})

const hint = (entityId: string, kind: string, reason: string, over: object = {}) => ({
  kind,
  entity_id: entityId,
  site_id: 'site-1',
  reason,
  created_at: daysAgo(2),
  due_at: null,
  record_link: '/workshop/orders/order-1',
  allowed_action: 'OPEN_RECORD',
  subject: subject(),
  ...over,
})

const loanerHint = (entityId: string, reason: string) =>
  hint(entityId, 'OVERDUE_LOANER', reason, {
    due_at: daysAgo(1),
    record_link: '/workshop/loaner-vehicles?vehicle=loaner-2',
    subject: subject({ loaner_name: 'Ersatzwagen Blau', loaner_plate: 'W-ERS2UA' }),
  })

const HINTS = [
  loanerHint('booking-2', 'LOANER_RETURN_OVERDUE'),
  loanerHint('booking-3', 'LOANER_NOT_PICKED_UP'),
  hint('notice-1', 'CUSTOMER_DECISION', 'CUSTOMER_ESTIMATE_APPROVED'),
  hint('task-1', 'CUSTOMER_WAITING', 'WORKSHOP_TASK_WAITING_CUSTOMER'),
]

/** Triage mock with a server-like "seen" list. */
async function openHints(page: Page, initial: typeof HINTS, seenStatus = 204, sites: unknown[] = []) {
  let open = initial
  // With more than one site the sidebar asks for open stock transfers, already on the first load.
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => route.fulfill(json({ count: 0 })))
  await openSupervision(page, [], sites)
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
    route.fulfill(json({ data: open, next_cursor: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage/seen'), (route) => {
    if (seenStatus !== 204) return route.fulfill(json({ message: 'boom' }, seenStatus))
    const { entity_id } = route.request().postDataJSON() as { entity_id: string }
    open = open.filter((item) => item.entity_id !== entity_id)
    return route.fulfill({ status: 204 })
  })
  await page.reload()
}

const card = (page: Page, kind: string, id: string) => page.getByTestId(`triage-card-${kind}-${id}`)
const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

for (const width of [1440, 390]) {
  test(`WHEN hints are open at ${width}px THEN each card names customer, plate, order and phone`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = watchErrors(page)
    await openHints(page, HINTS)

    for (const { kind, entity_id } of HINTS) {
      for (const text of ['Lena Muster', 'W-AB 123', 'WO-2026-0101', '+43 660 111 22 33']) {
        await expect(card(page, kind, entity_id)).toContainText(text)
      }
    }
    const overdue = card(page, 'OVERDUE_LOANER', 'booking-2')
    await expect(overdue).toContainText(COPY.triageReason.LOANER_RETURN_OVERDUE)
    await expect(overdue).toContainText('seit 1 Tag überfällig')
    await expect(overdue).toContainText('Ersatzwagen Blau · W-ERS2UA')
    await expect(overdue.getByRole('link', { name: COPY.openReturn })).toBeVisible()
    const notPickedUp = card(page, 'OVERDUE_LOANER', 'booking-3')
    await expect(notPickedUp).toContainText(COPY.triageReason.LOANER_NOT_PICKED_UP)
    await expect(notPickedUp.getByRole('link', { name: COPY.openReservation })).toBeVisible()
    await noOverflow(page)

    await testInfo.attach(`supervision-hint-cards-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test(`WHEN every hint is marked as seen at ${width}px THEN the cards disappear and the inbox is empty`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = watchErrors(page)
    await openHints(page, HINTS.slice(2))

    await page.getByTestId('triage-seen-notice-1').click()
    await expect(card(page, 'CUSTOMER_DECISION', 'notice-1')).toHaveCount(0)
    await expect(card(page, 'CUSTOMER_WAITING', 'task-1')).toBeVisible()
    await testInfo.attach(`supervision-hint-seen-one-left-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByTestId('triage-seen-task-1').click()
    await expect(page.getByTestId('approvals-empty-state')).toBeVisible()
    await testInfo.attach(`supervision-hint-seen-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('WHEN marking as seen fails THEN the card stays and an error is shown', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await openHints(page, HINTS.slice(2), 500)

  await page.getByTestId('triage-seen-notice-1').click()
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: COPY.seen.failed })
  // The screenshot is evidence of the message: wait until the fade-in has finished.
  await expect(toast).toHaveCSS('opacity', '1')
  await toast.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
  await expect(card(page, 'CUSTOMER_DECISION', 'notice-1')).toBeVisible()
  await testInfo.attach('supervision-hint-seen-error-de-390', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the overdue return is opened THEN the bookings of exactly that loaner are shown', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = watchErrors(page)
  const vehicle = (n: number, name: string) => ({
    id: `loaner-${n}`, siteId: 'site-1', vehicleId: `veh-${n}`, displayName: name, status: 'ON_LOAN', dailyRateCents: 3000,
    insuranceNote: null, active: true, prepareAfterReturn: false, createdAt: daysAgo(30), updatedAt: daysAgo(30),
    vehicle: { id: `veh-${n}`, make: 'VW', model: 'Polo', year: 2021, plate: `W-ERS${n}UA`, vin: null },
  })
  const booking = (n: number, lastName: string) => ({
    id: `booking-${n}`, loanerVehicleId: `loaner-${n}`, workshopOrderId: null, customerId: `cust-${n}`, plannedFrom: daysAgo(3),
    plannedTo: daysAgo(1), status: 'HANDED_OVER', handedOverAt: daysAgo(3), returnedAt: null, odometerOut: 1000, odometerIn: null,
    fuelOut: 80, fuelIn: null, driverLicenceChecked: true, licenceCheckedById: null, notes: null, createdAt: daysAgo(4), updatedAt: daysAgo(4),
    customer: { id: `cust-${n}`, firstName: 'Test', lastName, companyName: null },
  })
  await openHints(page, [loanerHint('booking-2', 'LOANER_RETURN_OVERDUE')])
  const answers: Array<[string, unknown]> = [
    ['/api/workshop/orders', { data: [], total: 0, page: 1, pageSize: 50 }],
    ['/api/workshop/loaner-vehicles', { data: [vehicle(1, 'Ersatzwagen Rot'), vehicle(2, 'Ersatzwagen Blau')] }],
    ['/api/workshop/loaner-bookings', { data: [booking(1, 'Moser'), booking(2, 'Huber')] }],
    ['/api/workshop/loaner-bookings/overdue', { data: [] }],
    ['/api/workshop/loaner-bookings/not-picked-up', { data: [] }],
    ['/api/workshop/loaner-fees', { data: [] }],
  ]
  for (const [path, body] of answers) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }

  await page.getByTestId('triage-open-booking-2').click()
  await expect(page).toHaveURL(/\/workshop\/loaner-vehicles\?vehicle=loaner-2/)
  await expect(page.getByText('Huber').first()).toBeVisible()
  await testInfo.attach('supervision-hint-opens-loaner-de-1440', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

for (const width of [1440, 390]) {
  test(`WHEN the overdue loaner belongs to another site at ${width}px THEN the card names it and offers the switch`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = watchErrors(page)
    const site = (id: string, name: string, active: boolean) => ({ id, name, code: name, isActive: active })
    const other = {
      ...loanerHint('booking-2', 'LOANER_RETURN_OVERDUE'),
      site_id: 'site-graz',
      subject: subject({ loaner_name: 'Ersatzwagen Blau', loaner_plate: 'W-ERS2UA', other_site_name: 'Graz' }),
    }
    await openHints(page, [other], 204, [site('site-wien', 'Wien', true), site('site-graz', 'Graz', false)])

    const overdue = card(page, 'OVERDUE_LOANER', 'booking-2')
    await expect(overdue).toContainText('Graz')
    await expect(overdue.getByTestId('switch-site-btn-booking-2')).toContainText('Graz')
    await expect(overdue.getByTestId('triage-open-booking-2')).toHaveCount(0)
    await noOverflow(page)
    await testInfo.attach(`supervision-hint-other-site-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}
