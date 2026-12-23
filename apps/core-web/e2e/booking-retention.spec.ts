import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }

/** AUT-3782: approval of the first deletion, Sperrvermerk and anonymised rows. The job itself is covered in core-api. */
const retention = deSettings.onlineBooking.retention
const requests = deWorkshop.bookingRequests

const SIZES = [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
] as const

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function setFlags(page: Page, role: string) {
  await page.addInitScript((activeRole) => {
    window.localStorage.setItem('e2e-online-booking-enabled', 'true')
    window.localStorage.setItem('e2e-active-role', activeRole)
  }, role)
}

/** Console errors and failed or >= 400 online-booking calls; unrelated shell requests are not judged. */
function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/online-booking') && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectUsable(page: Page, target: ReturnType<Page['getByRole']>) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  if ((page.viewportSize()?.width ?? 0) <= 375) {
    expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
  }
}

async function mockSettings(page: Page, options: { failing?: boolean } = {}) {
  let approvedAt: string | null = null
  const status = () => ({ approvedAt, toDelete: 12, toAnonymize: 34, unverifiedDays: 7, decidedDays: 90 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/summary'), (route) =>
    route.fulfill(json({ count: 0, nextExpiresAt: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/settings'), (route) =>
    route.fulfill(
      json({
        enabled: false,
        openRequestCount: 0,
        siteId: null,
        siteName: null,
        publicSlug: null,
        sites: [],
        emailDeliveryAvailable: true,
        slotMinutes: null,
        rules: null,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/retention'), (route) =>
    route.fulfill(options.failing ? json({ statusCode: 500, message: 'Internal error' }, 500) : json(status())),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/retention/approve'), (route) => {
    approvedAt = '2026-12-20T10:00:00.000Z'
    return route.fulfill(json(status()))
  })
}

async function mockHistory(page: Page) {
  const row = {
    email: 'lena@example.com',
    vehicleLabel: null,
    appointmentTypeName: 'Service',
    slotStartAt: '2026-09-11T09:00:00.000Z',
    decidedAt: '2026-09-09T08:00:00.000Z',
    orderId: null,
    orderNumber: null,
    attached: false,
    decidedByName: 'Anna Berger',
    retentionHold: false,
    anonymized: false,
  }
  const items = [
    { ...row, id: 'h-open', customerName: 'Lena Huber', plate: 'W 777 LH', status: 'REJECTED', reason: 'NO_CAPACITY' },
    {
      ...row,
      id: 'h-gone',
      customerName: 'Anonymisiert',
      email: 'anonymisiert@erased.invalid',
      plate: '',
      status: 'ACCEPTED',
      reason: null,
      orderId: 'order-9',
      orderNumber: 'WO-2026-0009',
      anonymized: true,
    },
  ]
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests'), (route) =>
    route.fulfill(json({ items: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/summary'), (route) =>
    route.fulfill(json({ count: 0, nextExpiresAt: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/history'), (route) =>
    route.fulfill(json({ items, nextCursor: null, expiredThisWeek: 0 })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/online-booking\/requests\/h-open\/retention-hold$/), (route) => {
    const { hold } = route.request().postDataJSON() as { hold: boolean }
    items[0].retentionHold = hold
    return route.fulfill(json({ requestId: 'h-open', retentionHold: hold }))
  })
}

test.describe('Booking request retention (AUT-3782)', () => {
  for (const size of SIZES) {
    test(`WHEN old requests are waiting THEN settings show the counts and approval asks first (${size.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(size)
      await setFlags(page, 'OWNER')
      await mockSettings(page)
      const errors = watchErrors(page)
      await page.goto('/settings/online-booking')

      const card = page.getByTestId('online-booking-retention')
      await expect(card.getByTestId('online-booking-retention-due')).toHaveText(
        'Fällig: 12 zu löschen, 34 zu anonymisieren',
      )
      const approve = card.getByRole('button', { name: retention.approve })
      await expectUsable(page, approve)
      await card.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `booking-retention-pending-de-${size.width}`)

      await approve.click()
      const dialog = page.getByTestId('online-booking-retention-dialog')
      await expect(dialog).toContainText(retention.confirmBody)
      await attach(page, testInfo, `booking-retention-confirm-de-${size.width}`)
      await dialog.getByRole('button', { name: retention.approve }).click()
      await expect(page.getByText(retention.approved)).toBeVisible()
      await expect(card).toHaveCount(0)
      await attach(page, testInfo, `booking-retention-approved-de-${size.width}`)
      expect(errors).toEqual([])
    })

    test(`WHEN a decided request is listed THEN a Sperrvermerk can be set and an anonymised row shows cleanly (${size.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(size)
      await setFlags(page, 'SALES')
      await mockHistory(page)
      const errors = watchErrors(page)
      await page.goto('/workshop/booking-requests?tab=done')

      const [open, gone] = [0, 1].map((index) => page.getByTestId('booking-request-history-card').nth(index))
      await expect(gone).toContainText(requests.anonymized)
      await expect(gone.getByRole('button')).toHaveCount(0)
      await expect(gone.getByRole('link')).toHaveAttribute('href', '/workshop/orders/order-9')
      const add = open.getByRole('button', { name: requests.holdAdd })
      await expectUsable(page, add)
      await gone.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `booking-retention-anonymized-de-${size.width}`)

      await add.click()
      await expect(open.getByText(requests.holdBadge, { exact: true })).toBeVisible()
      await expect(open.getByRole('button', { name: requests.holdLift })).toBeVisible()
      await open.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `booking-retention-hold-set-de-${size.width}`)
      expect(errors).toEqual([])
    })
  }

  test('WHEN a sales advisor opens the settings THEN no approval button is offered', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setFlags(page, 'SALES')
    await mockSettings(page)
    await page.goto('/settings/online-booking')
    const card = page.getByTestId('online-booking-retention')
    await expect(card.getByTestId('online-booking-retention-due')).toBeVisible()
    await expect(card.getByRole('button', { name: retention.approve })).toHaveCount(0)
    await attach(page, testInfo, 'booking-retention-sales-de-375')
  })

  test('WHEN the retention status fails to load THEN the error shows with a retry', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await setFlags(page, 'OWNER')
    await mockSettings(page, { failing: true })
    await page.goto('/settings/online-booking')
    await expect(page.getByText(retention.loadFailed)).toBeVisible()
    await attach(page, testInfo, 'booking-retention-load-failed-de-375')
  })

  test('WHEN the booking page is shown in English THEN the notice names both periods', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/public/online-booking/werkstatt-nord'), (route) =>
      route.fulfill(
        json({
          workshopName: 'Werkstatt Nord',
          addressStreet: 'Hauptstrasse 1',
          addressZip: '1010',
          addressCity: 'Wien',
          phone: null,
          timezone: 'Europe/Vienna',
          maxDaysAhead: 42,
          minLeadHours: 24,
          holdTtlHours: 24,
          emailDeliveryAvailable: true,
          retention: { unverifiedDays: 7, decidedDays: 90 },
          appointmentTypes: [{ id: '00000000-0000-4000-8000-0000000000a2', name: 'Service', durationMinutes: 120 }],
        }),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/public\/online-booking\/werkstatt-nord\/slots/), (route) =>
      route.fulfill(
        json({
          timezone: 'Europe/Vienna',
          appointmentType: { id: '00000000-0000-4000-8000-0000000000a2', name: 'Service', durationMinutes: 120 },
          slots: [],
        }),
      ),
    )
    await page.goto('/book/werkstatt-nord')
    const notice = page.getByTestId('booking-privacy-notice')
    const expected = enWorkshop.publicBooking.privacy.retention
      .replace('{{unverifiedDays}}', '7')
      .replace('{{decidedDays}}', '90')
    await expect(notice).toContainText(expected)
    await notice.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'booking-retention-notice-en-375')
  })
})
