import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { DE_SETTINGS } from './helpers/de-settings'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'

const EINLAGERN = DE_INVENTORY.tyreStorage.einlagern
const ACTION = DE_INVENTORY.tyreStorage.actionDialog
const FORM = DE_SETTINGS.storageLocations.form

type Created = Record<string, unknown>

/** In-memory location store: POST adds a location, the flat list and the tree return what was created. */
async function mockLocations(page: Page, initial: Array<Record<string, unknown>> = []) {
  const locations: Array<Record<string, unknown>> = [...initial]
  const created: Created[] = []
  await mockSettingsBootstrap(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) =>
    route.fulfill({ json: locations }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Created
      created.push(body)
      const location = { id: `loc-${locations.length + 1}`, ...body }
      locations.push(location)
      return route.fulfill({ status: 201, json: location })
    }
    return route.fulfill({ json: locations })
  })
  return { locations, created }
}

async function mockTyreStorageList(page: Page) {
  await mockScopeContextHandshake(page)
  const meta = { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: e2eActiveScopeContextDigest(page) }
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/capped-count'), (route) =>
    route.fulfill({ json: { count: 0, isCapped: false, scopeContextDigest: meta.scopeContextDigest } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), (route) =>
    route.fulfill({ json: { data: [], meta } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
    route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) => route.fulfill({
    json: { recommendationOverrides: {}, summerSwapMonth: 4, summerSwapDay: 15, winterSwapMonth: 10, winterSwapDay: 15,
      dueForSwapDays: 14, tyreQrScanEnabled: false, tyrePrepareListEnabled: false, tyreStorageReceiptEnabled: false,
      prepareLeadWorkingDays: 2 },
  }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }))
}

async function openEinlagernStorageStep(page: Page) {
  await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
  await waitForDeNamespace(page, 'inventory')
  await page.getByRole('button', { name: DE_INVENTORY.actions.tyreSet, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: EINLAGERN.title })
  await expect(dialog).toBeVisible()
  await page.getByRole('navigation', { name: EINLAGERN.stepsAria }).getByRole('button', { name: EINLAGERN.steps.storage }).click()
  return dialog
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
})

