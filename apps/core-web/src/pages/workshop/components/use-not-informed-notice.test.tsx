import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { DocumentNotices } from '@/components/document/DocumentNotices'
import { useNotInformedNotice } from './use-not-informed-notice'

const mocks = vi.hoisted(() => ({ mayInform: true }))

vi.mock('@/access/use-access', () => ({ useAccess: () => null }))
vi.mock('@/features/actions/action-role-predicates', () => ({
  canInformRescheduledCustomer: () => mocks.mayInform,
}))
vi.mock('@/components/workshop/planner/PlannerRescheduleNoticeDialog', () => ({
  PlannerRescheduleNoticeDialog: ({ target }: { target: { orderNumber: string } | null }) =>
    target ? <p>dialog {target.orderNumber}</p> : null,
}))

function Notices({ status = 'SCHEDULED', marker = '2027-01-12T07:00:00.000Z' as string | null }) {
  const { notices, dialog } = useNotInformedNotice({
    id: 'order-1',
    order_number: 'WO-1',
    status,
    reschedule_notice_from_start_at: marker,
  } as unknown as WorkshopOrder)
  return (
    <>
      <DocumentNotices notices={notices} />
      {dialog}
    </>
  )
}

describe('useNotInformedNotice (AUT-4125)', () => {
  beforeEach(() => {
    mocks.mayInform = true
  })

  it('shows the open case and opens the dialog from it', () => {
    render(<Notices />)
    expect(screen.getByTestId('order-not-informed')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('dialog WO-1')).toBeInTheDocument()
  })

  it.each([
    ['nothing is open', { marker: null }],
    ['the work has started', { status: 'IN_PROGRESS' }],
  ])('shows nothing when %s', (_name, props) => {
    render(<Notices {...props} />)
    expect(screen.queryByTestId('order-not-informed')).not.toBeInTheDocument()
  })

  it('offers no step without the permission to update the order', () => {
    mocks.mayInform = false
    render(<Notices />)
    expect(screen.getByTestId('order-not-informed')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
