import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockEmployeesApi, watchForErrors } from './utils/hr-employee-mocks'
import { isTableRow } from './utils/list-row'

/**
 * AUT-1391: link / remove the login (Benutzerkonto) of an employee in the detail sheet, by name + e-mail.
 */
const MECHANIC_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TAKEN_USER_ID = '33333333-3333-4333-8333-333333333333'

const member = (userId: string, firstName: string, lastName: string, email: string, role = 'TECH') => ({
  id: `m-${userId}`,
  tenantId: 'test-tenant',
  userId,
  email,
  firstName,
  lastName,
  role,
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

type Options = {
  employee?: Partial<typeof baseEmployee> & { userEmail?: string | null }
  members?: unknown[]
  otherEmployees?: unknown[]
  membersStatus?: number
  patchStatus?: number
  patchBody?: unknown
}

async function mockEmployees(page: Page, options: Options = {}) {
  // An empty search asks for "Meinten Sie" suggestions (AUT-1249); none exist here.
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await mockEmployeesApi(page, {
    ...options,
    employee: { ...baseEmployee, ...options.employee },
    members: options.members ?? [
      member(USER_ID, 'Markus', 'Huber', 'markus.huber@example.com'),
      member(TAKEN_USER_ID, 'Eva', 'Berger', 'eva.berger@example.com'),
    ],
  })
}

async function openDetail(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await new AutoCorePage(page, '').navigate('/hr/employees')
  const rowTable = page.getByRole('row', { name: /Markus Huber/ })
  if (await isTableRow(page, 'Markus Huber')) {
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

    await test.step('links an account by name', async () => {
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
    })

    await test.step('removes the linked account again', async () => {
      await page.getByLabel('Benutzerkonto').click()
      await page.getByRole('option', { name: 'Kein Konto' }).click()
      await page.getByRole('button', { name: 'Stammdaten speichern' }).click()

      await expect(page.getByText('Benutzerkonto entfernt')).toBeVisible()
      await expect(page.getByTestId('employee-account-warning')).toBeVisible()
      await testInfo.attach('account-removed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    })
    expect(problems, 'console/network errors').toEqual([])
  })

  for (const width of [1280]) {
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

  for (const width of [1280, 375]) {
    test(`AUT-2286 picker shows role, disables accounts linked to another employee (${width}px)`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockEmployees(page, {
        members: [
          member(TAKEN_USER_ID, 'Eva', 'Berger', 'eva.berger@example.com'),
          member('44444444-4444-4444-8444-444444444444', 'Anna', 'Admin', 'anna.admin@example.com', 'ADMIN'),
          member(USER_ID, 'Tom', 'Tech', 'tom.tech@example.com'),
        ],
        otherEmployees: [{ ...baseEmployee, id: '55555555-5555-4555-8555-555555555555', name: 'Lukas Hofer', userId: TAKEN_USER_ID }],
      })
      await openDetail(page, width)
      await page.getByLabel('Benutzerkonto').click()

      const options = page.getByRole('option')
      await expect(options.nth(1)).toContainText('Tom Tech (tom.tech@example.com)')
      await expect(options.nth(1)).toContainText('Mechaniker')
      await expect(options.nth(2)).toContainText('Administrator')
      await expect(options.nth(3)).toContainText('verknüpft mit Lukas Hofer')
      await expect(options.nth(3)).toHaveAttribute('aria-disabled', 'true')
      for (let index = 1; index < 4; index += 1) {
        const box = await options.nth(index).boundingBox()
        expect(box, `option ${index} visible`).not.toBeNull()
        expect(box!.x + box!.width, `option ${index} inside viewport`).toBeLessThanOrEqual(width)
      }
      await testInfo.attach(`account-picker-linked-disabled-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems, 'console/network errors').toEqual([])
    })
  }
})
