import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockListResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

const outbound = deInventory.tyreStorage.outbound
const ORDER_ID = '24400000-0000-4000-8000-000000000001'
const VEHICLE_ID = '24400000-0000-4000-8000-000000000002'
const CUSTOMER_ID = '24400000-0000-4000-8000-000000000003'
const WINTER_ID = '24400000-0000-4000-8000-000000000004'
const SUMMER_ID = '24400000-0000-4000-8000-000000000005'
const RACK_ID = '24400000-0000-4000-8000-000000000006'
const ORDER_PATH = `/workshop/orders/${ORDER_ID}`

function tyreSet(id: string, patch: Record<string, unknown>) {
  return {
    id, number: 'TS-000244', customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, siteId: 'e2e-site-1',
    tyreCount: 4, rimType: 'ALLOY', dotCodes: [], events: [], plannedSwapOn: null, ...patch,
  }
}
const winter = tyreSet(WINTER_ID, { label: 'Winter 18"', season: 'WINTER', status: 'IN_STORAGE', locationId: RACK_ID, locationCode: 'R1', binLabel: 'A3' })
const summer = tyreSet(SUMMER_ID, { label: 'Sommer 17"', season: 'SUMMER', status: 'IN_STORAGE', locationId: RACK_ID, locationCode: 'R1', binLabel: 'B2' })

type Assignment = { state: string; pickable: boolean; set: Record<string, unknown> | null; competingOrders: unknown[] }
const NONE: Assignment = { state: 'NONE', pickable: false, set: null, competingOrders: [] }
const assigned = (set: typeof winter): Assignment => ({
  state: 'ASSIGNED', pickable: true, competingOrders: [],
  set: { tyreSetId: set.id, number: set.number, label: set.label, status: 'IN_STORAGE', locationCode: 'R1', binLabel: set.binLabel },
})
const gone = (state: string): Assignment => ({ ...assigned(winter), state, pickable: false, set: { ...assigned(winter).set, status: 'ON_VEHICLE' } })
const CONFLICT: Assignment = { ...assigned(winter), state: 'CONFLICT', pickable: false, competingOrders: [{ workshopOrderId: 'other', orderNumber: 'W-2044' }] }

async function mockOrder(page: Page, opts: { sets: unknown[]; initial?: Assignment; role?: string; putError?: { status: number; code: string } }) {
  const state = { current: opts.initial ?? NONE, writes: [] as string[] }
  const vehicle = createMockVehicle({ id: VEHICLE_ID, plate: 'W-OUT-244' })
  const order = {
    ...createMockWorkshopOrder({ id: ORDER_ID, vehicle, tasks: [], status: 'SCHEDULED', customer: createMockCustomer({ id: CUSTOMER_ID }) }),
    customer_id: CUSTOMER_ID, odometer: 88000, scheduled_start_at: '2026-12-14T09:00:00.000Z',
  }
  await page.addInitScript((role) => {
    localStorage.setItem('e2e-active-role', role)
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  }, opts.role ?? 'ADMIN')
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (path === `/api/tyre-outbound-assignments/orders/${ORDER_ID}`) {
      if (method === 'PUT') {
        if (opts.putError) return json({ statusCode: opts.putError.status, code: opts.putError.code, message: 'rejected' }, opts.putError.status)
        const body = route.request().postDataJSON() as { tyreSetId: string }
        state.writes.push(`PUT ${body.tyreSetId}`)
        state.current = assigned(body.tyreSetId === WINTER_ID ? winter : summer)
      } else if (method === 'DELETE') {
        state.writes.push('DELETE')
        state.current = NONE
      }
      return json({ workshopOrderId: ORDER_ID, ...state.current })
    }
    if (path === `/api/workshop/orders/${ORDER_ID}`) return json(order)
    if (path === `/api/vehicles/${VEHICLE_ID}`) return json(vehicle)
    if (path === `/api/tyre-sets/by-vehicle/${VEHICLE_ID}`) return json({ data: opts.sets })
    if (path === '/api/inventory/locations') return json([{ id: RACK_ID, code: 'R1', name: 'R1', type: 'customer_storage' }])
    if (path === '/api/search/stream') return route.fulfill({ contentType: 'application/x-ndjson', body: '' })
    if (path === '/api/workshop/resources') return json({ mechanics: [], bays: [] })
    if (path === '/api/me/sites' || path.startsWith('/api/tyre-sets/by-')) return json([])
    if (method !== 'GET') return json({ message: 'Unexpected synthetic write' }, 400)
    return json(createMockListResponse([]))
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  return state
}

async function openOrder(page: Page) {
  const ready = waitForDeNamespace(page, 'inventory', 1000)
  await new AutoCorePage(page, outbound.title).navigate(ORDER_PATH)
  await ready
}

const putCall = (id: string) => `PUT ${id}`
const conflictText = outbound.conflict.replace('{{orders}}', 'W-2044')
const panel = (page: Page) => page.getByTestId('tyre-outbound')

