import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { DE_SETTINGS } from './helpers/de-settings'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { createMockCustomerDetailResponse, createMockListResponse } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'

const EINLAGERN = DE_INVENTORY.tyreStorage.einlagern
const ACTION = DE_INVENTORY.tyreStorage.actionDialog
const TREAD_LABEL = deWorkshop.tyreReport.positions
const TREAD_FIELD = 'Geringste Profiltiefe (mm)'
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

  test('AUT-2315: WHEN several warehouses exist incl. a tyre hotel THEN the rack is created inline under it and chosen, and the Satz and Messung inputs are kept (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const { created } = await mockLocations(page, [
      { id: 'loc-wh', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', parent_id: null, children: [] },
      { id: 'loc-hotel', name: 'Tire Hotel (Basement)', code: 'WH-TIRE-01', type: 'warehouse', parent_id: null, children: [] },
    ])
    await mockTyreStorageList(page)
    const customer = createMockCustomerDetailResponse({
      id: 'cust-2315', first_name: 'Anna', last_name: 'Berger', email: 'anna.berger@example.com',
      vehicles: [{ id: 'veh-2315', make: 'VW', model: 'Golf', year: 2019, plate: 'W-2315R' }],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([customer]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-2315'), (route) => route.fulfill({ json: customer }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-2315'), (route) => route.fulfill({ json: { data: [] } }))
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.tyreSet, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: EINLAGERN.title })
    await expect(dialog).toBeVisible()
    const step = (name: string) => page.getByRole('navigation', { name: EINLAGERN.stepsAria }).getByRole('button', { name })

    await dialog.getByRole('combobox', { name: new RegExp(EINLAGERN.customer) }).click()
    await page.getByRole('option', { name: /Anna Berger/ }).click()
    await dialog.getByLabel(EINLAGERN.season).selectOption('WINTER')
    await expect(dialog.getByLabel(EINLAGERN.label)).toHaveValue('Winter W-2315R')
    await step(EINLAGERN.steps.measurement).click()
    for (const position of ['FL', 'FR', 'RL', 'RR'] as const) {
      await page.getByLabel(`${TREAD_LABEL[position]} ${TREAD_FIELD}`).fill('4,5')
    }
    await step(EINLAGERN.steps.storage).click()

    await dialog.getByTestId('rack-create-open').click()
    await expect(dialog.getByRole('button', { name: ACTION.rackCreateSubmit })).toBeDisabled()
    await expect(dialog.getByText(ACTION.rackNeedsFields)).toBeVisible()
    await testInfo.attach('aut-2315-einlagern-rack-create-form-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByLabel(ACTION.rackName).fill('Reifenregal A')
    await dialog.getByLabel(ACTION.rackCode).fill('RL-A')
    await dialog.getByRole('button', { name: ACTION.rackCreateSubmit }).click()

    await expect.poll(() => created.length).toBe(1)
    expect(created[0]).toMatchObject({ name: 'Reifenregal A', code: 'RL-A', type: 'customer_storage', parentId: 'loc-hotel' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: EINLAGERN.rack })).toContainText('Reifenregal A')
    await expect(dialog.getByTestId('no-rack-hint')).toHaveCount(0)
    await testInfo.attach('aut-2315-einlagern-rack-created-selected-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await step(EINLAGERN.steps.measurement).click()
    await expect(page.getByLabel(`${TREAD_LABEL.FL} ${TREAD_FIELD}`)).toHaveValue('4,5')
    await expect(page.getByLabel(`${TREAD_LABEL.RR} ${TREAD_FIELD}`)).toHaveValue('4,5')
    await step(EINLAGERN.steps.set).click()
    await expect(dialog.getByLabel(EINLAGERN.vehicle)).toHaveValue('veh-2315')
    await expect(dialog.getByLabel(EINLAGERN.season)).toHaveValue('WINTER')
    await expect(dialog.getByLabel(EINLAGERN.label)).toHaveValue('Winter W-2315R')
    await testInfo.attach('aut-2315-einlagern-draft-kept-after-rack-created-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN a Kundenlager is created in Einstellungen → Lagerorte THEN POST sends type customer_storage and the Einlagern rack select offers it (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    const { created } = await mockLocations(page, [{ id: 'loc-wh', name: 'Hauptlager', code: 'WH-1', type: 'warehouse', parent_id: null, children: [] }])
    await mockTyreStorageList(page)

    await page.goto('/settings/locations')
    await page.getByLabel(FORM.name, { exact: true }).fill('Reifenregal A')
    await page.getByLabel(FORM.code, { exact: true }).fill('RL-A')
    await page.getByRole('combobox', { name: FORM.type }).click()
    await page.getByRole('option', { name: DE_SETTINGS.storageLocations.types.customer_storage }).click()
    await page.getByRole('combobox', { name: new RegExp(FORM.parent) }).click()
    await page.getByRole('option', { name: /Hauptlager/ }).click()
    await page.getByRole('button', { name: FORM.submit }).click()
    await expect.poll(() => created.length).toBe(1)
    expect(created[0]).toMatchObject({ name: 'Reifenregal A', code: 'RL-A', type: 'customer_storage', parentId: 'loc-wh' })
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
})
// burn-in proof
