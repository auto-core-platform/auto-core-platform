import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1432: team calendar month navigation has distinct labels, a "Heute" button and keeps the month in the URL. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-12-14T09:00:00+01:00')

/** Console errors, uncaught errors, failed requests and 4xx/5xx responses of the flow. */
function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

async function mockHr(page: Page) {
  await page.clock.setFixedTime(NOW)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), (route) =>
    route.fulfill(json({ current: null, history: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
    route.fulfill(
      json({
        employee: { id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
        clockState: 'CLOCKED_OUT',
        remainingLeaveMinutes: 12875,
        timezone: 'Europe/Vienna',
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
    route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
}


for (const width of [1280, 375]) {
  test(`AUT-1432: WHEN the month is paged THEN the URL carries it, it survives reload and Heute returns (${width}px)`, async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/leave?month=2027-07')

    // WHEN the link opens THEN July 2027 is shown.
    await expect(page.getByText('Juli 2027')).toBeVisible()
    await testInfo.attach(`hr-leave-month-url-july-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    // Distinct names: the year switcher keeps its own labels.
    const previousMonth = page.getByRole('button', { name: 'Vormonat', exact: true })
    const nextMonth = page.getByRole('button', { name: 'Folgemonat', exact: true })
    // "Zurück"/"Weiter" now name only the table paging of "Mein Urlaub", not the month switch.
    await expect(page.getByRole('button', { name: 'Zurück', exact: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toHaveCount(1)
    expect((await nextMonth.boundingBox())!.height).toBeGreaterThanOrEqual(width < 1024 ? 44 : 28)

    await nextMonth.click()
    await expect(page.getByText('August 2027')).toBeVisible()
    await expect(page).toHaveURL(/month=2027-08/)
    await page.reload()
    await expect(page.getByText('August 2027')).toBeVisible()
    await page.goBack()
    await expect(page.getByText('Juli 2027')).toBeVisible()
    await previousMonth.click()
    await expect(page.getByText('Juni 2027')).toBeVisible()

    // Heute jumps back to the tenant's current month.
    await page.getByRole('button', { name: 'Heute', exact: true }).click()
    await expect(page.getByText('Dezember 2026')).toBeVisible()
    await expect(page).toHaveURL(/month=2026-12/)
    await testInfo.attach(`hr-leave-month-today-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('AUT-1432: WHEN the month param is invalid THEN the current month is shown', async ({ page }, testInfo) => {
  const errors = collectErrors(page)
  await mockHr(page)
  await new AutoCorePage(page, '').navigate('/hr/leave?month=2027-13')
  await expect(page.getByText('Dezember 2026')).toBeVisible()
  await testInfo.attach('hr-leave-month-invalid-param-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
