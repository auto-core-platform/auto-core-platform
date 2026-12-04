import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerDialog } from './CustomerDialog'
import * as customersApi from '@/api/customers'
import type { Customer } from '@/api/types'
import { deCustomers } from '@/test/de-customers'

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/api/customers')
vi.mock('@/api/auth-session', () => ({
  useAuthSession: vi.fn(() => ({ data: { activeRole: 'OWNER' } })),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const existing = {
  id: 'cust-1',
  type: 'PRIVATE',
  first_name: 'Max',
  last_name: 'Muster',
  salutation: 'MR',
  title: 'Dr.',
  title_suffix: 'BSc',
  letter_salutation: null,
} as unknown as Customer

function mockMutations() {
  const createCustomer = vi.fn().mockResolvedValue({ id: 'cust-9' })
  const updateCustomer = vi.fn().mockResolvedValue({})
  vi.mocked(customersApi.useCreateCustomer).mockReturnValue({
    mutateAsync: createCustomer,
    isPending: false,
  } as unknown as ReturnType<typeof customersApi.useCreateCustomer>)
  vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({
    mutateAsync: updateCustomer,
    isPending: false,
  } as unknown as ReturnType<typeof customersApi.useUpdateCustomer>)
  return { createCustomer, updateCustomer }
}

describe('CustomerDialog salutation fields (AUT-1168)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => cleanup())

  it('prefills the stored fields and sends the edited title and greeting', async () => {
    const { updateCustomer } = mockMutations()
    render(
      <MemoryRouter>
        <CustomerDialog open customer={existing} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )

    expect((screen.getByLabelText(deCustomers.salutation.title) as HTMLInputElement).value).toBe('Dr.')
    expect((screen.getByLabelText(deCustomers.salutation.titleSuffix) as HTMLInputElement).value).toBe('BSc')
    fireEvent.change(screen.getByLabelText(deCustomers.salutation.title), { target: { value: 'Prof.' } })
    fireEvent.change(screen.getByLabelText(deCustomers.salutation.letterSalutation), {
      target: { value: 'Lieber Max' },
    })
    fireEvent.click(screen.getByRole('button', { name: deCustomers.dialog.saveChanges }))

    await waitFor(() => expect(updateCustomer).toHaveBeenCalled())
    expect(updateCustomer.mock.calls[0][0]).toMatchObject({
      id: 'cust-1',
      data: { salutation: 'MR', title: 'Prof.', title_suffix: 'BSc', letter_salutation: 'Lieber Max' },
    })
  })

  it('hides the personal fields for a company', () => {
    mockMutations()
    render(
      <MemoryRouter>
        <CustomerDialog open customer={{ ...existing, type: 'COMPANY', company_name: 'Muster GmbH' }} onOpenChange={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.queryByLabelText(deCustomers.salutation.title)).toBeNull()
    expect(screen.queryByLabelText(deCustomers.salutation.letterSalutation)).toBeNull()
  })
})
