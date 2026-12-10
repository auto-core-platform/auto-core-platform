import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { invalidateVendorPayables } from './vendor-payables'
import { vendorKeys } from './vendors'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

describe('invalidateVendorPayables (AUT-1841)', () => {
  it('marks balance, bill history and list columns stale, but not the vendor detail', () => {
    const queryClient = new QueryClient()
    const page = { page: 1, pageSize: 10, openOnly: false }
    queryClient.setQueryData(vendorKeys.payables('v-1'), {})
    queryClient.setQueryData(vendorKeys.invoices('v-1', page), {})
    queryClient.setQueryData(vendorKeys.payablesByVendor(), [])
    queryClient.setQueryData(vendorKeys.detail('v-1'), {})

    invalidateVendorPayables(queryClient)

    const stale = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated
    expect(stale(vendorKeys.payables('v-1'))).toBe(true)
    expect(stale(vendorKeys.invoices('v-1', page))).toBe(true)
    expect(stale(vendorKeys.payablesByVendor())).toBe(true)
    expect(stale(vendorKeys.detail('v-1'))).toBe(false)
  })
})
