import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { fetchLatestWorkshopOrder, workshopKeys } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { dashboardWidgetKeys } from '@/features/dashboard-widgets/dashboard-widget-keys'
import { handOverWorkshopVehicle } from '@/api/workshop-ready-email'
import { useVehicleHandover } from './use-vehicle-handover'

const askSafetyAnswer = vi.hoisted(() => vi.fn())
vi.mock('@/features/workshop/safety-defect/ask-safety-answer', () => ({ askSafetyAnswer }))

vi.mock('@/api/workshop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workshop')>()),
  fetchLatestWorkshopOrder: vi.fn().mockResolvedValue({ id: 'wo-1' }),
}))

vi.mock('@/api/workshop-ready-email', () => ({
  handOverWorkshopVehicle: vi.fn().mockResolvedValue(undefined),
  revertWorkshopVehicleHandover: vi.fn(),
}))

describe('useVehicleHandover (AUT-2849)', () => {
  it('WHEN a car is handed over THEN the dashboard count and the order lists are stale', async () => {
    const client = new QueryClient()
    const keys = [
      dashboardWidgetKeys.rows('workshop-orders', '/api/workshop/orders?readyForPickup=true'),
      workshopKeys.ordersPage(),
      workshopKeys.orderCursorList({ readyForPickup: 'true' }),
      workshopKeys.orderCappedCount({ readyForPickup: 'true' }),
    ]
    for (const key of keys) client.setQueryData(key, {})
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

    const { result } = renderHook(() => useVehicleHandover(), { wrapper })
    result.current.mutate({ orderId: 'wo-1', orderStatus: 'COMPLETED', vehicleLabel: 'W-1' })

    await waitFor(() => expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, true, true]))
  })
})

describe('useVehicleHandover with a safety defect (AUT-3197)', () => {
  const refused = Object.assign(new Error('refused'), {
    status: 409,
    data: { code: 'WORKSHOP_SAFETY_DEFECT_ANSWER_REQUIRED' },
  })

  async function handOver() {
    const client = new QueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useVehicleHandover(), { wrapper })
    result.current.mutate({ orderId: 'wo-1', orderStatus: 'COMPLETED', vehicleLabel: 'W-1' })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
  }

  const withDefect = { id: 'wo-1', openSafetyDefects: [{ id: 'defect-1' }] } as unknown as WorkshopOrder
  const answered = { customerInformed: false }

  it.each([
    [answered, [['wo-1', answered]]],
    [null, []],
  ])('WHEN the order has an open defect THEN it asks before sending: answer %o', async (answer, calls) => {
    vi.mocked(fetchLatestWorkshopOrder).mockReset().mockResolvedValue(withDefect)
    vi.mocked(handOverWorkshopVehicle).mockReset().mockResolvedValue({} as never)
    askSafetyAnswer.mockReset().mockResolvedValue(answer)

    await handOver()

    expect(askSafetyAnswer).toHaveBeenCalledWith(withDefect)
    expect(vi.mocked(handOverWorkshopVehicle).mock.calls).toEqual(calls)
  })

  it('WHEN a defect arrives after the order was loaded THEN the refusal leads to the question', async () => {
    vi.mocked(fetchLatestWorkshopOrder)
      .mockReset()
      .mockResolvedValueOnce({ id: 'wo-1', openSafetyDefects: [] } as unknown as WorkshopOrder)
      .mockResolvedValue(withDefect)
    vi.mocked(handOverWorkshopVehicle).mockReset().mockRejectedValueOnce(refused).mockResolvedValue({} as never)
    askSafetyAnswer.mockReset().mockResolvedValue(answered)

    await handOver()

    expect(askSafetyAnswer).toHaveBeenCalledWith(withDefect)
    expect(vi.mocked(handOverWorkshopVehicle).mock.calls).toEqual([['wo-1'], ['wo-1', answered]])
  })
})
