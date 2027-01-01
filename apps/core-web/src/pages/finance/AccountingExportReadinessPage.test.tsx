import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { resolvePeriodPreset } from '@/lib/period-presets'
import * as readinessApi from '@/api/useAccountingExportReadiness'
import * as siteAdminApi from '@/api/site-admin'
import * as client from '@/api/client'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import AccountingExportReadinessPage from './AccountingExportReadinessPage'

registerGermanUiForTests()

vi.mock('@/api/useAccountingExportReadiness')
vi.mock('@/api/site-admin')
const accessState: { role: FixtureRole } = { role: 'ADMIN' }
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessState.role) }))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) =>
  fn as unknown as ReturnType<typeof vi.fn>

const berlin = {
  id: 'le-berlin',
  name: 'Berlin Motors GmbH',
  country_iso: 'DE',
  is_active: true,
}

const readinessResponse = {
  legalEntityId: 'le-berlin',
  dateFrom: '2026-03-01',
  dateTo: '2026-03-31',
  periodClosed: true,
  summary: {
    documentCount: 5,
    exportableCount: 3,
    blockedCount: 2,
    exportableGross: '1250.50',
    blockedGross: '52340.00',
    reasons: [
      { code: 'LEGACY_DOCUMENT_UNSUPPORTED', documentCount: 1 },
      { code: 'UNSUPPORTED_EXPORT_COUNTRY', documentCount: 1 },
    ],
  },
  tenantWideBlockers: [
    {
      code: 'MISSING_OWNERSHIP_EVIDENCE',
      message: 'Document ownership or numbering evidence is incomplete.',
      documentId: 'inv-no-entity',
      documentKind: 'INVOICE',
      documentNumber: 'RE-2026-0009',
    },
  ],
  data: [
    {
      id: 'inv-at',
      kind: 'INVOICE',
      number: 'RE-2026-0002',
      date: '2026-03-12',
      site: { id: 'site-berlin', code: 'DE-BER', name: 'Berlin Branch' },
      partyName: 'Gewaehrleistung GmbH',
      grossTotal: '18900.00',
      status: 'BLOCKED',
      blockers: [
        {
          code: 'UNSUPPORTED_EXPORT_COUNTRY',
          message: 'Only DE domestic STANDARD VAT exports are enabled in slice 1.',
        },
      ],
      href: '/sales/invoices/inv-at',
    },
    {
      id: 'cn-de',
      kind: 'CREDIT_NOTE',
      number: 'CN-2026-0001',
      date: '2026-03-25',
      site: { id: 'site-berlin', code: 'DE-BER', name: 'Berlin Branch' },
      partyName: null,
      grossTotal: '-100.00',
      status: 'EXPORTABLE',
      blockers: [],
      href: '/finance/credit-notes/cn-de',
    },
  ],
  exportProfile: { configured: true, canGenerate: true, gaps: [], supplyPeriodOff: false },
  meta: { total: 2, page: 1, limit: 25, pageCount: 1 },
}

// Sets what the readiness query returns on the next render.
function mockReadiness(result: { data?: unknown; error?: Error | null } = {}) {
  asMock(readinessApi.useAccountingExportReadiness).mockReturnValue({
    data: undefined,
    isLoading: false,
    error: null,
    ...result,
  })
}

function SettingsLocationProbe() {
  const location = useLocation()
  return <div>{`${location.pathname}${location.search}`}</div>
}

function UrlProbe() {
  return <div data-testid="readiness-url">{useLocation().search}</div>
}

