import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ImportJob } from '@/api/imports'
import { changeUiLanguage } from '@/lib/i18n'
import deSettings from '../../../../../../locales/de/settings.json'

import { DataImportDryRunStep, type DataImportDryRunStepProps } from './data-import-dry-run-step'
import { DataImportDryRunTotalsBadges } from './data-import-dry-run-step-panels'
import { DEFAULT_IMPORT_OPTIONS } from './import-wizard-logic'

const di = deSettings.dataImport.dryRun

vi.mock('./import-background-progress-alert', () => ({ ImportBackgroundProgressAlert: () => null }))
vi.mock('./data-import-dry-run-rows', () => ({ DataImportDryRunRows: () => null }))

function job(error: number): ImportJob {
  return {
    id: 'job-1',
    entity_type: 'LEGACY_OPEN_ITEM',
    source_system: 'incadea',
    file_name: 'open_items.csv',
    file_sha256: 'abc',
    status: 'DRY_RUN_DONE',
    mapping: {},
    options: {},
    totals: { rows: 3, create: 3 - error, update: 0, skip: 0, error },
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    applied_at: null,
    stalled: false,
    recovery_hint: null,
  } as ImportJob
}

function renderStep(error: number, applyEnabled: boolean) {
  const props = {
    job: job(error),
    entityType: 'CUSTOMER',
    options: DEFAULT_IMPORT_OPTIONS,
    onOptionsChange: vi.fn(),
    dryRunStale: false,
    skippedColumns: [],
    priceJumps: {
      acceptAll: false,
      acceptedRowNumbers: [],
      flaggedCount: 0,
      onAcceptAllChange: vi.fn(),
      onToggleAcceptAll: vi.fn(),
      onToggleRow: vi.fn(),
    },
    rowFilter: 'ALL',
    onRowFilterChange: vi.fn(),
    rows: { items: [], isLoading: false, meta: undefined, totalPages: 1, page: 1, onPageChange: vi.fn() },
    thresholdPercent: 0,
    onDownloadErrorRows: vi.fn(),
    onEditMapping: vi.fn(),
    applyEnabled,
    onApply: vi.fn(),
  } as unknown as DataImportDryRunStepProps
  return render(<DataImportDryRunStep {...props} />)
}

describe('DataImportDryRunStep open-item snapshot', () => {
  afterEach(cleanup)

  it('WHEN an open-item file has one faulty row THEN the dry-run names the reason and next step and the apply button says why it is disabled', async () => {
    await changeUiLanguage('de')
    renderStep(1, false)

    expect(screen.getByText(di.snapshotBlocked.title_one.replace('{{count}}', '1'))).toBeInTheDocument()
    expect(screen.getByText(di.snapshotBlocked.nextStep)).toBeInTheDocument()
    const apply = screen.getByRole('button', { name: di.applyImport })
    expect(apply).toBeDisabled()
    const reason = screen.getByTestId('disabled-reason')
    expect(reason).toHaveTextContent(di.snapshotBlocked.reason)
    expect(apply).toHaveAttribute('aria-describedby', reason.id)
  })

  it('WHEN every row is valid THEN no block message and no reason line show', async () => {
    await changeUiLanguage('de')
    renderStep(0, true)

    expect(screen.queryByTestId('open-item-snapshot-blocked')).toBeNull()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    expect(screen.getByRole('button', { name: di.applyImport })).toBeEnabled()
  })
})

describe('DataImportDryRunStep supplier price list', () => {
  afterEach(cleanup)

  function renderSupplierStep(
    planned: Record<string, unknown>,
    chosen: Record<string, unknown>,
    brandUnconfirmed?: number,
  ) {
    const onOptionsChange = vi.fn()
    const supplierJob = {
      ...job(0),
      entity_type: 'SUPPLIER_PRICE_LIST',
      options: planned,
      totals: { rows: 5, create: 0, update: 5, skip: 0, error: 0, supplier_offer_only: 3, brand_unconfirmed: brandUnconfirmed },
    } as ImportJob
    const props = {
      job: supplierJob,
      entityType: 'SUPPLIER_PRICE_LIST',
      options: { ...DEFAULT_IMPORT_OPTIONS, ...chosen },
      onOptionsChange,
      dryRunStale: false,
      skippedColumns: [],
      priceJumps: { acceptAll: false, acceptedRowNumbers: [], flaggedCount: 0 },
      priceLosses: { acceptAll: false, acceptedRowNumbers: [] },
      rowFilter: 'ALL',
      rows: { items: [], isLoading: false, meta: undefined, totalPages: 1, page: 1 },
      thresholdPercent: 20,
      applyEnabled: true,
    } as unknown as DataImportDryRunStepProps
    render(<DataImportDryRunStep {...props} />)
    return onOptionsChange
  }

  it('WHEN a list changes part prices and supplier offers THEN the preview counts both', async () => {
    await changeUiLanguage('de')
    renderSupplierStep({}, {})

    const counts = screen.getByTestId('supplier-price-scope')
    expect(counts).toHaveTextContent(di.totals.partPrices.replace('{{value}}', '2'))
    expect(counts).toHaveTextContent(di.totals.offerOnly.replace('{{value}}', '3'))
  })

  it('WHEN "also use as the part\'s price" is ticked THEN the option changes and asks for a new dry run', async () => {
    await changeUiLanguage('de')
    const label = deSettings.dataImport.mapping.options.useAsPartPrice
    const onOptionsChange = renderSupplierStep({}, {})
    expect(screen.queryByText(di.rerunRequired)).toBeNull()

    fireEvent.click(screen.getByRole('checkbox', { name: label }))

    expect(onOptionsChange).toHaveBeenCalledWith({ use_as_part_price: true })
    cleanup()
    renderSupplierStep({}, { use_as_part_price: true })
    expect(screen.getByText(di.rerunRequired)).toBeInTheDocument()
  })
})

