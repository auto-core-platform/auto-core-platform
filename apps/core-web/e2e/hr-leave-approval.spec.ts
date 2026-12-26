import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  BOOKING_ID,
  isoDaysFromNow,
  json,
  leaveBooking,
  mockBookablePreview,
  mockEmptyPlanner,
  mockHrLeave,
  ME_ID,
  OTHER_ID,
  trackErrors,
  type HrLeaveMockState,
} from './fixtures/hr-leave'

/** AUT-1425: optional approval step. Setting on: self-booking is "Beantragt", managers decide (reject needs a reason). */

type ApprovalState = {
  requiresApproval: boolean
  pending: ReturnType<typeof requested>[]
  decided: { decision: string; reason?: string } | null
  decideStatus: number
  settingPatch: { requiresApproval: boolean } | null
  posted: boolean
}

/** A two-day request starting in 14 days (end after start, unlike the default team fixture). */
const requested = () => {
  const startOn = isoDaysFromNow(14)
  return { ...leaveBooking('team', startOn, 'REQUESTED'), id: BOOKING_ID, endOn: isoDaysFromNow(15) }
}

async function setup(page: Page, kind: 'own' | 'team', overrides: Partial<ApprovalState> = {}): Promise<ApprovalState> {
  const state: ApprovalState = {
    requiresApproval: true,
    pending: [requested()],
    decided: null,
    decideStatus: 200,
    settingPatch: null,
    posted: false,
    ...overrides,
  }
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '' } satisfies HrLeaveMockState, kind)
  await mockEmptyPlanner(page)
  await mockBookablePreview(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/pending'), (route) => route.fulfill(json(state.pending)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      state.settingPatch = route.request().postDataJSON() as { requiresApproval: boolean }
      state.requiresApproval = state.settingPatch.requiresApproval
    }
    return route.fulfill(json({ requiresApproval: state.requiresApproval }))
  })
  await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}/(approve|reject)$`), (route) => {
    if (state.decideStatus !== 200) {
      return route.fulfill({
        status: state.decideStatus,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: state.decideStatus, code: 'LEAVE_NOT_PENDING', params: {} }),
      })
    }
    const decision = route.request().url().endsWith('/approve') ? 'approve' : 'reject'
    state.decided = { decision, ...(route.request().postDataJSON() as { reason?: string } | null) }
    state.pending = []
    return route.fulfill(json({ ...requested(), status: decision === 'approve' ? 'BOOKED' : 'REJECTED' }))
  })
  return state
}

for (const width of [1280, 375]) {
  test.describe(`Urlaubsfreigabe (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test(`WHEN a manager approves an open request THEN the list is empty (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const state = await setup(page, 'team')
      await new AutoCorePage(page, '').navigate('/hr/leave')

      const section = page.getByTestId('leave-pending-section')
      await expect(section.getByRole('heading', { name: '1 offener Antrag' })).toBeVisible()
      await expect(section.getByTestId(`leave-pending-${BOOKING_ID}`)).toContainText('Florian Brandl')
      const approve = section.getByRole('button', { name: 'Genehmigen' })
      if (width === 375) expect((await approve.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`leave-pending-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await approve.click()
      await expect.poll(() => state.decided?.decision).toBe('approve')
      await expect(section.getByTestId(`leave-pending-${BOOKING_ID}`)).toHaveCount(0)
      await expect(section.getByRole('heading')).toHaveCount(0)
      await testInfo.attach(`leave-pending-approved-empty-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`AUT-3084: WHEN the mechanic withdraws an open request THEN it leaves the manager's open list (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const state = await setup(page, 'team')
      const request = state.pending[0]!
      // Like the backend: the open list only returns REQUESTED rows, the owner's cancel moves the row to CANCELLED.
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/pending'), (route) =>
        route.fulfill(json(state.pending.filter((entry) => entry.status === 'REQUESTED'))),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
        route.fulfill(json({ year: Number(request.startOn.slice(0, 4)), allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [request] })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
        route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
      )
      await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}/cancel$`), (route) => {
        request.status = 'CANCELLED'
        return route.fulfill(json(request))
      })
      const section = page.getByTestId('leave-pending-section')

      await new AutoCorePage(page, '').navigate('/hr/leave')
      await expect(section.getByTestId(`leave-pending-${BOOKING_ID}`)).toBeVisible()

      await new AutoCorePage(page, '').navigate('/mechanic/leave')
      await page.getByTestId('mechanic-leave-booking').getByRole('button', { name: 'Stornieren' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).click()
      await expect(page.getByText('Urlaub storniert')).toBeVisible()

      const reloaded = page.waitForResponse(/\/api\/hr\/leave\/pending/)
      await new AutoCorePage(page, '').navigate('/hr/leave')
      await reloaded
      await expect(section.getByRole('checkbox', { name: 'Urlaub braucht Freigabe' })).toBeVisible()
      await expect(section.getByTestId(`leave-pending-${BOOKING_ID}`)).toHaveCount(0)
      await expect(section.getByRole('heading')).toHaveCount(0)
      await testInfo.attach(`leave-pending-withdrawn-gone-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN a manager rejects THEN a reason is required and sent (${width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const state = await setup(page, 'team')
      await new AutoCorePage(page, '').navigate('/hr/leave')

      await page.getByTestId('leave-pending-section').getByRole('button', { name: 'Ablehnen' }).click()
      const dialog = page.getByRole('alertdialog')
      const confirm = dialog.getByRole('button', { name: 'Ablehnen' })
      await expect(confirm).toBeDisabled()
      await testInfo.attach(`leave-reject-reason-required-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByLabel('Grund').fill('Besetzung Werkstatt')
      await confirm.click()
      await expect.poll(() => state.decided).toEqual({ decision: 'reject', reason: 'Besetzung Werkstatt' })
      await expect(page.getByTestId(`leave-pending-${BOOKING_ID}`)).toHaveCount(0)
      expect(errors).toEqual([])
    })
  })
}

test('WHEN a decision was already made elsewhere THEN the DE error shows and the list stays (409)', async ({ page }, testInfo) => {
  const state = await setup(page, 'team', { decideStatus: 409 })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await page.getByTestId('leave-pending-section').getByRole('button', { name: 'Genehmigen' }).click()
  const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: 'Antrag wurde bereits entschieden.' })
  await expect(toast).toBeVisible()
  await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  expect(state.decided).toBeNull()
  await testInfo.attach('leave-decide-conflict-error-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('AUT-3087: WHEN a manager reads an open request THEN absences, orders and rest show and the period opens its week (390px)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const state = await setup(page, 'team')
  const { startOn, endOn } = state.pending[0]!
  const colleague = (id: string, name: string, status = 'BOOKED') => ({
    ...leaveBooking('team', startOn, status),
    id,
    employeeId: id,
    endOn,
    employee: { id, name },
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) =>
    route.fulfill(json([...state.pending, colleague('emp-b', 'Stefan Wallner'), colleague('emp-c', 'Anna Berger', 'REQUESTED')])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([{ id: 'site-1', name: 'Wien' }])))
  await mockEmptyPlanner(page, [
    {
      orderId: 'order-61',
      orderNumber: 'WO-2026-0061',
      occupancyKind: 'BOOKING',
      mechanicId: OTHER_ID,
      mechanicName: 'Florian Brandl',
      scheduledStartAt: `${endOn}T08:00:00.000Z`,
    },
  ])
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(
      json({
        data: [
          {
            id: OTHER_ID,
            name: 'Florian Brandl',
            role: 'MECHANIC',
            isActive: true,
            averageWorkdayMinutes: 480,
            remainingLeaveMinutes: 9360,
            leaveBalanceYear: Number(startOn.slice(0, 4)),
          },
        ],
        meta: { total: 1, page: 1, limit: 100, totalPages: 1 },
      }),
    ),
  )
  await new AutoCorePage(page, '').navigate('/hr/leave')

  const row = page.getByTestId(`leave-pending-${BOOKING_ID}`)
  await expect(row).toContainText('Gleichzeitig weg: Stefan Wallner')
  await expect(row).toContainText('Ebenfalls beantragt: Anna Berger')
  await expect(row.getByRole('link', { name: /WO-2026-0061/ })).toHaveAttribute('href', `/workshop/planner?date=${endOn}`)
  await expect(row).toContainText('Rest danach: 19,5 Tage')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await testInfo.attach('leave-pending-decision-facts-de-390', { body: await page.screenshot(), contentType: 'image/png' })

  await row.getByRole('button', { name: /im Teamkalender zeigen/ }).click()
  await expect(page).toHaveURL(new RegExp(`month=${startOn.slice(0, 7)}`))
  await expect(page.getByTestId(`leave-head-${startOn}`)).toBeInViewport()
  await testInfo.attach('leave-pending-period-in-calendar-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('WHEN a manager switches "Urlaub braucht Freigabe" THEN the tenant setting is saved', async ({ page }, testInfo) => {
  const state = await setup(page, 'team', { requiresApproval: false, pending: [] })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  const checkbox = page.getByRole('checkbox', { name: 'Urlaub braucht Freigabe' })
  await expect(checkbox).not.toBeChecked()
  await checkbox.click()
  await expect.poll(() => state.settingPatch).toEqual({ requiresApproval: true })
  await expect(checkbox).toBeChecked()
  await testInfo.attach('leave-setting-requires-approval-on-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a request is in the team calendar THEN it is hatched and labelled "Beantragt"', async ({ page }, testInfo) => {
  const state = await setup(page, 'team')
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
    const from = new URL(route.request().url()).searchParams.get('from') ?? ''
    return route.fulfill(json([{ ...leaveBooking('team', from, 'REQUESTED'), id: BOOKING_ID }]))
  })
  await new AutoCorePage(page, '').navigate('/hr/leave')
  const bar = page.locator('[data-booking-bar="true"][data-status="REQUESTED"]').first()
  await bar.scrollIntoViewIfNeeded()
  await expect(bar).toBeVisible()
  await expect(bar).toHaveAttribute('aria-label', /Beantragt/)
  expect(state.pending).toHaveLength(1)
  await testInfo.attach('leave-calendar-requested-hatched-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

test.describe('Selbstbuchung als Antrag', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
  })

  test('WHEN a sales employee books with the setting on THEN it is "Beantragt" and reserved (375px)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 900 })
    const state = await setup(page, 'own')
    const start = `${new Date().getUTCFullYear()}-12-31`
    const own = { ...leaveBooking('own', start, 'REQUESTED'), endOn: start, id: BOOKING_ID, employeeId: ME_ID, minutesCharged: 1030 }
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
      route.request().method() === 'POST'
        ? ((state.posted = true), route.fulfill({ ...json(own), status: 201 }))
        : route.fulfill(
            json({
              year: Number(start.slice(0, 4)),
              allowanceMinutes: 12875,
              carryoverMinutes: 0,
              remainingMinutes: 12875 - (state.posted ? 1030 : 0),
              pendingMinutes: state.posted ? 1030 : 0,
              requiresApproval: true,
              bookings: state.posted ? [own] : [],
            }),
          ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/pending'), (route) => route.fulfill({ status: 403, ...json({ code: 'HTTP_403' }) }))
    await new AutoCorePage(page, '').navigate('/hr/leave')

    await expect(page.getByTestId('leave-pending-section')).toHaveCount(0)
    await page.getByRole('button', { name: '+ Urlaub' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: 'Beginn', exact: true }).fill(start)
    await dialog.getByRole('textbox', { name: 'Ende', exact: true }).fill(start)
    await expect(dialog.getByRole('heading', { name: 'Eigenen Urlaub eintragen' })).toBeVisible()
    await expect(dialog.getByText('Abwesenheit für einen Mitarbeiter buchen.')).toHaveCount(0)
    await expect(dialog.getByText('Mitarbeiter', { exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Buchen' })).toHaveCount(0)
    const submit = dialog.getByRole('button', { name: 'Beantragen', exact: true })
    expect((await submit.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('leave-request-sheet-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await submit.click()

    const toast = page.locator('[data-sonner-toast][data-mounted="true"]').filter({ hasText: 'Urlaub beantragt' })
    await expect(toast).toBeVisible()
    const mine = page.locator('section[aria-labelledby=my-leave-heading]')
    await expect(mine.getByRole('listitem').first()).toContainText('Beantragt')
    await expect(page.getByTestId('leave-pending-chip')).toContainText('Vorgemerkt')
    await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
    await testInfo.attach('leave-requested-own-reserved-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors.filter((e) => !e.includes('/api/hr/leave/pending'))).toEqual([])
  })

  test('WHEN a request was rejected THEN the employee sees "Abgelehnt" with the reason', async ({ page }, testInfo) => {
    await setup(page, 'own')
    const start = `${new Date().getUTCFullYear()}-12-31`
    const rejected = {
      ...leaveBooking('own', start, 'REJECTED'),
      endOn: start,
      id: BOOKING_ID,
      employeeId: ME_ID,
      rejectReason: 'Besetzung Werkstatt',
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
      route.fulfill(
        json({ year: Number(start.slice(0, 4)), allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, pendingMinutes: 0, requiresApproval: true, bookings: [rejected] }),
      ),
    )
    await new AutoCorePage(page, '').navigate('/hr/leave')
    const row = page.locator('section[aria-labelledby=my-leave-heading] tbody tr').first()
    await expect(row).toContainText('Abgelehnt')
    await row.click()
    await expect(page.getByTestId('leave-reject-reason')).toHaveText('Besetzung Werkstatt')
    await testInfo.attach('leave-rejected-reason-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