function renderPage(initialPath: string = APP_ROUTE_PATHS.accountingExportReadiness) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route
            path={APP_ROUTE_PATHS.accountingExportReadiness}
            element={
              <>
                <AccountingExportReadinessPage />
                <UrlProbe />
              </>
            }
          />
          <Route
            path={APP_ROUTE_PATHS.salesInvoiceDetail}
            element={<div>Invoice detail page</div>}
          />
          <Route path={APP_ROUTE_PATHS.settings} element={<SettingsLocationProbe />} />
          <Route path={APP_ROUTE_PATHS.settingsSection} element={<SettingsLocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('AccountingExportReadinessPage', () => {
  beforeEach(() => {
    accessState.role = 'ADMIN'
    asMock(siteAdminApi.useLegalEntities).mockReturnValue({
      data: [berlin],
      isLoading: false,
    })
    mockReadiness({ data: readinessResponse })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows exportable and blocked counts with the reasons behind the blocks', () => {
    renderPage()

    const summary = screen.getByRole('region', {
      name: deFinance.accountingExportReadiness.summaryRegion,
    })
    expect(summary).toHaveTextContent(new RegExp(`${deFinance.accountingExportReadiness.exportable}\\s*3`))
    expect(summary).toHaveTextContent(new RegExp(`${deFinance.accountingExportReadiness.blocked}\\s*2`))
    for (const reason of [
      deFinance.accountingExportReadiness.blockers.LEGACY_DOCUMENT_UNSUPPORTED,
      deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY,
    ]) {
      const escaped = reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      expect(screen.getByRole('button', { name: new RegExp(`^${escaped} \\d`) })).toBeInTheDocument()
    }
    expect(
      screen.getByText(deErrors.codes.MISSING_OWNERSHIP_EVIDENCE),
    ).toBeInTheDocument()
  })

  it('AUT-2888: each document shows its export status', () => {
    const [first, second] = readinessResponse.data
    mockReadiness({
      data: {
        ...readinessResponse,
        data: [
          { ...first, exportedAt: '2026-04-05T10:00:00.000Z', changedSinceExport: true },
          { ...second, exportedAt: null, changedSinceExport: false },
        ],
      },
    })
    renderPage()

    expect(screen.getAllByText(/^Exportiert am /).length).toBeGreaterThan(0)
    expect(screen.getAllByText(deFinance.accountingExportReadiness.exportStatus.changed).length).toBeGreaterThan(0)
    expect(screen.getAllByText(deFinance.accountingExportReadiness.exportStatus.NOT_EXPORTED).length).toBeGreaterThan(0)
  })

  it('AUT-2888: the export status filter from the URL reaches the query', () => {
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?exportStatus=NOT_EXPORTED`)

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ exportStatus: 'NOT_EXPORTED' }),
    )
    expect(
      screen.getByRole('combobox', { name: deFinance.accountingExportReadiness.exportStatus.label }),
    ).toHaveTextContent(deFinance.accountingExportReadiness.exportStatus.NOT_EXPORTED)
  })

  it('AUT-1307: the page hint next to the heading explains the page', async () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deFinance.accountingExportReadiness.pageHintLabel }))

    expect((await screen.findAllByText(deFinance.accountingExportReadiness.pageHint)).length).toBeGreaterThan(0)
  })

  it.each([
    ['locked', true, '2026-03-31T00:00:00.000Z', null, 'locked', 'Gesperrt bis 31. März 2026'],
    ['in closing', false, '2026-02-28T00:00:00.000Z', '2026-03-31', 'inClosing', 'Im Abschluss bis 31. März 2026'],
    ['open after a month in closing', false, '2026-01-31T00:00:00.000Z', '2026-02-28', 'open', 'Sperrdatum: 31. Jän. 2026'],
    ['open with a lock date', false, '2026-02-28T00:00:00.000Z', null, 'open', 'Sperrdatum: 28. Feb. 2026'],
    ['no lock date', false, null, null, 'open', deFinance.accountingExportReadiness.lockNoDate],
  ] as const)(
    'AUT-1307: WHEN the period is %s THEN the card states status and lock date without contradiction',
    (_state, periodClosed, lockDate, closingDate, state, detail) => {
      mockReadiness({ data: { ...readinessResponse, periodClosed, lockDate, closingDate } })
      renderPage()

      const summary = screen.getByRole('region', { name: deFinance.accountingExportReadiness.summaryRegion })
      expect(within(summary).getByText(deFinance.accountingExportReadiness.monthEnd.state[state])).toBeInTheDocument()
      expect(within(summary).getByText(detail)).toBeInTheDocument()
      expect(Boolean(within(summary).queryByText(/^Gesperrt bis/))).toBe(periodClosed)
      expect(
        within(summary).getByRole('link', { name: deFinance.accountingExportReadiness.lockSettingsLink }),
      ).toHaveAttribute('href', `${APP_ROUTE_PATHS.settings}/finance?legalEntityId=le-berlin`)
      const rule = within(summary).queryByText(deFinance.accountingExportReadiness.lockExportRule)
      expect(Boolean(rule)).toBe(!periodClosed)
    },
  )

  it.each([
    ['a person', 'Anna Berger', /^Anna Berger, .*02.*2026.*10:30/],
    ['nobody by name', null, /^(?!,).*02.*2026.*10:30/],
  ])('AUT-4901: WHEN %s moved the month last THEN the card names who and when', (_case, periodChangedByName, text) => {
    mockReadiness({ data: { ...readinessResponse, periodChangedAt: '2026-04-02T08:30:00.000Z', periodChangedByName } })
    renderPage()

    expect(screen.getByTestId('period-last-change')).toHaveTextContent(text)
  })

  it('WHEN a document has no customer or gross THEN the placeholder shows, and a credit note keeps its minus sign', () => {
    mockReadiness({
      data: {
        ...readinessResponse,
        data: [
          { ...readinessResponse.data[0], partyName: null, grossTotal: null },
          readinessResponse.data[1],
        ],
      },
    })
    renderPage()

    expect(screen.queryByText('Gewaehrleistung GmbH')).not.toBeInTheDocument()
    expect(screen.getByText(/[-\u2212].*100,00|100,00.*[-\u2212]/)).toBeInTheDocument()
  })

  it('filters the document list by a reason chosen from the breakdown', () => {
    renderPage()

    const chip = screen.getByRole('button', {
      name: new RegExp(`^${deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY} \\d`),
    })
    fireEvent.click(chip)

    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({
        legalEntityId: 'le-berlin',
        reason: 'UNSUPPORTED_EXPORT_COUNTRY',
      }),
    )
  })

  it('opens a document from its row at the link the API returned', () => {
    renderPage()

    fireEvent.click(screen.getByText('RE-2026-0002'))

    expect(screen.getByText('Invoice detail page')).toBeInTheDocument()
  })

  it('takes the period in the German date format, not in a browser-dependent native date input', () => {
    mockReadiness({ data: readinessResponse })
    renderPage()

    const from = screen.getByLabelText(deFinance.accountingExportReadiness.from)
    const to = screen.getByLabelText(deFinance.accountingExportReadiness.to)
    expect(from).toHaveAttribute('type', 'text')
    expect(to).toHaveAttribute('type', 'text')
    expect((from as HTMLInputElement).value).toMatch(/^\d{2}\.\d{2}\.\d{4}$/)

    fireEvent.change(from, { target: { value: '01.03.2026' } })
    fireEvent.change(to, { target: { value: '31.03.2026' } })

    expect(asMock(readinessApi.useAccountingExportReadiness)).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateTo: '2026-03-31' }),
    )
  })

  const augustPath = `${APP_ROUTE_PATHS.accountingExportReadiness}?dateFrom=2026-08-01&dateTo=2026-08-31`

  it('flags a Bis before Von and keeps querying the last valid period', () => {
    mockReadiness({ data: readinessResponse })
    renderPage(augustPath)
    const to = screen.getByLabelText(deFinance.accountingExportReadiness.to)
    const createLabel = deFinance.actions.createExport
    expect(screen.getByRole('button', { name: createLabel })).toBeEnabled()

    fireEvent.change(to, { target: { value: '31.07.2026' } })

    expect(screen.getByText(deFinance.accountingExportReadiness.toBeforeFrom)).toBeInTheDocument()
    expect(to).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: createLabel })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.accountingExportReadiness.createReason.period)
    expect(asMock(readinessApi.useAccountingExportReadiness)).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: '2026-08-01', dateTo: '2026-08-31' }),
    )
    expect(screen.getByText('RE-2026-0002')).toBeInTheDocument()
  })

  it('keeps the last complete period when Bis is cleared and then typed before Von', () => {
    mockReadiness({ data: readinessResponse })
    renderPage(augustPath)
    const to = screen.getByLabelText(deFinance.accountingExportReadiness.to)

    fireEvent.change(to, { target: { value: '' } })
    fireEvent.change(to, { target: { value: '31.07.2026' } })

    expect(asMock(readinessApi.useAccountingExportReadiness)).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: '2026-08-01', dateTo: '2026-08-31' }),
    )
    expect(screen.getByText('RE-2026-0002')).toBeInTheDocument()
  })

  it('opens a reversed period from the URL with Von up to its month end instead of an empty list', () => {
    mockReadiness({ data: readinessResponse })
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?dateFrom=2026-08-01&dateTo=2026-07-31`)

    expect(screen.getByText(deFinance.accountingExportReadiness.toBeforeFrom)).toBeInTheDocument()
    expect(asMock(readinessApi.useAccountingExportReadiness)).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: '2026-08-01', dateTo: '2026-08-31' }),
    )
  })

  it('does not query until a legal entity is available', () => {
    asMock(siteAdminApi.useLegalEntities).mockReturnValue({
      data: [],
      isLoading: false,
    })

    renderPage()

    expect(
      screen.getByText(deFinance.accountingExportReadiness.noLegalEntities),
    ).toBeInTheDocument()
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(null)
  })

  it('WHEN no legal entity exists THEN the shared Empty is shown with a link to the legal entity settings', () => {
    asMock(siteAdminApi.useLegalEntities).mockReturnValue({
      data: [],
      isLoading: false,
    })

    const { container } = renderPage()

    expect(container.querySelector('[data-slot="empty"]')).toHaveTextContent(
      deFinance.accountingExportReadiness.noLegalEntities,
    )
    expect(
      screen.getByRole('link', { name: deFinance.accountingExportReadiness.openLegalEntitySettings }),
    ).toHaveAttribute('href', '/settings/legal-entities')
  })

  it('WHEN loading legal entities returns 403 THEN a no-access state replaces the legal entity hint', () => {
    asMock(siteAdminApi.useLegalEntities).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: Object.assign(new Error('Forbidden'), { status: 403 }),
      refetch: vi.fn(),
    })

    renderPage()

    expect(screen.getByText(deFinance.accountingExportReadiness.noAccessTitle)).toBeInTheDocument()
    expect(screen.getByText(deFinance.accountingExportReadiness.noAccessDescription)).toBeInTheDocument()
    expect(screen.queryByText(deFinance.accountingExportReadiness.noLegalEntities)).not.toBeInTheDocument()
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(null)
  })

  it('WHEN loading legal entities fails with a server error THEN an error with retry is shown', () => {
    const refetch = vi.fn()
    asMock(siteAdminApi.useLegalEntities).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: Object.assign(new Error('Boom'), { status: 500 }),
      refetch,
    })

    renderPage()

    expect(screen.getByText(deFinance.accountingExportReadiness.legalEntitiesLoadFailed)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('shows only the refusal when the readiness request fails', () => {
    mockReadiness({ error: new Error('Export scope is incomplete for the current user.') })

    renderPage()

    expect(
      screen.getByText('Export-Bereitschaft konnte nicht geladen werden'),
    ).toBeInTheDocument()
    expect(
      screen.queryByText('Export scope is incomplete for the current user.'),
    ).not.toBeInTheDocument()
    // A refused request has no data, so no cards, reasons, or document rows show.
    expect(
      screen.queryByRole('region', { name: deFinance.accountingExportReadiness.summaryRegion }),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('RE-2026-0002')).not.toBeInTheDocument()
    expect(
      screen.queryByText(deFinance.accountingExportReadiness.emptyState),
    ).not.toBeInTheDocument()
  })

  it('sends the blocked-first status sort to the API by default', () => {
    renderPage()

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ sortField: 'status', sortDirection: 'asc' }),
    )
  })

  it.each([
    ['blocked', 'BLOCKED'],
    ['exportable', 'EXPORTABLE'],
  ] as const)(
    'AUT-2889: the %s card filters by status, drops the other list filters and toggles off again',
    async (card, status) => {
      renderPage(
        `${APP_ROUTE_PATHS.accountingExportReadiness}?reason=CANCELLED_DOCUMENT&documentKind=INVOICE&search=RE-2026&page=2`,
      )
      const button = () => screen.getByRole('button', { name: deFinance.accountingExportReadiness[card] })
      expect(button()).toHaveAttribute('aria-pressed', 'false')

      fireEvent.click(button())

      expect(button()).toHaveAttribute('aria-pressed', 'true')
      // The search term leaves with the table's debounce.
      await waitFor(() =>
        expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
          expect.objectContaining({ status, reason: undefined, documentKind: undefined, search: undefined, page: 1 }),
        ),
      )

      fireEvent.click(button())

      expect(button()).toHaveAttribute('aria-pressed', 'false')
      expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: undefined }),
      )
    },
  )

  it('AUT-2889: choosing a reason leaves the status filter, so an exportable filter cannot empty the list', () => {
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?status=EXPORTABLE`)

    fireEvent.click(
      screen.getByRole('button', {
        name: new RegExp(`^${deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY} \\d`),
      }),
    )

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined, reason: 'UNSUPPORTED_EXPORT_COUNTRY' }),
    )
  })

  it('AUT-2889: the card filter is written to the URL, and a reload with it shows the card pressed', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: deFinance.accountingExportReadiness.blocked }))
    const search = screen.getByTestId('readiness-url').textContent ?? ''
    expect(search).toContain('status=BLOCKED')

    cleanup()
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}${search}`)
    expect(screen.getByRole('button', { name: deFinance.accountingExportReadiness.blocked })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'BLOCKED' }),
    )
  })

  it('AUT-2889: a status filter that matches nothing says so and can be reset', () => {
    mockReadiness({ data: { ...readinessResponse, data: [], meta: { total: 0, page: 1, limit: 25, pageCount: 1 } } })
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?status=BLOCKED`)

    expect(screen.getByText(deFinance.accountingExportReadiness.emptyState)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deFinance.accountingExportReadiness.resetFilters }))

    expect(screen.getByTestId('readiness-url').textContent).not.toContain('status=')
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined }),
    )
  })

  it('AUT-2889: a filtered list that cannot be loaded shows the error', () => {
    mockReadiness({ error: new Error('boom') })
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?status=BLOCKED`)

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText('RE-2026-0002')).not.toBeInTheDocument()
  })

  it('AUT-2889: ignores an unknown status in the URL', () => {
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?status=NOPE`)

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined }),
    )
  })

  it('returns to the first page when a filter changes', () => {
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?page=3`)

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 3 }),
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: new RegExp(`^${deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY} \\d`),
      }),
    )

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({
        page: 1,
        reason: 'UNSUPPORTED_EXPORT_COUNTRY',
      }),
    )
  })

  it('WHEN the URL carries entity, period, reason, kind, search and page THEN the list is queried with them (AUT-1291)', () => {
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=le-berlin&dateFrom=2026-12-01&dateTo=2026-12-31&reason=UNSUPPORTED_EXPORT_TAX_MODE&documentKind=CREDIT_NOTE&search=RE-2026&page=2`,
    )

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({
        legalEntityId: 'le-berlin',
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
        reason: 'UNSUPPORTED_EXPORT_TAX_MODE',
        documentKind: 'CREDIT_NOTE',
        search: 'RE-2026',
        page: 2,
      }),
    )
    expect((screen.getByLabelText(deFinance.accountingExportReadiness.from) as HTMLInputElement).value).toBe('01.12.2026')
  })

  it('WHEN an old period is empty without filters THEN it names the period and offers the current month (AUT-1306)', () => {
    mockReadiness({ data: { ...readinessResponse, data: [], meta: { ...readinessResponse.meta, total: 0 } } })
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=le-berlin&dateFrom=2020-11-01&dateTo=2020-11-30`)

    const empty = within(screen.getByText('Im Zeitraum 01.11.2020–30.11.2020 gibt es keine Belege.').closest('td')!)
    expect(screen.queryByRole('button', { name: deFinance.accountingExportReadiness.resetFilters })).toBeNull()
    fireEvent.click(empty.getByRole('button', { name: deFinance.accountingExportReadiness.currentMonth }))

    const current = resolvePeriodPreset('currentMonth', new Date())
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: current.dateFrom, dateTo: current.dateTo }),
    )
  })

  it('WHEN the empty period is already the current month THEN no current-month action is offered (AUT-1306)', () => {
    mockReadiness({ data: { ...readinessResponse, data: [], meta: { ...readinessResponse.meta, total: 0 } } })
    const current = resolvePeriodPreset('currentMonth', new Date())
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=le-berlin&dateFrom=${current.dateFrom}&dateTo=${current.dateTo}`,
    )

    const empty = within(screen.getByText(/Im Zeitraum .* gibt es keine Belege\./).closest('td')!)
    expect(empty.queryByRole('button')).toBeNull()
  })

  it('WHEN the URL carries ?action=accountingExportReadiness.resetFilters THEN reason, kind and search are cleared (AUT-1306, Cmd+K)', () => {
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=le-berlin&dateFrom=2026-03-01&dateTo=2026-03-31&reason=UNSUPPORTED_EXPORT_TAX_MODE&documentKind=CREDIT_NOTE&action=accountingExportReadiness.resetFilters`,
    )

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: undefined, documentKind: undefined, dateFrom: '2026-03-01' }),
    )
  })

  it('WHEN the URL carries ?action=accountingExportReadiness.currentMonth THEN the current month is queried (AUT-1306, Cmd+K)', () => {
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=le-berlin&dateFrom=2020-11-01&dateTo=2020-11-30&action=accountingExportReadiness.currentMonth`,
    )

    const current = resolvePeriodPreset('currentMonth', new Date())
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: current.dateFrom, dateTo: current.dateTo }),
    )
  })

  it('WHEN a reason filter empties the list THEN Filter zurücksetzen clears it (AUT-1306)', () => {
    mockReadiness({ data: { ...readinessResponse, data: [], meta: { ...readinessResponse.meta, total: 0 } } })
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=le-berlin&dateFrom=2026-03-01&dateTo=2026-03-31&reason=UNSUPPORTED_EXPORT_TAX_MODE&documentKind=CREDIT_NOTE&search=XYZ`,
    )

    expect(screen.getByText(deFinance.accountingExportReadiness.emptyState)).toBeTruthy()
    expect(within(screen.getByText(deFinance.accountingExportReadiness.emptyState).closest('td')!).queryByRole('button')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: deFinance.accountingExportReadiness.resetFilters }))

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: undefined, documentKind: undefined, search: undefined, dateFrom: '2026-03-01' }),
    )
  })

  it('WHEN the URL carries an invalid date, reason, kind or entity THEN the defaults apply without an error (AUT-1291)', () => {
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=unknown&dateFrom=2026-13-45&dateTo=nonsense&reason=NOPE&documentKind=NOPE`,
    )

    const lastCall = asMock(readinessApi.useAccountingExportReadiness).mock.lastCall?.[0] as Record<string, unknown>
    expect(lastCall.legalEntityId).toBe('le-berlin')
    expect(lastCall.reason).toBeUndefined()
    expect(lastCall.documentKind).toBeUndefined()
    expect(lastCall.dateFrom).toMatch(/^\d{4}-\d{2}-01$/)
    expect(lastCall.dateTo).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(screen.queryByText('Export-Bereitschaft konnte nicht geladen werden')).not.toBeInTheDocument()
  })

  it('WHEN a period field is cleared THEN it stays empty and the list keeps the last valid period (AUT-1291)', () => {
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?dateFrom=2026-12-01&dateTo=2026-12-31`)
    const from = screen.getByLabelText(deFinance.accountingExportReadiness.from) as HTMLInputElement

    fireEvent.change(from, { target: { value: '' } })

    expect(from.value).toBe('')
    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: '2026-12-01', dateTo: '2026-12-31' }),
    )
  })

  it('keeps a hand-edited search and page size inside the API limits', () => {
    const longSearch = 'a'.repeat(300)
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?search=${longSearch}&pageSize=500`,
    )

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'a'.repeat(200), limit: 100 }),
    )
  })

  it('reads a fractional page or page size as a whole number', () => {
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?page=2.5&pageSize=10.5`)

    expect(readinessApi.useAccountingExportReadiness).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, limit: 10 }),
    )
  })

  it('AUT-4535: hints at the missing date of supply with a link to the setting, without blocking the export', () => {
    mockReadiness({
      data: { ...readinessResponse, exportProfile: { ...readinessResponse.exportProfile, supplyPeriodOff: true } },
    })

    renderPage()

    const hint = screen.getByTestId('supply-period-hint')
    expect(hint).toHaveTextContent(deFinance.accountingExportReadiness.supplyPeriodOff.text)
    expect(hint).toHaveTextContent(deFinance.accountingExportReadiness.supplyPeriodOff.note)
    expect(
      within(hint).getByRole('link', { name: deFinance.accountingExportReadiness.supplyPeriodOff.link }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.actions.createExport })).toBeEnabled()
  })

  it('AUT-4535: shows no hint while the date of supply is exported', () => {
    renderPage()

    expect(screen.queryByTestId('supply-period-hint')).not.toBeInTheDocument()
  })

  it('warns when the legal entity has no export profile that can generate', () => {
    mockReadiness({
      data: { ...readinessResponse, exportProfile: { configured: false, canGenerate: false, gaps: [{ code: 'profileMissing' }] } },
    })

    renderPage()

    expect(
      screen.getByText(deFinance.accountingExportReadiness.exportProfileMissing),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: deFinance.actions.exportProfile }),
    ).toBeInTheDocument()
  })

  it('opens the accounting export profile from the settings action instead of plain /settings (AUT-852)', async () => {
    renderPage()

    fireEvent.click(await screen.findByRole('link', { name: deFinance.actions.exportProfile }))

    expect(await screen.findByText('/settings/finance?subtab=accounting-export')).toBeInTheDocument()
  })

  it('AUT-2892: WHEN the Cmd+K link opens the page THEN the export dialog opens with entity and period', async () => {
    renderPage(
      `${APP_ROUTE_PATHS.accountingExportReadiness}?dateFrom=2026-08-01&dateTo=2026-08-31&action=accountingExportReadiness.createExport`,
    )

    const dialog = await screen.findByRole('dialog', { name: deFinance.actions.createExport })
    expect(dialog).toHaveTextContent('Berlin Motors GmbH · 01.08.2026 bis 31.08.2026')
  })

  it('AUT-2892: WHEN Von holds text that is no date THEN Export erstellen opens nothing with the previous period', () => {
    renderPage(augustPath)
    fireEvent.change(screen.getByLabelText(deFinance.accountingExportReadiness.from), { target: { value: '31.02.' } })

    fireEvent.click(screen.getByRole('button', { name: deFinance.actions.createExport }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('lists every profile gap and links to the profile of the selected legal entity (AUT-1295)', async () => {
    mockReadiness({
      data: {
        ...readinessResponse,
        exportProfile: {
          configured: true,
          canGenerate: false,
          gaps: [
            { code: 'inactive' },
            { code: 'missingField', field: 'chart' },
            { code: 'missingSourceMappings', count: 3 },
          ],
        },
      },
    })

    renderPage()

    const gaps = deFinance.accountingExportReadiness.profileGaps
    expect(screen.getByText(deFinance.accountingExportReadiness.exportProfileDisabled)).toBeInTheDocument()
    expect(screen.getByText(gaps.inactive)).toBeInTheDocument()
    expect(screen.getByText(gaps.fields.chart)).toBeInTheDocument()
    expect(screen.getByText('3 Quellkategorien ohne Erlöskonto')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: gaps.editProfile }))

    expect(
      await screen.findByText('/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'),
    ).toBeInTheDocument()
  })

  it.each([
    ['nothing is exportable', { summary: { ...readinessResponse.summary, exportableCount: 0 } }, 'noDocuments'],
    ['the profile cannot generate', { exportProfile: { configured: true, canGenerate: false, gaps: [{ code: 'inactive' }] } }, 'profile'],
  ] as const)('AUT-2892: WHEN %s THEN Export erstellen is disabled and says why', (_label, override, reason) => {
    mockReadiness({ data: { ...readinessResponse, ...override } })
    renderPage()
    expect(screen.getByRole('button', { name: deFinance.actions.createExport })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.accountingExportReadiness.createReason[reason])
  })

  it('AUT-2892: WHEN the period is not closed THEN Export erstellen is disabled and says why', () => {
    const { dateFrom, dateTo } = resolvePeriodPreset('currentMonth', new Date(Date.now() + 40 * 86_400_000))
    renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?dateFrom=${dateFrom}&dateTo=${dateTo}`)

    expect(screen.getByRole('button', { name: deFinance.actions.createExport })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deFinance.accountingExportReadiness.createReason.period)
  })

  it('AUT-2892: WHEN ACCOUNTING sees the page THEN no Exportprofil link is offered', () => {
    accessState.role = 'ACCOUNTING'
    renderPage()

    expect(screen.queryByRole('link', { name: deFinance.actions.exportProfile })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deFinance.actions.createExport })).toBeEnabled()
  })

  it.each([
    ['an enabled profile with unmapped categories', true, [{ code: 'missingSourceMappings', count: 1 }]],
    ['an enabled profile that only lacks a field', false, [{ code: 'missingField', field: 'chart' }]],
  ])('does not call %s inactive (AUT-1295)', (_label, canGenerate, gaps) => {
    mockReadiness({
      data: { ...readinessResponse, exportProfile: { configured: true, canGenerate, gaps } },
    })

    renderPage()

    expect(screen.getByText(deFinance.accountingExportReadiness.exportProfileIncomplete)).toBeInTheDocument()
    expect(screen.queryByText(deFinance.accountingExportReadiness.exportProfileDisabled)).not.toBeInTheDocument()
  })

  it('shows no profile notice when the profile can generate', () => {
    mockReadiness({ data: readinessResponse })

    renderPage()

    expect(screen.queryByTestId('export-profile-gaps')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: deFinance.accountingExportReadiness.profileGaps.editProfile }),
    ).not.toBeInTheDocument()
  })

  it('shows one profile-country notice with a link to the export profile instead of a repeated issue list', async () => {
    mockReadiness({
      data: {
        ...readinessResponse,
        exportProfile: { configured: true, canGenerate: false, gaps: [{ code: 'inactive' }] },
        tenantWideBlockers: [
          {
            code: 'EXPORT_PROFILE_COUNTRY_MISMATCH',
            message: 'Export profile DATEV (Germany) does not match the legal entity in Austria. Choose RZL or BMD.',
          },
        ],
      },
    })

    renderPage()

    expect(screen.getAllByText(deFinance.accountingExportReadiness.profileCountryMismatch)).toHaveLength(1)
    expect(screen.queryByText(deFinance.accountingExportReadiness.exportProfileDisabled)).not.toBeInTheDocument()
    fireEvent.click(
      within(screen.getByRole('alert')).getByRole('link', {
        name: deFinance.accountingExportReadiness.profileCountryMismatchLink,
      }),
    )
    expect(await screen.findByText('/settings/finance?subtab=accounting-export')).toBeInTheDocument()
  })

  it('shows no profile-country notice when the profile fits the legal entity', () => {
    renderPage()

    expect(
      screen.queryByText(deFinance.accountingExportReadiness.profileCountryMismatch),
    ).not.toBeInTheDocument()
  })

  describe('profile links by role (AUT-2297)', () => {
    const profileLinks = () => screen.queryAllByRole('link', { name: /Exportprofil öffnen|Profil bearbeiten/ })

    it.each([
      ['ADMIN', 'inactive profile', 1],
      ['ACCOUNTING', 'inactive profile', 0],
    ] as const)('WHEN %s sees an %s THEN %i profile link(s) are offered', (role, _label, expected) => {
      accessState.role = role
      mockReadiness({
        data: { ...readinessResponse, data: [], exportProfile: { configured: true, canGenerate: false, gaps: [{ code: 'inactive' }] } },
      })
      renderPage()

      expect(screen.getByText(deFinance.accountingExportReadiness.exportProfileDisabled)).toBeInTheDocument()
      expect(profileLinks()).toHaveLength(expected)
    })

    it.each([
      ['ADMIN', 1],
      ['ACCOUNTING', 0],
    ] as const)('WHEN %s sees the profile-country notice THEN %i link(s) to the profile', (role, expected) => {
      accessState.role = role
      mockReadiness({
        data: {
          ...readinessResponse,
          data: [],
          tenantWideBlockers: [{ code: 'EXPORT_PROFILE_COUNTRY_MISMATCH', message: 'mismatch' }],
        },
      })
      renderPage()

      expect(screen.getByText(deFinance.accountingExportReadiness.profileCountryMismatch)).toBeInTheDocument()
      expect(profileLinks()).toHaveLength(expected)
    })

    it.each([
      ['ADMIN', 1],
      ['ACCOUNTING', 0],
    ] as const)('WHEN %s sees a mapping blocker THEN %i settings link(s) on the row', (role, expected) => {
      accessState.role = role
      mockReadiness({
        data: {
          ...readinessResponse,
          data: [
            {
              id: 'doc',
              kind: 'INVOICE',
              number: 'RE-doc',
              date: '2026-03-12',
              site: null,
              status: 'BLOCKED',
              blockers: [{ code: 'ACCOUNTING_MAPPING_INCOMPLETE', message: 'x' }],
              href: '/sales/invoices/doc',
            },
          ],
        },
      })
      renderPage()

      const { whatToDo, profileOwnerHint } = deFinance.accountingExportReadiness
      const suffix = expected === 0 ? ` ${profileOwnerHint}` : ''
      expect(screen.getByText(`${whatToDo.ACCOUNTING_MAPPING_INCOMPLETE}${suffix}`)).toBeInTheDocument()
      expect(profileLinks()).toHaveLength(expected)
    })
  })

  describe('what to do per blocker (AUT-1296)', () => {
    const texts = deFinance.accountingExportReadiness.whatToDo

    function blockedDoc(id: string, code: string) {
      return {
        id,
        kind: 'INVOICE',
        number: `RE-${id}`,
        date: '2026-03-12',
        site: null,
        status: 'BLOCKED',
        blockers: [{ code, message: 'internal english message' }],
        href: `/sales/invoices/${id}`,
      }
    }

    it.each([
      ['UNSUPPORTED_EXPORT_TAX_MODE', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['ACCOUNTING_MAPPING_INCOMPLETE', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['ROUNDING_ACCOUNT_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin#profile-rounding-account'],
      ['PASS_THROUGH_ACCOUNT_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin#profile-pass-through-account'],
      ['NOVA_ACCOUNT_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin#profile-nova-account'],
      ['MISSING_OWNERSHIP_EVIDENCE', 'actionDocument', 'Invoice detail page'],
      ['MISSING_CREDITOR_ACCOUNT', 'actionDocument', 'Invoice detail page'],
      ['MISSING_LEGAL_ENTITY', 'actionDocument', 'Invoice detail page'],
      ['EXPORT_AMOUNT_UNWRITABLE', 'actionDocument', 'Invoice detail page'],
      ['PURCHASE_PROFILE_UNSUPPORTED', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['PURCHASE_TAX_RATE_UNSUPPORTED', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['PURCHASE_EXPORT_TAX_KEY_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['PURCHASE_RATED_LINE_NOT_EXPORTABLE', 'actionDocument', 'Invoice detail page'],
      ['VEHICLE_PURCHASE_NOT_LINKED', 'actionDocument', 'Invoice detail page'],
      ['CUSTOMER_PAYMENT_SOURCE_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['CUSTOMER_PAYMENT_ACCOUNT_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['CUSTOMER_OFFSET_ACCOUNT_MISSING', 'actionSettings', '/settings/finance?subtab=accounting-export&legalEntityId=le-berlin'],
      ['CANCELLED_DOCUMENT', null, null],
    ] as const)('WHEN %s is blocked THEN the row says what to do and links as expected', async (code, action, landing) => {
      mockReadiness({ data: { ...readinessResponse, data: [blockedDoc('doc', code)] } })
      renderPage()

      expect(screen.getByText(texts[code])).toBeInTheDocument()
      expect(screen.queryByText('internal english message')).not.toBeInTheDocument()
      const links = screen.queryAllByRole('link', { name: /Exportprofil öffnen|Beleg öffnen/ })
      if (!action || !landing) {
        expect(links).toHaveLength(0)
        return
      }
      const link = screen.getByRole('link', { name: deFinance.accountingExportReadiness[action] })
      // The landing stub shows path and query only; a hash is checked on the link itself.
      if (landing.includes('#')) expect(link).toHaveAttribute('href', landing)
      fireEvent.click(link)
      expect(await screen.findByText(landing.split('#')[0])).toBeInTheDocument()
    })

    it('WHEN a second legal entity is selected THEN the profile link opens that entity', async () => {
      asMock(siteAdminApi.useLegalEntities).mockReturnValue({
        data: [berlin, { ...berlin, id: 'le-second', name: 'Zweite GmbH' }],
        isLoading: false,
      })
      mockReadiness({
        data: { ...readinessResponse, data: [blockedDoc('tax', 'UNSUPPORTED_EXPORT_TAX_MODE')] },
      })
      renderPage(`${APP_ROUTE_PATHS.accountingExportReadiness}?legalEntityId=le-second`)

      fireEvent.click(
        screen.getByRole('link', { name: deFinance.accountingExportReadiness.actionSettings }),
      )
      expect(
        await screen.findByText('/settings/finance?subtab=accounting-export&legalEntityId=le-second'),
      ).toBeInTheDocument()
    })

    it('WHEN the hint next to a chip is activated THEN its text opens', () => {
      renderPage()

      const hint = screen.getByRole('button', {
        name: deFinance.accountingExportReadiness.whatToDoHint.replace(
          '{{reason}}',
          deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY,
        ),
      })
      fireEvent.click(hint)
      expect(screen.getAllByText(texts.UNSUPPORTED_EXPORT_COUNTRY).length).toBeGreaterThan(0)
    })

    it('WHEN the country reason is shown for any profile THEN chip text names no fixed country', () => {
      renderPage()

      const label = deFinance.accountingExportReadiness.blockers.UNSUPPORTED_EXPORT_COUNTRY
      expect(screen.getByRole('button', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d`) })).toBeInTheDocument()
      expect(label).not.toMatch(/\bDE\b|Deutschland/)
    })

    it('has a DE text for every blocker code', () => {
      expect(Object.keys(texts).sort()).toEqual(
        Object.keys(deFinance.accountingExportReadiness.blockers).sort(),
      )
    })
  })

  it('AUT-4531: WHEN a payment row misses a customer account THEN the button repairs its invoice', async () => {
    const line = { itemId: 'item-1', lineNumber: 1, description: 'Brake Disc', invoiceId: 'inv-9' }
    mockReadiness({
      data: {
        ...readinessResponse,
        data: [
          {
            ...readinessResponse.data[0],
            id: 'pay-1',
            kind: 'CUSTOMER_PAYMENT',
            blockers: [{ code: 'ACCOUNTING_MAPPING_INCOMPLETE', message: 'No debtor account.', lines: [line] }],
          },
        ],
      },
    })
    const fetchSpy = vi
      .spyOn(client, 'fetchWithAuth')
      .mockResolvedValue(new Response(JSON.stringify({ debtorAccountConfigured: true, lines: [] }), { status: 200 }))
    renderPage()

    fireEvent.click(screen.getAllByRole('button', { name: deFinance.accountingExportReadiness.missingAccount.action })[0])

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('/invoices/inv-9/missing-allocations')))
  })
})
