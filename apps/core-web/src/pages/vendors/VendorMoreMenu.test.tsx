import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as vendorsApi from '@/api/vendors'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { VendorMoreMenu } from './VendorMoreMenu'
import { useVendorDeleteFromDetail } from './useVendorDeleteFromDetail'

const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' | 'DEMO' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
vi.mock('@/api/vendors', () => ({ useDeleteVendor: vi.fn() }))
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

function Harness({ linked }: { linked: number }) {
  const onDelete = useVendorDeleteFromDetail()
  return (
    <>
      <VendorMoreMenu vendorId='vendor-1' vendorName='Dublette GmbH' linkedRecordsCount={linked} onDelete={onDelete} />
      <EntityActionConfirmHost />
    </>
  )
}

function renderMenu(linked: number) {
  render(
    <MemoryRouter initialEntries={['/vendors/vendor-1']}>
      <QueryClientProvider client={new QueryClient()}>
        <Routes>
          <Route path='/vendors/vendor-1' element={<Harness linked={linked} />} />
          <Route path='/vendors' element={<div>Lieferantenliste</div>} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

const openMenu = () => fireEvent.keyDown(screen.getByRole('button', { name: 'Weitere Aktionen' }), { key: 'Enter' })
const mutateAsync = vi.fn()

describe('AUT-1850 VendorMoreMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue({})
    ;(vendorsApi.useDeleteVendor as ReturnType<typeof vi.fn>).mockReturnValue({ mutateAsync, isPending: false })
  })
  afterEach(() => {
    cleanup()
    roleMock.role = 'ADMIN'
  })

  it('WHEN Löschen is confirmed THEN the vendor is deleted and the list opens', async () => {
    renderMenu(0)
    openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Löschen' }))
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(await dialogButton('Löschen'))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith('vendor-1'))
    expect(await screen.findByText('Lieferantenliste')).toBeInTheDocument()
    expect(toastMock.success).toHaveBeenCalledWith('Lieferant gelöscht')
  })

  it('WHEN the server refuses the delete THEN the page stays and the toast names the links', async () => {
    mutateAsync.mockRejectedValue(new Error('boom'))
    renderMenu(0)
    openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Löschen' }))
    fireEvent.click(await dialogButton('Löschen'))
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled())
    expect(screen.queryByText('Lieferantenliste')).not.toBeInTheDocument()
  })

  it('WHEN documents link to the vendor THEN Löschen is disabled and the reason is shown', async () => {
    renderMenu(3)
    openMenu()
    const item = await screen.findByRole('menuitem', { name: 'Löschen' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('vendor-delete-blocked-reason')).toHaveTextContent('3 verknüpfte Belege')
    fireEvent.click(item)
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it.each(['TECH', 'DEMO'] as const)('role matrix: %s without vendor.delete gets no menu', (role) => {
    roleMock.role = role
    renderMenu(0)
    expect(screen.queryByRole('button', { name: 'Weitere Aktionen' })).not.toBeInTheDocument()
  })
})

async function dialogButton(name: string) {
  const dialog = await screen.findByRole('alertdialog')
  return within(dialog).getByRole('button', { name })
}
