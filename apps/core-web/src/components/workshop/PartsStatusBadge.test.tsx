import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PartsStatusBadge } from './PartsStatusBadge'
import type { BoardOrder } from '@/api/workshop'

const line = { id: 'l1', type: 'PART', itemNo: 'OEL', description: 'Motoröl', quantity: 5, unitPrice: 1, partExecutionStatus: 'PENDING_PICK' }
const order = (patch: Partial<BoardOrder>) =>
  ({ id: 'o1', partsStatus: 'WAITING', partsAffectedLineItemIds: ['l1'], tasks: [{ id: 't', lineItems: [line] }], ...patch }) as unknown as BoardOrder

describe('PartsStatusBadge', () => {
  it('names parts, state and count and lists the lines', async () => {
    render(<PartsStatusBadge order={order({})} />)
    expect(screen.getByText('Teile: nicht kommissioniert (1)')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('parts-status-o1'))
    expect(await screen.findByText(/Motoröl/)).toBeInTheDocument()
  })

  it('shows "Teile: fehlen (1)" for a shortage', () => {
    render(<PartsStatusBadge order={order({ partsStatus: 'SHORTAGE' })} />)
    expect(screen.getByText('Teile: fehlen (1)')).toBeInTheDocument()
  })

  it('AUT-2522: renders no badge and no text when the parts are ready (the OK state needs no text)', () => {
    const { container } = render(<PartsStatusBadge order={order({ partsStatus: 'READY', partsAffectedLineItemIds: [] })} />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText('Teile: bereit')).not.toBeInTheDocument()
  })

  it('renders nothing without parts', () => {
    const { container } = render(<PartsStatusBadge order={order({ partsStatus: 'NO_PARTS' })} />)
    expect(container).toBeEmptyDOMElement()
  })
})
