import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockListResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }

const swap = deInventory.tyreStorage.swap
const ORDER_ID = '90970000-0000-4000-8000-000000000001'
const VEHICLE_ID = '90970000-0000-4000-8000-000000000002'
const CUSTOMER_ID = '90970000-0000-4000-8000-000000000003'
const WINTER_ID = '90970000-0000-4000-8000-000000000004'
const SUMMER_ID = '90970000-0000-4000-8000-000000000005'
const RACK_ID = '90970000-0000-4000-8000-000000000006'
const ORDER_PATH = `/workshop/orders/${ORDER_ID}`

function tyreSet(id: string, patch: Record<string, unknown>) {
  return {
    id, number: 'TS-000097', customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, siteId: 'e2e-site-1',
    tyreCount: 4, rimType: 'ALLOY', dotCodes: [], events: [], plannedSwapOn: null, ...patch,
  }
}

const storedWinter = tyreSet(WINTER_ID, {
  label: 'Winter 18"', season: 'WINTER', status: 'IN_STORAGE', locationId: RACK_ID, locationCode: 'R1', binLabel: 'A3',
})
const SPARE_ID = '90970000-0000-4000-8000-000000000007'
const spareWinter = tyreSet(SPARE_ID, { label: 'Winter neu', season: 'WINTER', status: 'IN_STORAGE', locationId: RACK_ID, locationCode: 'R1', binLabel: 'A4' })
const summerOnVehicle = tyreSet(SUMMER_ID, { label: 'Sommer 17"', season: 'SUMMER', status: 'ON_VEHICLE' })

/** `abort` drops the connection, `error` answers 500. */
type Options = { sets: unknown[]; fail?: 'abort' | 'error'; otherSetAssigned?: boolean }

async function mockSwapOrder(page: Page, { sets, fail, otherSetAssigned = false }: Options) {
  const calls: Array<{ path: string; key: string | undefined; body: Record<string, unknown> }> = []
  const state = { fail }
  const vehicle = createMockVehicle({ id: VEHICLE_ID, plate: 'W-SWAP-97' })
  const order = {
    ...createMockWorkshopOrder({ id: ORDER_ID, vehicle, tasks: [], status: 'INTAKE', customer: createMockCustomer({ id: CUSTOMER_ID }) }),
    customer_id: CUSTOMER_ID, odometer: 88000,
    // Only a booked order shows the "Auszulagernder Satz" panel.
    ...(otherSetAssigned ? { scheduled_start_at: new Date().toISOString() } : {}),
  }
  await page.addInitScript(() => {
    localStorage.setItem('e2e-active-role', 'ADMIN')
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  })
  // The adviser's assignment is another stored set; a confirmed check-out releases it on the server.
  let assigned = otherSetAssigned
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname
    const method = route.request().method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (method === 'POST' && path.startsWith('/api/tyre-sets')) {
      calls.push({
        path, key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() as Record<string, unknown>,
      })
      if (state.fail === 'abort') return route.abort('connectionfailed')
      if (state.fail === 'error') return json({ statusCode: 500, message: 'Internal server error' }, 500)
      const confirmed = (route.request().postDataJSON() as { confirmOtherSet?: boolean }).confirmOtherSet === true
      if (otherSetAssigned && !confirmed) return json({ statusCode: 409, code: 'TYRE_OUTBOUND_OTHER_SET_ASSIGNED' }, 409)
      if (confirmed) assigned = false
      return json(storedWinter)
    }
    if (path === `/api/tyre-outbound-assignments/orders/${ORDER_ID}`) {
      const set = { tyreSetId: SPARE_ID, number: spareWinter.number, label: spareWinter.label, status: 'IN_STORAGE', locationCode: 'R1', binLabel: 'A4' }
      return json({ workshopOrderId: ORDER_ID, state: assigned ? 'ASSIGNED' : 'NONE', pickable: assigned, set: assigned ? set : null, competingOrders: [] })
    }
    if (path === `/api/workshop/orders/${ORDER_ID}`) return json(order)
    if (path === `/api/vehicles/${VEHICLE_ID}`) return json(vehicle)
    if (path === `/api/tyre-sets/by-vehicle/${VEHICLE_ID}`) return json({ data: sets })
    if (path === '/api/inventory/locations') return json([{ id: RACK_ID, code: 'R1', name: 'R1', type: 'customer_storage' }])
    if (path === '/api/search/stream') return route.fulfill({ contentType: 'application/x-ndjson', body: '' })
    if (path === '/api/workshop/resources') return json({ mechanics: [], bays: [] })
    if (path === '/api/me/sites' || path.startsWith('/api/tyre-sets/by-')) return json([])
    if (method !== 'GET') return json({ message: 'Unexpected synthetic write' }, 400)
    return json(createMockListResponse([]))
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  return { calls, recover: () => { state.fail = undefined } }
}

async function openSwap(page: Page) {
  const ready = waitForDeNamespace(page, 'inventory', 1000)
  await new AutoCorePage(page, swap.title).navigate(ORDER_PATH)
  await ready
  await page.getByRole('button', { name: swap.open, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: swap.title })
  await expect(dialog).toBeVisible()
  return dialog
}

