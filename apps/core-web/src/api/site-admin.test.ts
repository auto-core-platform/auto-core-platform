import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchJsonWithAuth } from './api-error'
import { eInvoiceKeys } from './e-invoice'
import { purchaseOrderKeys } from './purchase-orders'
import { siteAdminKeys, useCreateSite, useUpdateLegalEntity, useUpdateSite } from './site-admin'
import { siteKeys } from './sites'

vi.mock('./api-error', () => ({
  fetchJsonWithAuth: vi.fn(),
}))

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return { invalidate, wrapper }
}

describe('site admin mutations', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('refreshes the site list and the site switcher after a site is created', async () => {
    vi.mocked(fetchJsonWithAuth).mockResolvedValue({ id: 'site-new' })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useCreateSite(), { wrapper })

    await result.current.mutateAsync({ legalEntityId: 'le-1', code: 'GRZ', name: 'Graz' })

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: siteKeys.me() }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: siteAdminKeys.sites(true) })
    expect(fetchJsonWithAuth).toHaveBeenCalledWith(
      '/api/sites',
      expect.any(String),
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('refreshes the e-invoice seller facts after the company master data is saved (AUT-4292)', async () => {
    vi.mocked(fetchJsonWithAuth).mockResolvedValue({ id: 'le-1' })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useUpdateLegalEntity(), { wrapper })

    await result.current.mutateAsync({ id: 'le-1', iban: 'AT611904300234573201' })

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: eInvoiceKeys.seller('le-1') }),
    )
  })

  it('refreshes the site switcher after a site is updated or deactivated', async () => {
    vi.mocked(fetchJsonWithAuth).mockResolvedValue({ id: 'site-1' })
    const { invalidate, wrapper } = setup()
    const { result } = renderHook(() => useUpdateSite(), { wrapper })

    await result.current.mutateAsync({ id: 'site-1', isActive: false })

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: siteKeys.me() }))
    // AUT-3299: a fixed site address clears the warning in the purchase order send dialog.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: purchaseOrderKeys.all })
    expect(fetchJsonWithAuth).toHaveBeenCalledWith(
      '/api/sites/site-1',
      expect.any(String),
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ isActive: false }) }),
    )
  })
})
