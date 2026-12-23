import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deCommon from '../../../../../locales/de/common.json'
import { DataTableEmptyRow, InteractionErrorMarker, SubmitButtonPending } from './data-table-states'

afterEach(() => {
  cleanup()
})

describe('data-table-states ADR-0036 scenarios', () => {
  it('renders a visible error marker with retry and dismiss actions', () => {
    const onRetry = vi.fn()
    const onDismiss = vi.fn()
    render(
      <InteractionErrorMarker message="Speichern fehlgeschlagen." onRetry={onRetry} onDismiss={onDismiss} />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Speichern fehlgeschlagen.')
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.loading.retry }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.loading.dismiss }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('keeps the submit label visible while pending', () => {
    render(<SubmitButtonPending pending label="Speichern" />)
    expect(screen.getByRole('button', { name: 'Speichern' })).toHaveAttribute('aria-busy', 'true')
  })
})

describe('DataTableEmptyRow (AUT-2453)', () => {
  const emptyState = { message: 'Noch keine Fahrzeuge.', action: <button type="button">Anlegen</button> }
  const renderRow = (props: Partial<ComponentProps<typeof DataTableEmptyRow>>) =>
    render(
      <table>
        <tbody>
          <DataTableEmptyRow colSpan={1} fallbackMessage={deCommon.dataTable.noResults} columnFilters={[]} {...props} />
        </tbody>
      </table>,
    )

  it('shows a whenFiltered empty state during a search instead of the reset button (AUT-4021)', () => {
    renderRow({ emptyState: { ...emptyState, whenFiltered: true }, globalFilter: 'zzzz', onReset: vi.fn() })
    expect(screen.getByText('Noch keine Fahrzeuge.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anlegen' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deCommon.dataTable.resetFilters })).not.toBeInTheDocument()
  })

  it('offers the page action and no reset while there is no search or filter', () => {
    renderRow({ emptyState, onReset: vi.fn() })
    expect(screen.getByText('Noch keine Fahrzeuge.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anlegen' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deCommon.dataTable.resetFilters })).not.toBeInTheDocument()
  })

  it('names the searched term, offers reset and hides the create action', () => {
    const onReset = vi.fn()
    renderRow({ emptyState, globalFilter: 'zzzz', onReset })
    expect(screen.getByText('Keine Treffer für „zzzz“')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Anlegen' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.resetFilters }))
    expect(onReset).toHaveBeenCalledTimes(1)
  })
})
