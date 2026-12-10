import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import { createMockWorkshopOrder } from '../../../../e2e/utils/mock-factories'
import { requestLoanerReturn } from '@/features/actions/loaner-return-request'
import { hasOpenLoanerAtClosing, OrderOpenLoanerNotice } from './OrderOpenLoanerNotice'

let mockRole: Parameters<typeof accessForRole>[0] = 'ADMIN'
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole(mockRole) }))
vi.mock('@/features/actions/use-work-order-action-run-context', () => ({
  useWorkOrderActionRunContext: () => ({ navigate: vi.fn() }),
}))
vi.mock('../LoanerReturnDialog', () => ({
  LoanerReturnDialog: ({ booking }: { booking: { id: string } | null }) =>
    booking ? <div data-testid='return-dialog'>{booking.id}</div> : null,
}))

const loaner = (status: string) => ({
  id: 'booking-1',
  status,
  plannedFrom: '2026-12-01T08:00:00.000Z',
  plannedTo: '2026-12-05T18:00:00.000Z',
  loanerVehicleId: 'loaner-1',
  displayName: 'Polo Ersatz',
  vehicleMake: null,
  vehicleModel: null,
  vehiclePlate: 'W-ERS1UA',
})

function orderWith(status: string, loanerStatus: string | null) {
  return {
    ...createMockWorkshopOrder({ id: 'order-1' }),
    status,
    loanerBooking: loanerStatus ? loaner(loanerStatus) : null,
  } as unknown as WorkshopOrder
}

function renderNotice(order: WorkshopOrder) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <OrderOpenLoanerNotice order={order} />
    </QueryClientProvider>,
  )
}

describe('hasOpenLoanerAtClosing', () => {
  it.each([
    ['INVOICED', 'HANDED_OVER', true],
    ['COMPLETED', 'RESERVED', true],
    ['INVOICED', 'RETURNED', false],
    ['INVOICED', 'CANCELLED', false],
    ['INVOICED', 'NO_SHOW', false],
    ['INVOICED', null, false],
    ['IN_PROGRESS', 'HANDED_OVER', false],
  ])('order %s with loaner %s -> %s', (orderStatus, loanerStatus, expected) => {
    expect(hasOpenLoanerAtClosing(orderWith(orderStatus, loanerStatus))).toBe(expected)
  })
})

describe('OrderOpenLoanerNotice', () => {
  it.each([
    ['HANDED_OVER', 'orderHeader.loanerOpenTitle', ['orderHeader.loanerOpenReturn']],
    ['RESERVED', 'orderHeader.loanerReservedTitle', ['orderHeader.loanerOpenNoShow', 'orderHeader.loanerOpenCancel']],
  ])('loaner %s shows its own text and actions', (status, title, buttons) => {
    mockRole = 'ADMIN'
    renderNotice(orderWith('INVOICED', status))
    expect(screen.getByText(title)).toBeTruthy()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(buttons)
  })

  it('opens the return dialog in place from the button', () => {
    mockRole = 'ADMIN'
    renderNotice(orderWith('INVOICED', 'HANDED_OVER'))
    fireEvent.click(screen.getByRole('button', { name: 'orderHeader.loanerOpenReturn' }))
    expect(screen.getByTestId('return-dialog').textContent).toBe('booking-1')
  })

  it('opens the return dialog when Cmd+K requests the return of its booking', () => {
    mockRole = 'ADMIN'
    renderNotice(orderWith('INVOICED', 'HANDED_OVER'))
    expect(screen.queryByTestId('return-dialog')).toBeNull()
    act(() => {
      expect(requestLoanerReturn('booking-1')).toBe(true)
    })
    expect(screen.getByTestId('return-dialog')).toBeTruthy()
  })

  it.each(['SCHEDULED', 'INTAKE', 'IN_PROGRESS'])('opens the return dialog on a %s order when Cmd+K requests it', (status) => {
    mockRole = 'ADMIN'
    renderNotice(orderWith(status, 'HANDED_OVER'))
    expect(screen.queryByTestId('order-open-loaner-notice')).toBeNull()
    act(() => {
      expect(requestLoanerReturn('booking-1')).toBe(true)
    })
    expect(screen.getByTestId('return-dialog').textContent).toBe('booking-1')
  })

  it('does not take a return request for another booking or a loaner that is not handed over', () => {
    mockRole = 'ADMIN'
    renderNotice(orderWith('IN_PROGRESS', 'RESERVED'))
    expect(requestLoanerReturn('booking-1')).toBe(false)
    expect(requestLoanerReturn('other')).toBe(false)
    expect(screen.queryByTestId('return-dialog')).toBeNull()
  })

  it('hides the actions without access to the loaner booking actions', () => {
    mockRole = null
    renderNotice(orderWith('INVOICED', 'HANDED_OVER'))
    expect(screen.getByTestId('order-open-loaner-notice')).toBeTruthy()
    expect(screen.queryAllByRole('button')).toEqual([])
  })
})
