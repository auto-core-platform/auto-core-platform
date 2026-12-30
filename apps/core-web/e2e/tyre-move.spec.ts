import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { createMockListResponse } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

const ACTION = DE_INVENTORY.tyreStorage.actionDialog
const RACK_B = { id: 'a0000000-0000-4000-8000-0000000000b1', code: 'RL-B', name: 'Reifenregal B', type: 'customer_storage' }
const RACK_C = { id: 'a0000000-0000-4000-8000-0000000000c1', code: 'RL-C', name: 'Reifenregal C', type: 'customer_storage' }

const baseSet = {
  id: 'tyre-set-move', number: 'TS-000003', customerId: 'cust-1', vehicleId: null, siteId: 'site-1',
  locationId: RACK_B.id, locationCode: RACK_B.code, label: 'Winter 18"', season: 'WINTER', tyreCount: 4, rimType: 'ALLOY',
  brand: null, model: null, dimension: '225/45 R18', dotCodes: [], treadDepthMm: null, conditionNotes: null,
  status: 'IN_STORAGE', storedSince: '2026-01-01', plannedSwapOn: null, binLabel: 'RL-B-03',
  customerName: 'Demo Kunde', vehiclePlate: null, customerPhone: null, customerEmail: null, events: [],
}

const movedEvent = (rackCode: string, bin: string | undefined) => ({
  id: 'ev-moved', eventType: 'MOVED', occurredAt: '2026-01-02T10:00:00Z', workshopOrderId: null, note: null, odometer: 45300,
  actorName: 'Lukas', fromPlace: `${RACK_B.code} · RL-B-03`, toPlace: [rackCode, bin].filter(Boolean).join(' · '),
})

/** Detail page with a stateful set: POST /move applies locationId + binLabel like the API does. */
async function mockMove(page: Page) {
  const bodies: Array<Record<string, unknown>> = []
  let current = { ...baseSet }
  await mockSettingsBootstrap(page)
  await mockScopeContextHandshake(page)
  for (const path of ['/api/saved-views', '/api/bays']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [RACK_B, RACK_C] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/bin-occupancy'), (route) =>
    route.fulfill({ json: { occupants: [], suggestedBinLabel: null } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${baseSet.id}`), (route) => route.fulfill({ json: current }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${baseSet.id}/move`), (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    bodies.push(body)
    const rack = body.locationId === RACK_C.id ? RACK_C : RACK_B
    current = { ...current, locationId: rack.id, locationCode: rack.code, binLabel: (body.binLabel as string | undefined) ?? null, events: [movedEvent(rack.code, body.binLabel as string | undefined)] }
    return route.fulfill({ json: current })
  })
  return bodies
}

async function openMove(page: Page) {
  await new AutoCorePage(page, 'Reifenlager').navigate(`/workshop/tyre-storage/${baseSet.id}`)
  await waitForDeNamespace(page, 'inventory')
  await page.getByRole('button', { name: DE_INVENTORY.actions.move }).click()
  const dialog = page.getByRole('dialog', { name: ACTION.move })
  await expect(dialog).toBeVisible()
  return dialog
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
})

