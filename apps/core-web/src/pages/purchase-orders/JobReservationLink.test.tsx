import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { PurchaseOrderItem, PurchaseOrderJobReservation } from '@/api/types'
import { ReceiveTarget, receiveTargetOf } from './JobReservationLink'

registerGermanUiForTests()

const job: PurchaseOrderJobReservation = {
  status: 'ORDERED',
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
})
