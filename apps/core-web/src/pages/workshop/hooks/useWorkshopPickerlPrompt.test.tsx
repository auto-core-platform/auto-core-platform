import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { useWorkshopPickerlPrompt } from './useWorkshopPickerlPrompt'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth }))
const session = vi.hoisted(() => ({ capabilities: null as { pickerl57a: boolean } | null }))
vi.mock('@/api/auth-session', async (original) => ({
  ...await original<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { effectiveCapabilities: session.capabilities } }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

describe('useWorkshopPickerlPrompt', () => {
  beforeEach(() => {
    session.capabilities = null
    fetchWithAuth.mockReset()
  })

  it('sends no inspection request and offers no prompt while capabilities are unavailable', () => {
    const order = { vehicle: { id: 'v1' } } as WorkshopOrder
    const tasks = [{ id: 't1', title: '§57a Begutachtung', is_pickerl: true, status: 'DONE' }] as WorkshopTask[]
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useWorkshopPickerlPrompt(order, tasks), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
    expect(result.current.canManagePickerl).toBe(false)
    expect(result.current.dialogProps.open).toBe(false)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  describe('with the pickerl capability', () => {
    const order = { vehicle: { id: 'v1' } } as WorkshopOrder
    const tasks = [
      { id: 't1', title: '§57a Begutachtung', is_pickerl: true, status: 'DONE', updatedAt: '2026-12-06T10:00:00.000Z' },
    ] as WorkshopTask[]

    function renderPrompt(records: Array<Record<string, unknown>>) {
      session.capabilities = { pickerl57a: true }
      fetchWithAuth.mockResolvedValue({ ok: true, json: async () => records })
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      return renderHook(() => useWorkshopPickerlPrompt(order, tasks), {
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
      })
    }

    it('asks for the plaque when no record exists for the completed task', async () => {
      const { result } = renderPrompt([])
      await waitFor(() => expect(result.current.dialogProps.open).toBe(true))
      expect(result.current.dialogProps.workshopTaskId).toBe('t1')
    })

    it('does not ask again when a record is already linked to the task, even if older than the completion', async () => {
      const { result } = renderPrompt([{ id: 'r1', workshop_task_id: 't1', createdAt: '2026-12-01T10:00:00.000Z' }])
      await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
      await waitFor(() => expect(result.current.canManagePickerl).toBe(true))
      expect(result.current.dialogProps.open).toBe(false)
    })
  })
})
