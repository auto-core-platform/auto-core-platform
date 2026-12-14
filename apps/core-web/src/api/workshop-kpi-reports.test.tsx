import * as React from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkshopKpiReport } from './workshop-kpi-reports'

const mocks = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))

vi.mock('./client', () => ({ fetchWithAuth: mocks.fetchWithAuth }))

const filters = { siteId: 'site-1', from: '2026-01-01', to: '2026-01-31', groupBy: 'mechanic' as const }

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useWorkshopKpiReport (AUT-1988)', () => {
  beforeEach(() => {
    mocks.fetchWithAuth.mockReset().mockResolvedValue({ ok: true, json: async () => ({}) })
  })

  it('reads per-employee rows from the mechanics route when asked for the detail', async () => {
    renderHook(() => useWorkshopKpiReport(filters, true, { mechanicDetail: true }), { wrapper })
    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalled())
    expect(mocks.fetchWithAuth.mock.calls[0][0]).toMatch(/^\/api\/reports\/workshop-kpis\/mechanics\?/)
  })

  it('reads the totals route by default', async () => {
    renderHook(() => useWorkshopKpiReport(filters), { wrapper })
    await waitFor(() => expect(mocks.fetchWithAuth).toHaveBeenCalled())
    expect(mocks.fetchWithAuth.mock.calls[0][0]).toMatch(/^\/api\/reports\/workshop-kpis\?/)
  })
})
