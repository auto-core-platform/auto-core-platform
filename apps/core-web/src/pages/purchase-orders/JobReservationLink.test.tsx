import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { PurchaseOrderItem, PurchaseOrderJobReservation } from '@/api/types'
import { JobReservationLink, ReceiveTarget, receiveTargetOf } from './JobReservationLink'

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

describe('JobReservationLink', () => {
  afterEach(cleanup)

  it('shows order, plate and appointment with a link to the workshop order', () => {
    render(
      <MemoryRouter>
        <JobReservationLink job={job} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'WO-2026-0003' })).toHaveAttribute('href', '/workshop/orders/wo-3')
    expect(screen.getByTestId('job-reservation')).toHaveTextContent('für WO-2026-0003 · W-7741UA · Termin 09.12.')
  })

  it('names the job tote as receive target', () => {
    render(<ReceiveTarget item={item(job)} />)
    expect(screen.getByTestId('receive-target')).toHaveTextContent('→ Auftragskiste TOTE-003')
  })

  it.each([
    ['plain stock item', null],
    ['cancelled reservation', { ...job, status: 'CANCELLED' as const }],
    ['job without tote', { ...job, toteId: null, toteCode: null }],
  ])('targets the stock for a %s', (_name, reservation) => {
    expect(receiveTargetOf(item(reservation))).toEqual({ kind: 'stock' })
    render(<ReceiveTarget item={item(reservation)} />)
    expect(screen.getByTestId('receive-target')).toHaveTextContent('→ Lager')
  })
})
