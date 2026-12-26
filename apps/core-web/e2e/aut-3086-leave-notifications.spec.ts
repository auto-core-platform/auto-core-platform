import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  BOOKING_ID,
  ME_ID,
  isoDaysFromNow,
  json,
  leaveBooking,
  mockBookablePreview,
  mockPlannedOrders,
  mockHrLeave,
  trackErrors,
  type HrLeaveMockState,
} from './fixtures/hr-leave'
import { mockCursorList } from './utils/cursor-list-mock'

/** AUT-3086: leave request counters (sidebar + dashboard), mechanic decision/change notices, and manager cancel notices. */

const requested = () => {
  const startOn = isoDaysFromNow(14)
  return { ...leaveBooking('team', startOn, 'REQUESTED'), id: BOOKING_ID, endOn: isoDaysFromNow(15) }
}

async function mockDashboardKpis(page: Page) {
  await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/reports/stock-age'), (route) =>
    route.fulfill(json({ data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/reports/workshop-kpis'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill(json({ data: [] })),
  )
}

async function setupDashboardAndHr(page: Page, options: { pendingCount?: number; managerNotices?: unknown[] } = {}) {
  let pending = options.pendingCount === 0 ? [] : [requested()]
  let managerNotices = [...(options.managerNotices ?? [])]

  await mockDashboardKpis(page)
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '' } satisfies HrLeaveMockState, 'team')
  await mockPlannedOrders(page)
  await mockBookablePreview(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/pending'), (route) => route.fulfill(json(pending)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/settings'), (route) =>
    route.fulfill(json({ requiresApproval: true })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/notices'), (route) =>
    route.fulfill(json(managerNotices)),
  )
  await page.route(/\/api\/hr\/leave\/notices\/[^/]+\/read$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)
    managerNotices = managerNotices.filter((item) => (item as { id: string }).id !== id)
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}/approve$`), (route) => {
    pending = []
    return route.fulfill(json({ ...requested(), status: 'BOOKED' }))
  })
}

for (const width of [1280, 375]) {
  test.describe(`Urlaubs-Zähler auf Dashboard & Seitenleiste (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test(`WHEN open leave requests exist THEN dashboard and sidebar show the count and update on approve (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await setupDashboardAndHr(page)

      await new AutoCorePage(page, '').navigate('/dashboard')
      const card = page.getByRole('link', { name: 'Urlaubsanträge' })
      await expect(card).toBeVisible()
      await expect(page.getByTestId('leave-requests-dashboard-count')).toHaveText('1')

      if (width === 1280) {
        const sidebarBadge = page.getByTestId('hr-leave-pending-count').first()
        await sidebarBadge.scrollIntoViewIfNeeded()
        await expect(sidebarBadge).toHaveText('1')
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await testInfo.attach('leave-pending-dashboard-and-sidebar-de-1280', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      } else {
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await expect(card).toBeInViewport({ ratio: 1 })
        await testInfo.attach('leave-pending-dashboard-and-sidebar-de-375', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }

      await card.click()
      await expect(page).toHaveURL(/\/hr\/leave/)
      await page.getByTestId('leave-pending-section').getByRole('button', { name: 'Genehmigen' }).click()
      await expect(page.getByTestId('leave-pending-list')).toHaveCount(0)
      await expect(page.getByTestId('hr-leave-pending-count')).toHaveCount(0)

      if (width === 1280) {
        await testInfo.attach('leave-pending-after-approve-de-1280', {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      }
      expect(errors).toEqual([])
    })
  })
}

test('WHEN role without decision right opens dashboard THEN no leave counter or widget is shown', async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  const errors = trackErrors(page)
  await setupDashboardAndHr(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/pending'), (route) =>
    route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'HTTP_403' }) }),
  )

  await new AutoCorePage(page, '').navigate('/dashboard')
  await page.waitForLoadState('networkidle')
  const hrNav = page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('link', { name: 'Personal', exact: true })
  await hrNav.scrollIntoViewIfNeeded()
  await expect(hrNav).toBeVisible()
  await expect(page.getByRole('link', { name: 'Urlaubsanträge' })).toHaveCount(0)
  await expect(page.getByTestId('hr-leave-pending-count')).toHaveCount(0)
  await testInfo.attach('leave-no-counter-sales-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
  expect(errors).toEqual([])
})

for (const width of [1280, 375]) {
  test.describe(`Mechaniker-Urlaubshinweise (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test(`WHEN mechanic has unread leave notices THEN queue shows them until marked read (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const startOn = isoDaysFromNow(10)
      const endOn = isoDaysFromNow(12)
      let notices = [
        {
          id: 'notice-approved',
          leaveRequestId: BOOKING_ID,
          employeeId: ME_ID,
          scope: 'EMPLOYEE',
          kind: 'APPROVED',
          startOn,
          endOn,
          reason: null,
          createdAt: '2026-01-01T10:00:00.000Z',
        },
        {
          id: 'notice-rejected',
          leaveRequestId: '44444444-4444-4444-8444-444444444444',
          employeeId: ME_ID,
          scope: 'EMPLOYEE',
          kind: 'REJECTED',
          startOn,
          endOn,
          reason: 'Besetzung Werkstatt',
          createdAt: '2026-01-01T09:00:00.000Z',
        },
        {
          id: 'notice-updated',
          leaveRequestId: '55555555-5555-4555-8555-555555555555',
          employeeId: ME_ID,
          scope: 'EMPLOYEE',
          kind: 'UPDATED',
          startOn,
          endOn,
          reason: null,
          createdAt: '2026-01-01T08:00:00.000Z',
        },
        {
          id: 'notice-cancelled',
          leaveRequestId: '66666666-6666-4666-8666-666666666666',
          employeeId: ME_ID,
          scope: 'EMPLOYEE',
          kind: 'CANCELLED_BY_OFFICE',
          startOn,
          endOn,
          reason: 'Betriebsurlaub verschoben',
          createdAt: '2026-01-01T07:00:00.000Z',
        },
      ]

      await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
        route.fulfill(
          json({
            employee: { id: ME_ID, name: 'Lukas Hofer', role: 'MECHANIC', annualLeaveMinutes: 12000 },
            clockState: 'CLOCKED_OUT',
            remainingLeaveMinutes: 12000,
            averageWorkdayMinutes: 510,
            timezone: 'Europe/Vienna',
          }),
        ),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave/notices'), (route) =>
        route.fulfill(json(notices)),
      )
      await page.route(/\/api\/hr\/me\/leave\/notices\/[^/]+\/read$/, (route) => {
        const id = new URL(route.request().url()).pathname.split('/').at(-2)
        notices = notices.filter((n) => n.id !== id)
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      })

      await new AutoCorePage(page, '').navigate('/mechanic/queue')
      const section = page.getByTestId('mechanic-leave-notices')
      await expect(section).toBeVisible()
      await expect(section.getByText('Urlaub genehmigt')).toBeVisible()
      await expect(section.getByText('Urlaub abgelehnt')).toBeVisible()
      await expect(section.getByText('Grund: Besetzung Werkstatt')).toBeVisible()
      await expect(section.getByText('Urlaub geändert')).toBeVisible()
      await expect(section.getByText('Urlaub storniert')).toBeVisible()

      if (width === 375) {
        const btn = section.getByRole('button', { name: 'Gelesen' }).first()
        expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }

      await testInfo.attach(`mechanic-leave-notices-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await section.getByTestId('mechanic-leave-notice-notice-approved').getByRole('button', { name: 'Gelesen' }).click()
      await expect(section.getByTestId('mechanic-leave-notice-notice-approved')).toHaveCount(0)

      if (width === 375) {
        await testInfo.attach('mechanic-leave-notices-after-read-de-375', {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
      }
      expect(errors).toEqual([])
    })
  })
}

test('WHEN employee cancels approved leave THEN manager sees it on dashboard and HR leave until marked read', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const startOn = isoDaysFromNow(14)
  const endOn = isoDaysFromNow(16)
  await setupDashboardAndHr(page, {
    pendingCount: 0,
    managerNotices: [
      {
        id: 'mgr-cancel-1',
        leaveRequestId: BOOKING_ID,
        employeeId: ME_ID,
        employeeName: 'Lukas Hofer',
        scope: 'MANAGER',
        kind: 'CANCELLED_BY_EMPLOYEE',
        startOn,
        endOn,
        reason: 'Plan geändert',
        createdAt: '2026-01-01T10:00:00.000Z',
      },
    ],
  })

  await new AutoCorePage(page, '').navigate('/dashboard')
  const cancelHint = page.getByTestId('leave-cancelled-dashboard-notice')
  await expect(cancelHint).toHaveText('1 genehmigter Urlaub storniert')
  await cancelHint.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await testInfo.attach('leave-manager-cancelled-notice-dashboard-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await page.getByRole('link', { name: 'Urlaubsanträge' }).click()
  await expect(page).toHaveURL(/\/hr\/leave/)
  const noticeSection = page.getByTestId('leave-manager-notices')
  await expect(noticeSection).toContainText('Lukas Hofer')
  await expect(noticeSection).toContainText('Grund: Plan geändert')
  await testInfo.attach('leave-manager-cancelled-notice-hr-de-1280', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await noticeSection.getByRole('button', { name: 'Gelesen' }).click()
  await expect(page.getByTestId('leave-manager-notices')).toHaveCount(0)
  expect(errors).toEqual([])
})
