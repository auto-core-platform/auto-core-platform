import { expect, test, type Page } from '@playwright/test'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { bankTransaction, mockBankReconciliationApis, watchBankErrors } from './pom/bank-reconciliation-mocks'

const A = deFinance.bankReconciliation.accounting
const LE = 'le-1'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const batch = (sequence: number, allocations: number, reversals: number) => ({
  id: `batch-${sequence}`,
  legal_entity_id: LE,
  sequence,
  file_name: `bankabgleich_le-1_000${sequence}.csv`,
  allocation_count: allocations,
  reversal_count: reversals,
  created_by: 'Anna Buchhalterin',
  createdAt: '2026-12-10T09:30:00.000Z',
})

const PARTIAL = bankTransaction({
  id: 'tx-fu-1',
  status: 'MATCHED',
  amount: '127.40',
  remitter_name: 'Moser Karosserie',
  bank_ref: 'REF-FU-1',
  allocated_amount: '80.00',
  unallocated_amount: '47.40',
})

type Handlers = {
  batches: ReturnType<typeof batch>[]
  followUp: unknown[]
  createStatus?: number
  handledBodies?: Array<{ note?: string }>
  downloads?: string[]
}

async function open(page: Page, handlers: Handlers) {
  const errors = watchBankErrors(page, (_url, status) => status === 409)
  await page.addInitScript(() => window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true'))
  await mockBankReconciliationApis(page, { transaction: PARTIAL, suggestions: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions/summary'), (route) =>
    route.fulfill(
      json({
        unmatchedCount: 1,
        unmatchedOpenAmount: '47.40',
        matchedCount: 1,
        ignoredCount: 0,
        followUpCount: handlers.followUp.length,
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/imports/accounts'), (route) =>
    route.fulfill(
      json({
        data: [
          {
            legal_entity_id: LE,
            receiving_iban: 'AT611904300234573201',
            last_import: {
              id: 'imp-1',
              legal_entity_id: LE,
              receiving_iban: 'AT611904300234573201',
              file_name: 'a.xml',
              statement_id: null,
              uploaded_by: 'Anna Buchhalterin',
              imported_count: 1,
              duplicate_count: 0,
              total_entries: 1,
              booking_from: '2026-11-01',
              booking_to: '2026-11-30',
              createdAt: '2026-12-01T09:30:00.000Z',
            },
            booked_until: '2026-11-30',
            gaps: [],
          },
        ],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/exports'), (route) => {
    if (route.request().method() === 'POST') {
      if (handlers.createStatus && handlers.createStatus !== 200) {
        return route.fulfill(json({ statusCode: 409, code: 'BANK_EXPORT_NOTHING_NEW' }, handlers.createStatus))
      }
      const created = batch(handlers.batches.length + 1, 1, 0)
      handlers.batches.unshift(created)
      return route.fulfill(json(created))
    }
    return route.fulfill(json({ data: handlers.batches }))
  })
  await page.route(/\/api\/bank-reconciliation\/exports\/[^/]+\/download$/, (route) => {
    handlers.downloads?.push(route.request().url())
    return route.fulfill({
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      headers: { 'Content-Disposition': 'attachment; filename="x.csv"' },
      body: 'BatchId;EntryType\r\n',
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/bank-reconciliation/transactions'), (route) => {
    const params = new URL(route.request().url()).searchParams
    const data = params.get('followUp') === 'true' ? handlers.followUp : [PARTIAL]
    return route.fulfill(json({ data, meta: { nextCursor: null, hasNextPage: false } }))
  })
  await page.route(/\/api\/bank-reconciliation\/transactions\/[^/]+\/accounting-handled$/, (route) => {
    handlers.handledBodies?.push(route.request().postDataJSON())
    handlers.followUp.length = 0
    return route.fulfill(json({ id: 'tx-fu-1', accounting_handled_at: '2026-12-10T10:00:00.000Z' }))
  })
  await page.goto('/finance/bank-reconciliation')
  await page.getByRole('button', { name: new RegExp(`^${A.open}`) }).click()
  await expect(page.getByTestId('bank-accounting-sheet')).toBeVisible()
  return errors
}

test.describe('Bank reconciliation accounting export (AUT-1331)', () => {
  test('exports and downloads a new batch, history lists it (de, 1280)', async ({ page }, testInfo) => {
    const handlers: Handlers = { batches: [], followUp: [], downloads: [] }
    const errors = await open(page, handlers)
    await expect(page.getByText(A.historyEmpty)).toBeVisible()
    await testInfo.attach('accounting-export-empty-history-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: A.export }).click()
    await expect(page.getByTestId('bank-export-batch')).toHaveCount(1)
    await expect(page.getByText('Export 1', { exact: true })).toBeVisible()
    await expect.poll(() => handlers.downloads?.length).toBe(1)
    await testInfo.attach('accounting-export-created-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('second export lists only the reversal and re-download fetches the stored file (de, 1280)', async ({ page }, testInfo) => {
    const handlers: Handlers = { batches: [batch(1, 1, 0)], followUp: [], downloads: [] }
    await open(page, handlers)
    await page.getByRole('button', { name: A.export }).click()
    await expect(page.getByTestId('bank-export-batch')).toHaveCount(2)
    handlers.downloads = []
    await page.getByRole('button', { name: 'Export 1 herunterladen' }).click()
    await expect.poll(() => handlers.downloads?.length).toBe(1)
    expect(handlers.downloads?.[0]).toContain('/exports/batch-1/download')
    await testInfo.attach('accounting-export-history-redownload-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('nothing new to export shows the translated error (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const handlers: Handlers = { batches: [batch(1, 1, 0)], followUp: [], createStatus: 409 }
    await open(page, handlers)
    await page.getByRole('button', { name: A.export }).click()
    await expect(page.getByText(deErrors.codes.BANK_EXPORT_NOTHING_NEW)).toBeVisible()
    await testInfo.attach('accounting-export-nothing-new-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('links to the export readiness page (de, 1280)', async ({ page }) => {
    await open(page, { batches: [], followUp: [] })
    await expect(page.getByRole('link', { name: A.readinessLink })).toHaveAttribute(
      'href',
      '/finance/accounting-export-readiness',
    )
  })
})

test.describe('Bank reconciliation follow-up (AUT-1331)', () => {
  test('lists the remainder and requires a note before marking it handled (de, 1280)', async ({ page }, testInfo) => {
    const handlers: Handlers = { batches: [], followUp: [PARTIAL], handledBodies: [] }
    const errors = await open(page, handlers)
    await expect(page.getByTestId('bank-follow-up-row')).toContainText('Moser Karosserie')
    await expect(page.getByTestId('bank-follow-up-row')).toContainText('47,40')
    await testInfo.attach('follow-up-list-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: A.handled }).click()
    const dialog = page.getByRole('dialog', { name: A.handledTitle })
    await expect(dialog.getByRole('button', { name: A.handledConfirm })).toBeDisabled()
    await dialog.getByLabel(A.noteLabel).fill('   ')
    await expect(dialog.getByRole('button', { name: A.handledConfirm })).toBeDisabled()
    await testInfo.attach('follow-up-note-required-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByLabel(A.noteLabel).fill('Rest als Anzahlung verbucht')
    await dialog.getByRole('button', { name: A.handledConfirm }).click()
    await expect.poll(() => handlers.handledBodies?.length).toBe(1)
    expect(handlers.handledBodies?.[0].note).toBe('Rest als Anzahlung verbucht')
    await expect(page.getByText(A.followUpEmpty)).toBeVisible()
    await testInfo.attach('follow-up-handled-empty-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('follow-up dialog is usable at 375px (de)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, { batches: [], followUp: [PARTIAL], handledBodies: [] })
    await page.getByRole('button', { name: A.handled }).click()
    const dialog = page.getByRole('dialog', { name: A.handledTitle })
    await expect(dialog.getByLabel(A.noteLabel)).toBeVisible()
    const box = await dialog.getByRole('button', { name: A.handledConfirm }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('follow-up-note-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
