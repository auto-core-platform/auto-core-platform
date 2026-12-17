import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { OrderCheckInOpenBadge } from './OrderCheckInOpenBadge'
import * as api from '@/api/workshop-check-in'

vi.mock('@/api/workshop-check-in')
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

function mockQuery(value: { isSuccess: boolean; data: { status: string } | null | undefined }) {
  ;(api.useWorkshopCheckIn as unknown as ReturnType<typeof vi.fn>).mockReturnValue(value)
}

describe('OrderCheckInOpenBadge (AUT-1952)', () => {
  it('shows the marker while the check-in is a draft and links to the check-in (AUT-2719)', () => {
    mockQuery({ isSuccess: true, data: { status: 'DRAFT' } })
    render(<MemoryRouter><OrderCheckInOpenBadge orderId="o1" checkInHref="/workshop/orders/o1/check-in" /></MemoryRouter>)
    expect(screen.getByTestId('order-check-in-open')).toHaveTextContent('orderHeader.checkIn.label')
    expect(screen.getByTestId('order-check-in-open')).toHaveTextContent('orderHeader.checkIn.open')
    expect(screen.getByRole('link', { name: 'orderHeader.checkIn.continue' })).toHaveAttribute('href', '/workshop/orders/o1/check-in')
  })
  it('shows the marker when no check-in exists yet', () => {
    mockQuery({ isSuccess: true, data: null })
    render(<MemoryRouter><OrderCheckInOpenBadge orderId="o1" checkInHref="/workshop/orders/o1/check-in" /></MemoryRouter>)
    expect(screen.getByTestId('order-check-in-open')).toHaveTextContent('orderHeader.checkIn.open')
  })
  it('is hidden once completed or when disabled', () => {
    mockQuery({ isSuccess: true, data: { status: 'COMPLETED' } })
    const { rerender } = render(<MemoryRouter><OrderCheckInOpenBadge orderId="o1" checkInHref="/workshop/orders/o1/check-in" /></MemoryRouter>)
    expect(screen.queryByTestId('order-check-in-open')).toBeNull()
    mockQuery({ isSuccess: true, data: { status: 'DRAFT' } })
    rerender(<MemoryRouter><OrderCheckInOpenBadge orderId="o1" checkInHref={null} /></MemoryRouter>)
    expect(screen.queryByTestId('order-check-in-open')).toBeNull()
  })
})
