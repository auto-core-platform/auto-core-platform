import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { collectFlowErrors } from './helpers/flow-errors'
import { createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { setTaskStatus } from './utils/workshop-order-page'
import { createMockPickListResponse } from './utils/pick-list-rows'

/**
 * AUT-2760: goods receipt into the job tote sets the line to "bereitgelegt". The API (mocked here) then returns the
 * line as STAGED: the mechanic can book "Teile erhalten" and close the task, and the pick list shows no "Fehlmenge".
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const PICK = DE_WORKSHOP.pick
const taskDetailText = deWorkshop.mechanic.taskDetail
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const line = (partExecutionStatus: string, blocksCompletion: boolean) => ({
  id: 'line-1',
  type: 'PART',
  description: 'AF-1030-AUD',
  qty: 2,
  partExecutionStatus,
  blocksCompletion,
})

function detail(lineItem: unknown, blockedByParts: boolean) {
  return {
    taskId: TASK_ID,
    taskTitle: 'Ölservice nach Herstellervorgabe',
    taskStatus: 'IN_PROGRESS',
    hasOpenLaborEntry: true,
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0061',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    stagingToteCode: 'VIE-TOTE-03',
    sequence: 1,
    scheduledDate: null,
    blockedByParts,
    lineItems: [lineItem],
    createdAt: '2026-08-27T10:00:00.000Z',
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

async function mockMechanic(page: Page, task: () => unknown) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill(json({})))
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(task())))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

const completeButton = (page: Page) => page.getByRole('button', { name: taskDetailText.header.complete, exact: true })

const pickPart = (id: string, status: string) => ({
  id,
  type: 'PART',
  catalogItemId: `catalog-${id}`,
  itemNo: id,
  description: id,
  qty: 2,
  unitPrice: 10,
  partExecutionStatus: status,
})

async function mockPickList(page: Page, orders: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/part-requests'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(/.*\/api\/workshop\/pick-shortages(\?.*)?$/, (route) => route.fulfill({ json: { shortageOrderIds: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/pick-list'), (route) =>
    route.fulfill({ json: createMockPickListResponse(orders) }),
  )
}

const pickOrder = (status: string, lines: unknown[]) =>
  createMockWorkshopOrder({
    id: 'ws-61',
    order_number: 'WO-2026-0061',
    status: 'IN_PROGRESS',
    tasks: [{ id: 'task-1', title: 'Service', done: false, status, mechanicNotes: '', lineItems: lines }],
  })

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Parts received into the tote (AUT-2760, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: true })

    test('after receipt the line is staged: "Teile erhalten" appears, then the task can be closed', async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      let received = false
      let completeCalls = 0
      await mockMechanic(page, () => (received ? detail(line('CONSUMED', false), false) : detail(line('STAGED', true), true)))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts/line-1/receive`), (route) => {
        received = true
        return route.fulfill(json(detail(line('CONSUMED', false), false)))
      })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/complete`), (route) => {
        completeCalls += 1
        return route.fulfill(json({ ...detail(line('CONSUMED', false), false), taskStatus: 'DONE' }))
      })
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByText(taskDetailText.parts.status.PENDING_PICK, { exact: true })).toHaveCount(0)
      const receive = page.getByRole('button', { name: 'Teile erhalten: AF-1030-AUD' })
      await expect(receive).toBeVisible()
      await expect(completeButton(page)).toBeDisabled()
      await testInfo.attach(`aut2760-mechanic-receive-offered-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await receive.tap()
      await expect(completeButton(page)).toBeEnabled()
      await testInfo.attach(`aut2760-mechanic-complete-enabled-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })

      await completeButton(page).click()
      await page.getByRole('alertdialog').getByRole('button', { name: taskDetailText.complete.confirm }).click()
      await expect.poll(() => completeCalls).toBe(1)
      expect(flowErrors, 'console, page and request errors').toEqual([])
      await testInfo.attach(`aut2760-mechanic-task-closed-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('full receipt: the pick list shows no "Fehlmenge" and no open order', async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      // The pick-list API drops an order whose lines are all staged.
      await mockPickList(page, [])
      await page.goto('/workshop/pick-list')
      await page.waitForLoadState('networkidle')

      await expect(page.getByRole('heading', { name: PICK.queue.title, exact: true })).toBeVisible()
      await expect(page.getByText('WO-2026-0061')).toHaveCount(0)
      await expect(page.getByText(PICK.queue.progress.shortage, { exact: true })).toHaveCount(0)
      expect(flowErrors, 'console, page and request errors').toEqual([])
      await testInfo.attach(`aut2760-pick-list-no-shortage-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('WHEN the line is staged THEN the order screen offers "Entnehmen", not "Kommissionieren"', async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      const orderId = 'order-aut-2760'
      const order = {
        ...createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-0061', status: 'IN_PROGRESS' }),
        tasks: [
          {
            id: 'TASK-1',
            title: 'Bremsen vorne',
            done: false,
            status: 'IN_PROGRESS' as const,
            mechanicNotes: '',
            lineItems: [
              {
                id: 'l-1',
                type: 'PART' as const,
                itemNo: 'AF-1030-AUD',
                description: 'Luftfilter',
                qty: 2,
                unitPrice: 48,
                catalogItemId: 'cat-1',
                partExecutionStatus: 'STAGED',
                blocksCompletion: true,
              },
            ],
          },
        ],
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill(json({})))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) => route.fulfill(json(order)))
      for (const sub of ['estimates', 'communications']) {
        await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/${sub}`), (route) => route.fulfill(json({ data: [] })))
      }
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${orderId}`)
      await setTaskStatus(page)

      const dialog = page.getByRole('alertdialog')
      const blocker = dialog.getByTestId('part-blocker-l-1')
      await expect(blocker).toContainText('Bereitgelegt, nicht entnommen: AF-1030-AUD')
      await expect(dialog.getByRole('button', { name: 'Entnehmen' })).toBeVisible()
      await expect(dialog.getByText('Nicht kommissioniert')).toHaveCount(0)
      await expect(dialog.getByRole('link', { name: 'Kommissionieren' })).toHaveCount(0)
      expect(flowErrors.filter((entry) => !entry.includes('502'))).toEqual([])
      await testInfo.attach(`aut2760-order-staged-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('partial delivery: the line stays open and the drawer shows delivered and open pieces', async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      const orderId = 'ws-61'
      const order = {
        ...pickOrder('NOT_STARTED', [{ ...pickPart('AF-1030-AUD', 'PENDING_PICK'), pickedQty: 1 }]),
        id: orderId,
      }
      await mockPickList(page, [order])
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) => route.fulfill(json(order)))
      await page.route(new RegExp(`.*/api/workshop/orders/${orderId}/pick-availability(\\?.*)?$`), (route) =>
        route.fulfill(
          json({
            lines: [
              {
                workshopTaskLineItemId: 'AF-1030-AUD',
                remaining: '1',
                shortage: '0',
                reserved: '1',
                available: '1',
                location: null,
              },
            ],
          }),
        ),
      )
      await page.route(new RegExp(`.*/api/workshop/orders/${orderId}/staging-totes(\\?.*)?$`), (route) =>
        route.fulfill(json({ totes: [], suggestedLocationId: null })),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
      await page.goto('/workshop/pick-list')
      await page.waitForLoadState('networkidle')
      await page.getByText('WO-2026-0061').first().click()

      const dialog = page.getByRole('dialog', { name: PICK.drawer.title })
      await expect(dialog).toBeVisible()
      if (viewport.width < 640) {
        await expect(dialog.getByText(`${PICK.drawer.colPicked}: 1 Stk. · ${PICK.drawer.colOpen}: 1 Stk.`)).toBeVisible()
      } else {
        const cells = dialog.getByRole('row').filter({ hasText: 'AF-1030-AUD' }).getByRole('cell')
        await expect(cells.nth(3)).toHaveText('1 Stk.')
        await expect(cells.nth(4)).toHaveText('1 Stk.')
      }
      await expect(dialog.getByText(PICK.drawer.linePicked)).toHaveCount(0)
      await expect(dialog.getByText(PICK.queue.progress.shortage, { exact: true })).toHaveCount(0)
      expect(flowErrors.filter((entry) => !entry.includes('502'))).toEqual([])
      await testInfo.attach(`aut2760-pick-drawer-partial-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.keyboard.press('Escape')
      await mockMechanic(page, () => detail(line('PENDING_PICK', true), true))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)
      await expect(page.getByText(taskDetailText.parts.status.PENDING_PICK, { exact: true })).toHaveCount(1)
      await expect(page.getByRole('button', { name: /^Teile erhalten/ })).toHaveCount(0)
      await expect(completeButton(page)).toBeDisabled()
      await testInfo.attach(`aut2760-mechanic-partial-open-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}
