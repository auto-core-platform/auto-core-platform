import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockJson, openIntakeNewVehicleDialog, shopFormValues, watchForErrors } from './helpers/quick-register'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

const oi = deWorkshop.orderIntake

/** Counts the two writes of the intake; the register answer waits until `release` is called. */
async function mockIntakeWrites(page: Page, registerStatuses: number[] = [201]) {
  const sent = { register: 0, order: 0 }
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/register'), async (route) => {
    const status = registerStatuses[sent.register] ?? 201
    sent.register += 1
    await held
    await route.fulfill({ status, json: status === 201 ? { id: 'veh-1', customer: { id: 'cust-1' } } : {} })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.order += 1
    await route.fulfill({ status: 201, json: { id: 'wo-1' } })
  })
  return { sent, release }
}

test.describe('AUT-4016: Doppelklick auf „Auftrag anlegen“ beim Neukunden', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('a double click sends one registration and one order', async ({ page }, testInfo) => {
    // The opened order's side panels are not mocked and not part of this flow. Failed loads are still reported
    // by their URL through the response watcher, so the URL-less console line is dropped.
    const problems = watchForErrors(page, [
      /\/api\/(workshop-orders|tyre-sets|vehicles|settings|finance)\/|\/api\/workshop\/orders\/wo-1\//,
      /console: Failed to load resource/,
    ])
    // Before the write mocks: the later route wins, and the order route falls back to the list for reads.
    await mockCursorList(page, { path: '/api/workshop/orders', rows: [] })
    const { sent, release } = await mockIntakeWrites(page)
    await mockJson(page, '/api/workshop/resources', { mechanics: [], bays: [] })
    await mockJson(page, '/api/workshop/orders/wo-1', createMockWorkshopOrder({ id: 'wo-1', order_number: 'WO-2026-0106' }))
    for (const path of ['/estimates', '/communications']) await mockJson(page, `/api/workshop/orders/wo-1${path}`, { data: [] })
    // The ticket's route: order list, „+ Auftrag“, „Fahrzeug anlegen“, „Neu anlegen“.
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.orders.list.newOrder, shopFormValues(oi, false), {
      path: '/workshop/orders',
      afterOpen: async (p) => {
        await p.getByRole('dialog').getByRole('tab', { name: oi.tabNewVehicle }).click()
        await p.getByRole('dialog').getByRole('button', { name: 'Neu anlegen', exact: true }).click()
      },
    })

    await dialog.getByRole('button', { name: oi.createOrder }).dblclick()
    await expect(dialog.getByText(oi.reason.creating)).toBeVisible()
    await testInfo.attach('intake-double-click-pending-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    release()

    await expect(page).toHaveURL(/\/workshop\/orders\/wo-1$/)
    await expect(page.getByText('WO-2026-0106').first()).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: oi.toastOrderCreated })).toHaveCSS('opacity', '1')
    await testInfo.attach('intake-double-click-created-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(sent).toEqual({ register: 1, order: 1 })
    expect(problems, 'console, page and network errors').toEqual([])
  })

  // dblclick() leaves room for a re-render between the two clicks; a slow device does not. Both clicks in one task.
  test('two clicks before the next render send one registration', async ({ page }) => {
    const { sent, release } = await mockIntakeWrites(page)
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, shopFormValues(oi, false))

    await dialog.getByRole('button', { name: oi.createOrder }).evaluate((button: HTMLButtonElement) => {
      button.click()
      button.click()
    })
    release()

    await expect(page.getByText(oi.toastOrderCreated)).toBeVisible()
    expect(sent).toEqual({ register: 1, order: 1 })
  })

  test('after a failed registration the next click sends again', async ({ page }, testInfo) => {
    const { sent, release } = await mockIntakeWrites(page, [500, 201])
    release()
    const dialog = await openIntakeNewVehicleDialog(page, deWorkshop.intakeDashboard.quickRegister, shopFormValues(oi, false))
    const create = dialog.getByRole('button', { name: oi.createOrder })

    await create.click()
    await expect.poll(() => sent.register).toBe(1)
    await expect(create).toBeEnabled()
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await testInfo.attach('intake-double-click-retry-after-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await create.click()

    await expect(page.getByText(oi.toastOrderCreated)).toBeVisible()
    expect(sent).toEqual({ register: 2, order: 1 })
  })
})
