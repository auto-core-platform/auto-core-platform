import { expect, test, type Page, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockListResponse, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-4161: after a Halterwechsel the previous owner's stored wheels are marked and not handed out silently. */
const owner = deInventory.tyreStorage.owner
const swap = deInventory.tyreStorage.swap
const ORDER_ID = '41610000-0000-4000-8000-000000000001'
const VEHICLE_ID = '41610000-0000-4000-8000-000000000002'
const SELLER_ID = '41610000-0000-4000-8000-000000000003'
const BUYER_ID = '41610000-0000-4000-8000-000000000004'
const SET_ID = '41610000-0000-4000-8000-000000000005'
const RACK_ID = '41610000-0000-4000-8000-000000000006'

const belongsToSeller = owner.belongsToPrevious.replace('{{name}}', 'Josef Muster')
const buyer = createMockCustomer({ id: BUYER_ID, first_name: 'Peter', last_name: 'Neu' })
const seller = createMockCustomer({ id: SELLER_ID, first_name: 'Josef', last_name: 'Muster' })

function sellerSet(patch: Record<string, unknown> = {}) {
  return {
    id: SET_ID, number: 'TS-004161', customerId: SELLER_ID, customerName: 'Josef Muster', otherHolder: true,
    vehicleId: VEHICLE_ID, vehiclePlate: 'W-10851T', siteId: 'e2e-site-1', locationId: RACK_ID, locationCode: 'R1', binLabel: 'A3',
    label: 'Winter 18"', season: 'WINTER', tyreCount: 4, rimType: 'ALLOY', dotCodes: [], status: 'IN_STORAGE',
    storedSince: '2026-01-01', plannedSwapOn: null, events: [] as unknown[], ...patch,
  }
}

type Write = { method: string; path: string; body: Record<string, unknown> }
type Options = {
  role?: 'ADMIN' | 'TECH'
  prepareItems?: unknown[]
  patchError?: string
  setPatch?: Record<string, unknown>
  refuseFirstCheckOut?: boolean
}

async function mockApi(page: Page, { role = 'ADMIN', prepareItems = [], patchError, setPatch = {}, refuseFirstCheckOut = false }: Options = {}) {
  let set = sellerSet(setPatch)
  let holderId = SELLER_ID
  const writes: Write[] = []
  const vehicle = () => ({
    ...createMockVehicle({ id: VEHICLE_ID, plate: 'W-10851T' }),
    customer_id: holderId, customer: holderId === SELLER_ID ? seller : buyer,
    sales_orders: [], workshop_orders: [], invoices: [],
  })
  const order = {
    ...createMockWorkshopOrder({ id: ORDER_ID, vehicle: createMockVehicle({ id: VEHICLE_ID, plate: 'W-10851T' }), tasks: [], status: 'INTAKE', customer: buyer }),
    customer_id: BUYER_ID, odometer: 88000,
    // Booked and not started: the outgoing set can be assigned.
    scheduled_start_at: '2026-12-07T08:00:00.000Z', scheduledStartAt: '2026-12-07T08:00:00.000Z',
  }
  await page.addInitScript((activeRole) => {
    localStorage.setItem('e2e-active-role', activeRole)
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
    localStorage.setItem('e2e-tyre-prepare-list-enabled', 'true')
  }, role)
  await page.route(/^https?:\/\/[^/]+\/api\//, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (method !== 'GET') {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>
      writes.push({ method, path, body })
      if (refuseFirstCheckOut && path.endsWith('/check-out') && !body.confirmOtherOwner) {
        return json({ statusCode: 422, code: 'TYRE_SET_OTHER_OWNER', message: 'refused' }, 422)
      }
      if (path === `/api/vehicles/${VEHICLE_ID}`) {
        holderId = BUYER_ID
        return json(vehicle())
      }
      if (path === `/api/tyre-sets/${SET_ID}` && method === 'PATCH') {
        if (patchError) return json({ statusCode: 422, code: patchError, message: 'refused' }, 422)
        set = sellerSet({
          customerId: BUYER_ID, customerName: 'Peter Neu', otherHolder: false,
          events: [{ id: 'evt-1', eventType: 'OWNER_CHANGED', occurredAt: '2026-01-02T10:00:00.000Z', previousOwnerName: 'Josef Muster', newOwnerName: 'Peter Neu' }],
        })
        return json(set)
      }
      return json(set)
    }
    if (path === '/api/tyre-sets/bin-occupancy') return json({ occupants: [], suggestedBinLabel: '' })
    if (path === '/api/tyre-sets/settings') return json({ storageFeeCents: null, storageFeeCurrentPeriod: 'current' })
    if (path === '/api/tyre-sets/prepare') return json({ targetDate: '2026-12-07', leadWorkingDays: 1, state: 'OK', items: prepareItems })
    if (path === `/api/tyre-sets/${SET_ID}`) return json(set)
    if (path === `/api/tyre-sets/by-vehicle/${VEHICLE_ID}`) return json({ data: [set] })
    if (path === `/api/workshop/orders/${ORDER_ID}`) return json(order)
    if (path === `/api/tyre-outbound-assignments/orders/${ORDER_ID}`) {
      return json({
        workshopOrderId: ORDER_ID, state: 'ASSIGNED', pickable: true, competingOrders: [],
        set: { tyreSetId: SET_ID, number: set.number, label: set.label, status: set.status, locationCode: 'R1', binLabel: 'A3' },
      })
    }
    if (path === '/api/workshop/orders') return json(createMockListResponse([]))
    if (path === `/api/vehicles/${VEHICLE_ID}`) return json(vehicle())
    if (path === `/api/vehicles/${VEHICLE_ID}/parties`) return json({ data: [], suggested_bill_to: null })
    if (path === `/api/vehicles/${VEHICLE_ID}/inspection-records`) return json([])
    if (path === `/api/vehicles/${VEHICLE_ID}/pickerl-open-order`) return json(null)
    if (path === '/api/customers') return json({ data: [buyer], meta: { total: 1, page: 1, pageSize: 10, totalPages: 1 } })
    if (path === '/api/inventory/locations') return json([{ id: RACK_ID, code: 'R1', name: 'R1', type: 'customer_storage' }])
    if (path === '/api/search/stream') return route.fulfill({ contentType: 'application/x-ndjson', body: '' })
    if (path === '/api/workshop/resources') return json({ mechanics: [], bays: [] })
    if (path === '/api/me/sites') return json([{ id: 'e2e-site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }])
    return json(createMockListResponse([]))
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  return { writes }
}

/** Console errors of the tested flow; the refused socket of the harness is not part of it. */
function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/socket\.io|WebSocket|403/.test(`${message.text()} ${message.location().url}`)) errors.push(message.text())
  })
  return errors
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  // Dialog and toast animations are finished, not caught half way.
  await testInfo.attach(name, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
}

async function openDetail(page: Page) {
  const ready = waitForDeNamespace(page, 'inventory', 1000)
  await new AutoCorePage(page, 'Reifenlager').navigate(`/workshop/tyre-storage/${SET_ID}`)
  await ready
  await expect(page.getByRole('heading', { name: 'Winter 18"', exact: true })).toBeVisible()
}

function prepareItem(id: string, patch: Record<string, unknown>) {
  return {
    workshopOrderId: `order-${id}`, orderNumber: `WA-${id}`, scheduledStartAt: '2026-12-07T08:00:00.000Z', bayName: 'Bay 1',
    plate: 'W-10851T', tyreSetId: `set-${id}`, setLabel: `Winter ${id}`, setNumber: `TS-${id}`, sizes: ['205/55 R16'], season: 'WINTER', locationCode: 'R1', binLabel: `F${id}`,
    worstStatus: 'GOOD', dotWarning: false, setSource: 'SEASON', needsSetChoice: false, setAssignable: false, prepared: false, preparedAt: null, ...patch,
  }
}

async function openPrepareList(page: Page, role: 'ADMIN' | 'TECH', expected: string) {
  const errors = collectErrors(page)
  await page.setViewportSize({ width: 375, height: 812 })
  const named = role === 'ADMIN'
  await mockApi(page, {
    role,
    prepareItems: [
      prepareItem('1', { ...(named ? { customerName: 'Peter Neu' } : {}), otherOwner: { previousOwner: true, ...(named ? { name: 'Josef Muster' } : {}) } }),
      prepareItem('2', named ? { customerName: 'Peter Neu' } : {}),
    ],
  })
  await page.goto('/workshop/tyre-storage/prepare')

  await expect(page.getByTestId('tyre-owner-warning')).toHaveText([expected])
  await expect(page.getByTestId('prepare-row-order-1:set-1').getByRole('alert')).toHaveText(expected)
  await expect(page.locator('a[href^="tel:"], a[href^="mailto:"]')).toHaveCount(0)
  await expectNoPageScroll(page)
  expect(errors).toEqual([])
}

test.describe('AUT-4161 Räder des Vorbesitzers', () => {
  test('WHEN ADMIN opens Reifen vorbereiten THEN only the set of the previous owner is marked', async ({ page }, testInfo) => {
    await openPrepareList(page, 'ADMIN', belongsToSeller)
    await attach(page, testInfo, 'tyre-owner-prepare-list-de-375')
  })

  test('WHEN TECH opens Reifen vorbereiten THEN only the set of the previous owner is marked', async ({ page }, testInfo) => {
    await openPrepareList(page, 'TECH', owner.previousUnnamed)
    await attach(page, testInfo, 'tyre-owner-prepare-mechanic-de-375')
  })

  test('WHEN Auslagern is opened for a sold car THEN it needs an explicit confirmation', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const state = await mockApi(page)
    await openDetail(page)
    await page.getByRole('button', { name: deInventory.actions.checkOut, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: deInventory.tyreStorage.actionDialog.checkOut })
    const submit = dialog.getByRole('button', { name: deCommon.actions.confirm, exact: true })

    await expect(dialog.getByTestId('tyre-owner-warning')).toContainText(belongsToSeller)
    await expect(submit).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(owner.confirmReason)
    expect(state.writes).toEqual([])
    await attach(page, testInfo, 'tyre-owner-checkout-unconfirmed-de-375')

    await dialog.getByRole('checkbox', { name: owner.confirm }).check()
    await expect(submit).toBeEnabled()
    await attach(page, testInfo, 'tyre-owner-checkout-confirmed-de-375')
    await submit.click()
    await expect(dialog).toBeHidden()
    expect(state.writes).toEqual([expect.objectContaining({ path: `/api/tyre-sets/${SET_ID}/check-out`, body: expect.objectContaining({ confirmOtherOwner: true }) })])
    expect(errors).toEqual([])
  })

  test('WHEN the set belongs to the vehicle holder THEN Auslagern shows no owner warning', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const state = await mockApi(page, { setPatch: { otherHolder: false } })
    await openDetail(page)
    await page.getByRole('button', { name: deInventory.actions.checkOut, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: deInventory.tyreStorage.actionDialog.checkOut })
    const submit = dialog.getByRole('button', { name: deCommon.actions.confirm, exact: true })

    await expect(submit).toBeEnabled()
    await expect(dialog.getByTestId('tyre-owner-warning')).toHaveCount(0)
    await attach(page, testInfo, 'tyre-owner-checkout-own-set-de-375')
    await submit.click()
    await expect(dialog).toBeHidden()
    expect(state.writes[0].body).not.toHaveProperty('confirmOtherOwner')
  })

  test('WHEN the server refuses a check-out for another owner THEN the dialog asks for the confirmation', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    // The client cannot tell: no holder mismatch in the set it has read.
    const state = await mockApi(page, { setPatch: { otherHolder: false }, refuseFirstCheckOut: true })
    await openDetail(page)
    await page.getByRole('button', { name: deInventory.actions.checkOut, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: deInventory.tyreStorage.actionDialog.checkOut })
    const submit = dialog.getByRole('button', { name: deCommon.actions.confirm, exact: true })
    await submit.click()

    await expect(page.getByText(deErrors.codes.TYRE_SET_OTHER_OWNER)).toBeVisible()
    await expect(dialog.getByTestId('tyre-owner-warning')).toContainText(owner.otherUnnamed)
    await expect(submit).toBeDisabled()
    await attach(page, testInfo, 'tyre-owner-checkout-refused-de-375')
    await dialog.getByRole('checkbox', { name: owner.confirm }).check()
    await submit.click()
    await expect(dialog).toBeHidden()
    expect(state.writes.at(-1)?.body).toMatchObject({ confirmOtherOwner: true })
  })

  test('WHEN the prepare list is printed THEN the paper names the previous owner', async ({ page }, testInfo) => {
    await mockApi(page, { prepareItems: [prepareItem('1', { otherOwner: { previousOwner: true, name: 'Josef Muster' } }), prepareItem('2', {})] })
    await page.goto('/workshop/tyre-storage/prepare/print')
    await expect(page.getByTestId('tyre-owner-warning')).toHaveText([belongsToSeller])
    await attach(page, testInfo, 'tyre-owner-prepare-print-de-1280')
  })

  test('WHEN a Räderwechsel takes out the previous owner\'s set THEN it warns and needs the confirmation', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    const state = await mockApi(page)
    const ready = waitForDeNamespace(page, 'inventory', 1000)
    await new AutoCorePage(page, swap.title).navigate(`/workshop/orders/${ORDER_ID}`)
    await ready
    const outbound = page.getByTestId('tyre-outbound')
    await expect(outbound.getByTestId('tyre-owner-warning')).toHaveText(belongsToSeller)
    await outbound.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'tyre-owner-outbound-panel-de-1280')
    await page.getByRole('button', { name: swap.open, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: swap.title })
    const submit = dialog.getByRole('button', { name: swap.submit, exact: true })

    await expect(dialog.getByTestId('tyre-owner-warning')).toContainText(belongsToSeller)
    // The measurement of the removed set is not part of this flow.
    await dialog.getByLabel(swap.measure).click()
    await expect(submit).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(owner.confirmReason)
    // The measure switch above scrolled the dialog past the warning.
    await dialog.getByTestId('tyre-owner-warning').first().scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'tyre-owner-swap-warning-de-1280')

    await dialog.getByRole('checkbox', { name: owner.confirm }).check()
    await submit.click()
    await expect(page.getByText(swap.success)).toBeVisible()
    expect(state.writes).toMatchObject([{ path: '/api/tyre-sets/swap', body: { outgoingId: SET_ID, confirmOtherOwner: true } }])
    expect(errors).toEqual([])
  })

  test('WHEN the owner is changed on the set THEN the history names both', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const state = await mockApi(page)
    await openDetail(page)
    await page.getByRole('button', { name: deInventory.actions.edit, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: deInventory.tyreStorage.form.editTitle })
    await dialog.getByRole('combobox', { name: new RegExp(owner.label) }).click()
    await page.getByRole('option', { name: /Peter Neu/ }).click()
    await attach(page, testInfo, 'tyre-owner-edit-dialog-de-375')
    await dialog.getByRole('button', { name: deCommon.actions.save, exact: true }).click()
    await expect(dialog).toBeHidden()

    expect(state.writes[0]).toMatchObject({ method: 'PATCH', body: { customerId: BUYER_ID } })
    const history = page.getByText('Josef Muster → Peter Neu')
    await history.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await expect(history).toBeVisible()
    // The toaster slides in past the right edge; measure once it has left. A pointer resting on it keeps it open.
    await page.mouse.move(0, 0)
    await expect(page.getByText(deInventory.tyreStorage.form.success)).toBeHidden({ timeout: 10_000 })
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'tyre-owner-history-de-375')
  })

  test('WHEN the new owner does not hold the vehicle THEN the refusal is shown and the owner stays', async ({ page }, testInfo) => {
    await mockApi(page, { patchError: 'TYRE_SET_VEHICLE_CUSTOMER_MISMATCH' })
    await openDetail(page)
    await page.getByRole('button', { name: deInventory.actions.edit, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: deInventory.tyreStorage.form.editTitle })
    await dialog.getByRole('combobox', { name: new RegExp(owner.label) }).click()
    await page.getByRole('option', { name: /Peter Neu/ }).click()
    await dialog.getByRole('button', { name: deCommon.actions.save, exact: true }).click()

    await expect(page.getByText(deErrors.codes.TYRE_SET_VEHICLE_CUSTOMER_MISMATCH)).toBeVisible()
    await expect(dialog).toBeVisible()
    await attach(page, testInfo, 'tyre-owner-reassign-refused-de-1280')
  })

  test('WHEN the Halter changes THEN the stored wheels are offered for transfer', async ({ page }, testInfo) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const state = await mockApi(page)
    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.getByRole('button', { name: deVehicles.detail.changeCustomer }).first().click()
    const change = page.getByRole('dialog', { name: deVehicles.detail.changeCustomerDialog.title })
    await change.getByRole('combobox').click()
    await page.getByRole('option', { name: /Peter Neu/ }).click()
    await change.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }).click()

    const prompt = page.getByRole('dialog', { name: owner.transferTitle })
    await expect(prompt).toContainText(owner.transferHint.replace('{{name}}', 'Josef Muster'))
    await expect(prompt).toContainText('Winter 18"')
    await attach(page, testInfo, 'tyre-owner-transfer-prompt-de-375')
    await prompt.getByRole('button', { name: owner.transfer, exact: true }).click()
    await expect(page.getByText(owner.transferred)).toBeVisible()
    await expect(prompt).toBeHidden()
    expect(state.writes.at(-1)).toMatchObject({ method: 'PATCH', path: `/api/tyre-sets/${SET_ID}`, body: { customerId: BUYER_ID } })
    expect(errors).toEqual([])
    await attach(page, testInfo, 'tyre-owner-transferred-de-375')
  })
})
