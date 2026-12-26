import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { IntakeConflictAlert } from './IntakeConflictAlert'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { orderNumber?: string }) => (opts?.orderNumber ? `${key}:${opts.orderNumber}` : key),
  }),
}))

const conflict = { message: 'Active order', orderId: 'o-1', orderNumber: 'WO-1', vehicleId: 'v-1', tab: 'existing' as const, confirmIds: ['o-1'] }

describe('IntakeConflictAlert', () => {
  it('shows the message, scrolls to itself and focuses the link to the open order', () => {
    const scroll = vi.fn()
    window.HTMLElement.prototype.scrollIntoView = scroll
    const onOpenOrder = vi.fn()
    render(<IntakeConflictAlert conflict={conflict} onOpenOrder={onOpenOrder} pending={false} onConfirm={vi.fn()} />)

    const link = screen.getByRole('button', { name: 'orderIntake.openOrderNumber:WO-1' })
    expect(screen.getByText('Active order')).toBeInTheDocument()
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(link).toHaveFocus()
    fireEvent.click(link)
    expect(onOpenOrder).toHaveBeenCalledWith('o-1')
  })

  it('falls back to the generic link text without an order number', () => {
    render(<IntakeConflictAlert conflict={{ ...conflict, orderNumber: undefined }} onOpenOrder={vi.fn()} pending={false} onConfirm={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'orderIntake.openExistingOrder' })).toBeInTheDocument()
  })
})
