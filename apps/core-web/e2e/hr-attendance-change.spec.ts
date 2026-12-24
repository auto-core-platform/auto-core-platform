import { test, expect, type Locator, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { expectNoPageScroll } from './utils/phone-layout'
import { formatLocalDateInZone, zonedWallClockToUtc } from '../src/lib/format/timezone'

/**
 * AUT-3008: a changed punch says who changed it, when, the old value and why, for the manager on /hr/clock and for
 * the employee on their own times. Dates come from the real clock in the tenant time zone, never from literals.
 */
const ZONE = 'Europe/Vienna'
const EMPLOYEE_ID = '11111111-1111-4111-8111-111111111111'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const viennaDate = (date: Date) => formatLocalDateInZone(date, ZONE)
const dayOffset = (days: number) => viennaDate(new Date(Date.now() + days * 86_400_000))
const atVienna = (day: string, time: string) => {
  const [year, month, date] = day.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  return zonedWallClockToUtc(ZONE, year, month, date, hour, minute).toISOString()
}
const shown = (day: string, locale: 'de' | 'en') => {
  const [year, month, date] = day.split('-')
  return locale === 'de' ? `${date}.${month}.${year}` : `${date}/${month}/${year}`
}

type Row = Record<string, unknown> & { id: string; occurredAt: string }

const row = (overrides: Partial<Row> & Pick<Row, 'id' | 'occurredAt'>): Row => ({
  employeeId: EMPLOYEE_ID,
  type: 'CLOCK_OUT',
  source: 'SELF',
  note: null,
  createdAt: overrides.occurredAt,
  correctsEventId: null,
  voided: false,
  voidReason: null,
  voidedAt: null,
  needsReview: false,
  change: null,
  ...overrides,
})

/** Yesterday's automatic 23:59 Gehen, corrected to 17:00 by the manager at 00:05 today. */
function correctedRow(day: string): Row {
  return row({
    id: 'corrected',
    source: 'CORRECTION',
    occurredAt: atVienna(day, '17:00'),
    note: 'Vergessen auszustempeln',
    change: {
      kind: 'CHANGED',
      byName: 'Anna Berger',
      at: atVienna(dayOffset(0), '00:05'),
      previousAt: atVienna(day, '23:59'),
      previousType: 'CLOCK_OUT',
      reason: 'Vergessen auszustempeln',
    },
  })
}

function cancelledRow(day: string): Row {
  return row({
    id: 'cancelled',
    type: 'PAUSE',
    occurredAt: atVienna(day, '12:00'),
    voided: true,
    voidReason: 'Doppelt',
    change: { kind: 'CANCELLED', byName: 'Anna Berger', at: atVienna(dayOffset(0), '00:05'), previousAt: null, previousType: null, reason: 'Doppelt' },
  })
}

type Mocks = {
  role: 'OWNER' | 'SALES' | 'TECH'
  path?: string
  events?: () => Row[]
  todayEvents?: Row[]
  ownChanges?: Row[]
  clockStatus?: number
  onCorrect?: () => void
}

async function open(page: Page, mocks: Mocks) {
  await page.addInitScript((role) => window.localStorage.setItem('e2e-active-role', role), mocks.role)
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(json({
      userId: 'user-1', email: 'u@example.com', tenantId: 'tenant-1', activeRole: mocks.role, activeSiteId: 'site-1',
      defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
      memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: mocks.role }],
    })),
  )
  await ensureDefaultScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    mocks.clockStatus
      ? route.fulfill(json({ message: 'boom' }, mocks.clockStatus))
      : route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: mocks.todayEvents ?? [], ownChanges: mocks.ownChanges ?? [] })),
  )
  await page.route(new RegExp(`/api/hr/attendance/${EMPLOYEE_ID}/clock`), (route) =>
    route.fulfill(json({ timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: EMPLOYEE_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/day-totals/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) =>
    route.fulfill(json({ workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false })),
  )
  await page.route(/\/api\/hr\/attendance\/[^/]+\/correct$/, (route) => {
    mocks.onCorrect?.()
    return route.fulfill(json({ state: 'CLOCKED_OUT', event: mocks.events?.()[0] }))
  })
  await page.route(/\/api\/hr\/attendance(\?.*)?$/, (route) => route.fulfill(json(mocks.events?.() ?? [])))
  // AUT-3021: without attendance rights the page also loads the own past days.
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/events'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/attendance/day-totals'), (route) => route.fulfill(json([])))
  await new AutoCorePage(page, '').navigate(mocks.path ?? '/hr/clock')
}

