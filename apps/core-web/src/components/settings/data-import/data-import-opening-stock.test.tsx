import { cleanup, fireEvent, render, renderHook, act, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ImportJob } from '@/api/imports'
import { changeUiLanguage } from '@/lib/i18n'
import deSettings from '../../../../../../locales/de/settings.json'
import enSettings from '../../../../../../locales/en/settings.json'
import deErrors from '../../../../../../locales/de/errors.json'
import enErrors from '../../../../../../locales/en/errors.json'

import { DataImportDryRunRows } from './data-import-dry-run-rows'
import { DataImportDryRunTotalsBadges } from './data-import-dry-run-step-panels'
import { DataImportMappingStep, type DataImportMappingStepProps } from './data-import-mapping-step'
import { DEFAULT_IMPORT_OPTIONS, isDryRunStale } from './import-wizard-logic'
import { useImportWizardState } from './use-import-wizard-state'

const runName = deSettings.dataImport.mapping.runDryRun
const options = deSettings.dataImport.mapping.options

function job(overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: 'job-1',
    entity_type: 'STOCK_OPENING_BALANCE',
    source_system: 'legacy',
    file_name: 'stock.csv',
    file_sha256: 'abc',
    status: 'DRY_RUN_DONE',
    mapping: {},
    options: { cutover_date: '2026-12-31' },
    totals: { rows: 1, create: 1, update: 0, skip: 0, error: 0 },
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    applied_at: null,
    stalled: false,
    recovery_hint: null,
    ...overrides,
  } as ImportJob
}

function renderStep(overrides: Partial<DataImportMappingStepProps> = {}) {
  const onOptionsChange = vi.fn()
  const props = {
    entityType: 'STOCK_OPENING_BALANCE',
    fields: [],
    mapping: {},
    csvHeaders: [],
    previewRows: [],
    skippedColumns: [],
    options: DEFAULT_IMPORT_OPTIONS,
    missingRequired: [],
    profiles: [],
    profileName: '',
    canRunDryRun: true,
    isDryRunPending: false,
    uploadProgressPercent: null,
    numberFormat: { question: null, isUnanswered: false, choose: vi.fn() },
    onOptionsChange,
    ...overrides,
  } as unknown as DataImportMappingStepProps
  render(<DataImportMappingStep {...props} />)
  return onOptionsChange
}

const dateInput = () => screen.getByRole('textbox', { name: `${options.cutoverDate} *` })
const runButton = () => screen.getByRole('button', { name: runName })

describe('opening stock in the import wizard (AUT-4307)', () => {
  afterEach(async () => {
    cleanup()
    await changeUiLanguage('de')
  })

  it('WHEN no cutover date is entered THEN the dry run is disabled with a reason', async () => {
    await changeUiLanguage('de')
    renderStep()

    expect(dateInput()).toHaveAttribute('required')
    expect(runButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(options.cutoverDateReason)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('WHEN a date is typed THEN it is taken over as an ISO option', async () => {
    await changeUiLanguage('de')
    const onOptionsChange = renderStep()

    fireEvent.change(dateInput(), { target: { value: '31.12.2026' } })

    expect(onOptionsChange).toHaveBeenLastCalledWith({ cutover_date: '2026-12-31' })
  })

  it('WHEN a chosen date is overwritten with a day that does not exist THEN the dry run is disabled', async () => {
    await changeUiLanguage('de')
    renderStep({ options: { ...DEFAULT_IMPORT_OPTIONS, cutover_date: '2026-12-31' } })
    expect(runButton()).toBeEnabled()

    fireEvent.change(dateInput(), { target: { value: '31.11.2026' } })

    expect(runButton()).toBeDisabled()
  })

  it('WHEN another data type is mapped THEN no date is asked for', async () => {
    await changeUiLanguage('de')
    renderStep({ entityType: 'PART' })

    expect(screen.queryByText(`${options.cutoverDate} *`)).not.toBeInTheDocument()
    expect(runButton()).toBeEnabled()
  })

  it.each([
    ['de', 'Bestandswert: € 1.234,50'],
    ['en', enSettings.dataImport.dryRun.totals.stockValue.replace('{{value}}', '')],
  ] as const)('WHEN the dry run values the file THEN the total stock value shows in %s', async (locale, text) => {
    await changeUiLanguage(locale)
    const value = job()
    render(
      <DataImportDryRunTotalsBadges
        job={{ ...value, totals: { ...value.totals, stock_value: { total: '1234.50', control: null, difference: null } } }}
      />,
    )

    expect(screen.getByTestId('opening-stock-value').textContent?.replace(/\u00a0/g, ' ')).toContain(text)
  })

  it('WHEN the dry run is shown THEN the cutover date to be posted is named', () => {
    const value = job()
    render(
      <DataImportDryRunTotalsBadges
        job={{ ...value, totals: { ...value.totals, stock_value: { total: '1.00', control: null, difference: null } } }}
      />,
    )

    expect(screen.getByText('Stichtag: 31.12.2026')).toBeInTheDocument()
  })

  it.each([
    ['de', deErrors],
    ['en', enErrors],
  ] as const)('WHEN a row names an unknown site THEN the refusal says so in %s', async (locale, errors) => {
    await changeUiLanguage(locale)
    render(
      <DataImportDryRunRows
        rows={[
          {
            row_no: 1,
            action: 'ERROR',
            external_id: 'S-1',
            entity_id: null,
            errors: [{ code: 'IMPORT_PART_SITE_UNKNOWN_SITE', field: 'site_code' }],
            warnings: [],
            normalized: null,
          } as never,
        ]}
        isLoading={false}
        entityType="STOCK_OPENING_BALANCE"
        thresholdPercent={10}
        acceptAllPriceJumps={false}
        acceptedRowNumbers={[]}
        onToggleRowAcceptance={() => undefined}
      />,
    )

    expect(document.body.textContent).toContain(errors.codes.IMPORT_PART_SITE_UNKNOWN_SITE)
  })

  it('WHEN a job has no stock value THEN no value line shows', () => {
    render(<DataImportDryRunTotalsBadges job={job()} />)

    expect(screen.queryByTestId('opening-stock-value')).not.toBeInTheDocument()
  })

  const stale = (cutover_date: string | undefined) =>
    isDryRunStale({
      dryRunJob: job(),
      mapping: {},
      options: { ...DEFAULT_IMPORT_OPTIONS, cutover_date },
      fileFingerprint: 'abc',
    })

  it('WHEN the date is changed and changed back THEN the dry run is stale only in between', () => {
    expect(stale('2026-12-31')).toBe(false)
    expect(stale('2026-12-30')).toBe(true)
    expect(stale(undefined)).toBe(true)
    expect(stale('2026-12-31')).toBe(false)
  })

  it('WHEN a saved opening stock job is opened THEN its date is restored', () => {
    const { result } = renderHook(() => useImportWizardState({ initialEntityType: 'STOCK_OPENING_BALANCE' }))

    act(() => result.current.hydrateFromJob(job()))

    expect(result.current.options.cutover_date).toBe('2026-12-31')
    expect(result.current.dryRunStale).toBe(false)
  })

  it('WHEN a job of another type carries a manifest date THEN it is not restored', () => {
    const { result } = renderHook(() => useImportWizardState({ initialEntityType: 'CUSTOMER' }))

    act(() => result.current.hydrateFromJob(job({ entity_type: 'CUSTOMER' })))

    expect(result.current.options.cutover_date).toBeUndefined()
  })
})