test.describe('AUT-2312: Umlagern mit Regal und Fach', () => {
  test('WHEN moving to another rack with a new bin THEN the bin is sent and the detail shows it (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const bodies = await mockMove(page)
    const dialog = await openMove(page)

    await dialog.getByRole('combobox', { name: ACTION.location }).click()
    await page.getByRole('option', { name: /Reifenregal C/ }).click()
    await dialog.getByLabel(ACTION.bin, { exact: true }).fill('C-02')
    await testInfo.attach('aut-2312-move-rack-c-bin-c02-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: DE_INVENTORY.actions.confirm }).click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ locationId: RACK_C.id, binLabel: 'C-02' })
    await expect(page.getByText('C-02').first()).toBeVisible()
    await expect(page.getByText('RL-C').first()).toBeVisible()
    const line = page.getByTestId('tyre-set-event-line')
    await expect(line).toHaveText('von RL-B · RL-B-03 nach RL-C · C-02, Lukas, 45.300 km')
    await line.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2312-move-detail-c02-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN moving to another rack without a bin THEN no bin is sent (old Fach not carried over) (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const bodies = await mockMove(page)
    const dialog = await openMove(page)

    await dialog.getByRole('combobox', { name: ACTION.location }).click()
    await page.getByRole('option', { name: /Reifenregal C/ }).click()
    await expect(dialog.getByLabel(ACTION.bin, { exact: true })).toHaveValue('')
    await dialog.getByRole('button', { name: DE_INVENTORY.actions.confirm }).click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0].binLabel).toBeUndefined()
    // The old Fach is gone from the set; only the history still names it (AUT-4176).
    await expect(page.getByText('Lagerplatz: RL-B-03')).toHaveCount(0)
    const line = page.getByTestId('tyre-set-event-line')
    await expect(line).toHaveText('von RL-B · RL-B-03 nach RL-C, Lukas, 45.300 km')
    await line.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2312-move-no-bin-old-bin-gone-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN the current rack is chosen THEN the same bin is rejected at the field and a new bin is accepted (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    const bodies = await mockMove(page)
    const dialog = await openMove(page)

    await dialog.getByRole('combobox', { name: ACTION.location }).click()
    await page.getByRole('option', { name: /Reifenregal B/ }).click()
    const bin = dialog.getByLabel(ACTION.bin, { exact: true })
    await bin.fill('rl-b-03')
    const confirm = dialog.getByRole('button', { name: DE_INVENTORY.actions.confirm })
    await expect(dialog.getByText(ACTION.sameBin)).toBeVisible()
    await expect(confirm).toBeDisabled()
    await testInfo.attach('aut-2312-move-same-rack-same-bin-rejected-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await bin.fill('RL-B-04')
    await expect(dialog.getByText(ACTION.sameBin)).toHaveCount(0)
    await confirm.click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ locationId: RACK_B.id, binLabel: 'RL-B-04' })
    await expect(page.getByText('RL-B-04').first()).toBeVisible()
    await testInfo.attach('aut-2312-move-same-rack-new-bin-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })
})

test.describe('AUT-4187: Fach inzwischen belegt', () => {
  test('WHEN the server finds the bin taken on save THEN the dialog asks and "Trotzdem belegen" moves the set (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const bodies = await mockMove(page)
    const refused: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${baseSet.id}/move`), (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>
      if (body.confirmOccupiedBin) return route.fallback()
      refused.push(body)
      return route.fulfill({
        status: 409,
        json: { code: 'TYRE_BIN_OCCUPIED', params: { bin: 'C-02', occupant: 'Huber', freeBin: 'C-05' } },
      })
    })
    const dialog = await openMove(page)

    await dialog.getByRole('combobox', { name: ACTION.location }).click()
    await page.getByRole('option', { name: /Reifenregal C/ }).click()
    await dialog.getByLabel(ACTION.bin, { exact: true }).fill('C-02')
    await dialog.getByRole('button', { name: DE_INVENTORY.actions.confirm }).click()

    const ask = page.getByRole('alertdialog', { name: DE_INVENTORY.tyreStorage.binOccupancy.takenTitle })
    await expect(ask).toContainText('Huber')
    await expect(ask).toContainText('C-05 ist frei.')
    const proceed = ask.getByRole('button', { name: DE_INVENTORY.tyreStorage.binOccupancy.confirm })
    await expect.poll(async () => Math.round((await proceed.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut-4187-move-bin-taken-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await proceed.click()

    await expect.poll(() => bodies.length).toBe(1)
    expect(refused).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ locationId: RACK_C.id, binLabel: 'C-02', confirmOccupiedBin: true })
    await expect(ask).toHaveCount(0)
  })
})
