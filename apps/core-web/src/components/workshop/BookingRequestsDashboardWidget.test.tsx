import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BookingRequestsDashboardWidget } from './BookingRequestsDashboardWidget'

const state = vi.hoisted(() => ({
  summary: { data: undefined, isLoading: false, isError: false, refetch: () => undefined } as Record<string, unknown>,
  enabled: true,
  allowed: true,
}))
vi.mock('@/api/online-booking', () => ({ useBookingRequestSummary: () => state.summary }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { onlineBookingEnabled: state.enabled } }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/access/access', () => ({ can: () => state.allowed }))

registerGermanUiForTests()
afterEach(cleanup)

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
const renderWidget = () => render(<MemoryRouter><BookingRequestsDashboardWidget /></MemoryRouter>)

function set(summary: Record<string, unknown>, enabled = true, allowed = true) {
  state.summary = { isLoading: false, isError: false, refetch: () => undefined, ...summary }
  state.enabled = enabled
  state.allowed = allowed
}

describe('BookingRequestsDashboardWidget', () => {
  it('WHEN requests are open THEN count, next expiry and a link to the list are shown', async () => {
    set({ data: { count: 5, nextExpiresAt: inHours(10) } })
    renderWidget()
    expect((await screen.findByTestId('booking-requests-dashboard-count')).textContent).toBe('5')
    expect(screen.getByText(/Läuft ab: \d{2}\.\d{2}\.\d{4}/).textContent).toContain('Läuft ab:')
    expect(screen.getByRole('link', { name: 'Online-Anfragen' }).getAttribute('href')).toBe('/workshop/booking-requests')
  })

  it('WHEN a request expires soon THEN the expiry line is highlighted', async () => {
    set({ data: { count: 1, nextExpiresAt: inHours(1) } })
    renderWidget()
    expect((await screen.findByText(/Läuft ab:/)).className).toContain('text-destructive')
  })

  it('WHEN nothing is open THEN only the zero count is shown, without extra text', async () => {
    set({ data: { count: 0, nextExpiresAt: null } })
    renderWidget()
    expect((await screen.findByTestId('booking-requests-dashboard-count')).textContent).toBe('0')
    expect(screen.queryByText(/Läuft ab:/)).toBeNull()
    expect(screen.queryByText('Keine offenen Anfragen')).toBeNull()
  })

  it('WHEN the summary fails THEN the card shows a retry instead of a count', async () => {
    set({ data: undefined, isError: true })
    renderWidget()
    await screen.findByRole('link', { name: 'Online-Anfragen' })
    expect(screen.queryByTestId('booking-requests-dashboard-count')).toBeNull()
    expect(screen.getByRole('button', { name: /erneut|retry|Wiederholen/i }).tagName).toBe('BUTTON')
  })

  it.each([
    ['online booking is off', false, true],
    ['the role may not read requests', true, false],
  ])('WHEN %s THEN the card is not rendered', (_label, enabled, allowed) => {
    set({ data: { count: 3, nextExpiresAt: inHours(5) } }, enabled, allowed)
    expect(renderWidget().container.textContent).toBe('')
  })
})
