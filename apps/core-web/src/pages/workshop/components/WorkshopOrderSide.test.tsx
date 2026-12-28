import { cleanup, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { LoanerCard, MoreDetails } from './WorkshopOrderSide'

const checkIn = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('@/api/workshop-check-in', () => ({ useWorkshopCheckIn: () => ({ data: checkIn.data }) }))
vi.mock('./OrderAppointmentField', () => ({ OrderAppointmentField: () => null }))
vi.mock('./OrderIntakeHistory', () => ({ OrderIntakeHistory: () => null }))
vi.mock('./OrderLoanerActions', () => ({ OrderLoanerActions: () => null }))

registerGermanUiForTests()
afterEach(() => {
  cleanup()
  checkIn.data = undefined
})

const base = { id: 'o1', status: 'IN_PROGRESS', customer: null, vehicle: { id: 'v1', vin: 'TESTVIN0000000001' } } as unknown as WorkshopOrder

function renderDetails(order: Partial<WorkshopOrder> = {}) {
  renderWithQueryClient(
    <MemoryRouter>
      <MoreDetails order={{ ...base, ...order }} schedule={{} as never} />
    </MemoryRouter>,
  )
}

describe('side of the work order', () => {
  it('shows the loaner with its state, its day and a link to it', () => {
    const loanerBooking = {
      id: 'lb1',
      status: 'HANDED_OVER',
      plannedFrom: '2026-12-15T08:00:00.000Z',
      plannedTo: '2026-12-16T17:00:00.000Z',
      loanerVehicleId: 'lv1',
      displayName: 'VW Polo',
      vehiclePlate: 'W-ERS 12',
    } as WorkshopOrder['loanerBooking']
    renderWithQueryClient(
      <MemoryRouter>
        <LoanerCard order={{ ...base, loanerBooking }} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /VW Polo · W-ERS 12 · bis/ })).toHaveAttribute('href', '/workshop/loaner-vehicles?vehicle=lv1')
    expect(screen.getByText('Übergeben')).toBeInTheDocument()
  })

  it('says since when the car is in the house once the check-in is completed', () => {
    checkIn.data = { status: 'COMPLETED', completed_at: '2026-12-16T07:45:00.000Z' }
    renderDetails()
    expect(screen.getByTestId('order-in-house-since')).toHaveTextContent(/16\.12\.2026/)
    cleanup()
    checkIn.data = { status: 'DRAFT', completed_at: null }
    renderDetails()
    expect(screen.queryByTestId('order-in-house-since')).not.toBeInTheDocument()
  })

  it('shows the number of the old system on an imported order only', () => {
    renderDetails({ legacy_ids: [{ source_system: 'synthetic-import', external_id: 'OLD-W01' }] })
    expect(screen.getByText('Alte Auftragsnr.')).toBeInTheDocument()
    expect(screen.getByTestId('order-legacy-number')).toHaveTextContent('OLD-W01')
    cleanup()
    renderDetails()
    expect(screen.queryByTestId('order-legacy-number')).not.toBeInTheDocument()
  })
})
