import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'

/** AUT-1808: "Pickerl erfasst" in the due list names the open §57a order and can complete its task. */
const OPEN_ORDER = {
  id: 'order-57a',
  order_number: 'WO-2026-0010',
  pickerl_task_id: 'task-57a',
  pickerl_task_status: 'NOT_STARTED',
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
    const { created, taskPatches } = await mockPickerlList(page, OPEN_ORDER)

    await page.goto('/vehicles/pickerl-due')
    await page.getByRole('button', { name: 'Pickerl erfasst' }).first().click()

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
  })
}

test('WHEN the checkbox is cleared THEN the record is linked but the task stays open', async ({ page }, testInfo) => {
  const { created, taskPatches } = await mockPickerlList(page, OPEN_ORDER)

  await page.goto('/vehicles/pickerl-due')
  await page.getByRole('button', { name: 'Pickerl erfasst' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox').click()
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await testInfo.attach('pickerl-record-open-order-unchecked-de-desktop', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect.poll(() => created.length).toBe(1)
  expect(created[0]).toMatchObject({ workshop_task_id: 'task-57a' })
  expect(taskPatches).toEqual([])
})

test('WHEN no open §57a order exists THEN the dialog shows no order block and sends no task', async ({ page }, testInfo) => {
  const { created, taskPatches } = await mockPickerlList(page, null)

  await page.goto('/vehicles/pickerl-due')
  await page.getByRole('button', { name: 'Pickerl erfasst' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Begutachtet am')).toBeVisible()
  await expect(dialog.getByTestId('pickerl-open-order')).toHaveCount(0)
  await testInfo.attach('pickerl-record-no-open-order-de-desktop', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect.poll(() => created.length).toBe(1)
  expect(created[0]).not.toHaveProperty('workshop_task_id')
  expect(taskPatches).toEqual([])
})
