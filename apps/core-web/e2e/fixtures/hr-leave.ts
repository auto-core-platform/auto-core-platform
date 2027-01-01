import { expect, type Page } from '@playwright/test'
import { formatLocalDateInZone } from '../../src/lib/format/timezone'
import { AutoCorePage } from '../pom/AutoCorePage'

/** Shared HR leave mocks for the /hr/leave specs (own bookings in "Mein Urlaub", foreign ones in the team calendar). */
export const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
export const ME_ID = '11111111-1111-4111-8111-111111111111'
export const OTHER_ID = '22222222-2222-4222-8222-222222222222'
export const BOOKING_ID = '33333333-3333-4333-8333-333333333333'
export const REMAINING_BEFORE = 12875
export const REMAINING_AFTER = REMAINING_BEFORE + 1030
/** Rest after an own booking was extended by one day (AUT-1417). */
export const REMAINING_AFTER_EDIT = REMAINING_BEFORE - 515

export type HrLeaveMockState = {
  cancelled: boolean
  cancelStatus: number
  /** Team: first day of the month the calendar requests. Own: start of the booking (set by the mock). */
  from: string
  /** Own bookings only: no booking at all. */
  empty?: boolean
  /** Own bookings: status of the booking before any cancel (default BOOKED). */
  status?: string
  /** AUT-1417: PATCH answer status (default 200) and the values the last successful PATCH stored. */
  patchStatus?: number
  edited?: { endOn: string; note: string }
  /** AUT-2390: bodies of the bookings created by an edit that is split over New Year. */
  created?: unknown[]
  /** Own booking start (default today+14); the end is two days later. */
  ownStart?: string
  patched?: unknown[]
  /** AUT-1430: reason sent with the last successful cancel (the mock stores and returns it). */
  cancelReason?: string
  /** AUT-1433: type of the foreign (team) booking, default VACATION. */
  leaveType?: string
}

export type HrLeaveMockKind = 'own' | 'team'

export function addIsoDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** The year of the leave pages: Vienna starts a new year before UTC does. */
export function viennaYear(): number {
  return Number(formatLocalDateInZone(new Date(), 'Europe/Vienna').slice(0, 4))
}

export function isoDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

/** Console errors, uncaught page errors and failed HR/employee responses of the flow (failed loads of unmocked shell calls are not part of it). */
export function trackErrors(page: Page): string[] {
  const errors: string[] = []
  const isFlowUrl = (url: string) => /\/api\/(hr|employees)/.test(url)
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // "Failed to load resource" for unmocked shell calls is not part of the flow; every other console error is.
    const isResourceNoise = message.text().startsWith('Failed to load resource') && !isFlowUrl(message.location().url)
    if (!isResourceNoise) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && isFlowUrl(response.url())) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

