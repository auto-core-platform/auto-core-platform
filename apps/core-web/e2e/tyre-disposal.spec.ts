import { test, expect, type Page, type TestInfo } from './fixtures/test'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_INVENTORY } from './helpers/de-inventory'
import { trackFlowErrors } from './helpers/flow-errors'
import { mockSettingsBootstrap } from './helpers/settings-bootstrap'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { heightOf } from './utils/height-of'
import { createMockListResponse } from './utils/mock-factories'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'

const T = deInventory.tyreStorage.disposal
const SET_ID = 'tyre-set-dispose'

const baseSet = {
  id: SET_ID, number: 'TS-000007', customerId: 'cust-1', vehicleId: null, siteId: 'site-1',
  locationId: 'rack-b', locationCode: 'RL-B', label: 'Winter 18"', season: 'WINTER', tyreCount: 4, rimType: 'ALLOY',
  brand: null, model: null, dimension: '225/45 R18', dotCodes: [], treadDepthMm: null, conditionNotes: null,
  status: 'IN_STORAGE', storedSince: '2026-01-01', plannedSwapOn: null, binLabel: 'RL-B-03',
  customerName: 'Demo Kunde', vehiclePlate: null, customerPhone: null, customerEmail: null, events: [],
}

const verbalRecord = {
  state: 'PENDING', reason: 'Profil abgefahren', consentType: 'VERBAL', consentDate: '2026-01-05', consentTime: '14:30',
  personName: 'Demo Kunde', staffName: 'E2E Tester', earliestDisposalOn: '2026-01-19', confirmationSent: true,
}

const emptyDisposal = { record: null, canComplete: false, canRevert: false, revertAsManager: true, documents: [] }

type Scenario = {
  status?: string
  disposal?: Record<string, unknown>
  refuseDispose?: boolean
}

/** Detail page with a stateful set: the disposal routes change it like the API does. */
async function mockDisposal(page: Page, scenario: Scenario = {}) {
  const calls: Array<{ path: string; body: string | null }> = []
  let set = { ...baseSet, status: scenario.status ?? 'IN_STORAGE' }
  let disposal: Record<string, unknown> = { ...emptyDisposal, ...scenario.disposal }
  await mockSettingsBootstrap(page)
  await mockScopeContextHandshake(page)
  for (const path of ['/api/saved-views', '/api/bays', '/api/inventory/locations']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
  }
  // A stored set asks for the current fee season (AUT-4159).
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) =>
    route.fulfill({ json: { storageFeeCurrentPeriod: null } }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => route.fulfill({ json: createMockListResponse([]) }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${SET_ID}`), (route) =>
    route.fulfill({ json: { ...set, hasDisposalRecord: Boolean(disposal.record) } }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${SET_ID}/disposal`), (route) => route.fulfill({ json: disposal }))
  const post = (path: string, apply: () => Record<string, unknown>) =>
    page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${SET_ID}/${path}`), (route) => {
      calls.push({ path, body: route.request().postData() })
      return route.fulfill({ json: apply() })
    })
  await post('documents', () => ({ id: 'a0000000-0000-4000-8000-0000000000d1', kind: 'CONSENT', filename: 'zustimmung.pdf', createdAt: '2026-01-05T10:00:00Z', url: null }))
  await post('disposal/objection', () => {
    disposal = { ...disposal, record: { ...verbalRecord, state: 'OBJECTED' }, canComplete: false }
    return set
  })
  await post('disposal/complete', () => {
    disposal = { ...disposal, record: { ...verbalRecord, state: 'DISPOSED' }, canComplete: false, canRevert: true }
    set = { ...set, status: 'DISPOSED' }
    return set
  })
  await post('disposal/revert', () => {
    disposal = { ...emptyDisposal }
    set = { ...set, status: 'IN_STORAGE' }
    return set
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${SET_ID}/dispose`), (route) => {
    const body = route.request().postData()
    calls.push({ path: 'dispose', body })
    if (scenario.refuseDispose) {
      return route.fulfill({ status: 422, json: { statusCode: 422, code: 'TYRE_DISPOSAL_CONFIRMATION_UNREACHABLE', message: 'refused' } })
    }
    const sent = JSON.parse(body ?? '{}') as { consentType: string }
    if (sent.consentType === 'VERBAL') {
      disposal = { ...disposal, record: verbalRecord }
    } else {
      disposal = { ...disposal, record: { ...verbalRecord, state: 'DISPOSED', consentType: 'WRITTEN' }, canRevert: true, revertAsManager: false }
      set = { ...set, status: 'DISPOSED' }
    }
    return route.fulfill({ json: set })
  })
  return calls
}

