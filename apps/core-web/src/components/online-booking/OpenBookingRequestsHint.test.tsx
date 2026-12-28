import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as onlineBookingApi from '@/api/online-booking'
import type { BookingRequestItem } from '@/api/online-booking'
import { deWorkshop } from '@/test/de-workshop'
import { OpenBookingRequestsHint } from './OpenBookingRequestsHint'

const copy = (deWorkshop as unknown as { bookingRequests: Record<string, string> }).bookingRequests

const state = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'ACCOUNTING', enabled: true }))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { onlineBookingEnabled: state.enabled } }) }))
vi.mock('@/api/online-booking', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/online-booking')>()),
  useBookingRequests: vi.fn(),
}))

const request: BookingRequestItem = {
  id: 'req-1',
  customerName: 'Anna Alpin',
  email: 'anna@alpin.at',
  plate: 'IL-4WD1',
  phone: null,
  vehicleLabel: null,
  message: null,
  appointmentTypeName: 'Service',
  bayName: null,
  slotStartAt: '2026-12-10T09:00:00.000Z',
  slotEndAt: '2026-12-10T10:00:00.000Z',
  workMinutes: 60,
  holdExpiresAt: '2026-12-09T09:00:00.000Z',
  customerStatus: 'NEW',
  vehicleStatus: 'NEW',
  openOrder: null, plateHolderName: null,
}

function renderHint(matcher: Parameters<typeof OpenBookingRequestsHint>[0]['matcher'], holder?: Parameters<typeof OpenBookingRequestsHint>[0]['holder']) {
  vi.mocked(onlineBookingApi.useBookingRequests).mockReturnValue({
    data: [request],
  } as unknown as ReturnType<typeof onlineBookingApi.useBookingRequests>)
  return render(
    <MemoryRouter>
      <OpenBookingRequestsHint matcher={matcher} holder={holder} />
    </MemoryRouter>,
  )
}

describe('OpenBookingRequestsHint', () => {
  beforeEach(() => {
    state.role = 'SALES'
    state.enabled = true
  })
  afterEach(cleanup)

  it('links the open request of a vehicle by plate with accept and reject', () => {
    renderHint({ plate: 'il 4wd1' })
    expect(screen.getByTestId('open-booking-requests-hint')).toBeTruthy()
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('href'))
    expect(links[0]).toBe('/workshop/booking-requests?q=IL-4WD1')
    expect(links[1]).toContain('action=')
    expect(links[1]).toContain('q=IL-4WD1')
    expect(screen.getByRole('link', { name: copy.accept })).toBeTruthy()
    expect(screen.getByRole('link', { name: copy.reject })).toBeTruthy()
  })

  it('matches a customer by email', () => {
    renderHint({ email: 'Anna@Alpin.at' })
    expect(screen.getByTestId('open-booking-request').textContent).toContain('Offene Online-Anfrage für')
  })

  it('renders nothing for another record, without the read right, or with online booking off', () => {
    renderHint({ plate: 'W 1 A' })
    expect(screen.queryByTestId('open-booking-requests-hint')).toBeNull()
    cleanup()
    state.role = 'ACCOUNTING'
    renderHint({ plate: 'IL-4WD1' })
    expect(screen.queryByTestId('open-booking-requests-hint')).toBeNull()
    expect(vi.mocked(onlineBookingApi.useBookingRequests)).toHaveBeenLastCalledWith({ enabled: false })
    cleanup()
    state.role = 'SALES'
    state.enabled = false
    renderHint({ plate: 'IL-4WD1' })
    expect(screen.queryByTestId('open-booking-requests-hint')).toBeNull()
  })

  it('names the requester on a vehicle record when it is not the holder (AUT-3638)', () => {
    const otherHolder = { first_name: 'Klaus', last_name: 'Kombi', email: 'klaus@kombi.at' }
    renderHint({ plate: 'IL-4WD1' }, otherHolder)
    expect(screen.getByTestId('open-booking-request').textContent).toContain('Anfrage von Anna Alpin, nicht Halter')
    cleanup()
    renderHint({ plate: 'IL-4WD1' }, null)
    expect(screen.getByTestId('open-booking-request').textContent).toContain('Anfrage von Anna Alpin')
  })

  it('names nobody for the holder’s own request or on a customer record (AUT-3638)', () => {
    for (const holder of [{ email: 'ANNA@alpin.at' }, { first_name: 'Anna', last_name: 'Alpin' }, undefined]) {
      renderHint({ plate: 'IL-4WD1' }, holder)
      expect(screen.getByTestId('open-booking-request').textContent).not.toContain('Anfrage von')
      cleanup()
    }
  })
})
