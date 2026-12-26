import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { storedBringFields } from '@/features/workshop/bring-time/bring-fields'
import { OrderMoveAppointment } from './OrderMoveAppointment'

const mocks = vi.hoisted(() => ({ onMoved: undefined as undefined | ((...args: unknown[]) => void) }))

vi.mock('@/components/workshop/reschedule/MoveAppointmentDialog', () => ({
  MoveAppointmentDialog: (props: { target: { bring?: unknown } | null; onMoved: (...args: unknown[]) => void }) => {
    mocks.onMoved = props.target ? (...args) => props.onMoved(props.target, ...args) : undefined
    return props.target ? <output>{JSON.stringify(props.target.bring)}</output> : null
  },
}))
vi.mock('@/components/workshop/planner/PlannerRescheduleNoticeDialog', () => ({
  PlannerRescheduleNoticeDialog: ({ target }: { target: unknown }) => (target ? <p>notice</p> : null),
}))

const START = '2027-01-12T10:00:00.000Z'
const BRING = '2027-01-12T07:00:00.000Z'

function openDialog() {
  const target = {
    orderId: 'order-1',
    orderNumber: 'WO-1',
    status: 'SCHEDULED' as const,
    bayId: 'bay-1',
    mechanicId: null,
    mechanicName: null,
    startIso: START,
    endIso: '2027-01-12T11:00:00.000Z',
    customerName: 'Susi Sorglos',
    bring: storedBringFields({ bring_at: BRING, customer_waits: false, key_drop: true }, START),
  }
  render(<OrderMoveAppointment target={target} />, { wrapper: MemoryRouter })
  fireEvent.click(screen.getByTestId('order-move-trigger'))
}

const move = (bringAt: string) =>
  act(async () => mocks.onMoved?.({ startAt: '2027-01-12T12:00:00.000Z' }, { bring_at: bringAt }))

describe('OrderMoveAppointment bring time (AUT-4622)', () => {
  it('starts from the stored bring time and marks', () => {
    openDialog()
    expect(screen.getByRole('status')).toHaveTextContent(`{"bringAt":"${BRING}","customerWaits":false,"keyDrop":true}`)
  })

  it('offers no customer notice while the bring time stays', async () => {
    openDialog()
    await move(BRING)
    expect(screen.queryByText('notice')).not.toBeInTheDocument()
  })

  it('offers it when the bring time moved', async () => {
    openDialog()
    await move('2027-01-12T09:00:00.000Z')
    expect(screen.getByText('notice')).toBeInTheDocument()
  })
})
