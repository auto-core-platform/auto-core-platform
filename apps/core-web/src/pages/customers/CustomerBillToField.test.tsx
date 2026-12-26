import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import enCustomers from '../../../../../locales/en/customers.json'
import { deCustomers } from '@/test/de-customers'
import { i18n } from '@/lib/i18n'
import * as customersApi from '@/api/customers'
import { CustomerBillToField } from './CustomerBillToField'

vi.mock('@/api/customers')
const authState = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role as FixtureRole) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: authState.role } }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const LEASING = {
  id: 'cust-2',
  type: 'COMPANY',
  company_name: 'Leasing Beispiel GmbH',
  first_name: 'Lea',
  last_name: 'Sing',
}

function customer(overrides: Record<string, unknown> = {}) {
  return { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster', ...overrides } as never
}

describe('CustomerBillToField (AUT-638)', () => {
  const mutateAsync = vi.fn()

  beforeEach(async () => {
    vi.clearAllMocks()
    i18n.addResourceBundle('en', 'customers', enCustomers, true, true)
    await i18n.changeLanguage('de')
    mutateAsync.mockResolvedValue({ id: 'cust-1' })
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync, isPending: false } as never)
    vi.mocked(customersApi.useCustomers).mockReturnValue({
      data: { data: [{ id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' }, LEASING] },
      isLoading: false,
    } as never)
  })

  afterEach(async () => {
    authState.role = 'ADMIN'
    cleanup()
    await i18n.changeLanguage('de')
  })

  it('shows the empty state in German and English', async () => {
    render(<CustomerBillToField customer={customer()} />)
    expect(screen.getByText(deCustomers.billTo.label)).toBeInTheDocument()
    expect(screen.getByTestId('customer-bill-to-value')).toHaveTextContent(deCustomers.billTo.none)

    cleanup()
    await i18n.changeLanguage('en')
    render(<CustomerBillToField customer={customer()} />)
    expect(screen.getByText('Bill-to customer (different)')).toBeInTheDocument()
    expect(screen.getByTestId('customer-bill-to-value')).toHaveTextContent('No different payer')
  })

  it('shows the stored payer by name', () => {
    render(<CustomerBillToField customer={customer({ default_bill_to_customer: LEASING })} />)
    expect(screen.getByTestId('customer-bill-to-value')).toHaveTextContent('Leasing Beispiel GmbH')
  })

  it('saves a picked payer as default_bill_to_customer_id and never lists the customer itself', async () => {
    render(<CustomerBillToField customer={customer()} />)

    fireEvent.click(screen.getByRole('button', { name: deCustomers.billTo.change }))
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByText('Max Muster')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByText('Leasing Beispiel GmbH'))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { default_bill_to_customer_id: 'cust-2' }, seen: { default_bill_to_customer_id: null }, shown: expect.any(Object) }),
    )
    expect(toast.success).toHaveBeenCalledWith(deCustomers.billTo.saved)
  })

  it('clears the payer with null', async () => {
    render(<CustomerBillToField customer={customer({ default_bill_to_customer: LEASING })} />)

    fireEvent.click(screen.getByRole('button', { name: deCustomers.billTo.change }))
    fireEvent.click(screen.getByRole('button', { name: deCustomers.billTo.clear }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { default_bill_to_customer_id: null }, seen: expect.any(Object), shown: expect.any(Object) }),
    )
  })

  it('shows the German fallback when the API refuses the payer', async () => {
    mutateAsync.mockRejectedValue(new Error('Failed to update customer'))
    render(<CustomerBillToField customer={customer({ default_bill_to_customer: LEASING })} />)

    fireEvent.click(screen.getByRole('button', { name: deCustomers.billTo.change }))
    fireEvent.click(screen.getByRole('button', { name: deCustomers.billTo.clear }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCustomers.billTo.saveFailed))
  })

  it('publishes the bill-to edit action to Cmd+K, except for TECH (AUT-638)', () => {
    function PaletteProbe() {
      const items = useCurrentRecordActions({ entity: 'customer', id: 'cust-1' })
      return <output data-testid='palette-ids'>{items.map((item) => item.id).join(',')}</output>
    }
    const { unmount } = render(<><CustomerBillToField customer={customer()} /><PaletteProbe /></>)
    expect(screen.getByTestId('palette-ids')).toHaveTextContent('customer.editBillTo')
    unmount()

    authState.role = 'TECH'
    render(<><CustomerBillToField customer={customer()} /><PaletteProbe /></>)
    expect(screen.getByTestId('palette-ids')).toBeEmptyDOMElement()
  })
})
