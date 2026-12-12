import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { PurchaseVendorPicker } from './PurchaseVendorPicker'

const roleMock = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'DEMO' }))
const useVendors = vi.hoisted(() => vi.fn())
const createVendor = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(roleMock.role) }))
vi.mock('@/api/vendors', () => ({
  useVendors,
  useVendor: (id: string) => ({ data: id === 'v-1' ? { id: 'v-1', name: 'Aktiv Teile' } : undefined }),
  useCreateVendor: () => ({ mutateAsync: createVendor }),
}))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/pages/vendors/VendorDialog', () => ({
  VendorDialog: ({ onCreate }: { onCreate: (input: object) => void }) => (
    <button onClick={() => onCreate({ name: 'Neu', email: null, account_number: null, brandIds: [] })}>dialog-save</button>
  ),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  cleanup()
  useVendors.mockReset()
  createVendor.mockReset()
  toast.success.mockReset()
  toast.error.mockReset()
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

  it.each([
    ['ADMIN', true],
    ['DEMO', false],
  ] as const)('WHEN the role is %s THEN "new vendor" offered is %s', (role, offered) => {
    roleMock.role = role
    useVendors.mockReturnValue({ data: { data: [] } })
    render(<PurchaseVendorPicker value="" onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByText('purchase.newVendor') !== null).toBe(offered)
  })

  it('WHEN creating a vendor succeeds THEN it is selected and a toast shows', async () => {
    const onChange = vi.fn()
    createVendor.mockResolvedValue({ id: 'v-new' })
    useVendors.mockReturnValue({ data: { data: [] } })
    render(<PurchaseVendorPicker value="" onChange={onChange} />)
    fireEvent.click(screen.getByText('dialog-save'))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('v-new'))
    expect(toast.success).toHaveBeenCalledWith('vendors.dialog.created')
  })

  it.each([
    ['an HTTP error', Object.assign(new Error('refused'), { status: 409 }), 'vendors.dialog.createFailed'],
    ['a lost response', new Error('network'), 'vendors.dialog.createUnconfirmed'],
  ])('WHEN creating a vendor fails with %s THEN the error toast shows and nothing is selected', async (_name, error, message) => {
    const onChange = vi.fn()
    createVendor.mockRejectedValue(error)
    useVendors.mockReturnValue({ data: { data: [] } })
    render(<PurchaseVendorPicker value="" onChange={onChange} />)
    fireEvent.click(screen.getByText('dialog-save'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    expect(onChange).not.toHaveBeenCalled()
  })
})
