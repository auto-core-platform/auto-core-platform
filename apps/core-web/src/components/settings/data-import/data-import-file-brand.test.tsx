import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { changeUiLanguage } from '@/lib/i18n'
import deSettings from '../../../../../../locales/de/settings.json'
import enSettings from '../../../../../../locales/en/settings.json'

import { DataImportMappingStep, type DataImportMappingStepProps } from './data-import-mapping-step'
import { DEFAULT_IMPORT_OPTIONS, isDryRunStale } from './import-wizard-logic'
import type { ImportJob } from '@/api/imports'

vi.mock('@/api/brands', () => ({
  useBrands: () => ({ data: [{ id: 9, name: 'Alle-Marke' }] }),
}))

const options = deSettings.dataImport.mapping.options
const runName = deSettings.dataImport.mapping.runDryRun
const TWO = [
  { id: 1, name: 'Audi' },
  { id: 2, name: 'BMW' },
]

function renderStep(overrides: Partial<DataImportMappingStepProps> = {}) {
  const onOptionsChange = vi.fn()
  const props = {
    entityType: 'SUPPLIER_PRICE_LIST',
    fields: [],
    mapping: {},
    csvHeaders: [],
    previewRows: [],
    skippedColumns: [],
    options: DEFAULT_IMPORT_OPTIONS,
    supplierBrands: TWO,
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

const brandSelect = () => screen.queryByRole('combobox', { name: options.fileBrand })

describe('options for existing records', () => {
  afterEach(cleanup)

  it.each([
    'PART_SITE_SETTING',
    'PART_SITE_HISTORY',
    'PART_SITE_MONTHLY_QUANTITY',
  ] as const)('WHEN %s is imported THEN the two options without effect are not offered', async (entityType) => {
    await changeUiLanguage('de')
    renderStep({ entityType })

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('WHEN parts are imported THEN both options are offered', async () => {
    await changeUiLanguage('de')
    renderStep({ entityType: 'PART' })

    expect(screen.getByRole('checkbox', { name: options.updateExisting })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: options.fillEmptyOnly })).toBeInTheDocument()
  })
})

describe('price list without a brand column (AUT-4668)', () => {
  afterEach(cleanup)

  it('WHEN the supplier has several brands and none is chosen THEN the dry run is disabled with a reason', async () => {
    await changeUiLanguage('de')
    renderStep()

    expect(brandSelect()).toHaveAttribute('aria-required', 'true')
    const run = screen.getByRole('button', { name: runName })
    expect(run).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(options.fileBrandReason)
    expect(run).toHaveAttribute('aria-describedby', 'import-dry-run-reason')
  })

  it('WHEN a brand is picked from the supplier THEN it becomes the option of the whole file', async () => {
    await changeUiLanguage('de')
    const onOptionsChange = renderStep()

    fireEvent.keyDown(brandSelect()!, { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('option', { name: 'BMW' }))

    expect(onOptionsChange).toHaveBeenCalledWith({ brand_id: 2 })
  })

  it('WHEN a brand is chosen, or the brand column is mapped, THEN the dry run is enabled', async () => {
    await changeUiLanguage('de')
    renderStep({ options: { ...DEFAULT_IMPORT_OPTIONS, brand_id: 2 } })
    expect(screen.getByRole('button', { name: runName })).toBeEnabled()
    cleanup()

    renderStep({ mapping: { brand: 'Marke' } })
    expect(brandSelect()).toBeNull()
    expect(screen.getByRole('button', { name: runName })).toBeEnabled()
  })

  it('WHEN the supplier has no brand THEN every parts brand is offered and none is required', async () => {
    await changeUiLanguage('en')
    renderStep({ supplierBrands: [] })

    const select = screen.getByRole('combobox', {
      name: enSettings.dataImport.mapping.options.fileBrand,
    })
    expect(select).toHaveAttribute('aria-required', 'false')
    fireEvent.keyDown(select, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: 'Alle-Marke' })).toBeInTheDocument()
  })

  it('WHEN the file brand changes after the dry run THEN the preview is stale', () => {
    const job = { file_sha256: 'abc', mapping: {}, options: { brand_id: 1 } } as unknown as ImportJob
    const stale = (brand_id: number) =>
      isDryRunStale({
        dryRunJob: job,
        mapping: {},
        options: { ...DEFAULT_IMPORT_OPTIONS, brand_id },
        fileFingerprint: 'abc',
      })

    expect([stale(1), stale(2)]).toEqual([false, true])
  })
})
