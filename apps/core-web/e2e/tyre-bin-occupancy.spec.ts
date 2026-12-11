import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { createMockListResponse } from './utils/mock-factories'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'

const EINLAGERN = DE_INVENTORY.tyreStorage.einlagern
const OCC = DE_INVENTORY.tyreStorage.binOccupancy
const RACK = { id: 'a0000000-0000-4000-8000-0000000000a1', code: 'RL-A', name: 'Reifenregal A', type: 'customer_storage' }
const OCCUPIED_BIN = 'R-01'
const OCCUPANT = { id: 'set-4', number: 'TS-000004', customerName: 'Max Mustermann' }

/** Tyre storage shell plus the occupancy endpoint: R-01 of the rack holds TS-000004, everything else is free. */
async function mockOccupancy(page: Page) {
  const lookups: string[] = []
  await mockSettingsBootstrap(page)
  await mockScopeContextHandshake(page)
  const digest = e2eActiveScopeContextDigest(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations/tree'), (route) => route.fulfill({ json: [RACK] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [RACK] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/capped-count'), (route) =>
    route.fulfill({ json: { count: 0, isCapped: false, scopeContextDigest: digest } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), (route) =>
    route.fulfill({ json: { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: digest } } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) => route.fulfill({
    json: { recommendationOverrides: {}, summerSwapMonth: 4, summerSwapDay: 15, winterSwapMonth: 10, winterSwapDay: 15,
      dueForSwapDays: 14, tyreQrScanEnabled: false, tyrePrepareListEnabled: false, tyreStorageReceiptEnabled: false,
      prepareLeadWorkingDays: 2 },
  }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/bin-occupancy'), (route) => {
    const url = new URL(route.request().url())
    const bin = (url.searchParams.get('binLabel') ?? '').toUpperCase()
    lookups.push(`${url.searchParams.get('locationId')}|${bin}`)
    return route.fulfill({ json: { occupants: bin === OCCUPIED_BIN ? [OCCUPANT] : [], suggestedBinLabel: 'R-02' } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => route.fulfill({ json: { data: [] } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }))
  return lookups
}

async function openStorageStep(page: Page) {
  await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
  await waitForDeNamespace(page, 'inventory')
  await page.getByRole('button', { name: DE_INVENTORY.actions.tyreSet, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: EINLAGERN.title })
  await expect(dialog).toBeVisible()
  await page.getByRole('navigation', { name: EINLAGERN.stepsAria }).getByRole('button', { name: EINLAGERN.steps.storage }).click()
  await dialog.getByRole('combobox', { name: EINLAGERN.rack }).click()
  await page.getByRole('option', { name: /Reifenregal A/ }).click()
  return dialog
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
})

test.describe('AUT-2095: Fach-Doppelbelegung im Einlagern-Dialog', () => {
  test('WHEN the bin of the rack is taken THEN the dialog names the set and asks to confirm (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const lookups = await mockOccupancy(page)
    const dialog = await openStorageStep(page)

    await dialog.getByLabel(EINLAGERN.bin, { exact: true }).fill('r-01')
    const warning = dialog.getByTestId('einlagern-bin-occupied')
    await expect(warning).toContainText(OCC.occupied.replace('{{occupants}}', 'TS-000004 (Max Mustermann)'))
    const confirm = dialog.getByRole('checkbox', { name: OCC.confirm })
    await expect(confirm).not.toBeChecked()
    await confirm.check()
    await expect(confirm).toBeChecked()
    await warning.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2095-einlagern-bin-occupied-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(lookups).toContain(`${RACK.id}|R-01`)
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  test('WHEN the bin is free THEN the next free bin is offered, fills the field and no warning shows (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockOccupancy(page)
    const dialog = await openStorageStep(page)

    const bin = dialog.getByLabel(EINLAGERN.bin, { exact: true })
    await bin.fill(OCCUPIED_BIN)
    await expect(dialog.getByTestId('einlagern-bin-occupied')).toBeVisible()
    await dialog.getByRole('button', { name: OCC.suggest.replace('{{bin}}', 'R-02') }).click()
    await expect(bin).toHaveValue('R-02')
    await expect(dialog.getByTestId('einlagern-bin-occupied')).toHaveCount(0)
    await expect(dialog.getByRole('checkbox', { name: OCC.confirm })).toHaveCount(0)
    await testInfo.attach('aut-2095-einlagern-bin-free-suggested-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })
})
