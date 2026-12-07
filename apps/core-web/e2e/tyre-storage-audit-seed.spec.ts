import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'

const EINLAGERN = DE_INVENTORY.tyreStorage.einlagern
const FILTERS = DE_INVENTORY.tyreStorage.list.filters

// Shape of the UI audit seed (AUT-2110): two customer shelves under the tyre hotel, sets on them.
const HOTEL = { id: 'a0000000-0000-4000-8000-000000000001', code: 'WH-TIRE-01', name: 'Reifenhotel', type: 'warehouse' }
const RACK_A = { id: 'a0000000-0000-4000-8000-0000000000a1', code: 'RL-A', name: 'Reifenregal A', type: 'customer_storage', parentId: HOTEL.id }
const RACK_B = { id: 'a0000000-0000-4000-8000-0000000000b1', code: 'RL-B', name: 'Reifenregal B', type: 'customer_storage', parentId: HOTEL.id }

function seedSet(id: string, number: string, label: string, season: string, rack: typeof RACK_A, bin: string) {
  return {
    id, number, customerId: 'cust-1', vehicleId: 'veh-1', siteId: 'site-1',
    locationId: rack.id, locationCode: rack.code, label, season, tyreCount: 4, rimType: 'ALLOY',
    brand: null, model: null, dimension: '205/55 R16', dotCodes: ['1517'], treadDepthMm: 3.6,
    conditionNotes: null, status: 'IN_STORAGE', storedSince: '2026-11-01', plannedSwapOn: '2026-12-05',
    binLabel: bin, customerName: 'Demo Kunde', vehiclePlate: 'W-TEST-1', events: [],
  }
}
const SETS = [
  seedSet('set-1', 'TS-000001', 'Sommerkompletträder Golf', 'SUMMER', RACK_A, 'RL-A-01'),
  seedSet('set-2', 'TS-000002', 'Winterreifen Octavia', 'WINTER', RACK_A, 'RL-A-02'),
  seedSet('set-3', 'TS-000003', 'Sommerreifen Transporter', 'SUMMER', RACK_B, 'RL-B-03'),
]

async function mockSeededTyreHotel(page: Page) {
  await mockSettingsBootstrap(page)
  await mockScopeContextHandshake(page)
  const digest = e2eActiveScopeContextDigest(page)
  const rowsFor = (url: URL) => {
    const locationId = url.searchParams.get('locationId')
    return locationId ? SETS.filter((set) => set.locationId === locationId) : SETS
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ json: [HOTEL, RACK_A, RACK_B] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/capped-count'), (route) =>
    route.fulfill({ json: { count: rowsFor(new URL(route.request().url())).length, isCapped: false, scopeContextDigest: digest } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), (route) =>
    route.fulfill({ json: { data: rowsFor(new URL(route.request().url())), meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: digest } } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) => route.fulfill({
    json: { recommendationOverrides: {}, summerSwapMonth: 4, summerSwapDay: 15, winterSwapMonth: 10, winterSwapDay: 15,
      dueForSwapDays: 14, tyreQrScanEnabled: true, tyrePrepareListEnabled: true, tyreStorageReceiptEnabled: true,
      prepareLeadWorkingDays: 2 },
  }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }))
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
})

test.describe('AUT-2110: UI-Audit-Seed Reifenhotel mit Kundenregalen', () => {
  test('WHEN the seeded shelves exist THEN the Einlagern dialog offers Reifenregal A and B (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockSeededTyreHotel(page)
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.tyreSet, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: EINLAGERN.title })
    await expect(dialog).toBeVisible()
    await page.getByRole('navigation', { name: EINLAGERN.stepsAria }).getByRole('button', { name: EINLAGERN.steps.storage }).click()
    await dialog.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await expect(page.getByRole('option', { name: /Reifenregal A/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /Reifenregal B/ })).toBeVisible()
    await expect(dialog.getByTestId('no-rack-hint')).toHaveCount(0)
    await testInfo.attach('aut-2110-einlagern-seed-shelves-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN the list is filtered by Reifenregal A THEN the sets on that shelf are listed (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockSeededTyreHotel(page)
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText('Sommerreifen Transporter').first()).toBeVisible()
    // The Label is not linked to the select; target its sibling trigger.
    await page.locator(`label:text-is("${FILTERS.location}")`).locator('xpath=following-sibling::*[1]').click()
    await expect(page.getByRole('option', { name: /Reifenregal B/ })).toBeVisible()
    await page.getByRole('option', { name: /Reifenregal A/ }).click()
    await expect(page.getByText('Winterreifen Octavia').first()).toBeVisible()
    await expect(page.getByText('Sommerkompletträder Golf').first()).toBeVisible()
    await expect(page.getByText('Sommerreifen Transporter')).toHaveCount(0)
    await testInfo.attach('aut-2110-list-filter-reifenregal-a-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })
})
