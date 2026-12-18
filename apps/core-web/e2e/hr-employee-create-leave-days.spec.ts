import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockEmployee } from './utils/mock-factories'

/**
 * AUT-1393: the create dialog has a single leave field (days). The client sends days and the server converts them
 * with the newly created work schedule, so no minute value is computed client-side.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222'
const emptyPage = { data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } }
const AVG_MINUTES = 515
const created = {
  id: EMPLOYEE_ID,
  name: 'Test Tage',
  role: 'MECHANIC',
  sortOrder: 0,
  isActive: true,
  hiredOn: null,
  annualLeaveMinutes: 25 * AVG_MINUTES,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 25 * AVG_MINUTES,
  averageWorkdayMinutes: AVG_MINUTES,
}

/** Mocks the roster routes and collects console/network problems; `posted()` returns the POST body. */
async function setupEmployeeCreateRoutes(page: Page, createdEmployee: unknown) {
  const problems: string[] = []
  let postedBody: Record<string, unknown> | null = null
  let employees: unknown[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`)
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), async (route) => {
    if (route.request().method() === 'POST') {
      postedBody = route.request().postDataJSON() as Record<string, unknown>
      employees = [createdEmployee]
      await route.fulfill({ ...json(createdEmployee), status: 201 })
      return
    }
    await route.fulfill(json({ data: employees, meta: { total: employees.length, page: 1, limit: 100, totalPages: 1 } }))
  })
  await page.route(/\/api\/hr\/employees\/[^/]+\/work-schedule/, (route) => route.fulfill(json(schedule)))
  await page.route(/\/api\/employees\/[^/]+\/inspection-evidence/, (route) => route.fulfill(json(emptyPage)))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  return { problems, posted: () => postedBody }
}

const workday = (weekday: number, isWorking: boolean) => ({
  weekday,
  isWorking,
  startTime: isWorking ? '08:00' : null,
  endTime: isWorking ? '17:35' : null,
  breakMinutes: isWorking ? 60 : 0,
})
const schedule = {
  current: {
    id: 'sched-1',
    effectiveFrom: '2026-01-01',
    siteId: null,
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => workday(weekday, weekday <= 5)),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  history: [],
}

for (const width of [1280, 375]) {
  test(`AUT-1393: WHEN 25 days are entered THEN only days are sent and the detail shows about 25 days (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const { problems, posted } = await setupEmployeeCreateRoutes(page, created)
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Mitarbeiter anlegen' })).toBeVisible()
    await expect(dialog.getByText('Teammitglied der Werkstatt hinzufügen.')).toHaveCount(0)
    await dialog.getByLabel('Name', { exact: true }).fill('Test Tage')
    await dialog.getByLabel('Urlaub (Tage)').fill('25')
    await expect(dialog.getByLabel('Urlaub (Min.)')).toHaveCount(0)
    await testInfo.attach(`hr-employee-create-leave-days-dialog-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect.poll(() => posted()).not.toBeNull()
    expect(posted()).toMatchObject({ name: 'Test Tage', annualLeaveDays: 25 })
    expect(posted()).not.toHaveProperty('annualLeaveMinutes')
    // AUT-1408: the detail of the new employee is open right after creating; AUT-2449: without a "Nächste Schritte" box.
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByTestId('employee-detail-sheet')).toBeVisible()
    await expect(sheet.getByText('Nächste Schritte')).toHaveCount(0)
    await testInfo.attach(`hr-employee-created-detail-no-next-steps-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await sheet.getByRole('button', { name: 'Urlaub', exact: true }).click()
    await expect(sheet.getByText('25 Tage', { exact: true }).first()).toBeVisible()
    await testInfo.attach(`hr-employee-create-leave-days-detail-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
}

for (const width of [1280, 375]) {
  test(`AUT-1405: WHEN an office employee is created THEN role Buchhaltung / Büro is sent and listed (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const office = createMockEmployee({ id: '33333333-3333-4333-8333-333333333333', name: 'Anna Buero', role: 'ACCOUNTING' })
    const { problems, posted } = await setupEmployeeCreateRoutes(page, office)
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('Anna Buero')
    await dialog.getByRole('combobox').first().click()
    for (const label of ['Werkstattleiter', 'Verkauf', 'Lehrling', 'Aufbereitung', 'Sonstige', 'Teiledienst / Lager']) {
      await expect(page.getByRole('option', { name: label })).toBeVisible()
    }
    await page.getByRole('option', { name: 'Buchhaltung / Büro' }).click()
    await testInfo.attach(`hr-employee-create-role-office-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: 'Anlegen' }).click()
    await expect.poll(() => posted()).not.toBeNull()
    expect(posted()).toMatchObject({ name: 'Anna Buero', role: 'ACCOUNTING' })
    await expect(page.getByTestId('employee-detail-sheet')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    // With the sheet closed, name and role can only come from the list.
    await expect(page.getByText('Anna Buero').first()).toBeVisible()
    await expect(page.getByText('Buchhaltung / Büro').first()).toBeVisible()
    await testInfo.attach(`hr-employee-create-role-listed-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })
}

for (const width of [1280, 375]) {
  test(`AUT-1407: WHEN the name is only spaces THEN the field shows "Name des Mitarbeiters ist erforderlich" and nothing is sent (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    const { problems, posted } = await setupEmployeeCreateRoutes(page, created)
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('   ')
    await dialog.getByRole('button', { name: 'Anlegen' }).click()

    await expect(dialog.getByRole('alert')).toHaveText('Name des Mitarbeiters ist erforderlich')
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveAttribute('aria-invalid', 'true')
    expect(posted()).toBeNull()
    await testInfo.attach(`hr-employee-create-name-required-de-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByLabel('Name', { exact: true }).fill('Test Tage')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    expect(problems).toEqual([])
  })
}

const INVALID_CREATE_CASES = [
  { slug: 'sort-order', label: 'Position im Planer', message: 'Position im Planer muss eine nicht negative Ganzzahl sein' },
  { slug: 'leave-days', label: 'Urlaub (Tage)', message: 'Urlaubstage müssen eine nicht negative Zahl sein' },
]
for (const width of [1280, 375]) {
  for (const { slug, label, message } of INVALID_CREATE_CASES) {
    test(`AUT-1407: WHEN ${label} is -1 THEN the toast says "${message}" and nothing is sent (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const { problems, posted } = await setupEmployeeCreateRoutes(page, created)
      await new AutoCorePage(page, '').navigate('/hr/employees')

      await page.getByRole('button', { name: '+ Mitarbeiter' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Name', { exact: true }).fill('Test Tage')
      await dialog.getByLabel(label).fill('-1')
      await dialog.getByRole('button', { name: 'Anlegen' }).click()

      const toast = page.locator('[data-sonner-toast][data-type="error"]')
      await expect(toast).toHaveText(message)
      await expect(toast).toHaveCSS('opacity', '1')
      // The toast slides in from the bottom: wait until it rests fully inside the viewport.
      await expect
        .poll(async () => {
          const box = await toast.boundingBox()
          return box !== null && box.y + box.height <= 812 && box.x >= 0 && box.x + box.width <= width
        })
        .toBe(true)
      await page.waitForTimeout(400)
      await expect(page.getByText('Mitarbeiter konnte nicht angelegt werden')).toHaveCount(0)
      expect(posted()).toBeNull()
      await testInfo.attach(`hr-employee-create-${slug}-invalid-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(problems).toEqual([])
    })
  }
}

for (const [lang, create, subtitle, oldPlanner, planner, defaultLanguage] of [
  ['de', '+ Mitarbeiter', 'Teammitglied der Werkstatt hinzufügen.', 'Reihenfolge im Planer', 'Position im Planer', 'Standardsprache des Betriebs'],
  ['en', '+ Employee', 'Add a team member to the workshop.', 'Planner order', 'Planner position', 'Workshop default language'],
] as const) {
  test(`AUT-2637: WHEN the create dialog opens THEN there is no subtitle and the fields are clearly named (${lang})`, async ({ page }, testInfo) => {
    if (lang === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await page.setViewportSize({ width: 375, height: 812 })
    const { problems } = await setupEmployeeCreateRoutes(page, created)
    await new AutoCorePage(page, '').navigate('/hr/employees')
    await page.getByRole('button', { name: create }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText(subtitle)).toHaveCount(0)
    await expect(dialog.getByText(oldPlanner)).toHaveCount(0)
    await expect(dialog.getByText(planner)).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: lang === 'de' ? 'Muttersprache' : 'Mother Language' })).toContainText(defaultLanguage)
    await testInfo.attach(`hr-employee-create-dialog-labels-${lang}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}
