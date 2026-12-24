import { expect, test, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { json, mockConsentPage } from './utils/consent-page-mock'
import { erasureStatus } from './utils/erasure-status-data'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }

/** AUT-2819: what blocks an erasure, "Löschung vormerken" with the reply, and the confirmed erasure. */
const CUSTOMER_ID = 'cust-gdpr-2819'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const { erasure, gdpr } = deCustomers

const order = (id: string, reference: string) => ({ category: 'OPEN_WORKSHOP_ORDER', id, reference, amount: null, currency: null })
const OPEN_ITEMS = [
  { category: 'OPEN_INVOICE', id: 'inv-1', reference: 'RE-2026-0001', amount: '15759.36', currency: 'EUR' },
  order('wo-1', 'WO-2026-0062'),
  { ...order('wo-2', 'WO-2026-0071'), credited: true },
  {
    category: 'STORED_TYRE_SET',
    id: 'set-1',
    reference: 'TS-000001',
    amount: null,
    currency: null,
    tyreSet: { id: 'set-1', number: 'TS-000001', href: '/workshop/tyre-storage/set-1', siteId: 'site-1', siteName: 'Site 1' },
  },
  {
    category: 'OPEN_LOANER_FEE',
    id: 'loan-1',
    reference: 'W-LEIH1',
    amount: null,
    currency: null,
    loanerFee: { id: 'loan-1', number: 'W-LEIH1', href: '/workshop/loaner-vehicles', siteId: 'site-1', siteName: 'Site 1' },
  },
]

type State = { open: boolean; requested: boolean; replied: boolean; erased: boolean }

function workflowState({ open, requested, replied }: State) {
  if (!requested) return open ? 'BLOCKED' : 'ELIGIBLE'
  if (open) return 'PENDING_BLOCKED'
  return replied ? 'READY_FOR_ERASURE' : 'PENDING_REPLY'
}

function statusBody(state: State) {
  const items = state.open ? OPEN_ITEMS : []
  return erasureStatus(CUSTOMER_ID, {
    state: state.erased ? 'ERASED' : workflowState(state),
    erased: state.erased,
    erasureRequestedAt: state.requested ? '2026-12-20T12:00:00.000Z' : null,
    erasureResponseDueAt: state.requested ? '2027-01-20T12:00:00.000Z' : null,
    erasureResponseCompletedAt: state.replied ? '2026-12-20T13:00:00.000Z' : null,
    blockers: {
      blocked: state.open,
      totalCount: items.length,
      totalAmount: state.open ? '15759.36' : '0.00',
      totalCredit: '0.00',
      currency: 'EUR',
      items,
      countsByCategory: {},
    },
  })
}

async function openEraseDialog(page: Page, state: State, width: number) {
  const route = (path: string, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await mockNoLegacyDocuments(page)
  await mockScopeContextHandshake(page)
  await mockConsentPage(page, {
    customerId: CUSTOMER_ID,
    legalEntityId: LE_ID,
    signatureOptions: { connection: 'READY', tablets: [], tabletsUnavailable: false, defaultClientId: null, customerHasEmail: true },
    revision: () => 1,
    isGranted: () => false,
    privacyControllers: () => [],
    history: () => [],
  })
  await route(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, (r) =>
    r.fulfill(json({ count: 0, overdue_count: 0, net_open_amount: '0.00', currency: 'EUR' })),
  )
  await route(`/api/customers/${CUSTOMER_ID}/erasure-status`, (r) => r.fulfill(json(statusBody(state))))
  await route(`/api/customers/${CUSTOMER_ID}/erase-request`, (r) => {
    state.requested = true
    return r.fulfill(json(statusBody(state)))
  })
  await route(`/api/customers/${CUSTOMER_ID}/erasure-response-complete`, (r) => {
    state.replied = true
    return r.fulfill(json(statusBody(state)))
  })
  await route(`/api/customers/${CUSTOMER_ID}/erase`, (r) => {
    state.erased = true
    return r.fulfill(json({ id: CUSTOMER_ID, erased: true, already_erased: false }, 201))
  })
  await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
  return openFromConsentCard(page)
}

async function openFromConsentCard(page: Page) {
  await page.getByTestId('customer-gdpr-erasure-card').getByRole('button', { name: gdpr.erase }).click()
  const dialog = page.getByTestId('gdpr-erasure-dialog')
  await expect(dialog.getByTestId('gdpr-erasure-state-badge')).toBeVisible()
  return dialog
}

test.describe('Customer GDPR erasure (AUT-2819)', () => {
  // Two widths on purpose: the three footer buttons were cut off at 1280px and are stacked at 375px.
  for (const width of [375, 1280]) {
    test(`WHEN items are open THEN the dialog lists them and every button lies inside it (${width}px)`, async ({ page }, testInfo) => {
      const dialog = await openEraseDialog(page, { open: true, requested: false, replied: false, erased: false }, width)

      const list = dialog.getByTestId('gdpr-erasure-blockers-list')
      for (const { reference } of OPEN_ITEMS) await expect(list).toContainText(reference)
      await expect(dialog.getByRole('button', { name: gdpr.erase })).toBeDisabled()
      const buttons = [gdpr.dialog.cancel, erasure.requestButton, gdpr.erase].map((name) => dialog.getByRole('button', { name, exact: true }))
      await expect(async () => {
        const frame = (await dialog.boundingBox())!
        for (const button of buttons) {
          const box = (await button.boundingBox())!
          expect(box.x).toBeGreaterThanOrEqual(frame.x)
          expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width)
        }
      }).toPass()
      await testInfo.attach(`gdpr-erasure-blocked-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN a request is recorded and answered THEN the erasure opens once nothing is open (de, 375px)', async ({ page }, testInfo) => {
    const state: State = { open: true, requested: false, replied: false, erased: false }
    let dialog = await openEraseDialog(page, state, 375)

    await dialog.getByTestId('gdpr-erasure-request-btn').click()
    const confirm = dialog.getByTestId('gdpr-erasure-request-confirm-btn')
    await expect(confirm).toBeEnabled()
    await confirm.scrollIntoViewIfNeeded()
    await testInfo.attach('gdpr-erasure-request-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.click()

    await expect(dialog.getByTestId('gdpr-marketing-locked-badge')).toBeVisible()
    const draft = dialog.getByTestId('gdpr-erasure-reply-draft')
    await expect(draft).toContainText('TS-000001')
    await draft.scrollIntoViewIfNeeded()
    await testInfo.attach('gdpr-erasure-scheduled-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    // The last item is settled: the erasure still waits for the reply, then for a person.
    state.open = false
    await page.reload()
    dialog = await openFromConsentCard(page)
    await expect(dialog.getByRole('button', { name: gdpr.erase })).toBeDisabled()
    await dialog.getByRole('button', { name: erasure.markReplied }).click()
    await expect(dialog.getByTestId('gdpr-ready-banner')).toBeVisible()
    await dialog.getByRole('textbox').fill('Maria Huber')
    const erase = dialog.getByRole('button', { name: gdpr.erase })
    await expect(erase).toBeEnabled()
    await testInfo.attach('gdpr-erasure-ready-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await erase.click()
    await expect(dialog).toBeHidden()
  })
})
