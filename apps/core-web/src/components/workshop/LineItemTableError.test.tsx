import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { detectLineEdit, markTaskLineItemEdit, setTaskLineItemError } from '@/lib/task-line-item-errors'
import { LineItemTableError } from './useLineItemFieldError'

describe('LineItemTableError', () => {
  afterEach(() => {
    cleanup()
    setTaskLineItemError('t1', null)
    markTaskLineItemEdit('t1', null)
  })

  it('shows a rejected save that belongs to no field', () => {
    render(<LineItemTableError taskId='t1' />)
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => setTaskLineItemError('t1', 'Ungültige Positionen.'))
    expect(screen.getByRole('alert')).toHaveTextContent('Ungültige Positionen.')
  })

  it('stays hidden when the error is shown at the edited field', () => {
    markTaskLineItemEdit('t1', { id: 'l1', field: 'qty' })
    render(<LineItemTableError taskId='t1' />)
    act(() => setTaskLineItemError('t1', 'Ungültige Positionen.'))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('detectLineEdit', () => {
  const line = (qty: number, unitPrice = 1) => ({ id: 'l1', qty, unitPrice })

  it('finds the changed field of an existing line', () => {
    expect(detectLineEdit([line(1)], [line(2)])).toEqual({ id: 'l1', field: 'qty' })
    expect(detectLineEdit([line(1)], [line(1, 5)])).toEqual({ id: 'l1', field: 'unitPrice' })
  })

  it('returns null for an added or removed line', () => {
    expect(detectLineEdit([line(1)], [line(1), { ...line(1), id: 'l2' }])).toBeNull()
    expect(detectLineEdit([line(1)], [])).toBeNull()
  })
})
