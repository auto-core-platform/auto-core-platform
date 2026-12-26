import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockJson } from './helpers/quick-register'
import { isTableRow } from './utils/list-row'

/**
 * AUT-1397: Mitarbeiter context menu — "Deaktivieren" (with undo) for active employees,
 * "Endgültig löschen" only for inactive ones and only after a confirmation naming the employee.
 */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const employee = (id: string, name: string, isActive: boolean) => ({
  id,
  name,
  role: 'MECHANIC',
  plannable: true,
  isActive,
  sortOrder: 0,
  motherLanguageCode: null,
  hiredOn: null,
  annualLeaveMinutes: 0,
  carryoverMinutes: 0,
  leaveBalanceYear: 2026,
  remainingLeaveMinutes: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

async function mockEmployees(
  page: Page,
  calls: string[],
  failDelete = false,
  conflictBody: unknown = { message: 'Conflict' },
  openOrders: unknown[] = [],
  restoredOrderCount = 0,
  sites: unknown[] = [],
) {
  const rows = [employee('e1', 'Anna Aktiv', true), employee('e2', 'Ivo Inaktiv', false), employee('e3', 'Mia Mechanikerin', true)]
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/employees\/e1\/open-orders$/, (route) =>
    route.fulfill(json({ count: openOrders.length, orders: openOrders, sites })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) =>
    route.fulfill(json({ data: rows, meta: { total: 3, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/employees\/e[123]$/, async (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${new URL(request.url()).pathname} ${request.postData() ?? ''}`.trim())
    if (request.method() === 'DELETE' && failDelete) {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(conflictBody) })
    }
    if (request.method() === 'DELETE') return route.fulfill(json({ id: 'e2', deleted: true }))
    const body = JSON.parse(request.postData() ?? '{}') as { reassignOpenOrdersTo?: string; reassignOpenOrdersBySite?: unknown[]; restoreOrderIds?: string[] }
    if (body.reassignOpenOrdersTo !== undefined || body.reassignOpenOrdersBySite !== undefined) {
      const ids = (openOrders as { id: string }[]).map((order) => order.id)
      return route.fulfill(json({ ...rows[0], reassignedOrderIds: ids }))
    }
    if (body.restoreOrderIds) return route.fulfill(json({ ...rows[0], restoredOrderCount }))
    return route.fulfill(json(rows[0]))
  })
}

// Desktop: right-click the row's last cell (the "..." cell; the click bubbles to the row); the table's own context menu renders its items as buttons.
// Phone list: the row actions dropdown, whose items are menuitems.
async function openRowMenu(page: Page, name: string) {
  const row = page.getByRole('row').filter({ hasText: name })
  if (await isTableRow(page, name)) {
    await row.getByRole('cell').last().click({ button: 'right' })
    return
  }
  await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: /Zeilenaktionen/ }).click()
}

// Sonner fades the toast in; wait until it is fully opaque so the screenshot is readable.
async function settledDeactivatedToast(page: Page) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Mitarbeiter deaktiviert' })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(toast.getByRole('button', { name: 'Rückgängig' })).toBeVisible()
}

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

const menuItem = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('button', { name, exact: true }))

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee delete flow ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('active employee: menu offers Deaktivieren (no Löschen) and toast has Rückgängig', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')

      await openRowMenu(page, 'Anna Aktiv')
      await expect(menuItem(page, 'Löschen')).toHaveCount(0)
      await menuItem(page, 'Deaktivieren').click()
      await expect(page.getByTestId('employee-deactivate-dialog')).toContainText('Keine offenen Aufträge.')
      await testInfo.attach(`employee-deactivate-dialog-empty-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByTestId('employee-deactivate-dialog').getByRole('button', { name: 'Deaktivieren' }).click()

      await settledDeactivatedToast(page)
      expect(calls[0]).toContain('PATCH /api/employees/e1')
      expect(calls[0]).toContain('"isActive":false')
      await testInfo.attach(`employee-deactivated-undo-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Rückgängig' }).click()
      await expect.poll(() => calls.some((c) => c.includes('"isActive":true'))).toBe(true)
    })

    test('inactive employee: Endgültig löschen needs confirmation naming the employee', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockEmployees(page, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')

      await openRowMenu(page, 'Ivo Inaktiv')
      await menuItem(page, 'Endgültig löschen').click()

      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('Ivo Inaktiv')
      expect(calls.filter((c) => c.startsWith('DELETE'))).toHaveLength(0)
      await testInfo.attach(`employee-delete-confirm-${label}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: 'Abbrechen' }).click()
      expect(calls.filter((c) => c.startsWith('DELETE'))).toHaveLength(0)

      await openRowMenu(page, 'Ivo Inaktiv')
      await menuItem(page, 'Endgültig löschen').click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Endgültig löschen' }).click()
      await expect(page.getByText('Mitarbeiter gelöscht')).toBeVisible()
      expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual(['DELETE /api/employees/e2'])
      await testInfo.attach(`employee-deleted-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test.describe(`Employee deactivate with open orders ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })
    const orders = [
      { id: 'o1', orderNumber: 'A-1', status: 'SCHEDULED' },
      { id: 'o2', orderNumber: 'A-2', status: 'INTAKE' },
      { id: 'o3', orderNumber: 'A-3', status: 'INTAKE' },
      { id: 'o4', orderNumber: 'A-4', status: 'IN_PROGRESS' },
    ]

    if (label !== 'de-375') {
      test('dialog lists open orders and hands them to another mechanic', async ({ page }, testInfo) => {
        const errors = watchErrors(page)
        const calls: string[] = []
        await mockEmployees(page, calls, false, undefined, orders)
        await new AutoCorePage(page, '').navigate('/hr/employees')
  
        await openRowMenu(page, 'Anna Aktiv')
        await menuItem(page, 'Deaktivieren').click()
        const dialog = page.getByTestId('employee-deactivate-dialog')
        await expect(dialog).toContainText('4 offene Aufträge')
        await expect(dialog).toContainText('In Arbeit')
        expect(calls).toHaveLength(0)
        await testInfo.attach(`employee-deactivate-dialog-orders-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
  
        await dialog.getByRole('combobox').click()
        await page.getByRole('option', { name: 'Mia Mechanikerin' }).click()
        await dialog.getByRole('button', { name: 'Deaktivieren' }).click()
  
        await settledDeactivatedToast(page)
        expect(calls[0]).toContain('PATCH /api/employees/e1')
        expect(calls[0]).toContain('"reassignOpenOrdersTo":"e3"')
        expect(errors).toEqual([])
        await testInfo.attach(`employee-deactivated-reassigned-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }

      for (const [scenario, restored, mechanic, fromId, message] of [
        ['all-back', 4, 'Mia Mechanikerin', '"e3"', 'Mitarbeiter aktiviert, 4 Aufträge zurückgegeben'],
        ['partly-kept', 1, 'Mia Mechanikerin', '"e3"', 'Mitarbeiter aktiviert. 3 Aufträge bleiben bei Mia Mechanikerin.'],
        ['cleared', 1, null, 'null', 'Mitarbeiter aktiviert. 3 Aufträge bleiben anderweitig zugewiesen.'],
      ] as const) {
        test(`undo after handover ${scenario}: orders return, toast tells what stayed`, async ({ page }, testInfo) => {
          const errors = watchErrors(page)
          const calls: string[] = []
          await mockEmployees(page, calls, false, undefined, orders, restored)
          await new AutoCorePage(page, '').navigate('/hr/employees')

          await openRowMenu(page, 'Anna Aktiv')
          await menuItem(page, 'Deaktivieren').click()
          const dialog = page.getByTestId('employee-deactivate-dialog')
          if (mechanic) {
            await dialog.getByRole('combobox').click()
            await page.getByRole('option', { name: mechanic }).click()
          }
          await dialog.getByRole('button', { name: 'Deaktivieren' }).click()
          await settledDeactivatedToast(page)

          await page.getByRole('button', { name: 'Rückgängig' }).click()
          const toast = page.locator('[data-sonner-toast]').filter({ hasText: message })
          await expect(toast).toBeVisible()
          await expect(toast).toHaveCSS('opacity', '1')
          const undoCall = calls.find((c) => c.includes('"isActive":true')) ?? ''
          expect(undoCall).toContain('"restoreOrderIds":["o1","o2","o3","o4"]')
          expect(undoCall).toContain(`"restoreFromMechanicId":${fromId}`)
          expect(errors).toEqual([])
          await testInfo.attach(`employee-undo-handover-${scenario}-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
        })
      }

    if (label !== 'de-375') {
      test('cancel leaves the employee active; status badge is not a button', async ({ page }, testInfo) => {
        const calls: string[] = []
        await mockEmployees(page, calls, false, undefined, orders)
        await new AutoCorePage(page, '').navigate('/hr/employees')
  
        await openRowMenu(page, 'Anna Aktiv')
        await menuItem(page, 'Deaktivieren').click()
        await page.getByTestId('employee-deactivate-dialog').getByRole('button', { name: 'Abbrechen' }).click()
        await expect(page.getByTestId('employee-deactivate-dialog')).toHaveCount(0)
        expect(calls).toHaveLength(0)
  
        // Only a deviation is marked (AUT-2593): an active row has no status badge, so nothing to click.
        const rowOrCard = page.getByRole('row').filter({ hasText: 'Anna Aktiv' }).or(
          page.getByRole('listitem').filter({ hasText: 'Anna Aktiv' }),
        )
        await rowOrCard.first().scrollIntoViewIfNeeded()
        await expect(rowOrCard.first()).toBeVisible()
        await expect(rowOrCard.getByText('Inaktiv', { exact: true })).toHaveCount(0)
        await expect(rowOrCard.getByRole('button', { name: 'Aktiv', exact: true })).toHaveCount(0)
        await testInfo.attach(`employee-deactivate-cancelled-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(calls).toHaveLength(0)
      })
    }
  })
}

test.describe('Employee deactivate with orders at two sites de-375', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('AUT-3044: one picker per site and the confirm button stays reachable', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    const calls: string[] = []
    const orders = [
      { id: 'o1', orderNumber: 'A-1', status: 'SCHEDULED', siteId: 's1' },
      { id: 'o2', orderNumber: 'A-2', status: 'INTAKE', siteId: 's2' },
    ]
    const sites = [
      { siteId: 's2', name: 'Graz', mechanicIds: [] },
      { siteId: 's1', name: 'Wien', mechanicIds: ['e3'] },
    ]
    await mockEmployees(page, calls, false, undefined, orders, 0, sites)
    await new AutoCorePage(page, '').navigate('/hr/employees')

    await openRowMenu(page, 'Anna Aktiv')
    await menuItem(page, 'Deaktivieren').click()
    const dialog = page.getByTestId('employee-deactivate-dialog')
    await expect(dialog.getByRole('combobox')).toHaveCount(2)
    await expect(dialog).toContainText('Kein Mechaniker an diesem Standort.')
    await dialog.getByRole('combobox', { name: 'Übergeben an – Wien (1)' }).click()
    await page.getByRole('option', { name: 'Mia Mechanikerin' }).click()
    const confirm = dialog.getByRole('button', { name: 'Deaktivieren' })
    await confirm.scrollIntoViewIfNeeded()
    await expect(confirm).toBeInViewport({ ratio: 1 })
    await testInfo.attach('employee-deactivate-two-sites-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await confirm.click()
    await expect.poll(() => calls.join()).toContain('"reassignOpenOrdersBySite"')
    expect(errors).toEqual([])
  })
})

/** AUT-2263: stateful backend, so undo, reload, toast expiry and delete-after-deactivate are checked against real list state. */
async function mockStatefulEmployees(page: Page, deleted: { value: boolean }, calls: string[]) {
  const rows = [employee('e1', 'Anna Aktiv', true), employee('e2', 'Ivo Inaktiv', false)]
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(/\/api\/employees\/e1\/open-orders$/, (route) => route.fulfill(json({ count: 0, orders: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), (route) => {
    const data = rows.filter((row) => !(deleted.value && row.id === 'e1'))
    return route.fulfill(json({ data, meta: { total: data.length, page: 1, limit: 100, pageCount: 1 } }))
  })
  await page.route(/\/api\/employees\/e1$/, async (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${request.postData() ?? ''}`.trim())
    if (deleted.value) {
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) })
    }
    if (request.method() === 'PATCH') Object.assign(rows[0], JSON.parse(request.postData() ?? '{}'))
    return route.fulfill(json(rows[0]))
  })
}

async function deactivateAnna(page: Page) {
  await openRowMenu(page, 'Anna Aktiv')
  await menuItem(page, 'Deaktivieren').click()
  await page.getByTestId('employee-deactivate-dialog').getByRole('button', { name: 'Deaktivieren' }).click()
  await settledDeactivatedToast(page)
}

const annaRow = (page: Page) =>
  page.getByRole('row').filter({ hasText: 'Anna Aktiv' }).or(page.getByRole('listitem').filter({ hasText: 'Anna Aktiv' }))

for (const [label, width] of [['de-375', 375], ['de-1280', 1280]] as const) {
  test.describe(`Employee deactivate undo state ${label}`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('Rückgängig makes the employee active again, also after a reload', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockStatefulEmployees(page, { value: false }, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')
      await deactivateAnna(page)
      await page.getByRole('button', { name: 'Rückgängig' }).click()
      await expect.poll(() => calls.some((c) => c.includes('"isActive":true'))).toBe(true)
      await page.reload()
      await expect(annaRow(page).first()).toBeVisible()
      await expect(annaRow(page).getByText('Inaktiv', { exact: true })).toHaveCount(0)
      await testInfo.attach(`employee-undo-reactivated-reload-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('without undo the employee stays inactive after the toast expires', async ({ page }, testInfo) => {
      const calls: string[] = []
      await mockStatefulEmployees(page, { value: false }, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')
      await deactivateAnna(page)
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Mitarbeiter deaktiviert' })).toHaveCount(0, { timeout: 15_000 })
      await page.reload()
      await expect(annaRow(page).getByText('Inaktiv', { exact: true }).first()).toBeVisible()
      expect(calls.filter((c) => c.includes('"isActive":true'))).toHaveLength(0)
      await testInfo.attach(`employee-deactivated-stays-inactive-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('Rückgängig never brings back an employee deleted meanwhile', async ({ page }, testInfo) => {
      const deleted = { value: false }
      const calls: string[] = []
      await mockStatefulEmployees(page, deleted, calls)
      await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')
      await deactivateAnna(page)
      deleted.value = true // removed via Endgültig löschen in another session
      await page.getByRole('button', { name: 'Rückgängig' }).click()
      const errorToast = page.locator('[data-sonner-toast][data-type="error"]')
      await expect(errorToast).toBeVisible()
      await expect(errorToast).toHaveCSS('opacity', '1')
      await expect(page.getByText('Mitarbeiter aktiviert')).toHaveCount(0)
      await testInfo.attach(`employee-undo-after-delete-error-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.reload()
      // The list must be rendered before "gone" means anything (the splash also has no Anna).
      await expect(page.getByText('Ivo Inaktiv').first()).toBeVisible()
      await expect(page.getByText('Anna Aktiv')).toHaveCount(0)
      await testInfo.attach(`employee-undo-after-delete-list-${label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}

/** AUT-1398: on a touch tablet the table has a visible "..." row menu; right-click stays as a shortcut. */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()}: ${response.url()}`)
  })
  return errors
}

test.describe('Employee row actions de-768-touch', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('tap on "..." opens the menu (44px target) and right-click still works, without browser errors', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page)
    await mockEmployees(page, [])
    // The smoke run has no backend: side requests of the page shell must answer, or they show up as errors.
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', [])
    await mockJson(page, '/api/tenant-members', { data: [], meta: { total: 0, page: 1, limit: 100, pageCount: 1 } })
    await new AutoCorePage(page, '').navigate('/hr/employees?filter_status=all')

    const row = page.getByRole('row').filter({ hasText: 'Ivo Inaktiv' })
    const trigger = row.getByRole('button', { name: /Zeilenaktionen/ })
    await expect(trigger).toBeVisible()
    const box = await trigger.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)

    await trigger.tap()
    await expect(page.getByRole('menuitem', { name: 'Endgültig löschen' })).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('employee-row-actions-menu-de-768-touch', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.press('Escape')
    await row.getByRole('cell').first().click({ button: 'right' })
    await expect(page.getByRole('button', { name: 'Endgültig löschen', exact: true })).toBeVisible()
    expect(errors).toEqual([])
    await testInfo.attach('employee-row-context-menu-de-768', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
