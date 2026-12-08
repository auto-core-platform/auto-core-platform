import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { DataTableStatusQuickFilter } from './data-table-status-quick-filter'

registerGermanUiForTests()

const STATUSES = ['DRAFT', 'FINALIZED', 'VOID'] as const
const LABELS = { DRAFT: 'Entwurf', FINALIZED: 'Abgeschlossen', VOID: 'Ungültig' }

describe('DataTableStatusQuickFilter', () => {
  afterEach(cleanup)

  it.each(STATUSES)('WHEN %s is clicked THEN onChange gets it; clicking the active one clears it', (status) => {
    const onChange = vi.fn()
    const { rerender } = render(<DataTableStatusQuickFilter statuses={STATUSES} active={undefined} onChange={onChange} />)

    fireEvent.click(screen.getByTestId(`status-quick-filter-${status}`))
    expect(onChange).toHaveBeenLastCalledWith(status)

    rerender(<DataTableStatusQuickFilter statuses={STATUSES} active={status} onChange={onChange} />)
    expect(screen.getByTestId(`status-quick-filter-${status}`)).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId(`status-quick-filter-${status}`))
    expect(onChange).toHaveBeenLastCalledWith(undefined)
  })

  it.each(STATUSES)('WHEN a count is given for %s THEN the label carries it; without a count only the label shows', (status) => {
    const { rerender } = render(
      <DataTableStatusQuickFilter statuses={STATUSES} active={undefined} counts={{ [status]: 3 }} onChange={vi.fn()} />,
    )
    expect(screen.getByTestId(`status-quick-filter-${status}`)).toHaveTextContent(`${LABELS[status]} (3)`)

    rerender(<DataTableStatusQuickFilter statuses={STATUSES} active={undefined} onChange={vi.fn()} />)
    expect(screen.getByTestId(`status-quick-filter-${status}`)).toHaveTextContent(new RegExp(`^${LABELS[status]}$`))
  })
})
