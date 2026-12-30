import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import type { PlannerBooking } from '@/api/workshop'
import { NO_ACCESS, type Access } from '@/access/access'
import { plannerBooking } from '@/test/planner-booking.fixture'
import { PlannerCancelPeekButton } from './PlannerCancelAppointment'
import { PlannerCancelAppointmentProvider } from './PlannerCancelAppointmentProvider'

vi.mock('@/api/workshop')
let mockAccess: Access
vi.mock('@/access/use-access', () => ({ useAccess: () => mockAccess }))
vi.mock('@/access/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/access/access')>()),
  can: (access: Access, permission: string) => access.permissions.has(permission as never),
}))
const step = vi.fn()
vi.mock('@/pages/workshop/components/OrderCancelStep', () => ({
  OrderCancelStep: (props: { order: { id: string }; reason: string; onClose: () => void }) => {
    step(props.order.id, props.reason)
    return <button onClick={props.onClose}>close-step</button>
  },
}))

const ALLOWED = ['workshop.order.update', 'workshop.task.update']
const planned = plannerBooking('0010', '08:00', '09:00', { customer: { id: 'c1', displayName: 'Susi' } })

function renderButton(booking: PlannerBooking = planned, permissions: string[] = ALLOWED) {
  mockAccess = { ...NO_ACCESS, ready: true, permissions: new Set(permissions) } as unknown as Access
  render(
    <PlannerCancelAppointmentProvider>
      <PlannerCancelPeekButton booking={booking} />
    </PlannerCancelAppointmentProvider>,
  )
}

const entry = () => screen.queryByTestId('planner-peek-cancel-0010')

describe('planner "Termin absagen" (AUT-4148)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-21T06:00:00Z'))
    vi.mocked(workshopApi.useWorkshopOrder).mockReturnValue({ data: { id: '0010' }, isError: false } as never)
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('WHEN a planned appointment is called off THEN the confirmation opens with "customer cancelled" and closes again', () => {
    renderButton()
    fireEvent.click(entry()!)

    expect(step).toHaveBeenCalledWith('0010', 'CUSTOMER_CANCELLED')
    fireEvent.click(screen.getByText('close-step'))
    expect(screen.queryByText('close-step')).toBeNull()
  })

  it('WHEN the customer did not show up THEN "no show" is preselected', () => {
    vi.setSystemTime(new Date('2026-08-22T06:00:00Z'))
    renderButton()
    fireEvent.click(entry()!)

    expect(step).toHaveBeenCalledWith('0010', 'NO_SHOW')
  })

  it.each([
    ['an accepted order', { status: 'INTAKE' as const }],
    ['a running order', { status: 'IN_PROGRESS' as const }],
    ['an order without a customer', { customer: undefined }],
  ])('offers nothing for %s', (_name, overrides) => {
    renderButton({ ...planned, ...overrides })

    expect(entry()).toBeNull()
  })

  it.each(ALLOWED)('offers nothing with only %s', (permission) => {
    renderButton(planned, [permission])

    expect(entry()).toBeNull()
  })
})
