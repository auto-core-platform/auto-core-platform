import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { PurchaseVendorPicker } from './PurchaseVendorPicker'

const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'DEMO' }))
const useVendors = vi.hoisted(() => vi.fn())

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
vi.mock('@/api/vendors', () => ({
  useVendors,
  useVendor: (id: string) => ({ data: id === 'v-1' ? { id: 'v-1', name: 'Aktiv Teile' } : undefined }),
  useCreateVendor: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/pages/vendors/VendorDialog', () => ({ VendorDialog: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  cleanup()
  useVendors.mockReset()
  roleMock.role = 'ADMIN'
})

describe('PurchaseVendorPicker (AUT-1711)', () => {
  it('WHEN text is typed THEN the vendors are searched server-side', async () => {
    useVendors.mockReturnValue({ data: { data: [{ id: 'v-1', name: 'Aktiv Teile', is_active: true }] } })
    render(<PurchaseVendorPicker value="" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.change(screen.getByPlaceholderText('purchase.vendorSearch'), { target: { value: 'Zeta' } })
    await waitFor(() =>
      expect(useVendors).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: 'Zeta', pageSize: 20 }),
        expect.objectContaining({ enabled: true }),
      ),
    )
  })

  it('WHEN a vendor is picked THEN onChange gets its id', () => {
    const onChange = vi.fn()
    useVendors.mockReturnValue({ data: { data: [{ id: 'v-1', name: 'Aktiv Teile', is_active: true }] } })
    render(<PurchaseVendorPicker value="" onChange={onChange} />)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByText('Aktiv Teile'))
    expect(onChange).toHaveBeenCalledWith('v-1')
  })

  it('WHEN the role may create vendors THEN "new vendor" is offered, else not', () => {
    useVendors.mockReturnValue({ data: { data: [] } })
    render(<PurchaseVendorPicker value="" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.getByText('purchase.newVendor')).toBeInTheDocument()
    cleanup()
    roleMock.role = 'DEMO'
    render(<PurchaseVendorPicker value="" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByText('purchase.newVendor')).toBeNull()
  })
})
