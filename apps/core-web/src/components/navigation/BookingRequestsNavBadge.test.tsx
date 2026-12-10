import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { BookingRequestsNavBadge } from './BookingRequestsNavBadge'

const summary = vi.hoisted(() => ({ data: undefined as { count: number; nextExpiresAt: string | null } | undefined }))
vi.mock('@/api/online-booking', () => ({ useBookingRequestSummary: () => ({ data: summary.data }) }))

registerGermanUiForTests()
afterEach(cleanup)

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()

function renderBadge() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <BookingRequestsNavBadge />
    </QueryClientProvider>,
  )
}

describe('BookingRequestsNavBadge', () => {
  it('WHEN requests are open and none expires soon THEN the count is shown neutral', () => {
    summary.data = { count: 5, nextExpiresAt: inHours(12) }
    renderBadge()
    const badge = screen.getByLabelText('5 offene Buchungsanfragen')
    expect(badge.textContent).toBe('5')
    expect(badge.dataset.expiring).toBe('false')
  })

  it('WHEN one request expires within two hours THEN the badge is red and says so', () => {
    summary.data = { count: 1, nextExpiresAt: inHours(1) }
    renderBadge()
    const badge = screen.getByLabelText('1 offene Buchungsanfrage, eine läuft bald ab')
    expect(badge.dataset.expiring).toBe('true')
    expect(badge.className).toContain('bg-destructive')
  })

  it.each([
    { count: 0, nextExpiresAt: null },
    undefined,
  ])('WHEN there are no open requests (%j) THEN nothing is rendered', (data) => {
    summary.data = data
    expect(renderBadge().container.textContent).toBe('')
  })
})