async function attach(page: Page, testInfo: TestInfo, target: Locator, name: string) {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Zeiterfassung change history at 375px (AUT-3008)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the manager corrects a punch THEN the row names person, time, old value and reason', async ({ page }, testInfo) => {
    const day = dayOffset(0)
    let events = [row({ id: 'auto', occurredAt: atVienna(day, '00:01'), source: 'AUTO_SHIFT_CLOSE' })]
    await open(page, { role: 'OWNER', events: () => events, onCorrect: () => { events = [correctedRow(day)] } })
    await expect(page.getByTestId('attendance-change')).toHaveCount(0)

    await page.getByRole('button', { name: 'Korrigieren' }).first().click()
    const dialog = page.getByTestId('attendance-entry-dialog')
    await dialog.getByLabel('Uhrzeit').fill('00:00')
    await dialog.getByLabel(/Notiz|Grund/).fill('Vergessen auszustempeln')
    await dialog.getByRole('button', { name: /Korrigieren|Speichern/ }).click()

    const change = page.getByTestId('attendance-change')
    await expect(change).toHaveText(`Geändert von Anna Berger, ${shown(day, 'de')}, 00:05, vorher 23:59`)
    await expect(page.getByText('Vergessen auszustempeln')).toBeVisible()
    // The success toast slides in over the edge, so the line itself is measured instead of the page.
    await expect.poll(async () => {
      const box = await change.boundingBox()
      return box ? Math.round(box.x + box.width) : Number.POSITIVE_INFINITY
    }).toBeLessThanOrEqual(375)
    await attach(page, testInfo, change, `attendance-change-corrected-manager-de-375`)
  })

  test('WHEN the manager looks at a cancelled punch THEN the row names who cancelled it, when and why', async ({ page }, testInfo) => {
    const day = dayOffset(0)
    await open(page, { role: 'OWNER', events: () => [cancelledRow(day)] })

    const change = page.getByTestId('attendance-change')
    await expect(change).toHaveText(`Storniert von Anna Berger, ${shown(day, 'de')}, 00:05`)
    await expect(page.getByTestId('attendance-voided')).toContainText('Doppelt')
    await expectNoPageScroll(page)
    await attach(page, testInfo, change, `attendance-change-cancelled-manager-de-375`)
  })

  test('WHEN the employee looks at their own times THEN changes of today and of earlier days show with reason', async ({ page }, testInfo) => {
    const yesterday = dayOffset(-1)
    const today = correctedRow(dayOffset(0))
    await open(page, {
      role: 'SALES',
      todayEvents: [today],
      ownChanges: [today, { ...correctedRow(yesterday), id: 'older' }, cancelledRow(yesterday)],
    })

    const own = page.getByRole('region', { name: 'Geänderte Zeiten' })
    await expect(own.getByRole('listitem')).toHaveCount(2)
    await expect(own.getByText(`Geändert von Anna Berger, ${shown(dayOffset(0), 'de')}, 00:05, vorher 23:59`)).toBeVisible()
    await expect(own.getByText('Grund: Doppelt')).toBeVisible()
    await expect(page.getByTestId('attendance-change')).toHaveCount(3)
    await expectNoPageScroll(page)
    await attach(page, testInfo, own, `attendance-change-own-times-de-375`)
  })

  test('WHEN a mechanic opens the queue THEN their changed times show with person, old value and reason', async ({ page }, testInfo) => {
    const yesterday = dayOffset(-1)
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 25, pageCount: 1 } })),
    )
    await open(page, { role: 'TECH', path: '/mechanic/queue', ownChanges: [correctedRow(yesterday)] })

    const own = page.getByRole('region', { name: 'Geänderte Zeiten' })
    await expect(own.getByText(`Geändert von Anna Berger, ${shown(dayOffset(0), 'de')}, 00:05, vorher 23:59`)).toBeVisible()
    await expect(own.getByText('Grund: Vergessen auszustempeln')).toBeVisible()
    await expectNoPageScroll(page)
    await attach(page, testInfo, own, `attendance-change-mechanic-queue-de-375`)
  })

  test('WHEN nothing was changed THEN the employee sees no change line and no section', async ({ page }, testInfo) => {
    await open(page, { role: 'SALES', todayEvents: [row({ id: 'in', type: 'CLOCK_IN', occurredAt: atVienna(dayOffset(0), '00:01') })] })

    const heading = page.getByRole('heading', { name: 'Heutiger Verlauf' })
    await expect(heading).toBeVisible()
    await expect(page.getByTestId('attendance-change')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Geänderte Zeiten' })).toHaveCount(0)
    await attach(page, testInfo, heading, `attendance-change-own-none-de-375`)
  })

  test('WHEN the own times cannot be loaded THEN the error shows and no change section', async ({ page }, testInfo) => {
    await open(page, { role: 'SALES', clockStatus: 500 })

    const alert = page.getByRole('alert').first()
    await expect(alert).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('heading', { name: 'Geänderte Zeiten' })).toHaveCount(0)
    await attach(page, testInfo, alert, `attendance-change-own-error-de-375`)
  })
})
