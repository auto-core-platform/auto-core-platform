import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'
import { watchForErrors } from './utils/hr-employee-mocks'

/**
 * Only the one expected refusal of the first status change may show up as an error. Side endpoints of the page that this
 * mocked setup does not serve answer 502 and are not part of the flow.
 */
function unexpectedProblems(problems: string[]): string[] {
  return problems.filter(
    (problem) => !/502/.test(problem) && !/^409: .*\/tasks\/TASK-1/.test(problem) && !/status of 409/.test(problem),
  )
}

/**
 * AUT-3185: the office completes a task a mechanic still has time running on. The page asks first, naming the mechanic;
 * confirming repeats the change with endOpenLabor so the server ends the time in the same transaction. The API is mocked;
 * the transaction itself is covered by the core-api specs.
 */

const ORDER_ID = 'order-aut-3185'
const TASK_PATCH = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1(\\?.*)?$`)
const RUNNING_REFUSAL = {
  statusCode: 409,
  code: 'WORKSHOP_TASK_LABOR_RUNNING',
  message: 'A mechanic is working on this task. End the time first.',
  mechanicName: 'Lukas Hofer',
}

function orderWith(status: 'IN_PROGRESS' | 'DONE') {
  return createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-0031',
    status: 'IN_PROGRESS',
    tasks: [
      { id: 'TASK-1', title: 'Kupplung', done: status === 'DONE', status, lineItems: [], mechanicNotes: '' },
      { id: 'TASK-2', title: 'Ölwechsel', done: false, status: 'NOT_STARTED', lineItems: [], mechanicNotes: '' },
    ] as never,
  })
}

async function mockOrderPage(page: Page, getOrder: () => unknown) {
  const customer = createMockCustomer()
  const ok = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(ok(getOrder())))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) => route.fulfill(ok({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${customer.id}`), (route) => route.fulfill(ok(customer)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) => route.fulfill(ok({ data: [] })))
}

async function mockTaskPatch(page: Page, onDone: () => void) {
  const bodies: Array<Record<string, unknown>> = []
  await page.route(TASK_PATCH, async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    bodies.push(body)
    if (body.endOpenLabor === true) {
      onDone()
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(orderWith('DONE')) })
      return
    }
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(RUNNING_REFUSAL) })
  })
  return bodies
}

async function checkOffKupplung(page: Page) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await page.getByRole('checkbox', { name: 'Aufgabe „Kupplung“ als erledigt markieren' }).click()
}

for (const width of [375, 1280]) {
  test.describe(`Office ends a mechanic's running time (AUT-3185) at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
    })

    test('asks naming the mechanic, then ends the time with the status change', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      let done = false
      await mockOrderPage(page, () => orderWith(done ? 'DONE' : 'IN_PROGRESS'))
      const bodies = await mockTaskPatch(page, () => {
        done = true
      })

      await checkOffKupplung(page)

      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('Lukas Hofer arbeitet gerade daran. Zeit beenden und Status ändern?')
      await expect(page.getByText(/WORKSHOP_TASK_LABOR_RUNNING/)).toHaveCount(0)
      if (width === 375) {
        await expectNoPageScroll(page)
        expect(await controlsShorterThan44(dialog)).toEqual([])
      }
      await testInfo.attach(`office-labor-running-question-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await dialog.getByRole('button', { name: 'Zeit beenden', exact: true }).click()

      await expect(dialog).toHaveCount(0)
      await expect(page.getByRole('checkbox', { name: 'Aufgabe „Kupplung“ als offen markieren' })).toBeChecked()
      expect(bodies.map((body) => body.endOpenLabor ?? null)).toEqual([null, true])
      expect(unexpectedProblems(problems)).toEqual([])
      await testInfo.attach(`office-labor-running-ended-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('cancelling the question changes nothing and ends no time', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockOrderPage(page, () => orderWith('IN_PROGRESS'))
      const bodies = await mockTaskPatch(page, () => undefined)

      await checkOffKupplung(page)
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Abbrechen' }).click()

      await expect(dialog).toHaveCount(0)
      await expect(page.getByRole('checkbox', { name: 'Aufgabe „Kupplung“ als erledigt markieren' })).not.toBeChecked()
      expect(bodies).toHaveLength(1)
      expect(unexpectedProblems(problems)).toEqual([])
      await testInfo.attach(`office-labor-running-cancelled-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
