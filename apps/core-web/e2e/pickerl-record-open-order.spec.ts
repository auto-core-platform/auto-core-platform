import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { collectPickerlBrowserErrors } from './utils/pickerl-browser-errors'
import { clickPickerlRowAction } from './helpers/pickerl-card-action'

/** AUT-1808: "Neue Plakette eintragen" in the due list names the open §57a order and can complete its task. */
const OPEN_ORDER = {
  id: 'order-57a',
  order_number: 'WO-2026-0010',
  pickerl_task_id: 'task-57a',
  pickerl_task_status: 'NOT_STARTED',
}

const PICKERL_API = /\/api\/(vehicles\/[^/]+\/(inspection-records|pickerl-open-order)|vehicles\/pickerl-due|workshop\/orders)/

/** Console errors, page errors and failed Pickerl/order API responses of the flow (AUT-1808 criterion). */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && PICKERL_API.test(response.url())) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

async function mockPickerlList(page: Page, openOrder: typeof OPEN_ORDER | null) {
  const created: Array<Record<string, unknown>> = []
  const taskPatches: Array<Record<string, unknown>> = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
    if (route.request().url().includes('/export')) return route.continue()
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse([
        {
          id: 'vehicle-pk05',
          make: 'VW',
          model: 'Golf',
          plate: 'W-PK05',
          customer: { id: 'c1', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE' },
          open_pickerl_order: openOrder ? { id: openOrder.id, order_number: openOrder.order_number } : null,
          pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
        },
      ], 1)),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-pk05/pickerl-open-order'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(openOrder) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-pk05/inspection-records'), async (route) => {
    if (route.request().method() === 'POST') {
      created.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'rec-1' }) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/order-57a/tasks/task-57a'), async (route) => {
    taskPatches.push(route.request().postDataJSON() as Record<string, unknown>)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'order-57a', tasks: [{ id: 'task-57a', title: '§57a Begutachtung', status: 'DONE' }], vehicle: { id: 'vehicle-pk05' } }),
    })
  })
  return { created, taskPatches }
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: '375', width: 375, height: 800 },
]) {
  test(`WHEN an open §57a order exists THEN the dialog names it and completes its task (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const browserErrors = collectBrowserErrors(page)
    const { created, taskPatches } = await mockPickerlList(page, OPEN_ORDER)

    await page.goto('/vehicles/pickerl-due')
    await clickPickerlRowAction(page, 'Neue Plakette eintragen')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('link', { name: 'WO-2026-0010' })).toHaveAttribute('href', '/workshop/orders/order-57a')
    const checkbox = dialog.getByRole('checkbox', { name: /Aufgabe im Auftrag WO-2026-0010 als erledigt markieren/ })
    await expect(checkbox).toBeChecked()
    await testInfo.attach(`pickerl-record-open-order-dialog-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await expect.poll(() => taskPatches).toEqual([{ status: 'DONE' }])
    expect(created[0]).toMatchObject({ inspection_type: 'PICKERL_57A', workshop_task_id: 'task-57a' })
    expect(browserErrors).toEqual([])
  })
}

/** The §57a task was completed in the order; the records list decides whether the plaque is asked for again. */
async function openCompletedPickerlOrder(
  page: Page,
  records: Array<Record<string, unknown>>,
  vehicleDetail?: Record<string, unknown>,
) {
  const orderId = 'order-done-57a'
  const order = createMockWorkshopOrder({
    id: orderId,
    order_number: 'WO-2026-0011',
    status: 'IN_PROGRESS',
    tasks: [
      {
        id: 'task-done-57a',
        title: '§57a Begutachtung',
        done: true,
        is_pickerl: true,
        status: 'DONE',
        lineItems: [],
        mechanicNotes: '',
        updatedAt: '2026-12-06T10:00:00.000Z',
      },
    ] as never,
  })
  const json = (body: unknown) => (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), json(order))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/check-in`), json(null))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), json({ data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/communications`), json({ data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/mechanic-findings`), json({ data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/warranty-claims`), json({ data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), json({ mechanics: [], bays: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/identity-lookup'), json({ available: false, suggestion: null }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${order.vehicle.id}/inspection-records`), json(records))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${order.vehicle.id}/pickerl-open-order`), json(null))
  if (vehicleDetail) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${order.vehicle.id}`), json({ id: order.vehicle.id, ...vehicleDetail }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${order.vehicle.id}/notices`), json([]))
  await page.route(/\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, json([]))
  await page.goto(`/workshop/orders/${orderId}`)
  await expect(page.getByText('WO-2026-0011').first()).toBeVisible()
}

test('WHEN the §57a task is done without a record for it THEN the order asks for the plaque', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page)
  await openCompletedPickerlOrder(page, [])
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Begutachtet am')).toBeVisible()
  expect(browserErrors).toEqual([])
  await testInfo.attach('pickerl-task-done-no-record-prompt-de-desktop', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

test('WHEN the §57a order opens the dialog for a vehicle without Erstzulassung THEN year and month are empty and the hint shows', async ({ page }, testInfo) => {
  const browserErrors = collectPickerlBrowserErrors(page)
  await openCompletedPickerlOrder(page, [], {
    first_registration_date: null,
    pickerl_due: { status: 'DUE_SOON', due_month: '2026-12', warnings: [], next_suggestion: null },
  })
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('pickerl-first-registration-missing')).toContainText('Erstzulassung fehlt')
  await expect(dialog.getByRole('link', { name: 'Erstzulassung nachtragen' })).toBeVisible()
  await expect(dialog.getByLabel('Plakette Fälligkeit Jahr')).toContainText('Jahr wählen')
  await expect(dialog.getByLabel('Monat')).toContainText('Monat wählen')
  expect(browserErrors).toEqual([])
  await testInfo.attach('pickerl-order-first-registration-missing-de-desktop', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
