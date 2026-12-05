import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { ImportJobRow } from '@/api/imports'

import { DataImportDryRunRows } from './data-import-dry-run-rows'

function row(rowNo: number, normalized: Record<string, unknown> | null): ImportJobRow {
  return {
    row_no: rowNo,
    action: 'CREATE',
    external_id: `ext-${rowNo}`,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized,
  } as unknown as ImportJobRow
}

function renderRows(entityType: 'LABOR_OPERATION' | 'CUSTOMER', rows: ImportJobRow[]) {
  render(
    <DataImportDryRunRows
      rows={rows}
      isLoading={false}
      entityType={entityType}
      thresholdPercent={10}
      acceptAllPriceJumps={false}
      acceptedRowNumbers={[]}
      onToggleRowAcceptance={() => undefined}
    />,
  )
}

describe('DataImportDryRunRows labor codes', () => {
  it('shows the prefixed code of make-scoped labor rows only', () => {
    renderRows('LABOR_OPERATION', [
      row(1, { make: 'Example Make', code: 'EX-A1' }),
      row(2, { code: 'AW-100' }),
    ])
    expect(screen.getByTestId('dry-run-code-1').textContent).toBe('EX-A1')
    expect(screen.queryByTestId('dry-run-code-2')).toBeNull()
  })

  it('shows no code for other entity types', () => {
    renderRows('CUSTOMER', [row(1, { make: 'Example Make', code: 'EX-A1' })])
    expect(screen.queryByTestId('dry-run-code-1')).toBeNull()
  })
})
