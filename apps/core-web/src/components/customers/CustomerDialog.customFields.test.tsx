import { accessForRole } from '@/access/test-access'
import { fillRequiredCustomerFields } from '@/test/customer-dialog-fill'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CustomerDialog } from './CustomerDialog'
import * as customersApi from '@/api/customers'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/customers')
vi.mock('@/api/parts-pricing', () => ({ usePartsPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/labor', () => ({ useLaborPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: 'OWNER', customFieldsEnabled: true } }),
}))
vi.mock('@/api/custom-fields', () => ({
  useCustomFieldDefinitions: () => ({
    data: [{ id: 'd1', key: 'ansprechpartner', label: 'Ansprechpartner', type: 'TEXT', archived: false, purpose: 'p' }],
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

describe('CustomerDialog custom fields', () => {
  afterEach(cleanup)

  it('sends the custom field values with the new customer', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'c1' })
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({ mutateAsync: create, isPending: false } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
    render(
      <MemoryRouter>
        <CustomerDialog open onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    fireEvent.change(await screen.findByLabelText('Ansprechpartner'), { target: { value: 'Hr. Huber' } })
    fireEvent.change(screen.getByLabelText(/Vorname/), { target: { value: 'Max' } })
    fireEvent.change(screen.getByLabelText(/Nachname/), { target: { value: 'Muster' } })
    fillRequiredCustomerFields()
    fireEvent.click(screen.getByRole('button', { name: /anlegen/i }))
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ custom_fields: { ansprechpartner: 'Hr. Huber' } })),
    )
  })

  it('shows the values of a refused create again and keeps them', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'c1' })
    vi.mocked(customersApi.useCreateCustomer).mockReturnValue({ mutateAsync: create, isPending: false } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
    render(
      <MemoryRouter>
        <CustomerDialog open onOpenChange={vi.fn()} initialValues={{ last_name: 'Muster', custom_fields: { ansprechpartner: 'Hr. Huber' } }} />
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByLabelText('Ansprechpartner')).toHaveValue('Hr. Huber'))
  })
})