test.describe('AUT-2440 Auszulagernder Satz am Auftrag', () => {
  test('WHEN the adviser chooses a stored set THEN exactly that set is assigned and ready to pick (1280px)', async ({ page }, testInfo) => {
    const state = await mockOrder(page, { sets: [winter, summer] })
    await page.setViewportSize({ width: 1280, height: 900 })
    await openOrder(page)
    const choice = panel(page).getByRole('combobox', { name: outbound.title })
    await expect(choice).toContainText(outbound.choose)
    await expect(page.getByTestId('tyre-outbound-state')).toHaveCount(0)
    await choice.click()
    await page.getByRole('option', { name: winter.label }).click()
    await expect(choice).toContainText(winter.label)
    await expect(page.getByText(outbound.saved)).toBeVisible()
    await expect(page.getByTestId('tyre-outbound-state')).toHaveCount(0)
    expect(state.writes).toEqual([putCall(WINTER_ID)])
    await panel(page).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2440-outbound-assigned-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN a set is also chosen on another order THEN the conflict is shown and removing the assignment resolves it (375px)', async ({ page }, testInfo) => {
    const state = await mockOrder(page, { sets: [winter, summer], initial: CONFLICT })
    await page.setViewportSize({ width: 375, height: 812 })
    await openOrder(page)
    const message = page.getByTestId('tyre-outbound-state')
    await expect(message).toHaveText(conflictText)
    const remove = panel(page).getByRole('button', { name: outbound.remove })
    expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
    await panel(page).scrollIntoViewIfNeeded()
    await expect(message).toBeInViewport()
    await testInfo.attach('aut-2440-outbound-conflict-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await remove.click()
    await expect(message).toHaveCount(0)
    await expect(panel(page).getByRole('combobox', { name: outbound.title })).toContainText(outbound.choose)
    expect(state.writes).toEqual(['DELETE'])
    await panel(page).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2440-outbound-conflict-removed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2661 WHEN the set was checked out for this order THEN a neutral line shows, not the red error (375px)', async ({ page }, testInfo) => {
    await mockOrder(page, { sets: [{ ...winter, status: 'ON_VEHICLE' }], initial: gone('FULFILLED') })
    await page.setViewportSize({ width: 375, height: 812 })
    await openOrder(page)
    const message = page.getByTestId('tyre-outbound-state')
    await expect(message).toHaveText(outbound.fulfilled)
    await expect(message).toHaveAttribute('data-state', 'FULFILLED')
    await expect(message).not.toHaveClass(/text-destructive/)
    await panel(page).scrollIntoViewIfNeeded()
    await expect(message).toBeInViewport()
    await testInfo.attach('aut-2661-outbound-fulfilled-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-2661 WHEN the set left storage otherwise THEN the red error stays (1280px)', async ({ page }, testInfo) => {
    await mockOrder(page, { sets: [{ ...winter, status: 'ON_VEHICLE' }], initial: gone('SET_UNAVAILABLE') })
    await page.setViewportSize({ width: 1280, height: 900 })
    await openOrder(page)
    const message = page.getByTestId('tyre-outbound-state')
    await expect(message).toHaveText(outbound.unavailable)
    await expect(message).toHaveClass(/text-destructive/)
    await panel(page).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2661-outbound-unavailable-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the server rejects the set THEN the localized reason is shown and nothing is assigned (375px)', async ({ page }, testInfo) => {
    await mockOrder(page, { sets: [winter, summer], putError: { status: 422, code: 'TYRE_OUTBOUND_VEHICLE_MISMATCH' } })
    await page.setViewportSize({ width: 375, height: 812 })
    await openOrder(page)
    await panel(page).getByRole('combobox', { name: outbound.title }).click()
    await page.getByRole('option', { name: summer.label }).click()
    await expect(page.getByText(deErrors.codes.TYRE_OUTBOUND_VEHICLE_MISMATCH).first()).toBeVisible()
    await expect(panel(page).getByRole('combobox', { name: outbound.title })).toContainText(outbound.choose)
    await panel(page).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2440-outbound-rejected-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN no set is in storage THEN the order shows the empty state and no choice (1280px)', async ({ page }, testInfo) => {
    await mockOrder(page, { sets: [{ ...winter, status: 'ON_VEHICLE' }] })
    await page.setViewportSize({ width: 1280, height: 900 })
    await openOrder(page)
    await expect(panel(page).getByText(outbound.noStored)).toBeVisible()
    await expect(panel(page).getByRole('combobox')).toHaveCount(0)
    await panel(page).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2440-outbound-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the member may not read tyre sets THEN the order shows no tyre section and no assignment', async ({ page }, testInfo) => {
    await mockOrder(page, { sets: [winter, summer], role: 'ACCOUNTING' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await openOrder(page)
    await expect(page.getByText('W-OUT-244').first()).toBeVisible()
    await expect(panel(page)).toHaveCount(0)
    await expect(page.getByText(deInventory.tyreStorage.summary.title)).toHaveCount(0)
    await testInfo.attach('aut-2440-outbound-no-checkout-hidden-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the order is opened with ?action=tyreSet.outboundRemove (Cmd+K) THEN the assignment is removed and the param leaves the URL', async ({ page }, testInfo) => {
    const state = await mockOrder(page, { sets: [winter, summer], initial: assigned(winter) })
    await page.setViewportSize({ width: 1280, height: 900 })
    const ready = waitForDeNamespace(page, 'inventory', 1000)
    await new AutoCorePage(page, outbound.title).navigate(`${ORDER_PATH}?action=tyreSet.outboundRemove`)
    await ready
    await expect(page.getByText(outbound.removed)).toBeVisible()
    expect(state.writes).toEqual(['DELETE'])
    await expect(page).not.toHaveURL(/action=/)
    await expect(panel(page).getByRole('combobox', { name: outbound.title })).toContainText(outbound.choose)
    await panel(page).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2440-outbound-cmdk-removed-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
