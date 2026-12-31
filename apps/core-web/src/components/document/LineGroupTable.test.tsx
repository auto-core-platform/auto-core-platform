import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { LineGroupTable, type LineGroupColumn } from './LineGroupTable'

afterEach(cleanup)

type Row = { id: string; title: string; hours: string; net: string }
const ROWS: Row[] = [
  { id: 'a', title: 'Ölwechsel', hours: '1,00 Std.', net: '90,00 €' },
  { id: 'b', title: 'Bremsen', hours: '2,50 Std.', net: '240,00 €' },
]
const COLUMNS: LineGroupColumn<Row>[] = [
  {
    id: 'task',
    header: 'Aufgabe',
    mobileArea: 'title',
    cell: (row, state) => (
      <button type="button" aria-expanded={state.expanded} aria-controls={state.detailId} onClick={state.toggle}>
        {row.title}
      </button>
    ),
  },
  { id: 'hours', header: 'Soll-Zeit', className: 'w-24', cell: (row) => row.hours },
  { id: 'net', header: 'Netto', align: 'end', mobileArea: 'amount', className: 'w-28', cell: (row) => row.net },
]

function Harness({ detail = true }: { detail?: boolean }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  return (
    <LineGroupTable
      columns={COLUMNS}
      rows={ROWS}
      getRowId={(row) => row.id}
      label="Aufgaben"
      expandedRowId={expanded}
      onExpandedRowIdChange={setExpanded}
      renderDetail={detail ? (row) => <p>Details {row.title}</p> : undefined}
      getRowProps={(row) => ({ 'data-row-id': row.id })}
      emptyState={<p>Keine Aufgaben</p>}
    />
  )
}

describe('LineGroupTable', () => {
  it('is a table with column headers and one cell per column and row', () => {
    render(<Harness />)
    const table = screen.getByRole('table', { name: 'Aufgaben' })
    expect(within(table).getAllByRole('columnheader').map((el) => el.textContent)).toEqual(['Aufgabe', 'Soll-Zeit', 'Netto'])
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(within(rows[2]).getAllByRole('cell').map((el) => el.textContent)).toEqual(['Bremsen', '2,50 Std.', '240,00 €'])
  })

  it('expands one row at a time with aria-expanded, and shows its detail', () => {
    render(<Harness />)
    const first = screen.getByRole('button', { name: 'Ölwechsel' })
    const second = screen.getByRole('button', { name: 'Bremsen' })
    expect(first).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(first)
    expect(first).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Details Ölwechsel')).toBeInTheDocument()
    expect(first.getAttribute('aria-controls')).toBe(screen.getByText('Details Ölwechsel').closest('td')!.id)
    fireEvent.click(second)
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Details Ölwechsel')).toBeNull()
    expect(screen.getByText('Details Bremsen')).toBeInTheDocument()
    fireEvent.click(second)
    expect(screen.queryByText('Details Bremsen')).toBeNull()
  })

  it('puts the row attributes on the row group', () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'Bremsen' }).closest('tbody')).toHaveAttribute('data-row-id', 'b')
  })

  it('renders the empty state without rows', () => {
    render(
      <LineGroupTable columns={COLUMNS} rows={[]} getRowId={(row: Row) => row.id} label="Aufgaben" expandedRowId={null} onExpandedRowIdChange={() => undefined} emptyState={<p>Keine Aufgaben</p>} />,
    )
    expect(screen.getByText('Keine Aufgaben')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('becomes stacked cards where the list is too narrow for the table, without horizontal scrolling', () => {
    render(<Harness />)
    const table = screen.getByRole('table', { name: 'Aufgaben' })
    expect(screen.getByTestId('line-group-table')).toHaveClass('@container/lines')
    expect(table.className).toContain('block')
    expect(table.className).toContain('@min-[51.75rem]/lines:table')
    expect(table.querySelector('thead')!.className).toContain('sr-only')
    // Title and amount on top (a line break before the rest), meta cells carry their column label as prefix.
    const cells = screen.getByRole('button', { name: 'Ölwechsel' }).closest('tr')!.querySelectorAll('td')
    expect(cells[1]).toHaveAttribute('data-label', 'Soll-Zeit')
    expect(cells[1].className).toContain('before:content-[attr(data-label)')
    expect(cells[1].className).toContain('order-2')
    expect(cells[2].className).not.toContain('order-2')
    expect(screen.getByTestId('line-group-table').innerHTML).not.toContain('overflow-x')
  })

  it('does not toggle without a detail renderer', () => {
    render(<Harness detail={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ölwechsel' }))
    expect(screen.getByRole('button', { name: 'Ölwechsel' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByText('1,00 Std.'))
    expect(screen.getByRole('button', { name: 'Ölwechsel' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('toggles a row from a click anywhere on its summary, but not from a click in its detail', () => {
    render(<Harness />)
    const first = screen.getByRole('button', { name: 'Ölwechsel' })
    fireEvent.click(screen.getByText('1,00 Std.'))
    expect(first).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByText('Details Ölwechsel'))
    expect(first).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByText('90,00 €'))
    expect(first).toHaveAttribute('aria-expanded', 'false')
  })
})
