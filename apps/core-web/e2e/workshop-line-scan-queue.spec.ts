import { expect, test, type Page } from './fixtures/test'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { setTaskStatus } from './utils/workshop-order-page'
import { mockJson, mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'

// AUT-4056: scans belong to their task, also while it is closed, and hold back the finish until each has its line.
const ORDER_ID = 'wo-scan-queue'
const FOUND = 'AB-1001'
const UNKNOWN = 'ZZ-9999'
const copy = deWorkshop.taskLineEditor

type Line = Record<string, unknown>
const task = (id: string, title: string, status: string, lineItems: Line[] = []) => ({ id, title, status, done: status === 'DONE', lineItems, mechanicNotes: '' })
const part = { id: 'p-1', catalogItemId: null, supplierPartNumber: FOUND, oemNumber: null, description: 'Bremsbelag', brand: null, quantityOnHand: 4, binLocation: null, costPrice: 3, retailPrice: 9 }

/** The searches wait until `answer()`. */
async function openOrder(page: Page) {
  const others = [task('TASK-2', 'Service', 'DONE')]
  const tasks = [task('TASK-1', 'Bremsen', 'IN_PROGRESS'), ...others]
  await mockWorkshopOrderDetail(page, { id: ORDER_ID, orderNumber: 'WO-2026-4056', status: 'IN_PROGRESS', tasks, checkIn: { status: 'COMPLETED' } })
  await mockScopeContextHandshake(page)
  await mockJson(page, '/api/standard-fees/available', [])
  await mockJson(page, '/api/workshop/settings', {})
  await mockJson(page, /\/tasks\/[^/]+\/labor-entries$/, [])
  let answer = () => {}
  const answered = new Promise<void>((resolve) => (answer = resolve))
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), async (route) => {
    await answered
    const isFound = new URL(route.request().url()).searchParams.get('q')?.toUpperCase() === FOUND
    await route.fulfill({ json: { labor: [], parts: isFound ? [part] : [], meta: { laborCount: 0, partCount: 0, limit: 20 } } })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), async (route) => {
    const { items } = route.request().postDataJSON() as { items: Line[] }
    const lines = items.map((item, index) => ({ id: `line-${index}`, ...item }))
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-4056', status: 'IN_PROGRESS', tasks: [task('TASK-1', 'Bremsen', 'IN_PROGRESS', lines), ...others] } as Parameters<typeof createMockWorkshopOrder>[0])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (read) => read.fulfill({ json: order }))
    await route.fulfill({ json: order })
  })
  await page.goto(`/workshop/orders/${ORDER_ID}`)
  return () => answer()
}

const toggle = (page: Page, title: string) => page.getByRole('button', { name: title }).and(page.locator('[data-row-toggle]')).click()

test('WHEN scans run and the user opens another task THEN each stays with its task and holds back the finish', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  const answer = await openOrder(page)
  await toggle(page, 'Bremsen')

  const field = page.getByRole('combobox', { name: copy.searchPlaceholder })
  for (const number of [FOUND, UNKNOWN]) {
    await field.fill(number)
    await field.press('Enter')
  }
  await expect(page.getByText(copy.scan.searching.replace('{{text}}', UNKNOWN))).toBeVisible()
  await toggle(page, 'Service')
  answer()

  await expect(page.getByTestId('task-open-scans-TASK-1')).toHaveText('1 Scan offen')
  await testInfo.attach('aut-4056-scan-open-closed-task-de-1440', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  await toggle(page, 'Bremsen')
  const openScan = page.getByRole('listitem').filter({ hasText: copy.scan.none.replace('{{text}}', UNKNOWN) })
  await expect(openScan).toBeVisible()
  await expect(page.locator('[data-line-item-id]').filter({ hasText: FOUND })).toHaveCount(1)
  await testInfo.attach('aut-4056-scan-open-task-de-1440', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  await test.step('neither the main action nor the status of the last task finishes over the open scan', async () => {
    const hint = page.getByText(deWorkshop.orderPage.finish.openScan.replace('{{text}}', UNKNOWN))
    const finishes = [() => page.keyboard.press('Control+Enter'), () => setTaskStatus(page, 'TASK-1', deEnums.status.DONE)]
    for (const finish of finishes) {
      await toggle(page, 'Service')
      await finish()
      await expect(openScan).toBeFocused()
      await expect(hint.first()).toBeVisible()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
    }
  })

  await test.step('leaving the page asks first', async () => {
    await page.getByRole('link', { name: deWorkshop.orderPage.back }).click()
    await expect(page.getByRole('alertdialog')).toContainText(deWorkshop.orderPage.scanLeave.body)
    await page.getByRole('button', { name: deWorkshop.checkout.discountLeave.stay }).click()
    await expect(openScan).toBeVisible()
  })
  expect(errors).toEqual([])
})

/** AUT-4068: the save answers only on `release`; a line is stored under its id, else under the key of the browser. */
async function holdSaves(page: Page) {
  const sent: Line[][] = []
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/search'), async (route) => {
    const number = new URL(route.request().url()).searchParams.get('q')!.toUpperCase()
    const found = { ...part, id: `p-${number}`, catalogItemId: `c-${number}`, supplierPartNumber: number, description: `Teil ${number}` }
    await route.fulfill({ json: { labor: [], parts: [found], meta: { laborCount: 0, partCount: 1, limit: 20 } } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/parts-prices/resolve'), (route) => route.fulfill({ json: { items: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`), async (route) => {
    const { items } = route.request().postDataJSON() as { items: Line[] }
    sent.push(items)
    const version = sent.length
    await released
    const lines = items.map((item) => ({ ...item, id: item.id ?? item.clientKey }))
    const saved = { ...task('TASK-1', 'Bremsen', 'IN_PROGRESS', lines), lineItemsVersion: version }
    const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-4056', status: 'IN_PROGRESS', tasks: [saved] } as Parameters<typeof createMockWorkshopOrder>[0])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (read) => read.fulfill({ json: order }))
    await route.fulfill({ json: order })
  })
  return { sent, release: () => release() }
}

test('WHEN three parts are added while the save is slow THEN later saves update the earlier lines instead of adding them again', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await openOrder(page)
  const { sent, release } = await holdSaves(page)
  await toggle(page, 'Bremsen')

  const field = page.getByRole('combobox', { name: copy.searchPlaceholder })
  const rows = page.locator('[data-line-item-id]')
  for (const [index, number] of ['AB-2001', 'AB-2002', 'AB-2003'].entries()) {
    await field.fill(number)
    await field.press('Enter')
    await expect(rows).toHaveCount(index + 1)
  }
  release()

  await expect.poll(() => sent.length).toBe(3)
  await expect(page.getByRole('status', { name: deWorkshop.taskLineItems.saving })).toHaveCount(0)
  const [first, second, third] = sent
  const keys = third.map((line) => line.id ?? line.clientKey)
  expect(new Set(keys).size).toBe(3)
  expect(second.map((line) => line.id)).toEqual([first[0].clientKey, undefined])
  expect(third.map((line) => line.id)).toEqual([keys[0], keys[1], undefined])
  await expect(rows).toHaveCount(3)
  await testInfo.attach('aut-4068-three-parts-slow-save-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  expect(errors).toEqual([])
})
