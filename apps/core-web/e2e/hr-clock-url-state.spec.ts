import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { watchForErrors } from './utils/hr-employee-mocks'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackRequests } from './utils/settled-requests'

/**
 * AUT-1385: /hr/clock keeps the chosen employee and day in the URL (?employee=<id>&day=YYYY-MM-DD),
 * so reload, Back and shared links open the same view.
 */
const ZONE = 'Europe/Vienna'
const ME_ID = '11111111-1111-4111-8111-111111111111'
const FORMER_ID = '44444444-4444-4444-8444-444444444444'
const SABINE_ID = '22222222-2222-4222-8222-222222222222'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const emptyDay = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false }
const clock = { timezone: ZONE, state: 'CLOCKED_OUT', lastEvent: null, todayEvents: [], summary: emptyDay }

async function mockHr(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(json({ employee: { id: ME_ID, name: 'Thomas Brunner', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 }, clockState: 'CLOCKED_OUT', remainingLeaveMinutes: 12875, timezone: ZONE })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) => route.fulfill(json(clock)))
  await page.route(new RegExp(`/api/hr/attendance/${SABINE_ID}/clock`), (route) => route.fulfill(json(clock)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/day-totals/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/calendar/, (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/attendance'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/hr\/attendance\/summary/, (route) => route.fulfill(json(emptyDay)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({
      data: [
        { id: ME_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true },
        { id: SABINE_ID, name: 'Sabine Kern', role: 'MECHANIC', isActive: true },
      ],
      meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
    })),
  )
}