async function openSet(page: Page) {
  await new AutoCorePage(page, 'Reifenlager').navigate(`/workshop/tyre-storage/${SET_ID}`)
  await waitForDeNamespace(page, 'inventory')
  await expect(page.getByRole('heading', { level: 1, name: baseSet.label })).toBeVisible()
}

async function openDisposeDialog(page: Page) {
  await page.getByRole('main').getByRole('button', { name: T.more }).click()
  await page.getByRole('menuitem', { name: DE_INVENTORY.actions.dispose }).click()
  const dialog = page.getByRole('dialog', { name: T.title })
  await expect(dialog).toBeVisible()
  return dialog
}

async function shoot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

async function fillVerbal(page: Page) {
  const dialog = await openDisposeDialog(page)
  await dialog.getByLabel(T.reason).fill('Profil abgefahren')
  await dialog.getByRole('radio', { name: T.type.VERBAL }).check()
  await dialog.getByLabel(T.consentDate).fill('05.01.2026')
  await dialog.getByLabel(T.personName).fill('Demo Kunde')
  await dialog.getByLabel(T.consentTime).fill('14:30')
  await expect(dialog.getByLabel(T.staffName)).toHaveValue('E2E Tester')
  return dialog
}

function expectCleanFlow(flowErrors: ReturnType<typeof trackFlowErrors>) {
  expect(flowErrors.consoleErrors).toEqual([])
  expect(flowErrors.failedResponses).toEqual([])
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
})

