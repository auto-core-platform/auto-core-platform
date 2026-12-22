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

describe('DataImportDryRunRows shared email (AUT-3476)', () => {
  it('shows old and new name of a renamed customer and no choice', () => {
    renderRows('CUSTOMER', [row(1, { name_change: { from: 'Anna Mayr', to: 'Anne Mayr' } })])
    expect(screen.getByTestId('dry-run-name-change-1').textContent).toContain('Anna Mayr → Anne Mayr')
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('shows nothing extra for a row without a shared email or rename', () => {
    renderRows('CUSTOMER', [row(1, {})])
    expect(screen.queryByTestId('dry-run-email-match-1')).toBeNull()
    expect(screen.queryByTestId('dry-run-name-change-1')).toBeNull()
  })
})
