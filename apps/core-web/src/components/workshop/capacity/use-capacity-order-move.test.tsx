import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { useCapacityOrderMove } from './use-capacity-order-move'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))

/** The shape GET /api/workshop/orders/:id really answers with: snake_case columns. */
const API_ORDER = {
  id: 'order-1',
  bay_id: 'bay-1',
  scheduled_start_at: '2026-10-13T07:00:00.000Z',
  scheduled_end_at: '2026-10-13T10:30:00.000Z',
}

function mockApi(order: Record<string, unknown>) {
  vi.mocked(fetchWithAuth).mockImplementation(async () => new Response(JSON.stringify(order), { status: 200 }))
}

function patches() {
  return vi
    .mocked(fetchWithAuth)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([url, init]) => ({ url, body: JSON.parse(String(init?.body)) }))
}

async function move(request: { bayId?: string; targetDate?: string; startIso?: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  // "today" is before every target day, so no start is clamped to the real clock.
  const { result } = renderHook(() => useCapacityOrderMove({ timezone: 'Europe/Vienna', today: '2026-10-11', bays: [] }), { wrapper })
  await act(() => result.current.move({ orderId: 'order-1', ...request }))
}

describe('useCapacityOrderMove with the snake_case order detail (AUT-3822)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('WHEN moved to another bay THEN the PATCH keeps start and end', async () => {
    mockApi(API_ORDER)

    await move({ bayId: 'bay-3' })

    expect(patches()).toEqual([
      {
        url: '/api/workshop/orders/order-1',
        body: { bayId: 'bay-3', scheduledStartAt: API_ORDER.scheduled_start_at, scheduledEndAt: API_ORDER.scheduled_end_at },
      },
    ])
    expect(toast.success).toHaveBeenCalledWith('capacity.move.done', expect.anything())
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('WHEN moved to another day THEN the PATCH keeps bay, time of day and duration', async () => {
    mockApi(API_ORDER)

    await move({ targetDate: '2026-10-15' })

    expect(patches()).toEqual([
      {
        url: '/api/workshop/orders/order-1',
        body: { bayId: 'bay-1', scheduledStartAt: '2026-10-15T07:00:00.000Z', scheduledEndAt: '2026-10-15T10:30:00.000Z' },
      },
    ])
    expect(toast.success).toHaveBeenCalledWith('capacity.move.done', expect.anything())
  })

  it('WHEN the order has no schedule THEN nothing is sent and the failure is shown', async () => {
    mockApi({ ...API_ORDER, scheduled_start_at: null, scheduled_end_at: null })

    await move({ bayId: 'bay-3' })

    expect(patches()).toEqual([])
    expect(toast.error).toHaveBeenCalledWith('capacity.move.failed')
  })

  it('AUT-3845: WHEN a later start was picked THEN the PATCH starts there and keeps the duration', async () => {
    mockApi(API_ORDER)

    await move({ bayId: 'bay-3', startIso: '2026-10-13T14:00:00.000Z' })

    expect(patches()[0]?.body).toEqual({
      bayId: 'bay-3',
      scheduledStartAt: '2026-10-13T14:00:00.000Z',
      scheduledEndAt: '2026-10-13T17:30:00.000Z',
    })
  })
})
