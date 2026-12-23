import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { convertedEmployee, EMPLOYEE_ID, HALF_DAY_MINUTES, halfDaySchedule } from './utils/leave-allowance-fixtures'

/**
 * AUT-3041: after 5 x 8.5 h became 5 x 4 h, leave booked before the switch stays in the entitled minutes. An allowance
 * edit changes the open leave by the typed difference, and the pro rata note shows the share of the annual allowance.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

/** Opens the leave section of the employee and collects the allowance minutes that are saved. */
async function openLeaveSection(page: Page, width: number, leave: Record<string, unknown>) {
  const patches: number[] = []
  const current = { ...convertedEmployee, ...leave }
  await page.setViewportSize({ width, height: 812 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [current], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}$`), async (route) => {
    if (route.request().method() === 'PATCH') {
      patches.push((route.request().postDataJSON() as { annualLeaveMinutes: number }).annualLeaveMinutes)
    }
    await route.fulfill(json(current))
  })
  await page.route(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`), (route) => route.fulfill(json(halfDaySchedule)))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(new RegExp(`/api/employees/${EMPLOYEE_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
  const scheduleLoaded = page.waitForResponse(new RegExp(`/api/hr/employees/${EMPLOYEE_ID}/work-schedule`))
  await new AutoCorePage(page, '').navigate('/hr/employees')
  await (width < 768 ? page.locator('[data-row-primary="true"]').first() : page.getByRole('cell', { name: /Tage$/ }).last()).click({
    position: { x: 6, y: 6 },
  })
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
  await scheduleLoaded
  return { sheet, patches }
}

for (const width of [1280, 375]) {
  test(`WHEN the allowance is lowered below the leave left after a schedule change THEN the confirmation shows the real remainder (${width}px)`, async ({
    page,
  }, testInfo) => {
    // 20 days (10200 min) booked before the switch: 847 min (3.5 days) are open.
    const { sheet, patches } = await openLeaveSection(page, width, { entitledLeaveMinutes: 11_047, remainingLeaveMinutes: 847 })

    // 19 days = 4560 min, 1087 less than 5647: 847 - 1087 = -240 min = -1 day.
    await sheet.getByLabel('Urlaubsanspruch (Tage)').fill('19')
    await sheet.getByRole('button', { name: 'Urlaub speichern' }).click()

    const confirm = page.getByRole('alertdialog')
    await expect(confirm.getByTestId('negative-leave-remaining')).toContainText(/[-−]1 Tag/)
    expect(patches).toEqual([])
    await testInfo.attach(`hr-leave-negative-after-schedule-change-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await confirm.getByRole('button', { name: 'Trotzdem speichern' }).click()
    await expect.poll(() => patches).toEqual([19 * HALF_DAY_MINUTES])
  })

  test(`WHEN the schedule changed in the hire year THEN the pro rata note shows the share of the annual allowance (${width}px)`, async ({
    page,
  }, testInfo) => {
    // German entity, hired 1 July, 5 days booked before the switch: 4174 entitled minutes, but 6 of 12 months are 11.8 days.
    const { sheet } = await openLeaveSection(page, width, {
      hiredOn: '2026-07-01',
      entitledLeaveMinutes: 4174,
      leaveEntitlementMonths: 6,
      remainingLeaveMinutes: 1624,
    })

    const note = sheet.getByTestId('employee-leave-proration')
    await expect(note).toHaveText('Anteilig 2026: 6 von 12 Monaten (ab 01.07.2026) = 11,8 Tage')
    await note.scrollIntoViewIfNeeded()
    await testInfo.attach(`hr-leave-proration-after-schedule-change-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
