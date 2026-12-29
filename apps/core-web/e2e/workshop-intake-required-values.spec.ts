import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { createMockFinanceSettings, createMockWorkshopOrder } from './utils/mock-factories'
import { mockEmptyLastOdometer } from './utils/start-service-mocks'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const oi = deWorkshop.orderIntake

/** AUT-2464: the intake dialog names why "Auftrag anlegen" is disabled and refuses out-of-range km and fuel. */
const VEHICLE = {
  id: 'veh-1', year: 2020, make: 'Skoda', model: 'Octavia', vin: 'TMBJJ7NE0L0000001', plate: 'W-2464',
  customer: { id: 'cus-1', first_name: 'Anna', last_name: 'Muster', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
}
const PERMISSIONS = ['customer.read', 'workshop.order.read', 'workshop.order.register', 'workshop.order.create']

async function mockIntakeApi(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport)
  await page.addInitScript((p) => window.localStorage.setItem('e2e-permissions-override', JSON.stringify(p)), PERMISSIONS)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
    route.fulfill({ json: { data: { vehicles: [VEHICLE], customers: [] } } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) => route.fulfill({ json: VEHICLE }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cus-1'), (route) => route.fulfill({ json: { id: 'cus-1', phone: null } }))
  await page.route(/\/api\/vehicles\/veh-1\/notices/, (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: [], total: 0, page: 1, pageSize: 50 } })
      : route.fallback(),
  )
  await mockEmptyLastOdometer(page)
}

async function openDialog(page: Page, viewport = { width: 1280, height: 900 }) {
  await mockIntakeApi(page, viewport)
  await page.goto('/workshop/intake')
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Skoda')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
}

