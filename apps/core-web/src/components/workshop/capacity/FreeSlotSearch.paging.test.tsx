import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { deWorkshop } from '@/test/de-workshop'
import { FreeSlotSearch } from './FreeSlotSearch'

vi.mock('@/api/client')

const t = deWorkshop.capacity.slots
const slot = (day: string) => ({
  bayId: 'bay-1',
  bayName: 'Bay 1',
  startAt: `2026-12-${day}T07:00:00.000Z`,
  endAt: `2026-12-${day}T10:00:00.000Z`,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('FreeSlotSearch paging', () => {
  it('lists the next proposals below the shown ones and hides "more slots" at the end', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async (url) => {
      const next = String(url).includes('after=')
      return new Response(
        JSON.stringify({
          timezone: 'Europe/Vienna',
          durationMinutes: 180,
          slots: [slot(next ? '09' : '08')],
          hasMore: !next,
        }),
      )
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/workshop/capacity?slotHours=3']}>
          <FreeSlotSearch bays={[{ id: 'bay-1', name: 'Bay 1' }]} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: t.more }))

    expect(await screen.findByRole('link', { name: /9\. Dez/ })).toBeInTheDocument()
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
      expect.stringMatching(/8\. Dez/),
      expect.stringMatching(/9\. Dez/),
    ])
    await waitFor(() => expect(screen.queryByRole('button', { name: t.more })).not.toBeInTheDocument())
    const [first, second] = vi.mocked(fetchWithAuth).mock.calls.map(([url]) => String(url))
    expect(first).toContain('maxPerDay=2')
    expect(second).toContain(`after=${encodeURIComponent(slot('08').startAt)}`)
  })
})
