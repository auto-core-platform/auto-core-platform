import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { workshopKeys } from '@/api/workshop'
import { dashboardWidgetKeys } from '@/features/dashboard-widgets/dashboard-widget-keys'
import { useVehicleHandover } from './use-vehicle-handover'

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