test.describe('AUT-2464: Auftrag anlegen nennt den Grund', () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    test(`WHEN Tankfüllung is empty THEN the button is disabled with a visible reason (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openDialog(page, viewport)
      const dialog = page.getByRole('dialog')
      const create = dialog.getByRole('button', { name: 'Auftrag anlegen', exact: true })
      await expect(dialog.getByText('Kunde: Anna Muster')).toBeVisible()
      await expect(create).toBeDisabled()
      await expect(page.getByTestId('disabled-reason')).toHaveText(
        oi.blocked.customerFields.replace('{{fields}}', `${oi.odometerPlaceholder}, ${oi.fuelPlaceholder}`),
      )
      await create.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-disabled-reason-km-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
      await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung (%) eingeben')
      await expect(create).toBeDisabled()
      await create.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-disabled-reason-fuel-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
      await expect(create).toBeEnabled()
      await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`intake-enabled-no-reason-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  for (const viewport of [{ width: 1280, height: 900 }, { width: 375, height: 800 }]) {
    test(`AUT-3920: WHEN the dialog is closed and reopened THEN Tankfüllung is empty and one tap sets it (${viewport.width}px)`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await openDialog(page, viewport)
      const dialog = page.getByRole('dialog')
      const fuel = dialog.getByLabel('Tankfüllung (%)', { exact: true })
      await fuel.fill('75')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Verwerfen', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
      await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
      await expect(fuel).toHaveValue('')
      await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung (%) eingeben')
      await page.getByTestId('disabled-reason').scrollIntoViewIfNeeded()
      await fuel.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-reopened-fuel-empty-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      const half = dialog.getByRole('radiogroup', { name: 'Tankfüllung Schnellwahl' }).getByRole('radio', { name: '½' })
      await half.click()
      await expect(fuel).toHaveValue('50')
      await expect(half).toHaveAttribute('data-state', 'on')
      const box = await half.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(44)
      expect(box?.height).toBeGreaterThanOrEqual(44)
      await expect(dialog.getByRole('button', { name: 'Auftrag anlegen', exact: true })).toBeEnabled()
      await half.scrollIntoViewIfNeeded()
      await testInfo.attach(`intake-fuel-quick-pick-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN a filled intake is closed THEN it asks and "Weiter bearbeiten" keeps the input (375px)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openDialog(page, { width: 375, height: 800 })
    const dialog = page.getByRole('dialog')
    const km = dialog.getByLabel('Kilometerstand (km)', { exact: true })
    await km.fill('84500')
    const confirm = page.getByRole('alertdialog', { name: 'Eingaben verwerfen?' })

    // The dialog is full screen on a phone, so there is no "outside" to click here.
    await page.keyboard.press('Escape')
    await expect(confirm).toBeVisible()
    await testInfo.attach('intake-discard-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: 'Weiter bearbeiten' }).click()
    await expect(km).toHaveValue('84500')
    await expect(km).toBeFocused()
    await expect(confirm).toHaveCount(0)

    await page.setViewportSize({ width: 1280, height: 900 })
    // The dialog glides to the centre after the resize; only then is (5, 5) outside of it.
    await expect.poll(async () => (await dialog.boundingBox())!.x).toBeGreaterThan(100)
    await page.mouse.click(5, 5)
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Weiter bearbeiten' }).click()
    await expect(km).toHaveValue('84500')
    expect(errors).toEqual([])
  })

  test('WHEN Tankfüllung is 999 or km is negative THEN the field names the problem and nothing is sent', async ({ page }, testInfo) => {
    let sent = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent += 1
      return route.fulfill({ status: 201, json: { id: 'o-1', order_number: 'WO-1', tasks: [] } })
    })
    await openDialog(page)
    const fuel = page.getByLabel('Tankfüllung (%)', { exact: true })
    const km = page.getByLabel('Kilometerstand (km)', { exact: true })
    const create = page.getByRole('dialog').getByRole('button', { name: 'Auftrag anlegen', exact: true })
    await fuel.fill('50')
    await km.fill('-5')
    await expect(page.getByText('Kilometerstand darf nicht negativ sein')).toBeVisible()
    await expect(page.getByTestId('disabled-reason')).toHaveText('Kilometerstand prüfen')
    await testInfo.attach('intake-odometer-negative-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await km.fill('84500')
    await fuel.fill('999')
    await expect(page.getByText('Tankfüllung muss zwischen 0 und 100 % liegen')).toBeVisible()
    await expect(page.getByTestId('disabled-reason')).toHaveText('Tankfüllung 0–100 %')
    await expect(fuel).toHaveValue('999')
    await expect(create).toBeDisabled()
    await testInfo.attach('intake-fuel-out-of-range-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await create.click({ force: true })
    await fuel.press('Enter')
    expect(sent).toBe(0)
  })

  test('WHEN the §57a create dialog opens from the list THEN km and fuel are not asked and the order can be created', async ({ page }, testInfo) => {
    await mockIntakeApi(page, { width: 1280, height: 900 })
    // The list needs the §57a rights; the default e2e access has them.
    await page.addInitScript(() => window.localStorage.removeItem('e2e-permissions-override'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
      route.fulfill({
        json: {
          data: [{
            id: 'veh-1', make: 'Skoda', model: 'Octavia', plate: 'W-2464',
            customer: { first_name: 'Anna', last_name: 'Muster', type: 'PRIVATE' },
            pickerl_due: { status: 'OVERDUE', due_month: '2025-01', warnings: [] },
          }],
          meta: { total: 1, page: 1, pageSize: 25, pageCount: 1 },
        },
      }),
    )
    await page.goto('/vehicles/pickerl-due')
    await page.getByRole('button', { name: '§57a-Auftrag anlegen' }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: '§57a-Auftrag anlegen' })).toBeEnabled()
    await expect(dialog.getByLabel('Kilometerstand (km)', { exact: true })).toHaveCount(0)
    await expect(dialog.getByLabel('Tankfüllung (%)', { exact: true })).toHaveCount(0)
    await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('intake-pickerl-no-km-fuel-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

/** AUT-3911: the payer chosen at intake applies to new work and is named before billing. */
test('AUT-3911: WHEN an order is taken in with Garantie THEN new work inherits it and billing names the payer (375px)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await mockIntakeApi(page, { width: 375, height: 800 })
  await page.addInitScript(() => {
    window.localStorage.removeItem('e2e-permissions-override')
    window.localStorage.setItem('e2e-active-role', 'ADMIN')
  })
  const created: Array<Record<string, unknown>> = []
  const tasks: Array<Record<string, unknown>> = []
  let status = 'INTAKE'
  let internalOnly = false
  const order = () => ({
    ...createMockWorkshopOrder({
      id: 'wo-3911',
      order_number: 'WO-2026-3911',
      status,
      customer: { ...createMockWorkshopOrder({}).customer, id: 'cus-1', first_name: 'Anna', last_name: 'Muster' },
    }),
    default_cost_bearer: created[0]?.defaultCostBearer ?? 'CUSTOMER',
    invoice: null,
    invoices: [],
    tasks: internalOnly ? tasks.map((task) => ({ ...task, cost_bearer: 'INTERNAL' })) : tasks,
  })
  const json = (path: string | RegExp, body: () => unknown) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: body() }) : route.fallback(),
    )
  // Background reads of the order page that this flow does not look at.
  await json('/api/workshop/settings', () => ({ timezone: 'Europe/Vienna' }))
  await json('/api/workshop/planner', () => ({ timezone: 'Europe/Vienna', bookings: [], unassignedOrders: [], unassignedTotal: 0 }))
  await json('/api/workshop/planner/intake-day', () => ({ timezone: 'Europe/Vienna', orders: [] }))
  await json('/api/workshop/orders/wo-3911/tasks/task-3911/labor-entries', () => [])
  await json('/api/vehicles/veh-123', () => createMockWorkshopOrder({}).vehicle)
  // The order page looks up whether vehicle data can be fetched: no provider here.
  await json('/api/vehicles/identity-lookup', () => ({ available: false, suggestion: null }))
  await json('/api/vehicles/veh-123/inspection-records', () => [])
  await json(/\/api\/vehicles\/veh-123\/notices.*/, () => ({ data: [] }))
  await json('/api/settings/catalog-providers', () => [])
  await json('/api/workshop-orders/inspection-device-sources', () => ({ data: [] }))
  await json(/\/api\/workshop-orders\/wo-3911\/measurements.*/, () => ({ data: [], meta: { total: 0 } }))
  await json('/api/workshop-orders/wo-3911/tyre-measurements', () => ({ data: [] }))
  await json('/api/workshop-orders/wo-3911/tyre-measurements/media', () => ({ data: [] }))
  await json('/api/workshop/orders/wo-3911/check-in', () => null)
  await json('/api/workshop/orders/wo-3911/mechanic-findings', () => ({ data: [] }))
  await json('/api/workshop/orders/wo-3911/warranty-approvals', () => ({ data: [] }))
  await json('/api/workshop/orders/wo-3911/warranty-claims', () => ({ data: [], meta: { total: 0 } }))
  await json('/api/finance/settings', () => ({ ...createMockFinanceSettings(), split_invoicing_enabled: true }))
  await json('/api/invoices/payer-availability', () => ({ status: 'MISSING' }))
  await json('/api/workshop/orders/wo-3911', order)
  await json('/api/workshop/orders/wo-3911/estimates', () => ({ data: [] }))
  await json('/api/workshop/orders/wo-3911/communications', () => ({ data: [] }))
  await json('/api/workshop/resources', () => ({ mechanics: [], bays: [] }))
  await json(/\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, () => [])
  await json('/api/invoices/workshop-orders/wo-3911/payer-options', () => ({ task_proposals: [], task_payers: [], possible_payers: [] }))
  await json('/api/invoices/workshop-orders/wo-3911/cost-bearers', () => ({
    split_invoicing: true,
    internal_net: internalOnly ? '100.00' : null,
    warranty_lines_without_claim: 0,
    recall_tasks_without_payer: [],
    groups: internalOnly
      ? []
      : [{ cost_bearer: 'WARRANTY', total_net: '100.00', total_tax: '20.00', total_gross: '120.00', payer_missing: true, payer_names: [] }],
  }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    created.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ status: 201, json: order() })
  })
  // The server copies the order's choice onto a new task (covered by the API e2e); the mock does the same.
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-3911/tasks'), (route) => {
    const body = route.request().postDataJSON() as { title: string }
    tasks.push({
      id: 'task-3911', title: body.title, done: false, status: 'OPEN', mechanicNotes: '',
      cost_bearer: created[0]?.defaultCostBearer ?? 'CUSTOMER',
      lineItems: [{ id: 'line-1', type: 'LABOR', itemNo: 'LAB-1', description: body.title, qty: 1, unitPrice: 100 }],
    })
    return route.fulfill({ status: 201, json: order() })
  })

  await page.goto('/workshop/intake')
  // The day list is loaded first: creating the order reloads it and would cancel a request still under way.
  await expect(page.getByText('Keine offenen Termine.')).toBeVisible()
  await page.getByPlaceholder('FIN, Kennzeichen, Kunde').fill('Skoda')
  await page.getByRole('button', { name: 'Annehmen', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const whoPays = dialog.getByTestId('intake-who-pays')
  await expect(whoPays.getByRole('radio', { name: deEnums.costBearer.CUSTOMER })).toBeChecked()
  await whoPays.getByRole('radio', { name: deEnums.costBearer.WARRANTY }).check()
  await expect(whoPays.getByRole('link', { name: deWorkshop.whoPays.settingsLink })).toBeVisible()
  await whoPays.scrollIntoViewIfNeeded()
  await testInfo.attach('intake-who-pays-warranty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await dialog.getByLabel('Kilometerstand (km)', { exact: true }).fill('84500')
  await dialog.getByLabel('Tankfüllung (%)', { exact: true }).fill('50')
  await dialog.getByRole('button', { name: deWorkshop.orderIntake.checkInLater }).click()
  await expect.poll(() => created.length).toBe(1)
  expect(created[0]).toMatchObject({ defaultCostBearer: 'WARRANTY' })

  await page.goto('/workshop/orders/wo-3911')
  await page.getByPlaceholder(deWorkshop.taskList.newTaskPlaceholder).fill('Wasserpumpe')
  await page.getByRole('button', { name: deWorkshop.taskList.addTask, exact: true }).click()
  await page.locator('[data-workshop-task-row="true"]').first().locator('[aria-expanded]').first().click()
  await expect(page.getByTestId('task-cost-bearer-task-3911').getByRole('combobox', { name: deWorkshop.taskList.costBearer }))
    .toHaveText(deEnums.costBearer.WARRANTY)

  status = 'COMPLETED'
  await page.reload()
  const summary = page.getByTestId('order-payer-summary')
  await expect(summary).toContainText(`${deEnums.costBearer.WARRANTY}: ${deWorkshop.orderPayers.unknown}`)
  await expect(summary).toContainText(deWorkshop.orderPayers.open)
  await summary.scrollIntoViewIfNeeded()
  await testInfo.attach('order-payer-summary-warranty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: deWorkshop.checkout.primaryAction, exact: true }).click()
  await expect(page.getByTestId('cost-bearer-totals').getByTestId('cost-bearer-WARRANTY')).toContainText('120,00')

  // The same order with internal work only is closed without an invoice, after a confirmation.
  internalOnly = true
  await page.reload()
  await expect(summary).toContainText(deWorkshop.orderPayers.onlyInternal)
  await summary.getByRole('button', { name: deWorkshop.orderPayers.close, exact: true }).click()
  const confirmation = page.getByRole('alertdialog')
  await expect(confirmation).toContainText(deWorkshop.orderPayers.confirmTitle)
  await expect(confirmation).toHaveCSS('opacity', '1')
  await testInfo.attach('order-close-without-invoice-confirm-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  // Creating the order reloads the intake page's day list and open orders, which cancels the reads still under way.
  const cancelledByTheApp = /^requestfailed: .*\/api\/workshop\/(planner|planner\/intake-day|orders)\?/
  expect(errors.filter((error) => !cancelledByTheApp.test(error))).toEqual([])
})
