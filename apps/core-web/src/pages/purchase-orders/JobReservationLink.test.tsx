import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { PurchaseOrderItem, PurchaseOrderJobReservation } from '@/api/types'
import { MemoryRouter } from 'react-router-dom'
import { LineJobTarget, ReceiveTarget, receiveTargetOf } from './JobReservationLink'

registerGermanUiForTests()

const job: PurchaseOrderJobReservation = {
  status: 'ORDERED',
  outstandingQuantity: 4,
  workshopOrderId: 'wo-3',
  workshopOrderNumber: 'WO-2026-0003',
  plate: 'W-7741UA',
  scheduledStartAt: '2026-12-09T08:00:00.000Z',
  toteId: 'tote-3',
  toteCode: 'TOTE-003',
}
const item = (jobReservation: PurchaseOrderJobReservation | null) =>
  ({ id: 'i1', job_reservation: jobReservation }) as unknown as PurchaseOrderItem

describe('receive target', () => {
  afterEach(cleanup)

  it('names the job tote as receive target', () => {
    expect(receiveTargetOf(item(job))).toEqual({ kind: 'tote', code: 'TOTE-003' })
  })

  it('targets the stock for plain stock items and cancelled reservations', () => {
    expect(receiveTargetOf(item(null))).toEqual({ kind: 'stock' })
    expect(receiveTargetOf(item({ ...job, status: 'CANCELLED' }))).toEqual({ kind: 'stock' })
  })

  it('AUT-2644: names the target warehouse under a stock item', () => {
    render(<ReceiveTarget item={item(null)} warehouseName='Hauptlager' needsWarehouse={false} />)
    expect(screen.getByTestId('receive-target')).toHaveTextContent('→ Hauptlager')
  })

  it('AUT-2644: asks to choose a warehouse while several exist and none is chosen', () => {
    render(<ReceiveTarget item={item(null)} warehouseName={null} needsWarehouse />)
    expect(screen.getByTestId('receive-target')).toHaveTextContent('→ Lager wählen')
  })

  it('names nothing for a stock item while no warehouse is known and none is needed', () => {
    const { container } = render(<ReceiveTarget item={item(null)} warehouseName={null} needsWarehouse={false} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('AUT-2759: announces a free tote (else stock) instead of blocking when the job has no tote', () => {
    const noTote = item({ ...job, toteId: null, toteCode: null })
    expect(receiveTargetOf(noTote)).toEqual({ kind: 'no-tote' })
    render(<ReceiveTarget item={noTote} warehouseName='Hauptlager' needsWarehouse={false} />)
    expect(screen.getByTestId('receive-target')).toHaveTextContent('→ Freie Auftragskiste, sonst Lager')
    expect(screen.getByTestId('receive-target')).not.toHaveClass('text-destructive')
  })

  const raised = (change: Partial<PurchaseOrderJobReservation> = {}) =>
    ({ ...item({ ...job, ...change }), quantity: 10, quantity_received: 0 }) as PurchaseOrderItem
  const targetText = (value: PurchaseOrderItem, quantity?: number) => {
    cleanup()
    render(<ReceiveTarget item={value} quantity={quantity} warehouseName='Hauptlager' needsWarehouse={false} />)
    return screen.getByTestId('receive-target').textContent
  }

  it('AUT-3293: splits a raised line between the job tote and the warehouse', () => {
    expect(targetText(raised())).toBe('4 → Auftragskiste TOTE-003, 6 → Hauptlager')
    expect(targetText(raised(), 5)).toBe('4 → Auftragskiste TOTE-003, 1 → Hauptlager')
    expect(targetText(raised(), 3)).toBe('→ Auftragskiste TOTE-003')
    expect(targetText(raised({ toteId: null, toteCode: null }))).toBe('4 → Freie Auftragskiste, sonst Lager, 6 → Hauptlager')
  })

  it('AUT-3293: names only the warehouse once the job share has arrived', () => {
    expect(targetText(raised({ outstandingQuantity: 0 }))).toBe('→ Hauptlager')
  })

  const line = (status: PurchaseOrderJobReservation['status'], received = 0) =>
    ({ ...item({ ...job, status }), quantity: 2, quantity_received: received }) as PurchaseOrderItem
  const renderLine = (value: PurchaseOrderItem) =>
    render(
      <MemoryRouter>
        <LineJobTarget item={value} />
      </MemoryRouter>,
    )

  it('AUT-3284: names the job of a reserved line', () => {
    renderLine(line('ORDERED'))
    expect(screen.getByRole('link', { name: 'WO-2026-0003' })).toBeInTheDocument()
  })

  it('AUT-3284: says a released line goes to stock instead of naming the job', () => {
    renderLine(line('CANCELLED'))
    expect(screen.getByTestId('job-released')).toHaveTextContent('Nicht mehr für den Auftrag, kommt ins Lager')
    expect(screen.queryByTestId('job-reservation')).not.toBeInTheDocument()
    expect(screen.queryByText(/WO-2026-0003/)).not.toBeInTheDocument()
  })

  it('AUT-3284: says nothing about a released line that is fully received', () => {
    const { container } = renderLine(line('CANCELLED', 2))
    expect(container).toBeEmptyDOMElement()
  })
})
