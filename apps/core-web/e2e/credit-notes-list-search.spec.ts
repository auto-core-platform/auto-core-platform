import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCreditNote, createMockInvoiceDraft } from './utils/mock-factories'

/** AUT-1341: the credit note list shows customer and original invoice and finds a note by either. */
const ROWS = [
  createMockCreditNote({
    id: 'cn-1',
    creditNumber: 'CN-2026-0001',
    status: 'FINALIZED',
    originalInvoiceId: 'inv-9',
    originalInvoiceNumber: 'RE-2026-0009',
    customerName: 'Markus Gruber',
  }),
  createMockCreditNote({
    id: 'cn-2',
    creditNumber: 'CN-2026-0002',
    status: 'FINALIZED',
    originalInvoiceId: 'inv-10',
    originalInvoiceNumber: 'RE-2026-0010',
    customerName: 'Anna Berger',
  }),
]

/** Mirrors the server: search hits the invoice number or the customer name. */
const filterRows = (rows: typeof ROWS, params: URLSearchParams) => {
  const search = (params.get('search') ?? '').toLowerCase()
  if (!search) return rows
  return rows.filter(
    (row) =>
      (row.originalInvoiceNumber ?? '').toLowerCase().includes(search) ||
      (row.customerName ?? '').toLowerCase().includes(search),
  )
}

/** Collects console errors, page errors and failed API responses of the flow. */
function collectFlowErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

/** Answers the shell requests next to the list calls, so error collection sees only the flow. */
async function mockShell(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '[]',
      }),
    )
  }
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
}

test.describe('Credit note list search (AUT-1341)', () => {
  test('WHEN the list opens THEN customer and a link to the original invoice show', { tag: ['@golden-invoice'] }, async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockShell(page)
    await mockCursorList(page, {
      path: '/api/credit-notes',
      rows: ROWS,
      filterRows,
    })
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')

    await expect(page.getByText('Markus Gruber').first()).toBeVisible()
    const link = page.getByRole('link', { name: 'RE-2026-0009' }).first()
    await expect(link).toHaveAttribute('href', '/sales/invoices/inv-9')
    expect(errors, 'console and network errors').toEqual([])
    await attach(testInfo, 'credit-notes-customer-invoice-de-1280', page)
  })

  test('WHEN searching "RE-2026-0009" or "Gruber" THEN only CN-2026-0001 is found, and a search without match shows the empty state', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockShell(page)
    await mockCursorList(page, {
      path: '/api/credit-notes',
      rows: ROWS,
      filterRows,
    })

    for (const term of ['RE-2026-0009', 'Gruber']) {
      await test.step(`AUT-1341 search "${term}" from the URL finds only CN-2026-0001 (375px)`, async () => {
        await page.setViewportSize({ width: 375, height: 812 })
        await new AutoCorePage(page, 'Gutschriften').navigate(`/finance/credit-notes?search=${term}`)

        await expect(page.getByText('CN-2026-0001').first()).toBeVisible()
        await expect(page.getByText('CN-2026-0002')).toHaveCount(0)
        await expect(page.getByText('Markus Gruber').first()).toBeVisible()
        await expect(page.getByText('RE-2026-0009').first()).toBeVisible()
        expect(errors, 'console and network errors').toEqual([])
        await attach(testInfo, `credit-notes-search-${term.toLowerCase()}-de-375`, page)
      })
    }

    await test.step('AUT-1341 a search without match shows the empty state (1280px)', async () => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes?search=zzz-none')

      await expect(page.getByText('CN-2026-0001')).toHaveCount(0)
      await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
      expect(errors, 'console and network errors').toEqual([])
      await attach(testInfo, 'credit-notes-search-empty-de-1280', page)
    })
  })

  test('AUT-1343 WHEN a draft has no number THEN the list names it after invoice and customer, not an id', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await mockShell(page)
    await mockCursorList(page, {
      path: '/api/credit-notes',
      rows: [
        createMockCreditNote({
          id: 'b87e95e0-1111-4222-8333-444455556666',
          creditNumber: null,
          status: 'DRAFT',
          originalInvoiceId: 'inv-7',
          originalInvoiceNumber: 'RE-2026-0007',
          customerName: 'Leitner Bau GmbH',
        }),
      ],
      filterRows,
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')

    await expect(page.getByText('Entwurf zu RE-2026-0007 · Leitner Bau GmbH').first()).toBeVisible()
    await expect(page.getByText('b87e95e0')).toHaveCount(0)
    expect(errors, 'console and network errors').toEqual([])
    await attach(testInfo, 'credit-note-draft-title-list-de-375', page)
  })
})

test.describe('Credit note phone card tap (AUT-2770)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  const openList = async (page: Page) => {
    await mockShell(page)
    await mockCursorList(page, { path: '/api/credit-notes', rows: ROWS, filterRows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/credit-notes/cn-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ROWS[0]) }),
    )
    const invoice = { ...createMockInvoiceDraft({ id: 'inv-9' }), status: 'ISSUED', invoice_number: 'RE-2026-0009' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-9'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(invoice) }),
    )
    await new AutoCorePage(page, 'Gutschriften').navigate('/finance/credit-notes')
    const card = page.locator('li[data-table-row="true"]').filter({ hasText: 'RE-2026-0009' })
    await expect(card).toBeVisible()
    return card
  }

  test('WHEN a free spot below the title is tapped THEN the credit note opens', async ({ page }, testInfo) => {
    const card = await openList(page)
    const box = (await card.boundingBox())!
    await page.touchscreen.tap(box.x + box.width - 12, box.y + box.height - 12)
    await expect(page).toHaveURL(/\/finance\/credit-notes\/cn-1$/)
    await expect(page.getByRole('heading', { level: 1, name: 'CN-2026-0001' })).toBeVisible()
    await attach(testInfo, 'credit-note-card-tap-de-390', page)
  })

  test('WHEN the invoice link in a card is tapped THEN only the invoice opens', async ({ page }, testInfo) => {
    const card = await openList(page)
    await card.getByRole('link', { name: 'RE-2026-0009' }).tap()
    await expect(page).toHaveURL(/\/sales\/invoices\/inv-9$/)
    await expect(page.getByRole('heading', { level: 1, name: 'RE-2026-0009' })).toBeVisible()
    await attach(testInfo, 'credit-note-card-link-de-390', page)
  })
})
