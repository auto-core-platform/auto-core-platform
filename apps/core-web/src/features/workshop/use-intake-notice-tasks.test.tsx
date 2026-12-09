import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as useAccessModule from '@/access/use-access'
import { accessForRole } from '@/access/test-access'
import * as noticesApi from '@/api/vehicle-notices'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useIntakeNoticeTasks } from './use-intake-notice-tasks'

vi.mock('@/api/vehicle-notices')
vi.mock('@/access/use-access')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const notice = (overrides: Partial<noticesApi.VehicleNotice>) =>
  ({
    id: 'n',
    type: 'CAMPAIGN',
    title: 'Campaign',
    status: 'OPEN',
    external_ref: null,
    workshop_order_id: null,
    ...overrides,
  }) as noticesApi.VehicleNotice

const recall = notice({ id: 'n-recall', type: 'RECALL', title: 'Airbag', external_ref: 'UIA-RC-77' })
const campaign = notice({ id: 'n-campaign', type: 'CAMPAIGN', title: 'Software', external_ref: 'UIA-23Q7' })
const warning = notice({ id: 'n-warning', type: 'WARNING', title: 'Do not deliver' })
const planned = notice({ id: 'n-planned', type: 'RECALL', title: 'Elsewhere', workshop_order_id: 'other' })

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
}

function setup(data: noticesApi.VehicleNotice[], role: Parameters<typeof accessForRole>[0] = 'SALES') {
  vi.mocked(useAccessModule.useAccess).mockReturnValue(accessForRole(role))
  vi.mocked(noticesApi.useVehicleNotices).mockReturnValue({ data: { data, open_count: data.length } } as never)
  return renderHook(() => useIntakeNoticeTasks('v-1'), { wrapper })
}

describe('useIntakeNoticeTasks', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await ensureNamespaceLoaded('workshop')
    vi.mocked(noticesApi.addNoticeTask).mockResolvedValue({ id: 'task' })
  })

  it('offers open campaigns and recalls, recalls preselected, campaigns not', () => {
    const { result } = setup([recall, campaign, warning, planned])

    expect([...result.current.selection.candidateIds].sort()).toEqual(['n-campaign', 'n-recall'])
    expect(result.current.selection.isChecked('n-recall')).toBe(true)
    expect(result.current.selection.isChecked('n-campaign')).toBe(false)
  })

  it('creates the checked tasks on the new order in one go', async () => {
    const { result } = setup([recall, campaign])
    act(() => result.current.selection.onToggle('n-campaign'))

    await act(() => result.current.attach('order-1'))

    expect(noticesApi.addNoticeTask).toHaveBeenCalledWith('order-1', 'n-recall')
    expect(noticesApi.addNoticeTask).toHaveBeenCalledWith('order-1', 'n-campaign')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('creates no task for an unchecked recall', async () => {
    const { result } = setup([recall])
    act(() => result.current.selection.onToggle('n-recall'))

    await act(() => result.current.attach('order-1'))

    expect(noticesApi.addNoticeTask).not.toHaveBeenCalled()
  })

  it('keeps going and names the action when a task fails', async () => {
    vi.mocked(noticesApi.addNoticeTask).mockRejectedValueOnce(new Error('boom'))
    const { result } = setup([recall, campaign])
    act(() => result.current.selection.onToggle('n-campaign'))

    await act(() => result.current.attach('order-1'))

    expect(noticesApi.addNoticeTask).toHaveBeenCalledTimes(2)
    expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toContain('UIA-RC-77')
  })

  it('offers nothing to roles without back-office access (empty state)', () => {
    const { result } = setup([recall], 'TECH')

    expect(result.current.selection.candidateIds.size).toBe(0)
  })
})
