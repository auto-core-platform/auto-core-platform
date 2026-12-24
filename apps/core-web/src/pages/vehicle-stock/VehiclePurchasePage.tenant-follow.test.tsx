import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import VehiclePurchasePage from './VehiclePurchasePage'
import { accessForRole } from '@/access/test-access'
import { reportTenantMoved } from '@/api/tenant-write-context'
import { TenantContextMismatchDialog } from '@/components/shell/TenantContextMismatchDialog'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { hasUnsavedInput } from '@/lib/unsaved-input'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/vehicle-stock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicle-stock')>()),
  useVehiclePurchase: () => ({ data: undefined }),
  useCreateVehiclePurchase: () => ({ mutateAsync: vi.fn() }),
  useUpdateVehiclePurchase: () => ({ mutateAsync: vi.fn() }),
}))

afterEach(() => vi.restoreAllMocks())

describe('tenant switch on a page without a form (AUT-3221)', () => {
  it('WHEN a purchase was typed and the tenant moved THEN a notice comes first and nothing is reset', async () => {
    await ensureNamespaceLoaded('nav')
    await ensureNamespaceLoaded('vehicleStock')
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const clear = vi.spyOn(queryClient, 'clear')
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/vehicle-stock/purchases/new']}>
          <Routes>
            <Route path="/vehicle-stock/purchases/:id" element={<VehiclePurchasePage />} />
          </Routes>
        </MemoryRouter>
        <TenantContextMismatchDialog
          shownTenant={{ id: 'tenant-b', name: 'Autohaus B' }}
          shownSiteId="site-1"
          memberships={[]}
          restoreShownTenant={vi.fn()}
        />
      </QueryClientProvider>,
    )
    const make = await screen.findByRole('textbox', { name: /^Marke/ })
    expect(make.closest('form')).toBeNull()
    fireEvent.change(make, { target: { value: 'VW' } })

    act(() => reportTenantMoved('tenant-a'))

    expect(await screen.findByRole('alertdialog', { name: 'Autohaus gewechselt' })).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
    unmount()
    expect(hasUnsavedInput()).toBe(false)
  })
})
