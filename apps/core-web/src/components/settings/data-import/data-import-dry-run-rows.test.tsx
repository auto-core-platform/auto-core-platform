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

describe('DataImportDryRunRows after an aborted import (AUT-3479)', () => {
  const rows = [
    { ...row(1, null), entity_id: 'vehicle-1' },
    row(2, null),
    { ...row(3, null), action: 'UPDATE', entity_id: 'vehicle-3' },
  ] as unknown as ImportJobRow[]

  function renderVehicleRows(markCreated: boolean) {
    render(
      <DataImportDryRunRows
        rows={rows}
        isLoading={false}
        entityType="VEHICLE"
        thresholdPercent={10}
        acceptAllPriceJumps={false}
        acceptedRowNumbers={[]}
        onToggleRowAcceptance={() => undefined}
        markCreated={markCreated}
      />,
    )
  }

  it('marks which planned new records were written', () => {
    renderVehicleRows(true)
    expect(screen.getByTestId('import-row-state-1').textContent).toBe('Angelegt')
    expect(screen.getByTestId('import-row-state-2').textContent).toBe('Nicht angelegt')
    expect(screen.queryByTestId('import-row-state-3')).toBeNull()
  })

  it('marks nothing outside an aborted import', () => {
    renderVehicleRows(false)
    expect(screen.queryByTestId('import-row-state-1')).toBeNull()
  })
})
