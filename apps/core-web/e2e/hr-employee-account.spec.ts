import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'

/**
 * AUT-1391: link / remove the login (Benutzerkonto) of an employee in the detail sheet, by name + e-mail.
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const MECHANIC_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TAKEN_USER_ID = '33333333-3333-4333-8333-333333333333'

const member = (userId: string, firstName: string, lastName: string, email: string) => ({
  id: `m-${userId}`,
  tenantId: 'test-tenant',
  userId,
  email,
  firstName,
  lastName,
  role: 'TECH',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const baseEmployee = {
  id: MECHANIC_ID,
  name: 'Markus Huber',
  role: 'MECHANIC',
  isActive: true,
  sortOrder: 0,
  userId: null as string | null,
  motherLanguageCode: null,
  hiredOn: '2026-01-01',
  annualLeaveMinutes: 12875,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 12875,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

type Options = { employee?: Partial<typeof baseEmployee> & { userEmail?: string | null }; members?: unknown[]; membersStatus?: number; patchStatus?: number; patchBody?: unknown }

async function mockEmployees(page: Page, options: Options = {}) {
  let employee = { ...baseEmployee, ...options.employee }
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: [employee], meta: { total: 1, page: 1, limit: 100, totalPages: 1 } })),
  )
  await page.route(new RegExp(`/api/employees/${MECHANIC_ID}$`), async (route) => {
    if (options.patchStatus && options.patchStatus >= 400) {
      return route.fulfill(json(options.patchBody ?? {}, options.patchStatus))
    }
    const patch = route.request().postDataJSON() as { userId?: string | null }
    employee = { ...employee, ...patch, userId: patch.userId ?? null }
    return route.fulfill(json(employee))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(
      json(
        options.membersStatus && options.membersStatus >= 400
          ? { message: 'Forbidden' }
          : {
              data: options.members ?? [
                member(USER_ID, 'Markus', 'Huber', 'markus.huber@example.com'),
                member(TAKEN_USER_ID, 'Eva', 'Berger', 'eva.berger@example.com'),
              ],
              meta: { total: 2, page: 1, limit: 100, totalPages: 1 },
            },
        options.membersStatus ?? 200,
      ),
    ),
  )
  await page.route(new RegExp(`/api/hr/employees/${MECHANIC_ID}/work-schedule`), (route) =>
    route.fulfill(json({ current: null, history: [] })),
  )
  await page.route(new RegExp(`/api/employees/${MECHANIC_ID}/inspection-evidence`), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 50, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
}

/** Collects console errors, page errors and failed or 4xx/5xx responses of the flow. */
function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function openDetail(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await new AutoCorePage(page, '').navigate('/hr/employees')
  const rowTable = page.getByRole('row', { name: /Markus Huber/ })
  if (await rowTable.count()) {
    await rowTable.first().click({ position: { x: 4, y: 4 } })
  } else {
    // Card list: the card's own button is the row target; the edge avoids the inline controls.
    await page.getByRole('listitem').filter({ hasText: 'Markus Huber' }).getByRole('button').first().click({ position: { x: 4, y: 4 } })
  }
  await expect(page.getByTestId('employee-detail-sheet')).toBeVisible()
}

