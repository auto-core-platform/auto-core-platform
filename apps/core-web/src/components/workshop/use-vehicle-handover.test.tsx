import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { workshopKeys } from '@/api/workshop'
import { dashboardWidgetKeys } from '@/features/dashboard-widgets/dashboard-widget-keys'
import { handOverWorkshopVehicle } from '@/api/workshop-ready-email'
import { useVehicleHandover } from './use-vehicle-handover'

const askSafetyAnswer = vi.hoisted(() => vi.fn())
vi.mock('@/features/workshop/safety-defect/ask-safety-answer', () => ({ askSafetyAnswer }))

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

  it.each([
    [{ customerInformed: false }, 2],
    [null, 1],
  ])('WHEN the server asks THEN the answer %o leads to %i calls', async (answer, calls) => {
    vi.mocked(handOverWorkshopVehicle).mockReset().mockRejectedValueOnce(refused).mockResolvedValue({} as never)
    askSafetyAnswer.mockReset().mockResolvedValue(answer)

    await handOver()

    expect(askSafetyAnswer).toHaveBeenCalledWith('wo-1')
    expect(handOverWorkshopVehicle).toHaveBeenCalledTimes(calls)
    if (answer) expect(handOverWorkshopVehicle).toHaveBeenLastCalledWith('wo-1', answer)
  })
})