test.describe('Zeiterfassung selection in URL (AUT-1385)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('WHEN employee and day are chosen THEN they are in the URL and survive reload and Back', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    // A new selection, a reload and Back all cancel requests that still run.
    const requestsSettled = trackRequests(page)
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/clock')

    await requestsSettled()
    await page.getByLabel('Mitarbeiter').selectOption(SABINE_ID)
    await requestsSettled()
    await page.getByLabel('Anwesenheitstag').fill('05.12.2025')
    await expect(page).toHaveURL(new RegExp(`employee=${SABINE_ID}.*day=2025-12-05|day=2025-12-05.*employee=${SABINE_ID}`))

    await requestsSettled()
    await page.reload()
    await expect(page.getByLabel('Mitarbeiter')).toHaveValue(SABINE_ID)
    await expect(page.getByLabel('Anwesenheitstag')).toHaveValue('05.12.2025')
    await testInfo.attach('hr-clock-url-state-reload-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await requestsSettled()
    await page.goBack()
    await expect(page.getByLabel('Anwesenheitstag')).not.toHaveValue('05.12.2025')
    expect(problems).toEqual([])
  })

  test('WHEN a link with parameters is opened THEN exactly that view shows', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockHr(page)
    await new AutoCorePage(page, '').navigate(`/hr/clock?employee=${SABINE_ID}&day=2025-12-05`)

    await expect(page.getByLabel('Mitarbeiter')).toHaveValue(SABINE_ID)
    await expect(page.getByLabel('Anwesenheitstag')).toHaveValue('05.12.2025')
    await expect(page.getByTestId('attendance-employee-heading')).toContainText('Sabine Kern')
    await testInfo.attach('hr-clock-url-state-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the URL has an unknown employee THEN a not-found hint shows instead of another person', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/clock?employee=33333333-3333-4333-8333-333333333333&day=nonsense')

    await expect(page.getByTestId('clock-employee-not-found')).toContainText('Mitarbeiter nicht gefunden')
    await expect(page.getByLabel('Mitarbeiter')).toHaveValue('')
    await expect(page.getByTestId('attendance-employee-heading')).toHaveCount(0)
    await testInfo.attach('hr-clock-employee-not-found-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('AUT-2998: WHEN an inactive employee is clicked in the month THEN exactly that day opens and Nachtragen targets them', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockHr(page)
    const occurredAt = '2026-12-03T07:00:00.000Z'
    await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
      route.fulfill(json({
        data: [
          { id: ME_ID, name: 'Thomas Brunner', role: 'MECHANIC', isActive: true },
          { id: FORMER_ID, name: 'Zz Ehemalig', role: 'MECHANIC', isActive: false },
        ],
        meta: { total: 2, page: 1, limit: 100, pageCount: 1 },
      })),
    )
    await page.route(new RegExp(`/api/hr/attendance/${FORMER_ID}/clock`), (route) => route.fulfill(json(clock)))
    await page.route(/\/api\/hr\/attendance(\?.*)?$/, (route) =>
      route.fulfill(json([{
        id: 'e1', employeeId: FORMER_ID, type: 'CLOCK_IN', source: 'SELF', occurredAt, note: null, createdAt: occurredAt,
        correctsEventId: null, voided: false, voidReason: null, voidedAt: null, needsReview: false,
      }])),
    )
    await new AutoCorePage(page, '').navigate('/hr/clock?view=month&month=2026-12')

    await page.getByRole('button', { name: 'Zz Ehemalig', exact: true }).click()
    await page.getByTestId('month-day').click()
    await expect(page).toHaveURL(new RegExp(`employee=${FORMER_ID}`))
    await expect(page.getByLabel('Mitarbeiter')).toHaveValue(FORMER_ID)
    await expect(page.getByLabel('Mitarbeiter').locator('option:checked')).toHaveText('Zz Ehemalig (inaktiv)')
    await expect(page.getByTestId('attendance-employee-heading')).toContainText('Zz Ehemalig')
    await expect(page.getByRole('button', { name: 'Kommen' })).toBeDisabled()
    await expect(page.getByTestId('disabled-reason')).toContainText('Inaktiv')

    await page.getByTestId('attendance-add-entry').click()
    await expect(page.getByRole('dialog')).toContainText('Zz Ehemalig')
    await expect(page.getByRole('dialog')).not.toContainText('Thomas Brunner')
    await testInfo.attach('hr-clock-inactive-employee-add-dialog-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(page.getByRole('button', { name: 'Korrigieren' })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Stornieren' })).toBeEnabled()
    await testInfo.attach('hr-clock-inactive-employee-day-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test.describe('with 108 employees at 375px (AUT-3026)', () => {
    test.use({ viewport: { width: 375, height: 812 } })

    test('WHEN the link names the last of 108 employees THEN exactly that person opens and both lists find names', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      const staff = Array.from({ length: 108 }, (_, index) => ({
        id: index === 0 ? ME_ID : `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`,
        name: index === 0 ? 'Thomas Brunner' : index === 107 ? 'Stefan Wallner' : `Person ${String(index).padStart(3, '0')}`,
        role: 'MECHANIC',
        isActive: true,
      }))
      const last = staff[107]
      await mockHr(page)
      await page.route(new RegExp(`/api/hr/attendance/${last.id}/clock`), (route) => route.fulfill(json(clock)))
      // Registered after mockHr, so it wins: the API pages the list.
      await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
        const current = Number(new URL(route.request().url()).searchParams.get('page') ?? 1)
        return route.fulfill(json({
          data: staff.slice((current - 1) * 25, current * 25),
          meta: { total: staff.length, page: current, limit: 25, totalPages: 5 },
        }))
      })
      await new AutoCorePage(page, '').navigate(`/hr/clock?employee=${last.id}`)

      const select = page.getByLabel('Mitarbeiter', { exact: true })
      await expect(select).toHaveValue(last.id)
      await expect(select.locator('option')).toHaveCount(108)
      await expect(page.getByTestId('attendance-employee-heading')).toContainText('Stefan Wallner')

      await page.getByRole('searchbox', { name: 'Name suchen' }).fill('brunner thomas')
      await expect(select.locator('option')).toHaveCount(2)

      const overview = page.getByTestId('team-attendance-overview')
      await expect(overview.getByRole('listitem')).toHaveCount(108)
      await overview.getByRole('searchbox', { name: 'Im Team suchen' }).fill('wallner')
      await expect(overview.getByRole('listitem')).toHaveCount(1)
      await expectNoPageScroll(page)
      await testInfo.attach('hr-clock-name-search-108-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      await overview.getByRole('listitem').evaluate((row) => row.scrollIntoView({ block: 'center' }))
      await testInfo.attach('hr-clock-team-search-108-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })
})
