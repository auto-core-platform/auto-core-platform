import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.unmock('@/components/settings/accounting-export-settings-panel')

import deFinance from '../../../../../locales/de/finance.json'
import deErrors from '../../../../../locales/de/errors.json'
import deSettings from '../../../../../locales/de/settings.json'
import { AccountingExportSettingsPanel } from './accounting-export-settings-panel'
import { formatIsoDateOnly } from '@/lib/format'
import { resolvePeriodPreset } from '@/lib/period-presets'

afterEach(() => {
  cleanup()
  profileState.code = 'ACP-DATEV-DE-EUR-1'
})

const mockEntity = {
  id: 'legal-entity-1',
  tenant_id: 'tenant-1',
  name: 'Example GmbH',
  country_iso: 'DE' as const,
  is_active: true,
  address_street: null,
  address_line2: null,
  address_zip: null,
  address_city: null,
  tax_number: null,
  vat_id: null,
  iban: null,
  bic: null,
  bank_name: null,
  email: null,
  phone: null,
  registration_number: null,
  registration_court: null,
  representatives: null,
  payment_terms_days: 14,
  payment_terms_text: null,
  seller_readiness: { is_ready: true, missing_fields: [] },
}

const previewResult = {
  legalEntityId: 'legal-entity-1',
  dateFrom: '2026-01-01',
  dateTo: '2026-01-31',
  profileVersion: 2,
  previewHash: 'preview-hash',
  documentCount: 1,
  rowCount: 1,
  totals: [{ account: '8400', taxRate: '19.00', net: '100.00', tax: '19.00', gross: '119.00' }],
  blockers: [],
  overlaps: [],
  leftOut: { documentCount: 0, grossTotal: '0.00', documents: [] },
  canGenerate: true,
}

const historyRun = {
  id: 'export-run-1',
  legalEntityId: 'legal-entity-1',
  dateFrom: '2026-01-01',
  dateTo: '2026-01-31',
  filename: 'export.csv',
  sha256: 'abc',
  documentCount: 1,
  rowCount: 1,
  byteLength: 10,
  leftOutCount: 2,
  leftOutGross: '16675.20',
  createdAt: '2026-09-21T12:00:00.000Z',
  createdByUserId: '3f1a2b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  createdByName: 'Ada Admin',
  profileCode: 'ACP-RZL-AT-EUR-1',
}

const secondEntity = { ...mockEntity, id: 'legal-entity-2', name: 'Zweite GmbH' }

const previewMutateAsync = vi.fn()
const generateMutateAsync = vi.fn()

const detailState = vi.hoisted(() => ({ data: null as unknown }))

const profileState = vi.hoisted(() => ({ code: 'ACP-DATEV-DE-EUR-1' }))

vi.mock('@/api/site-admin', () => ({
  useLegalEntities: () => ({ data: [mockEntity, secondEntity], isLoading: false }),
  useAccountingProfile: () => ({
    data: { profile_code: profileState.code },
    isLoading: false,
  }),
}))

vi.mock('@/api/useFinance', () => ({
  useFinanceSettings: () => ({ data: { fiscal_year_start_month: 1 } }),
}))

vi.mock('@/api/useAccountingExports', () => ({
  usePreviewAccountingExport: () => ({
    mutateAsync: previewMutateAsync,
    isPending: false,
  }),
  useGenerateAccountingExport: () => ({
    mutateAsync: generateMutateAsync,
    isPending: false,
  }),
  useAccountingExports: () => ({
    data: { data: [historyRun], meta: { pageCount: 1, total: 1, page: 1, limit: 10 } },
    isLoading: false,
  }),
  useAccountingExportDetail: () => ({ data: detailState.data, isLoading: false }),
  useWithdrawAccountingExport: () => ({ mutateAsync: vi.fn(), isPending: false }),
  downloadAccountingExportCsv: vi.fn(),
}))

vi.mock('@/features/actions/use-action-access', () => ({
  useActionAccess: () => ({ role: 'SALES', permissions: new Set() }),
}))

vi.mock('@/components/settings/LegalEntitiesSettingsTab', () => ({
  LegalEntityAccountingProfileForm: ({
    onSaveStatusChange,
  }: {
    onSaveStatusChange?: (status: 'idle' | 'saving' | 'saved' | 'error') => void
  }) => (
    <button
      type="button"
      onClick={() => {
        onSaveStatusChange?.('saving')
        onSaveStatusChange?.('saved')
      }}
    >
      Simulate profile save
    </button>
  ),
}))

