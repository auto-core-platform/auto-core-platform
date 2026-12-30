import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { TyreSet } from '@/api/tyre-storage'
import { createTyreStorageListColumns } from './tyre-storage-list-columns'

function renderCell(
  columns: ReturnType<typeof createTyreStorageListColumns>,
  accessorKey: string,
  row: Partial<TyreSet>,
) {
  const column = columns.find((col) => 'accessorKey' in col && col.accessorKey === accessorKey)
  if (!column || typeof column.cell !== 'function') {
    throw new Error(`Column ${accessorKey} not found`)
  }
  const element = column.cell({ row: { original: row as TyreSet } } as never)
  return render(<>{element}</>)
}

describe('createTyreStorageListColumns', () => {
  const t = ((key: string) => key) as never

  it('includes phone and email columns only in due view', () => {
    const allColumns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all' })
    const dueColumns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'due' })
    const keys = (columns: ReturnType<typeof createTyreStorageListColumns>) =>
      columns
        .map((col) => ('accessorKey' in col ? col.accessorKey : undefined))
        .filter(Boolean)
    expect(keys(allColumns)).not.toContain('customerPhone')
    expect(keys(dueColumns)).toEqual(expect.arrayContaining(['customerPhone', 'customerEmail']))
    expect(dueColumns.length).toBe(allColumns.length + 2)
  })

  it('WHEN columns are built THEN label, phone and email have no sort and due view has none', () => {
    const sortable = (viewMode: 'all' | 'due') =>
      createTyreStorageListColumns({ t, emDash: '—', viewMode })
        .filter((col) => col.enableSorting !== false)
        .map((col) => ('accessorKey' in col ? col.accessorKey : undefined))
    expect(sortable('all')).toEqual([
      'number',
      'customerName',
      'vehiclePlate',
      'season',
      'status',
      'binLabel',
      'plannedSwapOn',
    ])
    expect(sortable('due')).toEqual([])
  })

  it('shows the TS number as its own column and next to the label on phones', () => {
    const columns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all' })
    const { unmount } = renderCell(columns, 'number', { number: 'TS-000042' })
    expect(screen.getByText('TS-000042')).toBeInTheDocument()
    unmount()
    renderCell(columns, 'label', { label: 'Winter', number: 'TS-000042' })
    expect(screen.getByText(/TS-000042/)).toHaveClass('2xl:hidden')
  })

  it('WHEN a set is prepared THEN the status cell adds the prepared badge (AUT-4198)', () => {
    const columns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all' })
    renderCell(columns, 'status', { status: 'IN_STORAGE', preparedSince: '2026-01-02T10:00:00Z' })
    expect(screen.getByText('tyreStorage.prepare.prepared')).toBeInTheDocument()
  })

  // AUT-1122 scenario 1
  it('shows locationCode · binLabel when a stored set has both', () => {
    const columns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all' })
    renderCell(columns, 'binLabel', {
      status: 'IN_STORAGE',
      locationCode: 'QA1130R-R01',
      binLabel: 'QA1130R-R01-A3',
      plannedSwapOn: null,
    })
    expect(screen.getByText('QA1130R-R01 · QA1130R-R01-A3')).toBeInTheDocument()
  })

  // AUT-1122 scenario 2
  it('shows locationCode instead of em-dash when a stored set has no bin', () => {
    const columns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all' })
    renderCell(columns, 'binLabel', {
      status: 'IN_STORAGE',
      locationCode: 'QA1130R-R02',
      binLabel: null,
      plannedSwapOn: null,
    })
    expect(screen.getByText('QA1130R-R02')).toBeInTheDocument()
    expect(screen.queryByText('—')).not.toBeInTheDocument()
  })

  it('shows em-dash when a set is not IN_STORAGE even if locationCode and binLabel exist', () => {
    const columns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all' })
    renderCell(columns, 'binLabel', {
      status: 'ON_VEHICLE',
      locationCode: 'QA1130R-R01',
      binLabel: 'QA1130R-R01-A3',
      plannedSwapOn: null,
    })
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.queryByText(/QA1130R-R01/)).not.toBeInTheDocument()
  })

  it('assigns mobile card slots for label, status, customer · plate, and Regal / Platz · swap date', () => {
    const columns = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all' })
    const metaByKey = Object.fromEntries(
      columns
        .filter((col): col is typeof col & { accessorKey: string } => 'accessorKey' in col)
        .map((col) => [col.accessorKey, (col.meta as { mobile?: string } | undefined)?.mobile]),
    )
    expect(metaByKey.label).toBe('title')
    expect(metaByKey.status).toBe('status')
    expect(metaByKey.customerName).toBe('subtitle')
    expect(metaByKey.binLabel).toBe('details')
  })

  it('WHEN built for a tablet THEN plate, customer and bin lead and season and swap date start hidden', () => {
    const keys = (tablet: boolean) =>
      createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all', tablet }).map((col) =>
        'accessorKey' in col ? String(col.accessorKey) : col.id,
      )
    expect(keys(true)).toEqual([
      'vehiclePlate',
      'customerName',
      'binLabel',
      'label',
      'number',
      'season',
      'status',
      'plannedSwapOn',
    ])
    expect(keys(false)[0]).toBe('label')
    const hidden = createTyreStorageListColumns({ t, emDash: '—', viewMode: 'all', tablet: true })
      .filter((col) => (col.meta as { hideOnTablet?: boolean } | undefined)?.hideOnTablet)
      .map((col) => ('accessorKey' in col ? col.accessorKey : col.id))
    expect(hidden).toEqual(['season', 'plannedSwapOn'])
  })
})