export function leaveBooking(kind: HrLeaveMockKind, startOn: string, status = 'BOOKED', edited?: { endOn: string; note: string }, cancelReason?: string, leaveType = 'VACATION') {
  const own = kind === 'own'
  const ownerId = own ? ME_ID : OTHER_ID
  return {
    id: BOOKING_ID,
    employeeId: ownerId,
    startOn,
    endOn: edited?.endOn ?? (own ? addIsoDays(startOn, 2) : `${startOn.slice(0, 8)}02`),
    status,
    leaveType,
    dayPart: 'FULL',
    minutesCharged: 1030,
    note: edited?.note ?? 'Reise',
    ...(cancelReason ? { cancelReason } : {}),
    employee: { id: ownerId, name: own ? 'Werner Leiter' : 'Florian Brandl' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

/** AUT-1425: managers also load the open requests and the approval setting (none open, setting off). */
export async function mockLeaveApprovalDefaults(page: Page): Promise<void> {
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/pending'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave/settings'), (route) =>
    route.fulfill(json({ requiresApproval: false })),
  )
}

export async function mockHrLeave(page: Page, state: HrLeaveMockState, kind: HrLeaveMockKind) {
  const ownStart = state.ownStart ?? isoDaysFromNow(14)
  const remaining = () => (state.cancelled ? REMAINING_AFTER : state.edited ? REMAINING_AFTER_EDIT : REMAINING_BEFORE)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: remaining(),
        averageWorkdayMinutes: 480,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) => {
    const bookings = kind === 'own' && !state.empty ? [leaveBooking('own', ownStart, state.cancelled ? 'CANCELLED' : (state.status ?? 'BOOKED'), state.edited, state.cancelReason)] : []
    return route.fulfill(json({ year: Number(ownStart.slice(0, 4)), allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: remaining(), bookings }))
  })
  await mockLeaveApprovalDefaults(page)
  await mockPlannedOrders(page)
  // AUT-3104: the edit form previews like the booking dialog; specs may register their own preview afterwards.
  await mockBookablePreview(page)
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), (route) =>
    route.fulfill(json({ current: null, history: [] })),
  )
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { startOn: string; endOn: string }
      state.created = [...(state.created ?? []), body]
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...leaveBooking(kind, body.startOn), id: 'split-part', endOn: body.endOn }) })
    }
    const query = new URL(route.request().url()).searchParams
    // AUT-3088: the booking dialog asks for one employee's leave in the entered range. It is not the calendar's month.
    if (query.has('employeeId')) return route.fulfill(json([]))
    state.from = query.get('from') ?? state.from
    const own = kind === 'own' && !state.empty ? [leaveBooking('own', ownStart, state.cancelled ? 'CANCELLED' : (state.status ?? 'BOOKED'), state.edited, state.cancelReason)] : []
    return route.fulfill(json(kind === 'team' && !state.cancelled ? [leaveBooking('team', state.from, 'BOOKED', undefined, undefined, state.leaveType)] : own))
  })
  await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}$`), (route) => {
    if (state.patchStatus && state.patchStatus !== 200) {
      return route.fulfill({
        status: state.patchStatus,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: state.patchStatus, code: 'LEAVE_END_BEFORE_START', params: {} }),
      })
    }
    state.edited = route.request().postDataJSON() as { endOn: string; note: string }
    state.patched = [...(state.patched ?? []), state.edited]
    return route.fulfill(json(leaveBooking(kind, kind === 'own' ? ownStart : state.from, 'BOOKED', state.edited)))
  })
  await page.route(new RegExp(`/api/hr/leave/${BOOKING_ID}/cancel`), (route) => {
    if (state.cancelStatus !== 200) {
      return route.fulfill({
        status: state.cancelStatus,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: state.cancelStatus, code: 'HTTP_403', message: 'Forbidden' }),
      })
    }
    state.cancelled = true
    state.cancelReason = (route.request().postDataJSON() as { reason?: string } | null)?.reason
    return route.fulfill(json(leaveBooking(kind, kind === 'own' ? ownStart : state.from, 'CANCELLED', undefined, state.cancelReason)))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(
      json({
        data: [
          { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true },
          { id: OTHER_ID, name: 'Florian Brandl', role: 'MECHANIC', isActive: true, averageWorkdayMinutes: 480 },
        ],
        meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
      }),
    ),
  )
}

/** AUT-3105: the leave sheet asks the server for the employee's planned orders in the range (none by default). */
export async function mockPlannedOrders(page: Page, orders: Array<{ scheduledStartAt: string; scheduledEndAt: string }> = []): Promise<void> {
  await page.route(/\/api\/hr\/leave\/planned-orders/, (route) => {
    // Like the server: only orders that overlap the asked range.
    const query = new URL(route.request().url()).searchParams
    const inRange = orders.filter(
      (order) => order.scheduledStartAt.slice(0, 10) <= query.get('endOn')! && order.scheduledEndAt.slice(0, 10) >= query.get('startOn')!,
    )
    return route.fulfill(json({ orders: inRange }))
  })
}

/** Planner response without bookings: the open-requests rows read the planner (AUT-3087). */
export async function mockEmptyPlanner(page: Page, bookings: unknown[] = []): Promise<void> {
  await mockPlannedOrders(page)
  await page.route(/\/api\/workshop\/planner\?/, (route) =>
    route.fulfill(
      json({ timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings }),
    ),
  )
}

/** AUT-1421: the booking sheet previews the range first; a plausible bookable preview (Mon-Fri, 9 h per day, one part per year) keeps other flows unchanged. */
/** `everyDay` counts weekends too, for specs that need the server refusal of a range the preview would block. */
export async function mockBookablePreview(page: Page, options: { everyDay?: boolean; missingHolidayYear?: number } = {}): Promise<void> {
  await page.route(/\/api\/hr\/leave\/preview/, (route) => {
    const query = new URL(route.request().url()).searchParams
    const start = new Date(`${query.get('startOn')}T00:00:00Z`)
    const end = new Date(`${query.get('endOn')}T00:00:00Z`)
    const workdaysByYear = new Map<number, number>()
    for (const day = new Date(start); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
      if (!options.everyDay && day.getUTCDay() % 6 === 0) continue
      workdaysByYear.set(day.getUTCFullYear(), (workdaysByYear.get(day.getUTCFullYear()) ?? 0) + 1)
    }
    const parts = [...workdaysByYear].map(([year, workdays]) => ({
      year,
      workdays,
      minutesCharged: workdays * 540,
      remainingBeforeMinutes: REMAINING_BEFORE,
      remainingAfterMinutes: REMAINING_BEFORE - workdays * 540,
      bookable: true,
    }))
    const workdays = parts.reduce((sum, part) => sum + part.workdays, 0)
    return route.fulfill(json({ workdays, minutesCharged: workdays * 540, bookable: workdays > 0, parts, missingHolidayYear: options.missingHolidayYear ?? null }))
  })
}

/**
 * Opens /hr/leave with the team calendar. `state.from` names the booked cell and is empty until the calendar asked for its
 * month: a cell locator built before that looks for a test id that never exists.
 */
export async function openTeamLeave(page: Page, state: HrLeaveMockState) {
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await expect.poll(() => state.from, 'the team calendar asked for its month').not.toBe('')
}