describe('AccountingExportSettingsPanel', () => {
  it('shows access message for non-admin users', () => {
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports={false} />
      </MemoryRouter>,
    )

    expect(screen.getByText(deSettings.accountingExport.noAccess.description)).toBeInTheDocument()
  })

  it.each([false, true])(
    'AUT-2893: history names file and creator, never an id or checksum (hideProfile %s)',
    async (hideProfile) => {
      render(
        <MemoryRouter>
          <AccountingExportSettingsPanel canManageExports hideProfile={hideProfile} />
        </MemoryRouter>,
      )

      expect(await screen.findByRole('cell', { name: 'Ada Admin' })).toBeInTheDocument()
      expect(screen.getByRole('cell', { name: 'export.csv' })).toBeInTheDocument()
      expect(screen.queryByText(historyRun.createdByUserId)).not.toBeInTheDocument()
      expect(screen.queryByText(historyRun.sha256)).not.toBeInTheDocument()
      expect(screen.getByPlaceholderText(deSettings.accountingExport.history.searchPlaceholder)).toBeInTheDocument()
    },
  )

  const runDetail = {
    ...historyRun,
    profileSnapshot: {},
    documentManifest: {},
    siteIds: [],
    leftOutCount: 0,
    leftOutDocuments: [],
    documents: [
      { id: 'inv-1', kind: 'INVOICE', number: 'RE-2026-0001', date: '2026-01-10', grossTotal: '119.00' },
      { id: 'adj-1', kind: 'STOCK_ADJUSTMENT', number: null, date: '2026-01-11', grossTotal: null },
    ],
    grossTotal: '119.00',
  }

  async function openRunDetail() {
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('cell', { name: 'export.csv' }))
    return screen.findByRole('dialog')
  }

  it('AUT-2893: detail shows profile, documents, sum and the creator name', async () => {
    detailState.data = runDetail
    const dialog = await openRunDetail()

    expect(within(dialog).getByText('RZL')).toBeInTheDocument()
    expect(within(dialog).getByText('Ada Admin', { exact: false })).toBeInTheDocument()
    const list = within(dialog).getByTestId('accounting-export-run-documents')
    expect(within(list).getByText('RE-2026-0001')).toBeInTheDocument()
    expect(within(list).getByText(deSettings.accountingExport.leftOut.noNumber)).toBeInTheDocument()
    expect(within(dialog).getByText(deSettings.accountingExport.detail.total).parentElement).toHaveTextContent('119,00')
    expect(within(dialog).queryByText(historyRun.createdByUserId)).not.toBeInTheDocument()
    detailState.data = null
  })

  it('AUT-2893: detail shows a dash for unknown creator, profile and sum and no empty list', async () => {
    detailState.data = { ...runDetail, createdByName: null, profileCode: null, grossTotal: null, documents: [] }
    const dialog = await openRunDetail()

    for (const label of ['generatedBy', 'profile', 'total'] as const) {
      expect(within(dialog).getByText(deSettings.accountingExport.detail[label]).parentElement).toHaveTextContent('—')
    }
    expect(within(dialog).queryByTestId('accounting-export-run-documents')).not.toBeInTheDocument()
    detailState.data = null
  })

  it('preselects the legal entity from the legalEntityId deep link (AUT-1295)', async () => {
    render(
      <MemoryRouter initialEntries={['/settings/finance?subtab=accounting-export&legalEntityId=legal-entity-2']}>
        <AccountingExportSettingsPanel canManageExports={true} />
      </MemoryRouter>,
    )

    expect(
      await screen.findByRole('combobox', { name: deSettings.accountingExport.filters.legalEntity }),
    ).toHaveTextContent('Zweite GmbH')
  })

  it('keeps the export history info trigger out of the heading name', async () => {
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports={true} />
      </MemoryRouter>,
    )

    const heading = await screen.findByRole('heading', {
      level: 3,
      name: deSettings.accountingExport.history.title,
    })
    expect(within(heading).queryByRole('button')).not.toBeInTheDocument()
  })

  it('localizes a blocked export preview using its blocker code', async () => {
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      canGenerate: false,
      blockers: [{ code: 'CANCELLED_DOCUMENT', message: 'Cancelled invoices cannot be exported.' }],
    })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    expect(await screen.findByText(deErrors.codes.CANCELLED_DOCUMENT)).toBeInTheDocument()
  })

  it('AUT-2889: groups preview blockers by reason with the count and a link to the filtered readiness list', async () => {
    const unmapped = (id: string) => ({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: 'Mapping is incomplete.',
      documentId: id,
      documentNumber: id.toUpperCase(),
    })
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      canGenerate: false,
      blockers: [unmapped('re-1'), unmapped('re-2'), unmapped('re-2'), { code: 'EXPORT_PERIOD_NOT_CLOSED', message: 'open' }],
    })
    render(
      <MemoryRouter
        initialEntries={['/?legalEntityId=legal-entity-1&dateFrom=2026-01-01&dateTo=2026-01-31&preview=1']}
      >
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(`${deFinance.accountingExportReadiness.blockers.ACCOUNTING_MAPPING_INCOMPLETE}: 2 Belege`),
    ).toBeInTheDocument()
    expect(screen.getAllByText(deErrors.codes.ACCOUNTING_MAPPING_INCOMPLETE)).toHaveLength(1)
    expect(screen.getByText('RE-1, RE-2')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: deSettings.accountingExport.leftOut.showInReadiness })
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute(
      'href',
      '/finance/accounting-export-readiness?legalEntityId=legal-entity-1&dateFrom=2026-01-01&dateTo=2026-01-31&reason=ACCOUNTING_MAPPING_INCOMPLETE',
    )
    // A period blocker names no document: no count, no readiness link, only its settings link.
    expect(
      screen.getByRole('link', { name: deSettings.accountingExport.settingsLinks.finance }),
    ).toHaveAttribute('href', '/?tab=finance')
  })

  it.each([
    [[{ number: 'M"<2', numberInFile: 'M-<2' }, { number: '-77', numberInFile: '77' }], '2 Belegnummer(n)', 'M"<2 → M-<2, -77 → 77'],
    [[], null, null],
  ])('AUT-4884: names the supplier numbers the file holds differently: %j', async (rewrittenNumbers, count, numbers) => {
    previewMutateAsync.mockResolvedValue({ ...previewResult, rewrittenNumbers })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    expect(await screen.findByText(deSettings.accountingExport.preview.columns.account)).toBeInTheDocument()
    const notice = screen.queryByTestId('accounting-export-rewritten-numbers')
    if (!count || !numbers) {
      expect(notice).not.toBeInTheDocument()
      return
    }
    expect(notice).toHaveTextContent(count)
    expect(notice).toHaveTextContent(numbers)
  })

  it.each([[['ST-1', 'R"77']], [[]]])(
    'AUT-4888: names the counter bookings on the accounts of today: %j',
    async (counterBookingsOnCurrentSettings) => {
      previewMutateAsync.mockResolvedValue({ ...previewResult, counterBookingsOnCurrentSettings })
      render(
        <MemoryRouter>
          <AccountingExportSettingsPanel canManageExports />
        </MemoryRouter>,
      )

      fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
      fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
      fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

      expect(await screen.findByText(deSettings.accountingExport.preview.columns.account)).toBeInTheDocument()
      const notice = screen.queryByTestId('accounting-export-counter-bookings')
      if (counterBookingsOnCurrentSettings.length === 0) {
        expect(notice).not.toBeInTheDocument()
        return
      }
      expect(notice).toHaveTextContent('2 Gegenbuchung(en)')
      expect(notice).toHaveTextContent('ST-1, R"77')
    },
  )

  it('AUT-2885: names the missing settings fields once per blocker and shows the assumed 19 % notice', async () => {
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      canGenerate: false,
      assumedTaxRateBillNumbers: ['ER-1', 'ER-2'],
      blockers: [
        { code: 'PURCHASE_EXPORT_TAX_KEY_MISSING', message: 'key', documentId: 'pi-1' },
        { code: 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING', message: 'account', documentId: 'pi-1' },
      ],
    })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    expect(await screen.findByText(deErrors.codes.PURCHASE_EXPORT_TAX_KEY_MISSING)).toBeInTheDocument()
    expect(screen.getByText(deErrors.codes.PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING)).toBeInTheDocument()
    expect(deErrors.codes.PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING).toContain('Aufwandskonto Drittland')
    expect(screen.getByTestId('accounting-export-assumed-tax-rate')).toHaveTextContent(
      '2 IG-/§ 13b-Rechnung(en) ist kein Export-Steuersatz gespeichert, 19 % wurde angenommen: ER-1, ER-2',
    )
  })

  const leftOutDocuments = [
    {
      id: 'inv-9',
      kind: 'INVOICE',
      number: 'RE-2026-0075',
      date: '2026-12-03',
      grossTotal: '1200.00',
      code: 'CANCELLED_DOCUMENT',
      message: 'Cancelled invoices cannot be exported.',
    },
    {
      id: 'inv-10',
      kind: 'INVOICE',
      number: 'RE-2026-0080',
      date: '2026-12-04',
      grossTotal: '15475.20',
      code: 'UNSUPPORTED_EXPORT_TAX_MODE',
      message: 'Margin scheme is not supported.',
    },
  ]

  it.each([
    ['links to the field', false, 1],
    ['offers no link without profile access', true, 0],
  ])('AUT-2898: a missing rounding account blocker %s', async (_label, hideProfile, links) => {
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      canGenerate: false,
      blockers: [{ code: 'ROUNDING_ACCOUNT_MISSING', message: 'rounding', documentId: 'inv-1' }],
    })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports hideProfile={hideProfile} />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    expect(await screen.findByText(deErrors.codes.ROUNDING_ACCOUNT_MISSING)).toBeInTheDocument()
    const found = screen.queryAllByRole('link', { name: deSettings.accountingExport.settingsLinks.roundingAccount })
    expect(found).toHaveLength(links)
    for (const link of found) expect(link).toHaveAttribute('href', '#profile-rounding-account')
  })

  it('AUT-4550: a missing pass-through account blocker links to the field', async () => {
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      canGenerate: false,
      blockers: [{ code: 'PASS_THROUGH_ACCOUNT_MISSING', message: 'pass', documentId: 'inv-1' }],
    })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    const link = await screen.findByRole('link', { name: deSettings.accountingExport.settingsLinks.passThroughAccount })
    expect(link).toHaveAttribute('href', '#profile-pass-through-account')
  })

  it('AUT-2876: names count, numbers and amount of left-out documents and keeps Generate enabled', async () => {
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      leftOut: { documentCount: 2, grossTotal: '16675.20', documents: leftOutDocuments },
    })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    const list = await screen.findByTestId('accounting-export-left-out-list')
    expect(within(list).getByText('RE-2026-0075')).toBeInTheDocument()
    expect(within(list).getByText('RE-2026-0080')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/2 Belege fehlen in der Datei \(€ 16\.675,20\)/)
    // AUT-2877: links to the readiness page of the same entity and period.
    for (const link of screen.getAllByRole('link', { name: deSettings.accountingExport.leftOut.showInReadiness })) {
      expect(link.getAttribute('href')).toContain('dateFrom=2026-01-01')
      expect(link.getAttribute('href')).toContain('dateTo=2026-01-31')
    }
    expect(screen.getByRole('link', { name: deSettings.accountingExport.leftOut.download })).toHaveAttribute(
      'download',
      'left-out-documents_2026-01-01_2026-01-31.csv',
    )
    expect(screen.getByRole('button', { name: deSettings.accountingExport.actions.generate })).toBeEnabled()
  })

  it('AUT-2889: groups left-out documents by reason with count, filtered link, numbers and amounts', async () => {
    const margin = Array.from({ length: 9 }, (_, index) => ({
      ...leftOutDocuments[1],
      id: `margin-${index}`,
      number: `RE-2026-01${index}0`,
      grossTotal: '100.00',
    }))
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      leftOut: { documentCount: 10, grossTotal: '2100.00', documents: [...margin, leftOutDocuments[0]] },
    })
    render(
      <MemoryRouter
        initialEntries={['/?legalEntityId=legal-entity-1&dateFrom=2026-01-01&dateTo=2026-01-31&preview=1']}
      >
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    const list = await screen.findByTestId('accounting-export-left-out-list')
    const blockers = deFinance.accountingExportReadiness.blockers
    expect(await within(list).findByText(`${blockers.UNSUPPORTED_EXPORT_TAX_MODE}: 9 Belege`)).toBeInTheDocument()
    expect(within(list).getByText(`${blockers.CANCELLED_DOCUMENT}: 1 Beleg`)).toBeInTheDocument()
    expect(within(list).getAllByText(deErrors.codes.UNSUPPORTED_EXPORT_TAX_MODE)).toHaveLength(1)
    expect(within(list).getByText('RE-2026-0180')).toBeInTheDocument()
    expect(within(list).getAllByText('€ 100,00')).toHaveLength(9)
    const hrefs = within(list)
      .getAllByRole('link', { name: deSettings.accountingExport.leftOut.showInReadiness })
      .map((link) => link.getAttribute('href'))
    const base = '/finance/accounting-export-readiness?legalEntityId=legal-entity-1&dateFrom=2026-01-01&dateTo=2026-01-31'
    expect(hrefs).toEqual([`${base}&reason=UNSUPPORTED_EXPORT_TAX_MODE`, `${base}&reason=CANCELLED_DOCUMENT`])
  })

  it.each([
    [
      'mixed reasons: one link per reason',
      ['CANCELLED_DOCUMENT', 'UNSUPPORTED_EXPORT_TAX_MODE'],
      ['CANCELLED_DOCUMENT', 'UNSUPPORTED_EXPORT_TAX_MODE'],
    ],
    [
      'one shared reason: one link',
      ['PURCHASE_TAX_RATE_UNSUPPORTED', 'PURCHASE_TAX_RATE_UNSUPPORTED'],
      ['PURCHASE_TAX_RATE_UNSUPPORTED'],
    ],
  ])('AUT-2877: readiness link with %s', async (_name, codes, expectedReasons) => {
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      leftOut: {
        documentCount: 2,
        grossTotal: '16675.20',
        documents: leftOutDocuments.map((document, index) => ({ ...document, code: codes[index] })),
      },
    })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    const links = await screen.findAllByRole('link', { name: deSettings.accountingExport.leftOut.showInReadiness })
    const params = links.map((link) => new URL(link.getAttribute('href') ?? '', 'http://localhost').searchParams)
    expect(params.map((entry) => entry.get('reason'))).toEqual(expectedReasons)
    expect(params[0].get('dateFrom')).toBe('2026-01-01')
  })

  it('AUT-2876: shows no left-out block when nothing is left out', async () => {
    previewMutateAsync.mockResolvedValue(previewResult)
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    await screen.findByText(deSettings.accountingExport.preview.title)
    expect(screen.queryByTestId('accounting-export-left-out-list')).not.toBeInTheDocument()
  })

  it('AUT-2876: run history shows the left-out count and the detail lists the documents', async () => {
    detailState.data = {
      ...historyRun,
      profileSnapshot: {},
      documentManifest: {},
      siteIds: [],
      documents: [],
      grossTotal: null,
      leftOutDocuments,
    }
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('columnheader', { name: deSettings.accountingExport.history.columns.leftOut })).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('cell', { name: 'export.csv' }))

    const list = await screen.findByTestId('accounting-export-left-out-list')
    expect(within(list).getByText('RE-2026-0075')).toBeInTheDocument()
    expect(within(list).getByText('RE-2026-0080')).toBeInTheDocument()
    detailState.data = null
  })

  const changes = {
    added: [],
    changed: [],
    cancelled: [{ id: 'bill-7', kind: 'PURCHASE_INVOICE', number: 'ER-7', date: '2026-01-12' }],
  }
  const summary = 'Seitdem geändert: 1 storniert, 0 geändert, 0 neu'

  it('AUT-2888: run history marks a changed run and the detail names the document', async () => {
    Object.assign(historyRun, { changesSinceRun: changes })
    detailState.data = {
      ...historyRun,
      grossTotal: null,
      documents: [],
      profileSnapshot: {},
      documentManifest: {},
      siteIds: [],
      leftOutDocuments: [],
    }
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    expect(await screen.findByText(summary)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('cell', { name: 'Ada Admin' }))

    const detail = await screen.findByTestId('accounting-export-changes')
    expect(within(detail).getByText('Storniert')).toBeInTheDocument()
    expect(within(detail).getByText('ER-7')).toBeInTheDocument()
    detailState.data = null
    Object.assign(historyRun, { changesSinceRun: undefined })
  })

  it('AUT-2888: run history reads "Unverändert" for a run without differences', async () => {
    Object.assign(historyRun, { changesSinceRun: { added: [], changed: [], cancelled: [] } })
    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('cell', { name: deSettings.accountingExport.changes.none })).toBeInTheDocument()
    Object.assign(historyRun, { changesSinceRun: undefined })
  })

  it('AUT-2888: the overlap dialog names the differences of the earlier run', async () => {
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      overlaps: [
        {
          id: 'prior-run',
          dateFrom: '2026-01-01',
          dateTo: '2026-01-31',
          createdAt: '2026-02-01T10:00:00.000Z',
          fileSha256: 'abc',
          documentCount: 2,
          changesSinceRun: changes,
        },
      ],
    })
    render(
      <MemoryRouter
        initialEntries={['/?legalEntityId=legal-entity-1&dateFrom=2026-01-01&dateTo=2026-01-31&preview=1']}
      >
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    await screen.findByText(deSettings.accountingExport.preview.title)
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.generate }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(summary)).toBeInTheDocument()
    expect(within(dialog).getByText('ER-7')).toBeInTheDocument()
  })

  it('clears preview after profile autosave so Generate stays disabled', async () => {
    previewMutateAsync.mockResolvedValue(previewResult)

    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports={true} />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), { target: { value: '01.01.2026' } })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), { target: { value: '31.01.2026' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    await waitFor(() => {
      expect(screen.getByText(deSettings.accountingExport.preview.title)).toBeInTheDocument()
    })

    const generateButton = screen.getByRole('button', { name: deSettings.accountingExport.actions.generate })
    expect(generateButton).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Simulate profile save' }))

    await waitFor(() => {
      expect(screen.queryByText(deSettings.accountingExport.preview.title)).not.toBeInTheDocument()
      expect(generateButton).toBeDisabled()
    })
  })

  it('AUT-1102 scenario 5: RZL overlap warning names Bestandsveränderung and not only DATEV', async () => {
    profileState.code = 'ACP-RZL-AT-EUR-1'
    previewMutateAsync.mockResolvedValue({
      ...previewResult,
      overlaps: [
        {
          id: 'prior-run',
          dateFrom: '2026-01-01',
          dateTo: '2026-01-31',
          createdAt: '2026-02-01T10:00:00.000Z',
          fileSha256: 'abc',
          documentCount: 2,
        },
      ],
    })

    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports={true} />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), {
      target: { value: '01.01.2026' },
    })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), {
      target: { value: '31.01.2026' },
    })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    fireEvent.click(await screen.findByRole('button', { name: deSettings.accountingExport.overlap.infoAria }))
    const warning = await screen.findByText(
      'Die neue Datei enthält nur, was noch nicht geliefert wurde. Frühere Dateien ebenfalls in RZL importieren. Importstatus unbekannt.',
    )
    expect(warning).toBeInTheDocument()
    expect(warning.textContent).not.toContain('DATEV')
  })

  it('AUT-2906: an RZL preview shows no draft-format mark at the export action', async () => {
    previewMutateAsync.mockResolvedValue({ ...previewResult, profileCode: 'ACP-RZL-AT-EUR-1' })

    render(
      <MemoryRouter>
        <AccountingExportSettingsPanel canManageExports={true} hideProfile />
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('rzl-draft-format-notice-export')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateFrom), {
      target: { value: '01.01.2026' },
    })
    fireEvent.change(screen.getByLabelText(deSettings.accountingExport.filters.dateTo), {
      target: { value: '31.01.2026' },
    })
    fireEvent.click(screen.getByRole('button', { name: deSettings.accountingExport.actions.preview }))

    await waitFor(() => expect(previewMutateAsync).toHaveBeenCalled())
    expect(screen.queryByTestId('rzl-draft-format-notice-export')).not.toBeInTheDocument()
  })

  it('AUT-1298: prefills entity and period from the URL, starts the preview and links back', async () => {
    previewMutateAsync.mockResolvedValue(previewResult)
    render(
      <MemoryRouter
        initialEntries={['/?legalEntityId=legal-entity-1&dateFrom=2026-01-01&dateTo=2026-01-31&preview=1']}
      >
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    expect(await screen.findByText(deSettings.accountingExport.preview.title)).toBeInTheDocument()
    expect(previewMutateAsync).toHaveBeenCalledWith({
      legalEntityId: 'legal-entity-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    })
    expect(screen.getByRole('link', { name: deSettings.accountingExport.actions.backToReadiness })).toHaveAttribute(
      'href',
      '/finance/accounting-export-readiness?legalEntityId=legal-entity-1&dateFrom=2026-01-01&dateTo=2026-01-31',
    )
  })

  it('AUT-2892: WHEN the export opens without a period THEN the previous month is prefilled', async () => {
    previewMutateAsync.mockClear()
    const previous = resolvePeriodPreset('previousMonth', new Date())
    render(
      <MemoryRouter initialEntries={['/?dateFrom=garbage']}>
        <AccountingExportSettingsPanel canManageExports />
      </MemoryRouter>,
    )

    expect(await screen.findByLabelText(deSettings.accountingExport.filters.dateFrom)).toHaveValue(
      formatIsoDateOnly(previous.dateFrom),
    )
    expect(screen.getByLabelText(deSettings.accountingExport.filters.dateTo)).toHaveValue(formatIsoDateOnly(previous.dateTo))
    expect(previewMutateAsync).not.toHaveBeenCalled()
  })
})