describe('DataImportDryRunStep parts without a brand (AUT-4668)', () => {
  afterEach(cleanup)

  function renderConfirm(brandUnconfirmed: number | undefined, chosen: Record<string, unknown> = {}) {
    const onOptionsChange = vi.fn()
    const value = {
      ...job(0),
      entity_type: 'SUPPLIER_PRICE_LIST',
      totals: { rows: 2, create: 0, update: 0, skip: 2, error: 0, brand_unconfirmed: brandUnconfirmed },
    } as ImportJob
    const props = {
      job: value,
      entityType: 'SUPPLIER_PRICE_LIST',
      options: { ...DEFAULT_IMPORT_OPTIONS, ...chosen },
      onOptionsChange,
      dryRunStale: false,
      skippedColumns: [],
      priceJumps: { acceptAll: false, acceptedRowNumbers: [], flaggedCount: 0 },
      priceLosses: { acceptAll: false, acceptedRowNumbers: [] },
      rowFilter: 'ALL',
      rows: { items: [], isLoading: false, meta: undefined, totalPages: 1, page: 1 },
      thresholdPercent: 20,
      applyEnabled: true,
    } as unknown as DataImportDryRunStepProps
    render(<DataImportDryRunStep {...props} />)
    return onOptionsChange
  }

  it('WHEN parts have no brand THEN one checkbox confirms the brand for all of them', async () => {
    await changeUiLanguage('de')
    const onOptionsChange = renderConfirm(2)

    fireEvent.click(screen.getByRole('checkbox', { name: di.confirmBrandCount.replace('{{value}}', '2') }))

    expect(onOptionsChange).toHaveBeenCalledWith({ confirm_unbranded_brand: true })
    cleanup()
    renderConfirm(0, { confirm_unbranded_brand: true })
    expect(screen.getByRole('checkbox', { name: di.confirmBrand })).toBeChecked()
    expect(screen.getByText(di.rerunRequired)).toBeInTheDocument()
  })

  it('WHEN every part has a brand THEN no confirmation is offered', async () => {
    await changeUiLanguage('de')
    renderConfirm(undefined)

    expect(screen.queryByRole('checkbox', { name: di.confirmBrand })).toBeNull()
  })
})

describe('DataImportDryRunStep opening stock of another date (AUT-4482)', () => {
  afterEach(cleanup)

  function renderTotals(totals: Partial<ImportJob['totals']>) {
    const value = job(2)
    return render(<DataImportDryRunTotalsBadges job={{ ...value, totals: { ...value.totals, ...totals } }} />)
  }

  it.each([
    ['de', 'Anfangsbestand vom 2026-03-01 vorhanden. Zeilen: 2'],
    ['en', 'Opening stock of 2026-03-01 exists. Rows: 2'],
  ] as const)('WHEN rows are refused for an earlier opening THEN the summary names its date in %s', async (locale, text) => {
    await changeUiLanguage(locale)
    renderTotals({ opening_other_date: { rows: 2, cutover_dates: ['2026-03-01'] } })
    expect(screen.getByTestId('opening-other-date')).toHaveTextContent(text)
    await changeUiLanguage('de')
  })

  it.each([
    ['de', 'Gemeinsame E-Mail: 3'],
    ['en', 'Shared email: 3'],
  ] as const)('WHEN rows share an e-mail THEN the summary counts them in %s (AUT-4311)', async (locale, text) => {
    await changeUiLanguage(locale)
    renderTotals({ shared_email: 3 })
    expect(screen.getByText(text)).toBeInTheDocument()
    await changeUiLanguage('de')
  })

  it('WHEN no row shares an e-mail THEN the summary has no such badge (AUT-4311)', () => {
    renderTotals({ shared_email: 0 })
    expect(screen.queryByText(/Gemeinsame E-Mail/)).toBeNull()
  })

  it.each([
    ['de', 'Baujahr unbekannt: 2'],
    ['en', 'Year unknown: 2'],
  ] as const)('WHEN new vehicles have no model year THEN the summary counts them in %s (AUT-4306)', async (locale, text) => {
    await changeUiLanguage(locale)
    renderTotals({ unknown_year: 2 })
    expect(screen.getByText(text)).toBeInTheDocument()
    await changeUiLanguage('de')
  })

  it('WHEN every vehicle has a model year THEN the summary has no such badge (AUT-4306)', () => {
    renderTotals({})
    expect(screen.queryByText(/Baujahr unbekannt/)).toBeNull()
  })

  it('WHEN no row is refused for an earlier opening THEN the summary has no such line', () => {
    renderTotals({})
    expect(screen.queryByTestId('opening-other-date')).toBeNull()
  })
})
