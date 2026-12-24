import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addNoticeTask } from '@/api/vehicle-notices'
import { usePlannerNoticeTask } from './usePlannerNoticeTask'

vi.mock('@/api/vehicle-notices', () => ({
  addNoticeTask: vi.fn(),
  vehicleNoticeKeys: { all: ['vehicle-notices'] },
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const prefill = { vehicleId: 'veh-1', noticeId: 'notice-1', reportedProblem: 'SYN-1 Airbag' }

function setup(value: Parameters<typeof usePlannerNoticeTask>[0]) {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(() => usePlannerNoticeTask(value), { wrapper }).result.current
}

describe('usePlannerNoticeTask', () => {
  beforeEach(() => vi.clearAllMocks())

  it('adds the case as a task of the new order', async () => {
    await setup(prefill)('order-1', 'veh-1')
    expect(addNoticeTask).toHaveBeenCalledWith('order-1', 'notice-1')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('does nothing after another vehicle was picked', async () => {
    await setup(prefill)('order-1', 'veh-2')
    expect(addNoticeTask).not.toHaveBeenCalled()
  })

  it('does nothing without a case in the prefill', async () => {
    await setup(null)('order-1', 'veh-1')
    expect(addNoticeTask).not.toHaveBeenCalled()
  })

  it('reports a failed task without throwing', async () => {
    vi.mocked(addNoticeTask).mockRejectedValueOnce(new Error('boom'))
    await expect(setup(prefill)('order-1', 'veh-1')).resolves.toBeUndefined()
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