test.describe('AUT-2097 Räderwechsel am Auftrag', () => {
  test('WHEN a stored set and an on-vehicle set exist THEN one save books check-out and check-in with one odometer', async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()) })
    const state = await mockSwapOrder(page, { sets: [storedWinter, summerOnVehicle] })
    await page.setViewportSize({ width: 1280, height: 900 })
    const dialog = await openSwap(page)
    await expect(dialog.getByLabel(deInventory.tyreStorage.actionDialog.odometer)).toHaveValue('88.000')
    await expect(dialog.getByLabel(swap.outgoing)).toContainText('Winter 18"')
    await expect(dialog.getByLabel(swap.incoming)).toContainText('Sommer 17"')
    await expect(dialog.getByLabel(deInventory.tyreStorage.actionDialog.location)).toContainText('R1')
    await expect(dialog.getByLabel(swap.bin)).toHaveValue('A3')
    await testInfo.attach('aut-2097-swap-dialog-prefilled-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: swap.submit, exact: true }).click()
    await expect(page.getByText(swap.success)).toBeVisible()
    await expect(dialog).not.toBeVisible()
    expect(state.calls.map((call) => call.path)).toEqual(['/api/tyre-sets/swap'])
    expect(state.calls[0].body).toEqual({
      workshopOrderId: ORDER_ID, outgoingId: WINTER_ID, incomingId: SUMMER_ID, odometer: 88000, locationId: RACK_ID, binLabel: 'A3',
    })
    await testInfo.attach('aut-2097-swap-booked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN no set is on the vehicle THEN the new set gets the opposite season and is created at the freed shelf (375px)', async ({ page }, testInfo) => {
    const state = await mockSwapOrder(page, { sets: [storedWinter] })
    await page.setViewportSize({ width: 375, height: 812 })
    const dialog = await openSwap(page)
    await expect(dialog.getByLabel(swap.incoming)).toContainText(swap.newSet)
    await expect(dialog.getByLabel(swap.season)).toContainText(deInventory.tyreStorage.list.filters.summer)
    await expect(dialog.getByLabel(swap.label)).toHaveValue(/W-SWAP-97/)
    const submit = dialog.getByRole('button', { name: swap.submit, exact: true })
    expect((await submit.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
    await testInfo.attach('aut-2097-swap-new-set-opposite-season-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await submit.click()
    await expect(page.getByText(swap.success)).toBeVisible()
    expect(state.calls.map((call) => call.path)).toEqual(['/api/tyre-sets/swap'])
    expect(state.calls[0].body).toMatchObject({
      outgoingId: WINTER_ID, locationId: RACK_ID, binLabel: 'A3', workshopOrderId: ORDER_ID, odometer: 88000,
      newSet: { customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, season: 'SUMMER', tyreCount: 4 },
    })
  })

  test('WHEN the server rejects the swap THEN the inputs stay and the retry sends the same request with the same key', async ({ page }, testInfo) => {
    const state = await mockSwapOrder(page, { sets: [storedWinter], fail: 'error' })
    await page.setViewportSize({ width: 375, height: 812 })
    const dialog = await openSwap(page)
    await dialog.getByLabel(swap.bin).fill('C7')
    await dialog.getByLabel(deInventory.tyreStorage.actionDialog.odometer).fill('90100')
    await dialog.getByLabel(swap.label).fill('Sommer Kunde')
    const submit = dialog.getByRole('button', { name: swap.submit, exact: true })
    await submit.click()
    await expect(dialog.getByRole('alert').filter({ hasText: swap.unconfirmed })).toBeVisible()
    await expect(dialog.getByLabel(swap.bin)).toHaveValue('C7')
    await expect(dialog.getByLabel(deInventory.tyreStorage.actionDialog.odometer)).toHaveValue('90100')
    await expect(dialog.getByLabel(swap.label)).toHaveValue('Sommer Kunde')
    await testInfo.attach('aut-4160-swap-unconfirmed-inputs-kept-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    state.recover()
    await submit.click()
    await expect(dialog).not.toBeVisible()
    expect(state.calls).toHaveLength(2)
    expect(state.calls[1]).toEqual(state.calls[0])
    expect(state.calls[0].key).toBeTruthy()
  })

  test('WHEN the connection drops and the dialog is closed THEN no half swap exists and the reloaded order still offers Räderwechsel', async ({ page }, testInfo) => {
    const state = await mockSwapOrder(page, { sets: [storedWinter, summerOnVehicle], fail: 'abort' })
    await page.setViewportSize({ width: 1280, height: 900 })
    const dialog = await openSwap(page)
    await dialog.getByRole('button', { name: swap.submit, exact: true }).click()
    await expect(dialog.getByText(swap.unconfirmed)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await page.reload()
    const swapButton = page.getByRole('button', { name: swap.open, exact: true })
    const stored = page.getByRole('link', { name: /Winter 18/ })
    await expect(stored).toContainText('Eingelagert')
    await swapButton.scrollIntoViewIfNeeded()
    // The screenshot must show the outcome: toBeVisible also passes below the fold.
    await expect(swapButton).toBeInViewport()
    await expect(stored).toBeInViewport()
    // The only write was the one swap request: there is no separate check-out that could have gone through alone.
    expect(state.calls.map((call) => call.path)).toEqual(['/api/tyre-sets/swap'])
    await testInfo.attach('aut-4160-swap-connection-lost-order-reloaded-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-4164: WHEN a known set comes in THEN its rim type is preselected and a failed save keeps the new pick (375px)', async ({ page }, testInfo) => {
    const state = await mockSwapOrder(page, { sets: [storedWinter, summerOnVehicle], fail: 'error' })
    await page.setViewportSize({ width: 375, height: 812 })
    const dialog = await openSwap(page)
    const rim = dialog.getByRole('group', { name: deInventory.tyreStorage.detail.recorded.rim })
    await expect(rim.getByRole('radio', { name: deInventory.tyreStorage.detail.rimType.ALLOY })).toBeChecked()
    await rim.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4164-swap-known-rim-preselected-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await rim.getByText(deInventory.tyreStorage.detail.rimType.STEEL).click()
    await dialog.getByRole('button', { name: swap.submit, exact: true }).click()
    await expect(dialog.getByText(swap.unconfirmed)).toBeVisible()
    await expect(rim.getByRole('radio', { name: deInventory.tyreStorage.detail.rimType.STEEL })).toBeChecked()
    await rim.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4164-swap-failed-save-keeps-rim-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(state.calls.map((call) => call.path)).toEqual(['/api/tyre-sets/swap'])
    expect(state.calls[0].body).toMatchObject({ incomingId: SUMMER_ID, rimType: 'STEEL' })
  })

  test('WHEN no set is in storage THEN the order offers no Räderwechsel', async ({ page }, testInfo) => {
    await mockSwapOrder(page, { sets: [summerOnVehicle] })
    await page.setViewportSize({ width: 1280, height: 900 })
    const ready = waitForDeNamespace(page, 'inventory', 1000)
    await new AutoCorePage(page, swap.title).navigate(ORDER_PATH)
    await ready
    const sommer = page.getByText('Sommer 17"')
    await expect(sommer).toBeVisible()
    await sommer.scrollIntoViewIfNeeded()
    await expect(page.getByRole('button', { name: swap.open, exact: true })).toHaveCount(0)
    await testInfo.attach('aut-2097-swap-hidden-without-stored-set-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the order is opened with ?action=tyreSet.swap (Cmd+K) THEN the Räderwechsel dialog opens and the param is removed', async ({ page }, testInfo) => {
    await mockSwapOrder(page, { sets: [storedWinter, summerOnVehicle] })
    await page.setViewportSize({ width: 1280, height: 900 })
    const ready = waitForDeNamespace(page, 'inventory', 1000)
    await new AutoCorePage(page, swap.title).navigate(`${ORDER_PATH}?action=tyreSet.swap`)
    await ready
    const dialog = page.getByRole('dialog', { name: swap.title })
    await expect(dialog).toBeVisible()
    await expect(page).not.toHaveURL(/action=tyreSet\.swap/)
    await testInfo.attach('aut-2097-swap-opened-from-palette-link-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-4162 WHEN another set is assigned to the order THEN the swap asks and books only after yes (375px)', async ({ page }, testInfo) => {
    const state = await mockSwapOrder(page, { sets: [storedWinter, spareWinter, summerOnVehicle], otherSetAssigned: true })
    await page.setViewportSize({ width: 375, height: 812 })
    const dialog = await openSwap(page)
    // Behind the modal dialog, so located without the accessibility tree.
    const choice = page.getByTestId('tyre-outbound').locator('button[role="combobox"]')
    await expect(choice).toContainText(spareWinter.label as string)
    await expect(dialog.getByLabel(swap.outgoing)).toContainText('Winter 18"')
    await dialog.getByRole('button', { name: swap.submit, exact: true }).click()
    const question = page.getByRole('alertdialog', { name: deInventory.tyreStorage.otherSet.title })
    await expect(question).toContainText(deInventory.tyreStorage.otherSet.body)
    await testInfo.attach('aut-4162-swap-other-set-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await question.getByRole('button', { name: deInventory.tyreStorage.otherSet.confirm }).click()
    await expect(page.getByText(swap.success)).toBeVisible()
    expect(state.calls.map((call) => [call.path, call.body.confirmOtherSet ?? false])).toEqual([
      ['/api/tyre-sets/swap', false],
      ['/api/tyre-sets/swap', true],
    ])
    expect(state.calls[1].key).toBe(state.calls[0].key)
    await expect(dialog).not.toBeVisible()
    await expect(choice).toContainText(deInventory.tyreStorage.outbound.choose)
    await expect(choice).not.toContainText(spareWinter.label as string)
    await choice.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4162-swap-assignment-released-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