test.describe('AUT-4168: Entsorgen nur mit Zustimmung', () => {
  test('WHEN "Entsorgen" is opened from "Mehr" THEN set and customer are named and nothing can be sent empty (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const calls = await mockDisposal(page)
    await openSet(page)
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.dispose })).toHaveCount(0)
    await page.getByRole('main').getByRole('button', { name: T.more }).click()
    await expect(page.getByRole('menuitem', { name: DE_INVENTORY.actions.dispose })).toBeVisible()
    await shoot(page, testInfo, 'aut-4168-more-menu-de-375')
    await page.keyboard.press('Escape')

    const dialog = await openDisposeDialog(page)
    await expect(dialog).toContainText('TS-000007 · Demo Kunde')
    const submit = dialog.getByRole('button', { name: DE_INVENTORY.actions.dispose })
    await expect(submit).toBeDisabled()
    await expect(dialog.getByText(T.blocked.reason)).toBeVisible()
    await expect.poll(heightOf(submit)).toBeGreaterThanOrEqual(44)
    await shoot(page, testInfo, 'aut-4168-dialog-empty-de-375')
    expect(calls).toEqual([])
    expectCleanFlow(flowErrors)
  })

  test('WHEN consent is written with a document THEN the set is disposed of and can be undone (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    const calls = await mockDisposal(page)
    await openSet(page)
    const dialog = await openDisposeDialog(page)
    await dialog.getByLabel(T.reason).fill('Profil abgefahren')
    await dialog.getByRole('radio', { name: T.type.WRITTEN }).check()
    await dialog.getByLabel(T.consentDate).fill('05.01.2026')
    await expect(dialog.getByText(T.blocked.document)).toBeVisible()
    await dialog.getByLabel(T.document).setInputFiles({ name: 'zustimmung.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
    await shoot(page, testInfo, 'aut-4168-dialog-written-de-1280')
    await dialog.getByRole('button', { name: DE_INVENTORY.actions.dispose }).click()

    const undo = page.getByRole('button', { name: T.undo })
    await expect(undo).toBeVisible()
    expect(calls.map((call) => call.path)).toEqual(['documents', 'dispose'])
    expect(JSON.parse(calls[1].body!)).toMatchObject({ consentType: 'WRITTEN', consentDate: '2026-01-05', documentId: expect.any(String) })
    await shoot(page, testInfo, 'aut-4168-disposed-undo-de-1280')
    await undo.click()
    await expect(page.getByRole('main').getByRole('button', { name: T.more })).toBeVisible()
    expectCleanFlow(flowErrors)
  })

  test('WHEN consent is verbal THEN the set is marked for 14 days and an objection lifts it (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const calls = await mockDisposal(page)
    await openSet(page)
    const dialog = await fillVerbal(page)
    await shoot(page, testInfo, 'aut-4168-dialog-verbal-de-375')
    await dialog.getByRole('button', { name: T.mark }).click()

    await expect(page.getByText(T.pendingFrom.replace('{{date}}', '19.01.2026'))).toBeVisible()
    await expect(page.getByRole('button', { name: T.completeNow })).toBeDisabled()
    await expect(page.getByText(T.blocked.waiting)).toBeVisible()
    expect(JSON.parse(calls[0].body!)).toMatchObject({ consentType: 'VERBAL', personName: 'Demo Kunde', consentTime: '14:30', staffName: 'E2E Tester' })
    await shoot(page, testInfo, 'aut-4168-marked-de-375')

    await page.getByRole('button', { name: T.objection }).click()
    await expect(page.getByText(T.objected)).toBeVisible()
    await shoot(page, testInfo, 'aut-4168-objected-de-375')
    expectCleanFlow(flowErrors)
  })

  test('WHEN the customer cannot be reached THEN the refusal is shown and the set stays stored (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockDisposal(page, { refuseDispose: true })
    await openSet(page)
    const dialog = await fillVerbal(page)
    await dialog.getByRole('button', { name: T.mark }).click()
    const toast = page.locator('[data-sonner-toast][data-type="error"]')
    await expect(toast).toBeVisible()
    await expect(toast).toHaveCSS('opacity', '1')
    await expect(dialog).toBeVisible()
    await shoot(page, testInfo, 'aut-4168-unreachable-error-de-375')
  })

  test('WHEN the 14 days have passed THEN the management disposes, files the proof and can put the set back (de, 1280)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    const calls = await mockDisposal(page, { disposal: { record: verbalRecord, canComplete: true } })
    await openSet(page)
    await page.getByRole('button', { name: T.completeNow }).click()
    await expect(page.getByRole('button', { name: T.reinstate })).toBeVisible()
    await page.getByTestId('tyre-disposal-proof-input').setInputFiles({ name: 'nachweis.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
    await expect.poll(() => calls.some((call) => call.path === 'documents' && call.body?.includes('DISPOSER_PROOF'))).toBe(true)
    await expect(page.getByText(T.proofSaved)).toBeVisible()
    await shoot(page, testInfo, 'aut-4168-reinstate-and-proof-de-1280')
    await page.getByRole('button', { name: T.reinstate }).click()
    await expect(page.getByRole('main').getByRole('button', { name: T.more })).toBeVisible()
    expectCleanFlow(flowErrors)
  })

  test('WHEN the set is on the vehicle THEN no disposal is offered (de, 375)', async ({ page }, testInfo) => {
    const flowErrors = trackFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockDisposal(page, { status: 'ON_VEHICLE' })
    await openSet(page)
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.checkIn })).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: T.more })).toHaveCount(0)
    await shoot(page, testInfo, 'aut-4168-on-vehicle-no-disposal-de-375')
    expectCleanFlow(flowErrors)
  })
})
