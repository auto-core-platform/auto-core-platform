import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useSettingsSetupStatus } from './useSettingsSetupStatus'

const fetchJson = vi.hoisted(() => vi.fn())
vi.mock('@/api/api-error', () => ({ fetchJsonWithAuth: fetchJson }))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useSettingsSetupStatus (AUT-1660)', () => {
  beforeEach(() => fetchJson.mockReset())

  it('role without admin tabs triggers no admin requests (no extra 403)', async () => {
    const { result } = renderHook(() => useSettingsSetupStatus(['brands', 'hours']), { wrapper })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchJson).not.toHaveBeenCalled()
    expect(result.current.steps).toEqual([])
  })

  it('admin loads entities, sites and profiles and reports an incomplete entity', async () => {
    fetchJson.mockImplementation(async (input: string) => {
      const url = String(input)
      if (url.includes('accounting-profile')) return { is_enabled: true, export_missing_fields: [] }
      if (url.startsWith('/api/legal-entities')) {
        return [{ id: 'e1', is_active: true, seller_readiness: { is_ready: false, missing_fields: ['iban'] } }]
      }
      return [{ id: 's1', is_active: true, _count: { memberships: 1 } }]
    })
    const { result } = renderHook(() => useSettingsSetupStatus(['legal-entities', 'sites']), { wrapper })
    await waitFor(() => expect(result.current.hints['legal-entities']).toMatchObject({ count: 1 }))
    expect(result.current.steps.find((step) => step.id === 'accounting')?.done).toBe(true)
  })
})