test.describe('AUT-2088: Kundenlager anlegen und im Einlagern-Dialog wählen', () => {
  test('WHEN no Kundenlager exists THEN the rack select shows the hint with a link to Lagerorte (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockLocations(page)
    await mockTyreStorageList(page)
    const dialog = await openEinlagernStorageStep(page)

    const hint = dialog.getByTestId('no-rack-hint')
    await expect(hint).toContainText(ACTION.noRack)
    await expect(hint.getByRole('link', { name: ACTION.noRackLink })).toHaveAttribute('href', '/settings/locations')
    await testInfo.attach('aut-2088-einlagern-no-rack-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN a Kundenlager is created in Einstellungen → Lagerorte THEN POST sends type customer_storage and the Einlagern rack select offers it (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    const { created } = await mockLocations(page)
    await mockTyreStorageList(page)

    await page.goto('/settings/locations')
    await page.getByLabel(FORM.name, { exact: true }).fill('Reifenregal A')
    await page.getByLabel(FORM.code, { exact: true }).fill('RL-A')
    await page.getByRole('combobox', { name: FORM.type }).click()
    await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.customer_storage }).click()
    await page.getByRole('button', { name: FORM.submit }).click()
    await expect.poll(() => created.length).toBe(1)
    expect(created[0]).toMatchObject({ name: 'Reifenregal A', code: 'RL-A', type: 'customer_storage' })
    await expect(page.getByText('Reifenregal A').first()).toBeVisible()
    await testInfo.attach('aut-2088-settings-kundenlager-created-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    const dialog = await openEinlagernStorageStep(page)
    await dialog.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await expect(page.getByRole('option', { name: /Reifenregal A/ })).toBeVisible()
    await expect(dialog.getByTestId('no-rack-hint')).toHaveCount(0)
    await testInfo.attach('aut-2088-einlagern-rack-option-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN a Kundenlager is created THEN the Umlagern rack select of a stored set offers it next to no hint (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    const { created } = await mockLocations(page, [{ id: 'loc-old', code: 'RL-OLD', name: 'Altes Regal', type: 'customer_storage' }])
    await mockTyreStorageList(page)
    const storedSet = {
      id: 'tyre-set-2', number: 'TS-000099', customerId: 'cust-1', vehicleId: 'veh-1', siteId: 'site-1', locationId: 'loc-old',
      locationCode: 'RL-OLD', label: 'Winter 17"', season: 'WINTER', tyreCount: 4, rimType: 'ALLOY', dotCodes: [],
      status: 'IN_STORAGE', storedSince: '2026-01-01', binLabel: null, customerName: 'Demo Kunde', vehiclePlate: 'W-TEST-1', events: [],
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-2'), (route) => route.fulfill({ json: storedSet }))

    await page.goto('/settings/locations')
    await page.getByLabel(FORM.name, { exact: true }).fill('Reifenregal A')
    await page.getByLabel(FORM.code, { exact: true }).fill('RL-A')
    await page.getByRole('combobox', { name: FORM.type }).click()
    await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.customer_storage }).click()
    await page.getByRole('button', { name: FORM.submit }).click()
    await expect.poll(() => created.length).toBe(1)

    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-2')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.move, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: ACTION.location }).click()
    await expect(page.getByRole('option', { name: /Reifenregal A/ })).toBeVisible()
    await expect(page.getByRole('option', { name: /Altes Regal/ })).toHaveCount(0)
    await expect(dialog.getByTestId('no-rack-hint')).toHaveCount(0)
    await testInfo.attach('aut-2088-umlagern-rack-option-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })
})

test.describe('AUT-2044: Bereitstellungsbehälter anlegen', () => {
  const SERIES = DE_SETTINGS.storageLocations.series
  const WAREHOUSE = { id: 'wh-vie-01', code: 'WH-VIE-01', name: 'Lager Wien', type: 'warehouse', children: [] }

  async function fillToteForm(page: Page) {
    await page.goto('/settings/locations')
    await page.getByLabel(FORM.name, { exact: true }).fill('Behälter')
    await page.getByLabel(FORM.code, { exact: true }).fill('TOTE')
    await page.getByRole('combobox', { name: FORM.type }).click()
    await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.staging_tote }).click()
  }

  test('WHEN a Bereitstellungsbehälter is created THEN POST sends type staging_tote and the tree lists it (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const { created } = await mockLocations(page, [WAREHOUSE])
    await fillToteForm(page)
    await page.getByRole('button', { name: FORM.submit }).click()
    await expect.poll(() => created.length).toBe(1)
    expect(created[0]).toMatchObject({ name: 'Behälter', code: 'TOTE', type: 'staging_tote', parentId: WAREHOUSE.id })
    const toast = page.locator('[data-sonner-toast]', { hasText: DE_SETTINGS.storageLocations.toast.created })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(page.getByText('TOTE', { exact: true })).toBeVisible()
    await testInfo.attach('aut-2044-tote-single-created-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN a series 1-3 is created THEN three totes TOTE-001..003 are posted and listed (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const { created } = await mockLocations(page, [WAREHOUSE])
    await fillToteForm(page)
    await page.getByLabel(SERIES.toggle).check()
    await page.getByLabel(SERIES.to, { exact: true }).fill('3')
    await testInfo.attach('aut-2044-tote-series-form-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('button', { name: SERIES.submit }).click()
    await expect.poll(() => created.length).toBe(3)
    expect(created.map((entry) => entry.code)).toEqual(['TOTE-001', 'TOTE-002', 'TOTE-003'])
    expect(created.every((entry) => entry.type === 'staging_tote' && entry.parentId === WAREHOUSE.id)).toBe(true)
    const toast = page.locator('[data-sonner-toast]', { hasText: 'Behälter angelegt: 3' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    for (const code of ['TOTE-001', 'TOTE-002', 'TOTE-003']) {
      await expect(page.getByText(code, { exact: true })).toBeVisible()
    }
    await page.getByText('TOTE-001', { exact: true }).scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2044-tote-series-created-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })
})
