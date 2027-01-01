import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { useDeleteEmployee, useEmployees } from './employees'
import { fetchWithAuth } from './client'

vi.mock('./client', () => ({
  fetchWithAuth: vi.fn(),
}))

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  })
}

function createWrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

function createJsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as Response
}

describe('employees api hooks', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('walks every page when fetchAll is set (more than 100 employees)', async () => {
    const row = (id: string) => ({ id })
    vi.mocked(fetchWithAuth)
      .mockResolvedValueOnce(createJsonResponse({ data: [row('a')], meta: { total: 2, page: 1, limit: 1, totalPages: 2 } }))
      .mockResolvedValueOnce(createJsonResponse({ data: [row('b')], meta: { total: 2, page: 2, limit: 1, totalPages: 2 } }))
    const client = createQueryClient()
    const { result } = renderHook(() => useEmployees({ limit: 1, fetchAll: true }), { wrapper: createWrapper(client) })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.data.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(vi.mocked(fetchWithAuth).mock.calls.map((call) => call[0])).toEqual([
      expect.stringContaining('limit=1'),
      expect.stringContaining('page=2'),
    ])
  })

  it('requests employees with includeInactive and role filters', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse({
        data: [],
        meta: { total: 0, page: 1, limit: 25, totalPages: 1 },
      }),
    )

    const queryClient = createQueryClient()
    const wrapper = createWrapper(queryClient)

    const { result } = renderHook(
      () => useEmployees({ includeInactive: true, role: 'MECHANIC' }),
      { wrapper },
    )

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })

    expect(fetchWithAuth).toHaveBeenCalledWith('/api/employees?includeInactive=true&role=MECHANIC')
  })

  it('asks for the people of the own sites only when told to (AUT-4928)', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse({ data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } }),
    )
    const { result } = renderHook(() => useEmployees({ ownSites: true }), { wrapper: createWrapper(createQueryClient()) })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/employees?ownSites=true')
  })

  it('does not leak raw backend conflict message on delete', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      createJsonResponse({ message: 'Cannot delete employee with 1 linked workshop orders' }, false),
    )

    const queryClient = createQueryClient()
    const wrapper = createWrapper(queryClient)

    const { result } = renderHook(() => useDeleteEmployee(), { wrapper })

    await expect(result.current.mutateAsync('emp-1')).rejects.toThrow(
      'Failed to delete employee',
    )
  })
})
