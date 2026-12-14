import { test, expect, type Page } from '@playwright/test'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockLeaveApprovalDefaults } from './fixtures/hr-leave'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1432: team calendar month navigation has distinct labels, a "Heute" button and keeps the month in the URL. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const ME_ID = '11111111-1111-4111-8111-111111111111'
const PALETTE_INPUT = 'Teile, Kunden, Fahrzeuge, Aufträge oder Befehle suchen'
const NOW = new Date('2026-12-14T09:00:00+01:00')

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
  await mockLeaveApprovalDefaults(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [{ id: ME_ID, name: 'Werner Leiter', role: 'MECHANIC', isActive: true }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill(json({ mechanics: [], bays: [] })))
  await page.route(/\/api\/workshop\/holidays(\?.*)?$/, (route) => route.fulfill(json({ data: [] })))
}


for (const width of [1280, 375]) {
  test(`AUT-1432: WHEN the month is paged THEN the URL carries it, it survives reload and Heute returns (${width}px)`, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width, height: 812 })
    await mockHr(page)
    await new AutoCorePage(page, '').navigate('/hr/leave?month=2027-07')

    // WHEN the link opens THEN July 2027 is shown.
    await expect(page.getByText('Juli 2027')).toBeVisible()
    await page.getByRole('region', { name: 'Teamurlaub' }).scrollIntoViewIfNeeded()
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
    await page.getByRole('region', { name: 'Teamurlaub' }).scrollIntoViewIfNeeded()
    await testInfo.attach(`hr-leave-month-today-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('AUT-1432: WHEN the month param is invalid THEN the current month is shown', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await mockHr(page)
  await new AutoCorePage(page, '').navigate('/hr/leave?month=2027-13')
  await expect(page.getByText('Dezember 2026')).toBeVisible()
  await page.getByRole('region', { name: 'Teamurlaub' }).scrollIntoViewIfNeeded()
  await testInfo.attach('hr-leave-month-invalid-param-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test('AUT-1432: WHEN Cmd+K runs Folgemonat, Vormonat and Heute THEN the month and ?month= change each time', async ({ page }, testInfo) => {
  const errors = collectFlowErrors(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await mockHr(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await expect(page.getByText('Dezember 2026')).toBeVisible()

  const runFromPalette = async (actionId: string) => {
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox', { name: PALETTE_INPUT })
    await expect(input).toBeVisible()
    const palette = page.getByRole('dialog').filter({ has: input })
    await palette.locator(`[data-action-id="${actionId}"]`).click()
    await expect(input).toBeHidden()
  }

  await page.keyboard.press('Control+k')
  const paletteInput = page.getByRole('combobox', { name: PALETTE_INPUT })
  const palette = page.getByRole('dialog').filter({ has: paletteInput })
  for (const id of ['hrLeave.previousMonth', 'hrLeave.currentMonth', 'hrLeave.nextMonth']) {
    await expect(palette.locator(`[data-action-id="${id}"]`)).toBeVisible()
  }
  await testInfo.attach('hr-leave-month-palette-entries-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('Escape')

  await runFromPalette('hrLeave.nextMonth')
  await expect(page.getByText('Jänner 2027')).toBeVisible()
  await expect(page).toHaveURL(/month=2027-01/)
  await expect(page).not.toHaveURL(/action=/)
  await runFromPalette('hrLeave.previousMonth')
  await expect(page.getByText('Dezember 2026')).toBeVisible()
  await runFromPalette('hrLeave.nextMonth')
  await runFromPalette('hrLeave.nextMonth')
  await expect(page.getByText('Februar 2027')).toBeVisible()
  await runFromPalette('hrLeave.currentMonth')
  await expect(page.getByText('Dezember 2026')).toBeVisible()
  await expect(page).toHaveURL(/month=2026-12/)
  await page.getByRole('region', { name: 'Teamurlaub' }).scrollIntoViewIfNeeded()
  await testInfo.attach('hr-leave-month-palette-today-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
