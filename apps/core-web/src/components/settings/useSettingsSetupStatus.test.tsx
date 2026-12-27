import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { setupStatus } from '@/features/onboarding-checklist/setup-status.test-fixture'
import { useSettingsSetupStatus } from './useSettingsSetupStatus'

const fetchJson = vi.hoisted(() => vi.fn())
vi.mock('@/api/api-error', () => ({ fetchJsonWithAuth: fetchJson }))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useSettingsSetupStatus (AUT-1660)', () => {
  beforeEach(() => {
    fetchJson.mockReset()
  })

  it('role without admin tabs triggers no admin requests (no extra 403)', async () => {
    const { result } = renderHook(() => useSettingsSetupStatus(['brands', 'hours']), { wrapper })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchJson).not.toHaveBeenCalled()
    expect(result.current.steps).toEqual([])
  })

  it('admin reads the shared status once and gets its hints', async () => {
    fetchJson.mockResolvedValue(setupStatus(['site'], { incompleteLegalEntityIds: ['e1'] }))
    const { result } = renderHook(() => useSettingsSetupStatus(['legal-entities', 'sites']), { wrapper })
    await waitFor(() => expect(result.current.hints['legal-entities']).toMatchObject({ count: 1 }))
    expect(fetchJson).toHaveBeenCalledTimes(1)
    expect(fetchJson).toHaveBeenCalledWith('/api/tenant-setup/status', expect.any(String))
    expect(result.current.failed).toBe(false)
  })

  it('reports a failed load instead of an empty list', async () => {
    fetchJson.mockImplementation(async () => {
      throw new Error('boom')
    })
    const { result } = renderHook(() => useSettingsSetupStatus(['legal-entities']), { wrapper })
    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(result.current.steps).toEqual([])
  })
})
