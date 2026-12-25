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
  latest_allocation_amount: '80.00',
  latest_allocation_invoice_number: 'RE-2026-0006',
  allocations: [
    {
      id: 'al-1',
      invoice_id: 'inv-1',
      invoice_number: 'RE-2026-0006',
      customer_name: 'Moser Karosserie',
      amount: '80.00',
      confirmed_by_name: 'Anna Buchhalterin',
      confirmed_at: '2026-12-09T09:00:00.000Z',
    },
  ],
})

type Handlers = {
  batches: ReturnType<typeof batch>[]
  followUp: unknown[]
  createStatus?: number
  /** Status of the export history; 403 simulates a role without access. */
  historyStatus?: number
  /** Batch the next export returns; defaults to one new allocation. */
  nextBatch?: ReturnType<typeof batch>
  /** Serve the history in pages of two, like the API with `limit=2`. */
  paged?: boolean
  openSheet?: boolean
  handledBodies?: Array<{ note?: string }>
  downloads?: string[]
}

async function openSheet(page: Page) {
  await page.getByRole('button', { name: new RegExp(`^${A.open}`) }).click()
  await expect(page.getByTestId('bank-accounting-sheet')).toBeVisible()
}

async function open(page: Page, handlers: Handlers) {
  const errors = watchBankErrors(page, (_url, status) => status === 409 || status === 403)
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
            balance_issues: [],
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
      const created = handlers.nextBatch ?? batch(handlers.batches.length + 1, 1, 0)
      handlers.batches.unshift(created)
      return route.fulfill(json(created))
    }
    if (handlers.historyStatus === 403) {
      return route.fulfill(json({ statusCode: 403, code: 'FORBIDDEN_PERMISSION' }, 403))
    }
    const cursor = new URL(route.request().url()).searchParams.get('cursor')
    if (!handlers.paged) return route.fulfill(json({ data: handlers.batches, meta: { nextCursor: null } }))
    const older = handlers.batches.filter((b) => !cursor || b.sequence < Number(cursor))
    const pageItems = older.slice(0, 2)
    const nextCursor = older.length > 2 ? String(pageItems[1].sequence) : null
    return route.fulfill(json({ data: pageItems, meta: { nextCursor } }))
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
  if (handlers.openSheet !== false) await openSheet(page)
  return errors
}

test.describe('Bank reconciliation labels (AUT-2599)', () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    test(`WHEN the bank page opens at ${viewport.width}px THEN the button reads "Abgleich-Export (1)", incoming payments are named Zahlungseingänge and no shortcut bar shows`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await open(page, { batches: [], followUp: [PARTIAL], openSheet: false })
      await expect(page.getByRole('button', { name: 'Abgleich-Export (1)' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Buchhaltung 1' })).toHaveCount(0)
      await expect(page.getByText(deFinance.bankReconciliation.shortcuts.navigate)).toHaveCount(0)
      await expect(page.getByText(deFinance.bankReconciliation.uploadFormatHint)).toHaveCount(0)
      await page.goto('/finance/bank-reconciliation?status=IGNORED')
      await expect(page.getByRole('button', { name: 'Zahlungseingänge' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Zahlungsausgänge' })).toBeVisible()
      await expect(page.getByRole('main').getByText(/Gutschrift/)).toHaveCount(0)
      // Real credit notes (invoice corrections) keep their name.
      if (viewport.width >= 1024) {
        const creditNotes = page.getByRole('link', { name: 'Gutschriften' })
        await creditNotes.scrollIntoViewIfNeeded()
        await expect(creditNotes).toBeInViewport()
      }
      await testInfo.attach(`aut-2599-bank-export-button-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN a row has reference text and bank reference THEN the list row shows the reference once and no bank chip', async ({ page }, testInfo) => {
    await open(page, { batches: [], followUp: [], openSheet: false })
    const row = page.getByRole('option').first()
    await expect(row).toBeVisible()
    await expect(row).not.toContainText('REF-FU-1')
    await testInfo.attach('aut-2599-bank-row-reference-once-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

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
    await expect(page.getByTestId('bank-export-batch')).toContainText('1 Zuordnung')
    await expect(page.getByTestId('bank-export-batch')).not.toContainText('Rücknahme')
    await expect.poll(() => handlers.downloads?.length).toBe(1)
    await testInfo.attach('accounting-export-created-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('undo, then the second export holds only the reversal and the first file stays downloadable (de, 1280)', async ({ page }, testInfo) => {
    const handlers: Handlers = {
      batches: [batch(1, 1, 0)],
      followUp: [],
      downloads: [],
      nextBatch: batch(2, 0, 1),
      openSheet: false,
    }
    await open(page, handlers)
    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
    await page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm }).click()
    await expect(page.getByText(deFinance.bankReconciliation.toast.undone)).toBeVisible()

    await openSheet(page)
    await page.getByRole('button', { name: A.export }).click()
    const rows = page.getByTestId('bank-export-batch')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('Export 2')
    await expect(rows.first()).toContainText('1 Rücknahme')
    await expect(rows.first()).not.toContainText('Zuordnung')
    await testInfo.attach('accounting-export-reversal-only-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    handlers.downloads = []
    await page.getByRole('button', { name: 'Export 1 herunterladen' }).click()
    await expect.poll(() => handlers.downloads?.length).toBe(1)
    expect(handlers.downloads?.[0]).toContain('/exports/batch-1/download')
  })

  test('loads older exports page by page (de, 1280)', async ({ page }, testInfo) => {
    const handlers: Handlers = {
      batches: [batch(5, 1, 0), batch(4, 1, 0), batch(3, 1, 1), batch(2, 0, 1), batch(1, 1, 0)],
      followUp: [],
      paged: true,
    }
    await open(page, handlers)
    await expect(page.getByTestId('bank-export-batch')).toHaveCount(2)
    await page.getByRole('button', { name: A.loadMore }).click()
    await expect(page.getByTestId('bank-export-batch')).toHaveCount(4)
    await page.getByRole('button', { name: A.loadMore }).click()
    await expect(page.getByTestId('bank-export-batch')).toHaveCount(5)
    await expect(page.getByRole('button', { name: A.loadMore })).toHaveCount(0)
    await expect(page.getByTestId('bank-export-batch').nth(2)).toContainText('1 Zuordnung, 1 Rücknahme')
    await testInfo.attach('accounting-export-history-paged-de-1280', {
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

  test('WHEN the history is forbidden THEN it says no permission, not "could not load" (de, 375)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, { batches: [], followUp: [], historyStatus: 403 })
    await expect(page.getByText(deErrors.codes.FORBIDDEN_PERMISSION).first()).toBeVisible()
    await expect(page.getByText(A.loadFailed)).toHaveCount(0)
    await testInfo.attach('accounting-export-forbidden-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    test(`WHEN the export hint is opened at ${viewport.width}px THEN it names manual transfers and the minus on reversals (AUT-2930)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = await open(page, { batches: [], followUp: [] })
      await page.getByRole('button', { name: A.exportHintLabel }).click()
      await expect(page.getByText(A.exportHint)).toBeVisible()
      await expect(page.getByText(/Art „Manuell“.*Betrag mit Minus/)).toBeVisible()
      await testInfo.attach(`aut-2930-export-hint-manual-and-minus-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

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
