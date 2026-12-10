import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { OrderCheckInOpenBadge } from './OrderCheckInOpenBadge'
import * as api from '@/api/workshop-check-in'

vi.mock('@/api/workshop-check-in')
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }))

function mockQuery(value: { isSuccess: boolean; data: { status: string } | null | undefined }) {
  ;(api.useWorkshopCheckIn as unknown as ReturnType<typeof vi.fn>).mockReturnValue(value)
}

describe('OrderCheckInOpenBadge (AUT-1952)', () => {
  it('shows the marker while the check-in is a draft', () => {
    mockQuery({ isSuccess: true, data: { status: 'DRAFT' } })
    render(<OrderCheckInOpenBadge orderId="o1" enabled />)
    expect(screen.getByTestId('order-check-in-open')).toHaveTextContent('orderHeader.checkInOpen')
  })
  it('shows the marker when no check-in exists yet', () => {
    mockQuery({ isSuccess: true, data: null })
    render(<OrderCheckInOpenBadge orderId="o1" enabled />)
    expect(screen.getByTestId('order-check-in-open')).toHaveTextContent('orderHeader.checkInOpen')
  })
  it('is hidden once completed or when disabled', () => {
    mockQuery({ isSuccess: true, data: { status: 'COMPLETED' } })
    const { rerender } = render(<OrderCheckInOpenBadge orderId="o1" enabled />)
    expect(screen.queryByTestId('order-check-in-open')).toBeNull()
    mockQuery({ isSuccess: true, data: { status: 'DRAFT' } })
    rerender(<OrderCheckInOpenBadge orderId="o1" enabled={false} />)
    expect(screen.queryByTestId('order-check-in-open')).toBeNull()
  })
})
