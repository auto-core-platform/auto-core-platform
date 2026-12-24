import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ImportJob } from '@/api/imports'
import { changeUiLanguage } from '@/lib/i18n'
import deSettings from '../../../../../../locales/de/settings.json'

import { DataImportDryRunStep, type DataImportDryRunStepProps } from './data-import-dry-run-step'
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
    errorThreshold: 0,
    onErrorThresholdChange: vi.fn(),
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
