import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ImportJob } from '@/api/imports'
import { changeUiLanguage } from '@/lib/i18n'
import deSettings from '../../../../../../locales/de/settings.json'
import enSettings from '../../../../../../locales/en/settings.json'

import { DataImportApplyButton } from './data-import-apply-button'
import { canApplyImport } from './import-wizard-logic'

const di = deSettings.dataImport.dryRun

function job(
  totals: { rows: number; create: number; error: number; skip?: number },
  overrides: Partial<ImportJob> = {},
): ImportJob {
  return {
    id: 'job-1',
    entity_type: 'CUSTOMER',
    status: 'DRY_RUN_DONE',
    options: {},
    totals: { update: 0, skip: 0, ...totals },
    stalled: false,
    ...overrides,
  } as ImportJob
}

function renderButton(value: ImportJob, state: { dryRunStale?: boolean; isApplying?: boolean; sameCustomerCount?: number } = {}) {
  const dryRunStale = state.dryRunStale ?? false
  const isApplying = state.isApplying ?? false
  const onApply = vi.fn()
  render(
    <DataImportApplyButton
      job={value}
      dryRunStale={dryRunStale}
      isApplying={isApplying}
      sameCustomerCount={state.sameCustomerCount ?? 0}
      applyEnabled={canApplyImport({ dryRunJob: value, dryRunStale, isApplying })}
      onApply={onApply}
    />,
  )
  return onApply
}

const importRows = (value: number, total: number) =>
  di.importRows.replace('{{value}}', String(value)).replace('{{total}}', String(total))

function expectBlocked(reason: string) {
  const button = screen.getByRole('button', { name: di.applyImport })
  expect(button).toBeDisabled()
  const line = screen.getByTestId('disabled-reason')
  expect(line).toHaveTextContent(reason)
  expect(button).toHaveAttribute('aria-describedby', line.id)
}

describe('DataImportApplyButton (AUT-3484)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  it('WHEN no row has an error THEN the button is the plain apply button', () => {
    renderButton(job({ rows: 4, create: 4, error: 0 }))

    expect(screen.getByRole('button', { name: di.applyImport })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('WHEN two of four rows have errors THEN the button names the rows it imports and is enabled', () => {
    const onApply = renderButton(job({ rows: 4, create: 2, error: 2 }))

    fireEvent.click(screen.getByRole('button', { name: importRows(2, 4) }))

    expect(onApply).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('WHEN a row is merged into an existing customer without updates THEN the count leaves it out', () => {
    renderButton(job({ rows: 4, create: 2, error: 2 }), { sameCustomerCount: 1 })

    expect(screen.getByRole('button', { name: importRows(1, 4) })).toBeEnabled()
  })

  it('WHEN every row has an error THEN the button is locked with the reason', () => {
    renderButton(job({ rows: 3, create: 0, error: 3 }))

    expectBlocked(di.applyBlocked.noValidRows)
  })

  it('WHEN the dry run is stale THEN the reason asks for a new dry run', () => {
    renderButton(job({ rows: 3, create: 3, error: 0 }), { dryRunStale: true })

    expectBlocked(di.applyBlocked.rerun)
  })

  it('WHEN the apply request is running THEN the reason says so', () => {
    renderButton(job({ rows: 3, create: 3, error: 0 }), { isApplying: true })

    expectBlocked(di.applyBlocked.running)
  })

  it.each([
    ['applied', { status: 'APPLIED' as const }],
    ['applying in the background', { status: 'APPLYING' as const }],
  ])('WHEN the job is %s THEN there is no apply button', (_name, overrides) => {
    renderButton(job({ rows: 3, create: 3, error: 0 }, overrides))

    expect(screen.queryByRole('button')).toBeNull()
  })

  it.each([
    ['applied with technical errors', { status: 'APPLIED' as const, options: { technical_error_rows: 1 } }],
    ['stalled while applying', { status: 'APPLYING' as const, stalled: true }],
  ])('WHEN the job is %s THEN apply stays available for the retry', (_name, overrides) => {
    renderButton(job({ rows: 3, create: 2, error: 1 }, overrides))

    expect(screen.getByRole('button', { name: di.applyImport })).toBeEnabled()
  })

  it('WHEN the UI is English THEN the label and reason are English', async () => {
    await changeUiLanguage('en')
    renderButton(job({ rows: 4, create: 2, error: 2 }))
    const en = enSettings.dataImport.dryRun

    expect(screen.getByRole('button', { name: en.importRows.replace('{{value}}', '2').replace('{{total}}', '4') })).toBeEnabled()
    cleanup()
    renderButton(job({ rows: 2, create: 0, error: 2 }))
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(en.applyBlocked.noValidRows)
  })
})