test.describe('Employee login account (AUT-1391)', () => {
  test('mechanic without account shows the hint, then links an account by name', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockEmployees(page)
    await openDetail(page, 1280)

    await expect(page.getByTestId('employee-account-warning')).toContainText('Ohne Konto')
    await testInfo.attach('account-mechanic-without-account-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByLabel('Benutzerkonto').click()
    await page.getByRole('option', { name: 'Markus Huber (markus.huber@example.com)' }).click()
    await page.getByRole('button', { name: 'Stammdaten speichern' }).click()

    await expect(page.getByText('Benutzerkonto verknüpft')).toBeVisible()
    await expect(page.getByTestId('employee-account-warning')).toHaveCount(0)
    await expect(page.getByTestId('employee-detail-sheet')).not.toContainText(USER_ID)
    await testInfo.attach('account-linked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems, 'console/network errors').toEqual([])
  })

  test('removes a linked account', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockEmployees(page)
    await openDetail(page, 1280)
    await page.getByLabel('Benutzerkonto').click()
    await page.getByRole('option', { name: 'Markus Huber (markus.huber@example.com)' }).click()
    await page.getByRole('button', { name: 'Stammdaten speichern' }).click()
    await expect(page.getByText('Benutzerkonto verknüpft')).toBeVisible()

    await page.getByLabel('Benutzerkonto').click()
    await page.getByRole('option', { name: 'Kein Konto' }).click()
    await page.getByRole('button', { name: 'Stammdaten speichern' }).click()

    await expect(page.getByText('Benutzerkonto entfernt')).toBeVisible()
    await expect(page.getByTestId('employee-account-warning')).toBeVisible()
    expect(problems, 'console/network errors').toEqual([])
    await testInfo.attach('account-removed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('already linked account shows a German domain message, not the English 409 text', async ({ page }, testInfo) => {
    await mockEmployees(page, {
      patchStatus: 409,
      patchBody: { statusCode: 409, code: 'EMPLOYEE_USER_ALREADY_LINKED', message: 'already linked' },
    })
    await openDetail(page, 1280)
    await page.getByLabel('Benutzerkonto').click()
    await page.getByRole('option', { name: 'Eva Berger (eva.berger@example.com)' }).click()
    await page.getByRole('button', { name: 'Stammdaten speichern' }).click()

    const inlineError = page.getByTestId('employee-account-error')
    await expect(inlineError).toHaveText('Dieses Benutzerkonto ist bereits mit einem anderen Mitarbeiter verknüpft.')
    await expect(inlineError).toBeInViewport()
    await expect(page.getByText('already linked')).toHaveCount(0)
    await testInfo.attach('account-already-linked-error-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('empty state without team members', async ({ page }, testInfo) => {
    await mockEmployees(page, { members: [] })
    await openDetail(page, 1280)
    await expect(page.getByText('Keine aktiven Teammitglieder')).toBeVisible()
    await testInfo.attach('account-empty-members-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('error state when accounts cannot be loaded', async ({ page }, testInfo) => {
    await mockEmployees(page, { membersStatus: 403 })
    await openDetail(page, 1280)
    await expect(page.getByRole('alert').filter({ hasText: 'Konten konnten nicht geladen werden' })).toBeVisible()
    await testInfo.attach('account-load-failed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const width of [1280, 375]) {
    test(`AUT-1392 list and detail show the account e-mail, search finds it, no UUID (${width}px)`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      // The member list has no entry for the linked login, so the e-mail can only come from the employee API.
      await mockEmployees(page, {
        members: [member(TAKEN_USER_ID, 'Eva', 'Berger', 'eva.berger@example.com')],
        employee: { userId: USER_ID, userEmail: 'tablet-mechanic@auto.core.at' },
      })
      await page.setViewportSize({ width, height: 900 })
      await new AutoCorePage(page, '').navigate('/hr/employees')
      await expect(page.getByText('Markus Huber').first()).toBeVisible()

      // The 375px card list has no login column; there the e-mail shows in the detail sheet.
      if (width >= 1024) {
        const cell = page.getByText('tablet-mechanic@auto.core.at').first()
        await cell.scrollIntoViewIfNeeded()
        await expect(cell).toBeInViewport()
        await testInfo.attach(`account-email-in-list-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      }
      await expect(page.locator('body')).not.toContainText(USER_ID)

      const search = page.getByPlaceholder(/such/i).first()
      await search.fill('tablet-mechanic')
      await expect(page.getByText('Markus Huber').first()).toBeVisible()
      await testInfo.attach(`account-email-search-hit-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await search.fill('22222222')
      await expect(page.getByText('Markus Huber')).toHaveCount(0)
      await testInfo.attach(`account-uuid-search-no-hit-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await search.fill('')
      await openDetail(page, width)
      await expect(page.getByTestId('employee-account-field')).toContainText('tablet-mechanic@auto.core.at')
      await expect(page.getByTestId('employee-detail-sheet')).not.toContainText(USER_ID)
      await testInfo.attach(`account-email-in-detail-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console/network errors').toEqual([])
    })
  }

  for (const width of [375]) {
    test(`picker is usable at ${width}px (44px targets, no page scroll)`, async ({ page }, testInfo) => {
      await mockEmployees(page)
      await openDetail(page, width)
      const trigger = page.getByLabel('Benutzerkonto')
      await expect(trigger).toBeVisible()
      const box = (await trigger.boundingBox())!
      expect(box.height, 'picker height').toBeGreaterThanOrEqual(44)
      expect(box.x + box.width, 'picker right edge').toBeLessThanOrEqual(width)
      await expectNoPageScroll(page)
      await trigger.click()
      await expect(page.getByRole('option', { name: 'Kein Konto' })).toBeVisible()
      await testInfo.attach(`account-picker-open-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
